CREATE FUNCTION season_ms(p_time timestamptz) RETURNS bigint LANGUAGE sql IMMUTABLE AS $$ SELECT floor(extract(epoch FROM p_time)*1000)::bigint $$;
CREATE FUNCTION season_hash(p_document jsonb) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT encode(digest(p_document::text,'sha256'),'hex') $$;
CREATE FUNCTION season_account_eligible(p_user uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT p_user<>'00000000-0000-0000-0000-000000000000'::uuid AND competition_account_eligible(p_user) AND EXISTS(SELECT 1 FROM users WHERE id=p_user
  AND coalesce(metadata->>'seasonEligible','true')<>'false'
  AND coalesce(metadata->>'isTestAccount','false')<>'true'
  AND coalesce(metadata->>'is_test_account','false')<>'true'
  AND coalesce(metadata->>'isQA','false')<>'true')
$$;
CREATE FUNCTION season_seed(p_rating integer,p_rules jsonb) RETURNS integer LANGUAGE sql IMMUTABLE AS $$
 SELECT greatest((p_rules#>>'{seed,floor}')::integer,least((p_rules#>>'{seed,ceiling}')::integer,
 CASE WHEN p_rules#>>'{seed,mode}'='carry' THEN p_rating ELSE (p_rules#>>'{seed,base}')::integer+
 trunc((p_rating-(p_rules#>>'{seed,base}')::integer)::numeric*(p_rules#>>'{seed,carryBps}')::integer/10000)::integer END))
$$;
CREATE FUNCTION season_rules(p_season uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT r.rules FROM season_rule_revisions r JOIN seasons s ON s.id=r.season_id AND s.rules_revision=r.revision WHERE s.id=p_season
$$;
CREATE FUNCTION season_topic_policy(p_topic uuid) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE c categories%ROWTYPE;seen uuid[]='{}';parts text[]='{}';
BEGIN
 SELECT * INTO c FROM categories WHERE id=p_topic;
 LOOP
  IF c.id IS NULL OR c.id=ANY(seen) THEN RAISE EXCEPTION 'SEASON_INVALID_TOPIC_POLICY';END IF;
  seen=array_append(seen,c.id);parts=array_append(parts,c.category_key||':'||c.rating_policy_version||':'||c.rating_policy);
  IF c.rating_policy<>'inherit' THEN RETURN jsonb_build_object('mode',c.rating_policy,'version',array_to_string(parts,'/'));END IF;
  IF c.parent_id IS NULL THEN RETURN jsonb_build_object('mode','learning','version',array_to_string(parts,'/'));END IF;
  SELECT * INTO c FROM categories WHERE id=c.parent_id;
 END LOOP;
END $$;
CREATE FUNCTION season_dependency_manifest(p_rules jsonb) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT jsonb_build_object('topics',coalesce((SELECT jsonb_agg(jsonb_build_object('id',c.id,'key',c.category_key,'active',c.is_active,
 'policy',season_topic_policy(c.id),'revision',c.rating_policy_version) ORDER BY c.id)
 FROM categories c WHERE c.id IN(SELECT (t->>'id')::uuid FROM jsonb_array_elements(p_rules->'topics') t)),'[]'::jsonb),
 'formula','season_fixed_delta_v1','renderer',1,'assets',p_rules->'rewards')
$$;
CREATE FUNCTION season_topics_ready(p_rules jsonb) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT jsonb_array_length(p_rules->'topics')>0 AND NOT EXISTS(
  SELECT 1 FROM jsonb_array_elements(p_rules->'topics') t LEFT JOIN categories c ON c.id=(t->>'id')::uuid
  WHERE c.id IS NULL OR NOT c.is_active OR c.category_key<>t->>'key'
   OR (SELECT count(*) FROM questions q WHERE q.category=c.category_key AND q.is_active AND q.selection_valid)<greatest(3,coalesce(c.min_questions_required,1))
   OR coalesce(c.questions_per_match,10)<(p_rules#>>'{qualification,minimumQuestions}')::integer)
$$;
CREATE FUNCTION season_validation(p_rules jsonb,p_exclude uuid DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql AS $$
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
  IF NOT FOUND OR NOT c.is_active OR c.category_key<>p.t->>'key' OR c.rating_policy_version<>(p.t->>'revision')::integer
   OR season_topic_policy(c.id)->>'mode'<>(CASE WHEN p_rules->>'scope'='global' THEN 'global' ELSE 'topic' END)
   OR (SELECT count(*) FROM questions WHERE category=c.category_key AND is_active AND selection_valid)<greatest(3,coalesce(c.min_questions_required,1))
   OR coalesce(c.questions_per_match,10)<(p_rules#>>'{qualification,minimumQuestions}')::integer THEN
   issues=issues||jsonb_build_array(jsonb_build_object('code','topic_unready','path','topics','message','A selected topic is missing, changed, incompatible, or lacks playable questions','severity','blocking'));END IF;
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
CREATE FUNCTION season_mutation_receipt(p_actor uuid,p_operation uuid,p_hash text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE r season_mutations%ROWTYPE;
BEGIN
 SELECT * INTO r FROM season_mutations WHERE operation_id=p_operation;
 IF FOUND THEN IF r.actor_id IS DISTINCT FROM p_actor OR r.request_hash<>p_hash THEN RAISE EXCEPTION 'SEASON_OPERATION_CONFLICT';END IF;RETURN r.result;END IF;
 RETURN NULL;
END $$;
CREATE FUNCTION season_save_draft(p_actor uuid,p_operation uuid,p_season uuid,p_expected bigint,p_rules jsonb,p_request_hash text) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE s seasons%ROWTYPE; prior jsonb; next_revision integer; sid uuid=p_season;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended(p_operation::text,410));
 prior=season_mutation_receipt(p_actor,p_operation,p_request_hash);IF prior IS NOT NULL THEN RETURN (prior->>'seasonId')::uuid;END IF;
 IF sid IS NULL THEN
  IF p_expected<>0 THEN RAISE EXCEPTION 'SEASON_REVISION_CONFLICT';END IF;
  PERFORM id FROM season_competition_slot WHERE id='main' FOR UPDATE;
  sid=gen_random_uuid();
  INSERT INTO seasons(id,season_number,name,start_date,end_date,schema_version,lifecycle,revision,rules_revision,presentation_revision,settles_by,predecessor_id)
  SELECT sid,coalesce(max(season_number),0)+1,p_rules#>>'{name,en}',to_timestamp((p_rules->>'startsAtMs')::bigint/1000.0),to_timestamp((p_rules->>'endsAtMs')::bigint/1000.0),
   1,'draft',1,1,1,to_timestamp(((p_rules->>'endsAtMs')::bigint+(p_rules->>'maxMatchDurationMs')::bigint)/1000.0),nullif(p_rules->>'predecessorId','')::uuid FROM seasons;
  next_revision=1;
 ELSE
  SELECT * INTO s FROM seasons WHERE id=sid AND schema_version=1 FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'SEASON_NOT_FOUND';END IF;
  IF s.revision<>p_expected THEN RAISE EXCEPTION 'SEASON_REVISION_CONFLICT: %',s.revision;END IF;
  IF s.lifecycle<>'draft' THEN RAISE EXCEPTION 'SEASON_RULES_LOCKED';END IF;
  next_revision=s.rules_revision+1;
  UPDATE seasons SET name=p_rules#>>'{name,en}',start_date=to_timestamp((p_rules->>'startsAtMs')::bigint/1000.0),end_date=to_timestamp((p_rules->>'endsAtMs')::bigint/1000.0),
   settles_by=to_timestamp(((p_rules->>'endsAtMs')::bigint+(p_rules->>'maxMatchDurationMs')::bigint)/1000.0),predecessor_id=nullif(p_rules->>'predecessorId','')::uuid,
   revision=revision+1,rules_revision=next_revision WHERE id=sid;
 END IF;
 INSERT INTO season_rule_revisions(season_id,revision,rules,rules_hash) VALUES(sid,next_revision,p_rules,season_hash(p_rules));
 INSERT INTO season_mutations(operation_id,actor_id,season_id,request_hash,action,result) VALUES(p_operation,p_actor,sid,p_request_hash,'save',jsonb_build_object('seasonId',sid,'response',season_admin_detail(sid)));
 INSERT INTO season_audit(season_id,operation_id,actor_id,action,before_data,after_data) VALUES(sid,p_operation,p_actor,'save',to_jsonb(s),jsonb_build_object('rulesRevision',next_revision,'rulesHash',season_hash(p_rules)));
 RETURN sid;
END $$;
CREATE FUNCTION season_publish(p_actor uuid,p_operation uuid,p_season uuid,p_expected bigint,p_preview uuid,p_hash text) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE s seasons%ROWTYPE; p season_previews%ROWTYPE; v_rules jsonb; validation jsonb; prior jsonb;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended(p_operation::text,410));
 prior=season_mutation_receipt(p_actor,p_operation,p_hash);IF prior IS NOT NULL THEN RETURN p_season;END IF;
 -- Shared with ranked reset initiation; every competition-changing path takes this guard first.
 PERFORM singleton FROM ranked_reset_control WHERE singleton FOR UPDATE;
 IF (SELECT active FROM ranked_reset_control WHERE singleton) THEN RAISE EXCEPTION 'SEASON_RANKED_RESET_ACTIVE';END IF;
 PERFORM pg_advisory_xact_lock(731922041);
 PERFORM id FROM season_competition_slot WHERE id='main' FOR UPDATE;
 SELECT * INTO s FROM seasons WHERE id=p_season AND schema_version=1 FOR UPDATE;
 IF NOT FOUND OR s.lifecycle<>'draft' THEN RAISE EXCEPTION 'SEASON_DRAFT_REQUIRED';END IF;
 IF s.revision<>p_expected THEN RAISE EXCEPTION 'SEASON_REVISION_CONFLICT: %',s.revision;END IF;
 SELECT * INTO p FROM season_previews WHERE id=p_preview AND season_id=s.id AND revision=s.revision AND expires_at>clock_timestamp();
 IF NOT FOUND THEN RAISE EXCEPTION 'SEASON_PREVIEW_EXPIRED';END IF;
 v_rules=season_rules(s.id);validation=season_validation(v_rules,s.id);
 IF NOT (validation->>'valid')::boolean OR p.rules_hash<>validation->>'rulesHash' OR p.dependency_hash<>validation->>'dependencyHash' THEN RAISE EXCEPTION 'SEASON_PUBLICATION_BLOCKED: %',validation::text;END IF;
 UPDATE season_rule_revisions SET published_at=clock_timestamp(),published_by=p_actor,dependency_manifest=season_dependency_manifest(v_rules),dependency_hash=p.dependency_hash WHERE season_id=s.id AND revision=s.rules_revision;
 UPDATE seasons SET lifecycle='scheduled',revision=revision+1 WHERE id=s.id;
 INSERT INTO season_jobs(season_id,kind,next_attempt_at) VALUES(s.id,'lifecycle',s.start_date) ON CONFLICT DO NOTHING;
 INSERT INTO season_mutations(operation_id,actor_id,season_id,request_hash,action,result) VALUES(p_operation,p_actor,s.id,p_hash,'publish',jsonb_build_object('seasonId',s.id,'response',season_admin_detail(s.id)));
 INSERT INTO season_audit(season_id,operation_id,actor_id,action,before_data,after_data) VALUES(s.id,p_operation,p_actor,'publish',jsonb_build_object('state','draft'),jsonb_build_object('state','scheduled','rulesHash',p.rules_hash,'previewId',p.id));
 RETURN s.id;
END $$;
CREATE FUNCTION season_activate(p_season uuid) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE s seasons%ROWTYPE;r jsonb;ctl season_control%ROWTYPE;captured timestamptz;db_snapshot text;n integer;invalid_count integer;inserted_count integer;source_key text;source_topic text;
BEGIN
 PERFORM singleton FROM ranked_reset_control WHERE singleton FOR UPDATE;
 IF (SELECT active FROM ranked_reset_control WHERE singleton) THEN RAISE EXCEPTION 'SEASON_RANKED_RESET_ACTIVE';END IF;
 PERFORM pg_advisory_xact_lock(731922041);
 PERFORM id FROM season_competition_slot WHERE id='main' FOR UPDATE;
 SELECT * INTO s FROM seasons WHERE id=p_season AND schema_version=1 FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'SEASON_NOT_FOUND';END IF;
 IF s.lifecycle='active' THEN RETURN jsonb_build_object('active',true,'alreadyActive',true);END IF;
 IF s.lifecycle<>'scheduled' OR clock_timestamp()<s.start_date THEN RETURN jsonb_build_object('active',false,'reason','not_due');END IF;
 r=season_rules(s.id);SELECT * INTO ctl FROM season_control WHERE singleton;
 IF NOT ctl.admissions_enabled OR NOT ctl.application_enabled OR NOT ctl.grants_enabled OR NOT ctl.ui_enabled OR NOT ctl.publication_enabled OR ctl.worker_heartbeat_at IS NULL OR ctl.worker_heartbeat_at<clock_timestamp()-interval '5 minutes' THEN RETURN jsonb_build_object('active',false,'reason','worker_unready');END IF;
 IF clock_timestamp()>s.start_date+(r->>'activationToleranceMs')::bigint*interval '1 millisecond' THEN RETURN jsonb_build_object('active',false,'reason','reschedule_required');END IF;
 IF EXISTS(SELECT 1 FROM seasons WHERE id<>s.id AND schema_version=1 AND lifecycle IN('active','settling')) THEN RETURN jsonb_build_object('active',false,'reason','predecessor_unresolved');END IF;
 IF s.predecessor_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM seasons WHERE id=s.predecessor_id AND lifecycle IN('finalized','archived','cancelled')) THEN RETURN jsonb_build_object('active',false,'reason','predecessor_unresolved');END IF;
 IF NOT season_topics_ready(r) THEN RETURN jsonb_build_object('active',false,'reason','content_unready');END IF;
 IF (SELECT dependency_hash FROM season_rule_revisions WHERE season_id=s.id AND revision=s.rules_revision)<>season_hash(season_dependency_manifest(r)) THEN RETURN jsonb_build_object('active',false,'reason','dependencies_changed');END IF;
 source_key=CASE WHEN r->>'scope'='global' THEN 'global_mmr' ELSE 'category_mmr' END;
 source_topic=(SELECT t->>'key' FROM jsonb_array_elements(r->'topics') t LIMIT 1);
 -- Clock, MVCC identity, authoritative scalar reads, validation and all seeds share one statement snapshot.
 WITH snapshot_clock AS MATERIALIZED(SELECT clock_timestamp() captured_at,pg_current_snapshot()::text database_snapshot),
 records AS MATERIALIZED(
  SELECT u.id,CASE WHEN st.user_id IS NULL THEN to_jsonb((r#>>'{seed,base}')::integer)
   WHEN r->>'scope'='global' THEN st.value->'mmr'
   WHEN st.value ? source_topic THEN st.value#>ARRAY[source_topic,'mmr'] ELSE to_jsonb((r#>>'{seed,base}')::integer) END rating
  FROM users u LEFT JOIN storage st ON st.user_id=u.id AND st.collection='player_data' AND st.key=source_key WHERE season_account_eligible(u.id)
 ),checked AS MATERIALIZED(
  SELECT count(*)::integer total,count(*) FILTER(WHERE competition_number(rating) IS NULL OR competition_number(rating) NOT BETWEEN 0 AND 10000 OR competition_number(rating)<>trunc(competition_number(rating)))::integer invalid FROM records
 ),inserted AS(
  INSERT INTO season_seed_snapshots(season_id,user_id,source_rating,seed_rating,source_scope,captured_at,database_snapshot)
  SELECT s.id,x.id,competition_number(x.rating)::integer,season_seed(competition_number(x.rating)::integer,r),r->>'scope',c.captured_at,c.database_snapshot
  FROM records x CROSS JOIN snapshot_clock c CROSS JOIN checked v WHERE v.invalid=0 AND v.total<=100000 RETURNING 1
 ) SELECT c.captured_at,c.database_snapshot,v.total,v.invalid,(SELECT count(*)::integer FROM inserted)
 INTO captured,db_snapshot,n,invalid_count,inserted_count FROM snapshot_clock c CROSS JOIN checked v;
 IF invalid_count>0 THEN RAISE EXCEPTION 'SEASON_MALFORMED_SEED: %',invalid_count;END IF;
 IF n>100000 THEN RAISE EXCEPTION 'SEASON_SEED_CAPACITY_REHEARSAL_REQUIRED';END IF;
 UPDATE seasons SET lifecycle='active',actual_starts_at=captured,is_active=false,revision=revision+1 WHERE id=s.id;
 IF coalesce((r#>>'{notifications,start}')::boolean,false) THEN
  INSERT INTO season_delivery_outbox(season_id,user_id,event_key,document) SELECT s.id,user_id,'start:'||s.rules_revision,
   jsonb_build_object('type','season_start','seasonId',s.id,'rulesRevision',s.rules_revision,'actualStartsAtMs',season_ms(captured),'endsAtMs',season_ms(s.end_date))
  FROM season_seed_snapshots WHERE season_id=s.id ON CONFLICT DO NOTHING;
 END IF;
 RETURN jsonb_build_object('active',true,'capturedAtMs',season_ms(captured),'accounts',n);
END $$;
