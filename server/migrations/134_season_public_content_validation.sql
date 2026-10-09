-- Public ranked seasons must never publish a reserved tournament bank.
-- Revalidate availability at publication, activation and match admission.
CREATE OR REPLACE FUNCTION season_dependency_manifest(p_rules jsonb) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT jsonb_build_object('topics',coalesce((SELECT jsonb_agg(jsonb_build_object('id',c.id,'key',c.category_key,'active',c.is_active,
 'public',public_category_available(c.category_key),'policy',season_topic_policy(c.id),'revision',c.rating_policy_version) ORDER BY c.id)
 FROM categories c WHERE c.id IN(SELECT (t->>'id')::uuid FROM jsonb_array_elements(p_rules->'topics') t)),'[]'::jsonb),
 'formula','season_fixed_delta_v1','renderer',1,'assets',p_rules->'rewards')
$$;

CREATE OR REPLACE FUNCTION season_topics_ready(p_rules jsonb) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT jsonb_array_length(p_rules->'topics')>0 AND NOT EXISTS(
  SELECT 1 FROM jsonb_array_elements(p_rules->'topics') t LEFT JOIN categories c ON c.id=(t->>'id')::uuid
  WHERE c.id IS NULL OR NOT public_category_available(c.category_key) OR c.category_key<>t->>'key'
   OR (SELECT count(*) FROM questions q WHERE q.category=c.category_key AND q.is_active AND q.selection_valid AND question_publicly_available(q.id))<greatest(3,coalesce(c.min_questions_required,1))
   OR coalesce(c.questions_per_match,10)<(p_rules#>>'{qualification,minimumQuestions}')::integer)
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
   OR (SELECT count(*) FROM questions WHERE category=c.category_key AND is_active AND selection_valid AND question_publicly_available(id))<greatest(3,coalesce(c.min_questions_required,1))
   OR coalesce(c.questions_per_match,10)<(p_rules#>>'{qualification,minimumQuestions}')::integer THEN
   issues=issues||jsonb_build_array(jsonb_build_object('code','topic_unready','path','topics','message','A selected topic is missing, private, changed, incompatible, or lacks public playable questions','severity','blocking'));END IF;
 END LOOP;
 IF jsonb_array_length(p_rules->'topics')=0 THEN issues=issues||jsonb_build_array(jsonb_build_object('code','topics_missing','path','topics','message','Select eligible topics','severity','blocking'));END IF;
 IF NOT ctl.publication_enabled OR NOT ctl.admissions_enabled OR NOT ctl.application_enabled OR NOT ctl.grants_enabled OR NOT ctl.ui_enabled
  OR ctl.worker_heartbeat_at IS NULL OR ctl.worker_heartbeat_at<clock_timestamp()-interval '5 minutes' THEN
  issues=issues||jsonb_build_array(jsonb_build_object('code','worker_unready','path','readiness','message','Season publication, capture, application, grant, UI switches and a healthy worker are required','severity','blocking'));END IF;
 SELECT count(*) INTO n FROM users WHERE season_account_eligible(id);
 IF n<=(p_rules#>>'{qualification,opponents}')::integer THEN issues=issues||jsonb_build_array(jsonb_build_object('code','small_population','path','qualification.opponents','message','The current eligible account pool cannot supply the configured opponent target','severity','warning'));END IF;
 manifest=season_dependency_manifest(p_rules);
 RETURN jsonb_build_object('valid',NOT EXISTS(SELECT 1 FROM jsonb_array_elements(issues) i WHERE i->>'severity'='blocking'),'issues',issues,
 'checkedAtMs',season_ms(clock_timestamp()),'rulesHash',season_hash(p_rules),'dependencyHash',season_hash(manifest),
 'ready',ctl.publication_enabled AND ctl.admissions_enabled AND ctl.application_enabled AND ctl.grants_enabled AND ctl.ui_enabled
  AND ctl.worker_heartbeat_at>clock_timestamp()-interval '5 minutes');
END $$;
