-- Population reads must use one set query, not one account RPC predicate per user.
-- Keep this eligibility identical to season_account_eligible(), including active bans.
CREATE FUNCTION season_eligible_accounts() RETURNS TABLE(user_id uuid) LANGUAGE sql STABLE AS $$
 SELECT u.id FROM users u
 WHERE u.id<>'00000000-0000-0000-0000-000000000000'::uuid
  AND u.disable_time='1970-01-01 00:00:00+00'
  AND coalesce(u.metadata->>'isBot','false')<>'true'
  AND coalesce(u.metadata->>'is_bot','false')<>'true'
  AND coalesce(u.metadata->>'seasonEligible','true')<>'false'
  AND coalesce(u.metadata->>'isTestAccount','false')<>'true'
  AND coalesce(u.metadata->>'is_test_account','false')<>'true'
  AND coalesce(u.metadata->>'isQA','false')<>'true'
  AND NOT EXISTS(SELECT 1 FROM user_bans b WHERE b.user_id=u.id AND b.is_active
   AND (b.is_permanent OR b.expires_at IS NULL OR b.expires_at>now()))
$$;

CREATE OR REPLACE FUNCTION season_validation(p_rules jsonb,p_exclude uuid DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE issues jsonb='[]'; manifest jsonb; c record; p record; ctl season_control%ROWTYPE; k text; n integer;
BEGIN
 SELECT * INTO ctl FROM season_control WHERE singleton;
 IF p_rules->>'schemaVersion'<>'1' OR p_rules->>'mode'<>'human_ranked' OR p_rules#>>'{scoring,version}'<>'season_fixed_delta_v1'
  OR p_rules->>'tiePolicy'<>'shared_rank_expand' THEN issues=issues||jsonb_build_array(jsonb_build_object('code','unsupported_rules','path','rules','message','Unsupported competitive contract','severity','blocking'));END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_timezone_names WHERE name=p_rules->>'timezone') THEN issues=issues||jsonb_build_array(jsonb_build_object('code','timezone','path','timezone','message','Unknown IANA timezone','severity','blocking'));END IF;
 IF (p_rules->>'startsAtMs')::bigint<=season_ms(clock_timestamp()) AND (p_exclude IS NULL OR EXISTS(SELECT 1 FROM seasons WHERE id=p_exclude AND lifecycle IN('draft','scheduled'))) THEN issues=issues||jsonb_build_array(jsonb_build_object('code','past_start','path','startsAtMs','message','Publication requires a future start','severity','blocking'));END IF;
 IF (p_rules->>'endsAtMs')::bigint-(p_rules->>'startsAtMs')::bigint NOT BETWEEN 604800000 AND 7776000000 THEN RAISE EXCEPTION 'SEASON_INVALID_DURATION';END IF;
 IF EXISTS(SELECT 1 FROM seasons s WHERE schema_version=1 AND lifecycle IN('scheduled','active','settling') AND id IS DISTINCT FROM p_exclude
  AND start_date<to_timestamp(((p_rules->>'endsAtMs')::bigint+(p_rules->>'maxMatchDurationMs')::bigint)/1000.0)
  AND coalesce(settles_by,end_date)>to_timestamp((p_rules->>'startsAtMs')::bigint/1000.0)) THEN
  issues=issues||jsonb_build_array(jsonb_build_object('code','schedule_overlap','path','startsAtMs','message','Overlaps a published competition or its settlement window','severity','blocking'));END IF;
 IF nullif(p_rules->>'predecessorId','') IS NOT NULL AND NOT EXISTS(SELECT 1 FROM seasons WHERE id=(p_rules->>'predecessorId')::uuid AND schema_version=1
  AND coalesce(settles_by,end_date)<=to_timestamp((p_rules->>'startsAtMs')::bigint/1000.0)) THEN
  issues=issues||jsonb_build_array(jsonb_build_object('code','predecessor','path','predecessorId','message','Predecessor settlement must end before the start','severity','blocking'));END IF;
 FOR p IN SELECT value t FROM jsonb_array_elements(p_rules->'topics') LOOP
  SELECT * INTO c FROM categories WHERE id=(p.t->>'id')::uuid;
  IF NOT FOUND OR NOT public_category_available(c.category_key) OR c.category_key<>p.t->>'key' OR c.rating_policy_version<>(p.t->>'revision')::integer
   OR season_topic_policy(c.id)->>'mode'<>(CASE WHEN p_rules->>'scope'='global' THEN 'global' ELSE 'topic' END)
   OR (SELECT count(*) FROM public_question_catalogue(ARRAY[c.category_key]))<greatest(3,coalesce(c.min_questions_required,1))
   OR coalesce(c.questions_per_match,10)<(p_rules#>>'{qualification,minimumQuestions}')::integer THEN
   issues=issues||jsonb_build_array(jsonb_build_object('code','topic_unready','path','topics','message','A selected topic is missing, private, changed, incompatible, or lacks public playable questions','severity','blocking'));END IF;
 END LOOP;
 IF jsonb_array_length(p_rules->'topics')=0 THEN issues=issues||jsonb_build_array(jsonb_build_object('code','topics_missing','path','topics','message','Select eligible topics','severity','blocking'));END IF;
 IF NOT ctl.publication_enabled OR NOT ctl.admissions_enabled OR NOT ctl.application_enabled OR NOT ctl.grants_enabled OR NOT ctl.ui_enabled
  OR ctl.worker_heartbeat_at IS NULL OR ctl.worker_heartbeat_at<clock_timestamp()-interval '5 minutes' THEN
  issues=issues||jsonb_build_array(jsonb_build_object('code','worker_unready','path','readiness','message','Season publication, capture, application, grant, UI switches and a healthy worker are required','severity','blocking'));END IF;
 -- Only the opponent threshold matters; stop as soon as enough eligible people exist.
 SELECT count(*) INTO n FROM (SELECT 1 FROM season_eligible_accounts()
  LIMIT (p_rules#>>'{qualification,opponents}')::integer+1) eligible;
 IF n<=(p_rules#>>'{qualification,opponents}')::integer THEN issues=issues||jsonb_build_array(jsonb_build_object('code','small_population','path','qualification.opponents','message','The current eligible account pool cannot supply the configured opponent target','severity','warning'));END IF;
 manifest=season_dependency_manifest(p_rules);
 RETURN jsonb_build_object('valid',NOT EXISTS(SELECT 1 FROM jsonb_array_elements(issues) i WHERE i->>'severity'='blocking'),'issues',issues,
 'checkedAtMs',season_ms(clock_timestamp()),'rulesHash',season_hash(p_rules),'dependencyHash',season_hash(manifest),
 'ready',ctl.publication_enabled AND ctl.admissions_enabled AND ctl.application_enabled AND ctl.grants_enabled AND ctl.ui_enabled
  AND ctl.worker_heartbeat_at>clock_timestamp()-interval '5 minutes');
END $$;

CREATE OR REPLACE FUNCTION season_workflow_review(p_actor uuid,p_operation uuid,p_body jsonb,p_hash text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE saved season_workflow_mutations%ROWTYPE;w season_workflows%ROWTYPE;c season_championships%ROWTYPE;
 sid uuid=nullif(p_body->>'seasonId','')::uuid;r jsonb=p_body->'rules';theme text;mode text=p_body->>'rewardMode';
 f jsonb=nullif(p_body->'finalConfig','null'::jsonb);rev bigint;v jsonb;pid uuid=gen_random_uuid();preview jsonb;response jsonb;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('season-workflow:'||p_operation::text,0));
 SELECT * INTO saved FROM season_workflow_mutations WHERE operation_id=p_operation;
 IF FOUND THEN
  IF saved.actor_id<>p_actor OR saved.request_hash<>p_hash OR saved.action<>'review' THEN RAISE EXCEPTION 'SEASON_OPERATION_CONFLICT';END IF;
  RETURN saved.response;
 END IF;
 -- Match publication lock order, before selecting or creating a season.
 PERFORM singleton FROM ranked_reset_control WHERE singleton FOR UPDATE;
 PERFORM pg_advisory_xact_lock(731922041);
 PERFORM id FROM season_competition_slot WHERE id='main' FOR UPDATE;
 IF mode IS NULL OR mode NOT IN('automatic','theme','custom') OR jsonb_typeof(p_body->'recurring') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'SEASON_INVALID_SETUP';END IF;
 IF sid IS NOT NULL THEN
  PERFORM id FROM seasons WHERE id=sid FOR UPDATE;
  SELECT * INTO w FROM season_workflows WHERE season_id=sid;
  PERFORM pg_advisory_xact_lock(hashtextextended('championship-season:'||sid::text,0));
  SELECT * INTO c FROM season_championships WHERE season_id=sid FOR UPDATE;
 END IF;
 IF coalesce(c.revision,0)<>(p_body->>'expectedFinalRevision')::bigint THEN RAISE EXCEPTION 'CHAMPIONSHIP_REVISION_CONFLICT';END IF;
 IF c.id IS NOT NULL AND (c.state<>'draft' OR f IS NULL) THEN RAISE EXCEPTION 'SEASON_EXISTING_FINAL_REQUIRES_ADVANCED';END IF;
 IF f IS NOT NULL THEN PERFORM season_championship_validate_config(f);END IF;
 IF mode='automatic' THEN theme=CASE WHEN w.reward_mode='automatic' THEN w.theme_id END;theme=coalesce(theme,season_next_theme());
 ELSIF mode='theme' THEN theme=p_body->>'themeId';END IF;
 IF mode<>'custom' THEN r=season_theme_rules(r,theme);END IF;
 sid=season_save_draft(p_actor,gen_random_uuid(),sid,(p_body->>'expectedRevision')::bigint,r,p_hash);
 SELECT revision INTO rev FROM seasons WHERE id=sid;
 INSERT INTO season_workflows(season_id,reward_mode,theme_id,recurring,final_config,final_revision)
 VALUES(sid,mode,theme,(p_body->>'recurring')::boolean,f,coalesce(c.revision,0))
 ON CONFLICT(season_id) DO UPDATE SET reward_mode=EXCLUDED.reward_mode,theme_id=EXCLUDED.theme_id,recurring=EXCLUDED.recurring,
  final_config=EXCLUDED.final_config,final_revision=EXCLUDED.final_revision,reviewed_at=clock_timestamp();
 v=season_workflow_validation(sid);
 preview=jsonb_build_object('seasonId',sid,'revision',rev,'rules',r,'validation',v,'previewId',pid,'generatedAtMs',season_ms(clock_timestamp()),
  'expiresAtMs',season_ms(clock_timestamp()+interval '15 minutes'),'sample',jsonb_build_object('accounts',(SELECT count(*) FROM season_eligible_accounts()),
   'activeAccounts',(SELECT count(DISTINCT st.user_id) FROM storage st JOIN season_eligible_accounts() a ON a.user_id=st.user_id
    WHERE st.collection='presence' AND st.key='online' AND st.update_time>now()-interval '30 days'),
   'windowDays',30,'estimate',true),'seeds','[]'::jsonb,'scenarios','[]'::jsonb);
 INSERT INTO season_previews(id,season_id,revision,rules_hash,dependency_hash,document) VALUES(pid,sid,rev,v->>'rulesHash',v->>'dependencyHash',preview);
 INSERT INTO season_workflow_reviews(id,season_id,revision,final_revision,setup_hash,final_dependency_hash,validation)
 VALUES(pid,sid,rev,coalesce(c.revision,0),season_setup_hash(sid),season_final_dependencies(f),v);
 INSERT INTO season_audit(season_id,operation_id,actor_id,action,reason,after_data)
 VALUES(sid,p_operation,p_actor,'setup_review','Saved competition setup for review',jsonb_build_object('rewardMode',mode,'themeId',theme,'recurring',(p_body->>'recurring')::boolean,'finalConfig',f,'previewId',pid));
 response=season_workflow_detail(sid);
 INSERT INTO season_workflow_mutations(operation_id,actor_id,request_hash,action,response) VALUES(p_operation,p_actor,p_hash,'review',response);
 RETURN response;
END $$;

