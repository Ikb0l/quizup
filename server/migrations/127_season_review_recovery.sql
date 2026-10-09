-- Review and recovery fixes are additive: preserve checksums and frozen evidence from 120–126.
-- Attempts remains the lifetime claim count; only consecutive failures consume retries.
ALTER TABLE season_jobs ADD COLUMN consecutive_failures integer NOT NULL DEFAULT 0 CHECK(consecutive_failures>=0);

CREATE FUNCTION season_retry_delay(p_failures integer) RETURNS interval LANGUAGE sql IMMUTABLE AS $$
 SELECT least(3600,power(2,least(12,greatest(0,p_failures))))::integer*interval '1 second'
$$;


CREATE OR REPLACE FUNCTION season_admit(p_match text,p_users uuid[],p_topic uuid,p_mode text,p_duration bigint,p_category text DEFAULT NULL,p_policy jsonb DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE s seasons%ROWTYPE;r jsonb;old season_match_admissions%ROWTYPE;lo uuid;hi uuid;u uuid;rating_seed integer;
 ctl season_control%ROWTYPE;c categories%ROWTYPE;pair season_pair_days%ROWTYPE;at_time timestamptz;admission uuid;seq bigint;day date;is_rated boolean;reason text;context jsonb;facts_hash text;
BEGIN
 IF p_mode<>'ranked' THEN RETURN jsonb_build_object('context',NULL,'exclusionReason','mode_ineligible');END IF;
 IF cardinality(p_users)<>2 OR p_users[1]=p_users[2] OR p_match IS NULL OR length(p_match)>200 THEN RAISE EXCEPTION 'SEASON_INVALID_ADMISSION';END IF;
 lo=least(p_users[1],p_users[2]);hi=greatest(p_users[1],p_users[2]);
 facts_hash=season_hash(jsonb_build_object('matchId',p_match,'low',lo,'high',hi,'topic',p_topic,'mode',p_mode,'duration',p_duration,'category',p_category,'policy',p_policy));
 SELECT * INTO old FROM season_match_admissions WHERE match_id=p_match;
 IF FOUND THEN IF old.facts_hash<>facts_hash THEN RAISE EXCEPTION 'SEASON_ADMISSION_CONFLICT';END IF;RETURN jsonb_build_object('context',old.context,'exclusionReason',old.context->'exclusionReason');END IF;
 SELECT * INTO s FROM seasons WHERE schema_version=1 AND lifecycle='active' FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('context',NULL,'exclusionReason','no_active_season');END IF;
 SELECT * INTO ctl FROM season_control WHERE singleton;
 IF NOT ctl.admissions_enabled THEN RETURN jsonb_build_object('context',NULL,'exclusionReason','admissions_disabled');END IF;
 r=season_rules(s.id);
 SELECT * INTO c FROM categories WHERE id=p_topic;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(r->'topics') t WHERE t->>'id'=p_topic::text) THEN RETURN jsonb_build_object('context',NULL,'exclusionReason','topic_ineligible');END IF;
 IF s.admissions_paused THEN RETURN jsonb_build_object('context',NULL,'exclusionReason','admissions_paused');END IF;
 -- Readiness is local to this match. Other topics can be edited independently.
 -- Explicit exclusion preserves ordinary ranked gameplay when season content is unavailable.
 IF NOT season_topics_ready(jsonb_set(r,'{topics}',(SELECT jsonb_agg(t) FROM jsonb_array_elements(r->'topics') t WHERE t->>'id'=p_topic::text))) THEN
  RETURN jsonb_build_object('context',NULL,'exclusionReason','content_unready');
 END IF;
 IF NOT c.is_active OR c.rating_policy_version<>(SELECT (t->>'revision')::integer FROM jsonb_array_elements(r->'topics') t WHERE t->>'id'=p_topic::text)
  OR season_topic_policy(c.id)->>'mode'<>r->>'scope' THEN RAISE EXCEPTION 'SEASON_DEPENDENCY_CHANGED';END IF;
 IF p_category IS NOT NULL AND p_category<>c.category_key OR p_policy IS NOT NULL AND (p_policy->>'category'<>c.category_key OR p_policy->>'categoryPolicyVersion'<>season_topic_policy(c.id)->>'version' OR p_policy->>'mode'<>r->>'scope') THEN RAISE EXCEPTION 'SEASON_FROZEN_POLICY_CONFLICT';END IF;
 IF p_duration IS NULL OR p_duration<60000 OR p_duration>(r->>'maxMatchDurationMs')::bigint THEN RETURN jsonb_build_object('context',NULL,'exclusionReason','match_duration_unsupported');END IF;
 IF NOT season_account_eligible(lo) OR NOT season_account_eligible(hi) THEN RETURN jsonb_build_object('context',NULL,'exclusionReason','account_ineligible');END IF;
 -- Create and lock in one stable order; all scoring/correction paths use this order too.
 FOREACH u IN ARRAY ARRAY[lo,hi] LOOP
  SELECT seed_rating INTO rating_seed FROM season_seed_snapshots WHERE season_id=s.id AND user_id=u;
  IF NOT FOUND THEN rating_seed=(r#>>'{seed,base}')::integer;END IF;
  INSERT INTO season_entries(season_id,user_id,seed_rating,rating) VALUES(s.id,u,rating_seed,rating_seed) ON CONFLICT DO NOTHING;
  PERFORM user_id FROM season_entries WHERE season_id=s.id AND user_id=u FOR UPDATE;
 END LOOP;
 IF EXISTS(SELECT 1 FROM season_entries WHERE season_id=s.id AND user_id=ANY(p_users) AND eligibility<>'eligible') THEN RETURN jsonb_build_object('context',NULL,'exclusionReason','integrity_hold');END IF;
 -- Retry after waiting for the same participants must read the committed admission.
 SELECT * INTO old FROM season_match_admissions WHERE match_id=p_match;
 IF FOUND THEN IF old.facts_hash<>facts_hash THEN RAISE EXCEPTION 'SEASON_ADMISSION_CONFLICT';END IF;RETURN jsonb_build_object('context',old.context,'exclusionReason',old.context->'exclusionReason');END IF;
 at_time=clock_timestamp();
 IF at_time<s.actual_starts_at OR at_time>=s.end_date THEN RETURN jsonb_build_object('context',NULL,'exclusionReason','outside_season');END IF;
 day=(at_time AT TIME ZONE 'UTC')::date;
 INSERT INTO season_pair_days(season_id,user_low,user_high,utc_day) VALUES(s.id,lo,hi,day) ON CONFLICT DO NOTHING;
 SELECT * INTO pair FROM season_pair_days WHERE season_id=s.id AND user_low=lo AND user_high=hi AND utc_day=day FOR UPDATE;
 is_rated=pair.reserved<(r->>'pairDailyCap')::integer;
 reason=CASE WHEN is_rated THEN NULL ELSE 'pair_daily_cap' END;
 UPDATE season_pair_days SET next_ordinal=next_ordinal+1,reserved=reserved+CASE WHEN is_rated THEN 1 ELSE 0 END WHERE season_id=s.id AND user_low=lo AND user_high=hi AND utc_day=day;
 admission=gen_random_uuid();seq=nextval('season_admission_ordinal');
 context=jsonb_build_object('schemaVersion',1,'seasonId',s.id,'admissionId',admission,'rulesRevision',s.rules_revision,
 'rulesHash',(SELECT rules_hash FROM season_rule_revisions WHERE season_id=s.id AND revision=s.rules_revision),'scope',r->>'scope','topicId',p_topic,
 'admittedAtMs',season_ms(at_time),'completionDeadlineMs',season_ms(at_time+p_duration*interval '1 millisecond'),'rated',is_rated,'exclusionReason',reason);
 INSERT INTO season_match_admissions(id,season_id,match_id,user_low,user_high,topic_id,ordinal,facts_hash,context,pair_day,pair_ordinal,rated,admitted_at,completion_deadline)
 VALUES(admission,s.id,p_match,lo,hi,p_topic,seq,facts_hash,context,day,pair.next_ordinal+1,is_rated,at_time,at_time+p_duration*interval '1 millisecond');
 RETURN jsonb_build_object('context',context,'exclusionReason',reason);
END $$;

CREATE OR REPLACE FUNCTION accept_season_match_completion(p_match text,p_input jsonb,p_facts jsonb) RETURNS void LANGUAGE plpgsql AS $$
DECLARE a season_match_admissions%ROWTYPE;s seasons%ROWTYPE;source season_result_sources%ROWTYPE;h text;completed timestamptz;existing jsonb;preplay_cancel boolean=false;
BEGIN
 IF p_facts IS NOT NULL THEN
  SELECT * INTO a FROM season_match_admissions WHERE match_id=p_match;
  IF NOT FOUND OR p_facts->>'admissionId' IS DISTINCT FROM a.id::text OR p_facts->>'seasonId' IS DISTINCT FROM a.season_id::text THEN RAISE EXCEPTION 'SEASON_CONTEXT_CONFLICT';END IF;
  SELECT * INTO s FROM seasons WHERE id=a.season_id FOR SHARE;
  IF s.lifecycle IN('finalized','archived') AND s.cancellation_reason IS NULL THEN RAISE EXCEPTION 'SEASON_SEALED_REQUIRES_CORRECTION';END IF;
  SELECT * INTO a FROM season_match_admissions WHERE id=a.id FOR UPDATE;
  IF jsonb_typeof(p_facts->'players')<>'array' OR jsonb_array_length(p_facts->'players')<>2
   OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p_facts->'players') p WHERE p->>'userId'=a.user_low::text)
   OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p_facts->'players') p WHERE p->>'userId'=a.user_high::text)
   OR p_facts->>'rulesHash' IS DISTINCT FROM a.context->>'rulesHash' THEN RAISE EXCEPTION 'SEASON_FACTS_CONFLICT';END IF;
  preplay_cancel=a.started_at IS NULL AND p_facts->>'reason' IN('cancelled','no_show','insufficient_questions','media_unavailable','configuration_unavailable','server_fault','terminated','ranked_reset','tournament_cancelled');
  h=season_hash(p_facts);completed=to_timestamp((p_facts->>'completedAtMs')::bigint/1000.0);
  SELECT * INTO source FROM season_result_sources WHERE admission_id=a.id;
  IF FOUND THEN IF source.facts_hash<>h THEN RAISE EXCEPTION 'SEASON_SOURCE_CONFLICT';END IF;
  ELSE
   IF a.status IN('cancelled','excluded','applied') THEN RAISE EXCEPTION 'SEASON_ADMISSION_TERMINAL';END IF;
   INSERT INTO season_result_sources(season_id,admission_id,match_id,facts,facts_hash,completed_at,status)
    VALUES(a.season_id,a.id,p_match,p_facts,h,completed,
    CASE WHEN preplay_cancel OR s.cancellation_reason IS NOT NULL THEN 'ineligible' WHEN completed>a.completion_deadline OR completed<a.admitted_at OR a.started_at IS NULL
     OR EXISTS(SELECT 1 FROM season_cases WHERE season_id=a.season_id AND match_id=p_match AND state='open') THEN 'review' ELSE 'pending' END);
   IF preplay_cancel THEN UPDATE season_cases SET state='excluded',resolved_at=clock_timestamp(),decision_reason='Authoritative pre-play cancellation: '||(p_facts->>'reason') WHERE season_id=a.season_id AND match_id=p_match AND state='open' AND reason='deadline_without_evidence';END IF;
   IF preplay_cancel AND a.rated THEN UPDATE season_pair_days SET reserved=reserved-1 WHERE season_id=a.season_id AND user_low=a.user_low AND user_high=a.user_high AND utc_day=a.pair_day;END IF;
   UPDATE season_match_admissions SET status=CASE WHEN preplay_cancel OR s.cancellation_reason IS NOT NULL THEN 'excluded' WHEN completed>a.completion_deadline OR completed<a.admitted_at OR a.started_at IS NULL
    OR EXISTS(SELECT 1 FROM season_cases WHERE season_id=a.season_id AND match_id=p_match AND state='open') THEN 'review' ELSE 'captured' END,terminal_reason=CASE WHEN preplay_cancel OR s.cancellation_reason IS NOT NULL THEN p_facts->>'reason' ELSE NULL END WHERE id=a.id;
   IF NOT preplay_cancel AND s.cancellation_reason IS NULL AND (completed>a.completion_deadline OR a.started_at IS NULL) THEN INSERT INTO season_cases(season_id,match_id,reason,evidence)
     VALUES(a.season_id,p_match,'completion_requires_review',jsonb_build_array(h));END IF;
  END IF;
 ELSE
  -- A pre-feature accepted absence stays absent; new admitted matches may not drop their context.
  IF EXISTS(SELECT 1 FROM season_match_admissions WHERE match_id=p_match) THEN RAISE EXCEPTION 'SEASON_CONTEXT_REQUIRED';END IF;
 END IF;
 INSERT INTO accepted_match_results(match_id,input,retry_at) VALUES(p_match,p_input,now()+interval '30 seconds') ON CONFLICT DO NOTHING;
 SELECT input INTO existing FROM accepted_match_results WHERE match_id=p_match;
 IF season_hash(existing)<>season_hash(p_input) THEN RAISE EXCEPTION 'ACCEPTED_COMPLETION_CONFLICT';END IF;
END $$;

CREATE OR REPLACE FUNCTION season_apply_source(p_source uuid,p_projection integer DEFAULT 1,p_rebuild boolean DEFAULT false) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE src season_result_sources%ROWTYPE;a season_match_admissions%ROWTYPE;s seasons%ROWTYPE;r jsonb;entry season_entries%ROWTYPE;
 u uuid;other uuid;p jsonb;delta integer;after_rating integer;credit boolean;rated boolean;is_natural boolean;player jsonb;new_peak integer;
BEGIN
 SELECT * INTO src FROM season_result_sources WHERE id=p_source;
 IF NOT FOUND THEN RETURN false;END IF;
 SELECT * INTO s FROM seasons WHERE id=src.season_id FOR SHARE;
 IF s.lifecycle IN('finalized','archived') AND NOT p_rebuild THEN RAISE EXCEPTION 'SEASON_SEALED';END IF;
 SELECT * INTO a FROM season_match_admissions WHERE id=src.admission_id;
 PERFORM user_id FROM season_entries WHERE season_id=s.id AND user_id IN(a.user_low,a.user_high) ORDER BY user_id FOR UPDATE;
 SELECT * INTO src FROM season_result_sources WHERE id=p_source FOR UPDATE;
 IF src.status='applied' AND NOT p_rebuild THEN RETURN true;END IF;
 IF src.status IN('review','ineligible') OR s.cancellation_reason IS NOT NULL THEN RETURN false;END IF;
 IF EXISTS(SELECT 1 FROM season_cases WHERE season_id=s.id AND match_id=a.match_id AND state='open') THEN RETURN false;END IF;
 IF NOT p_rebuild AND NOT (SELECT application_enabled FROM season_control WHERE singleton) THEN RETURN false;END IF;
 IF EXISTS(SELECT 1 FROM season_match_admissions earlier WHERE earlier.season_id=s.id AND earlier.ordinal<a.ordinal
  AND (earlier.user_low IN(a.user_low,a.user_high) OR earlier.user_high IN(a.user_low,a.user_high))
  AND earlier.status NOT IN('applied','excluded','cancelled')) THEN RETURN false;END IF;
 IF EXISTS(SELECT 1 FROM season_entries WHERE season_id=s.id AND user_id IN(a.user_low,a.user_high) AND eligibility='review') THEN RETURN false;END IF;
 IF NOT season_verify_ordinary_receipts(src.id) THEN RETURN false;END IF;
 SELECT rules INTO r FROM season_rule_revisions WHERE season_id=s.id AND revision=(a.context->>'rulesRevision')::integer;
 is_natural=src.facts->>'reason' IN('completed','tiebreak_required') AND coalesce((src.facts->>'naturalCompletion')::boolean,false);
 rated=a.rated AND src.facts->>'reason' IN('completed','tiebreak_required','forfeit','surrender') AND coalesce((src.facts->>'ratingSuppressed')::boolean,false)=false;
 credit=rated AND is_natural AND (src.facts->>'playedQuestions')::integer>=(r#>>'{qualification,minimumQuestions}')::integer
  AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(src.facts->'players') pp WHERE (pp->>'validAnswers')::bigint*10000 < (src.facts->>'playedQuestions')::bigint*(r#>>'{qualification,answerCompletionBps}')::integer);
 FOREACH u IN ARRAY ARRAY[a.user_low,a.user_high] LOOP
  other=CASE WHEN u=a.user_low THEN a.user_high ELSE a.user_low END;
  SELECT * INTO entry FROM season_entries WHERE season_id=s.id AND user_id=u;
  delta=CASE WHEN NOT rated OR src.facts->>'winnerId' IS NULL THEN 0 WHEN src.facts->>'winnerId'=u::text THEN (r#>>'{scoring,magnitude}')::integer ELSE -(r#>>'{scoring,magnitude}')::integer END;
  after_rating=greatest((r#>>'{seed,floor}')::integer,least((r#>>'{seed,ceiling}')::integer,entry.rating+delta));
  new_peak=CASE WHEN rated THEN greatest(coalesce(entry.earned_peak_rating,after_rating),after_rating) ELSE entry.earned_peak_rating END;
  IF credit THEN
   INSERT INTO season_opponents(season_id,user_id,opponent_id,encounters,first_at,last_at) VALUES(s.id,u,other,1,src.completed_at,src.completed_at)
   ON CONFLICT(season_id,user_id,opponent_id) DO UPDATE SET encounters=season_opponents.encounters+1,last_at=greatest(season_opponents.last_at,excluded.last_at);
  END IF;
  INSERT INTO season_rating_ledger(season_id,source_id,user_id,projection_revision,before_rating,after_rating,delta,rated,qualified_credit,earned_peak_rating,rules_revision)
   VALUES(s.id,src.id,u,p_projection,entry.rating,after_rating,after_rating-entry.rating,rated,credit,new_peak,(a.context->>'rulesRevision')::integer);
  UPDATE season_entries SET rating=after_rating,earned_peak_rating=new_peak,games_played=games_played+1,
   rated_games=rated_games+CASE WHEN rated THEN 1 ELSE 0 END,qualifying_games=qualifying_games+CASE WHEN credit THEN 1 ELSE 0 END,
   distinct_opponents=(SELECT count(*) FROM season_opponents WHERE season_id=s.id AND user_id=u),revision=revision+1,updated_at=clock_timestamp()
   WHERE season_id=s.id AND user_id=u;
  UPDATE season_entries SET qualified_at=coalesce(qualified_at,src.completed_at) WHERE season_id=s.id AND user_id=u
   AND qualifying_games>=(r#>>'{qualification,games}')::integer AND distinct_opponents>=(r#>>'{qualification,opponents}')::integer;
 END LOOP;
 UPDATE season_result_sources SET status='applied',ordinary_receipt_verified=true,applied_at=clock_timestamp(),last_error=NULL WHERE id=src.id;
 UPDATE season_match_admissions SET status='applied' WHERE id=a.id;
 -- Evidence revision is the append-only ledger watermark; do not upgrade the shared seal lock.
 PERFORM 1;
 RETURN true;
END $$;

-- Caller owns the season lock. Only the last resolved match hold can reopen work.
CREATE FUNCTION season_release_match_hold(p_season uuid,p_match text,p_case uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 IF p_match IS NULL OR EXISTS(SELECT 1 FROM season_cases WHERE season_id=p_season AND match_id=p_match AND state='open' AND id<>p_case) THEN RETURN;END IF;
 UPDATE season_result_sources SET status='pending',attempts=0,retry_at=clock_timestamp(),last_error=NULL
 WHERE season_id=p_season AND match_id=p_match AND status='review';
 -- Applied, excluded and cancelled admissions retain their terminal disposition.
 UPDATE season_match_admissions a SET status='captured',terminal_reason=NULL
 WHERE season_id=p_season AND match_id=p_match AND status='review'
  AND EXISTS(SELECT 1 FROM season_result_sources WHERE admission_id=a.id AND status='pending');
 -- A cleared pre-capture hold can resume only within the original play deadline.
 UPDATE season_match_admissions a SET status=CASE WHEN started_at IS NULL THEN 'reserved' ELSE 'started' END,terminal_reason=NULL
 WHERE season_id=p_season AND match_id=p_match AND status='review' AND completion_deadline>clock_timestamp()
  AND NOT EXISTS(SELECT 1 FROM season_result_sources WHERE admission_id=a.id);
END $$;

CREATE OR REPLACE FUNCTION season_review_case(p_actor uuid,p_operation uuid,p_season uuid,p_expected bigint,p_case uuid,p_decision text,p_reason text,p_hash text) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE s seasons%ROWTYPE;c season_cases%ROWTYPE;prior jsonb;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended(p_operation::text,410));prior=season_mutation_receipt(p_actor,p_operation,p_hash);IF prior IS NOT NULL THEN RETURN p_season;END IF;
 SELECT * INTO s FROM seasons WHERE id=p_season FOR UPDATE;
 IF NOT FOUND OR s.revision<>p_expected THEN RAISE EXCEPTION 'SEASON_REVISION_CONFLICT';END IF;
 SELECT * INTO c FROM season_cases WHERE id=p_case AND season_id=p_season FOR UPDATE;
 IF NOT FOUND OR c.state<>'open' THEN RAISE EXCEPTION 'SEASON_OPEN_CASE_REQUIRED';END IF;
 IF p_decision NOT IN('release','disqualify','exclude') OR length(trim(p_reason))<5 THEN RAISE EXCEPTION 'SEASON_INVALID_REVIEW_DECISION';END IF;
 IF p_decision='release' THEN
  UPDATE season_entries SET eligibility=CASE WHEN EXISTS(SELECT 1 FROM season_cases WHERE season_id=s.id AND user_id=c.user_id AND state='open' AND id<>c.id) THEN 'review' ELSE 'eligible' END,eligibility_reason=NULL,revision=revision+1 WHERE season_id=s.id AND user_id=c.user_id AND eligibility='review';
  PERFORM season_release_match_hold(s.id,c.match_id,c.id);
 ELSIF p_decision='disqualify' THEN
  IF c.user_id IS NULL THEN RAISE EXCEPTION 'SEASON_PLAYER_CASE_REQUIRED';END IF;
  UPDATE season_entries SET eligibility='disqualified',eligibility_reason=p_reason,revision=revision+1 WHERE season_id=s.id AND user_id=c.user_id;
  PERFORM season_release_match_hold(s.id,c.match_id,c.id);
 ELSE
  IF c.match_id IS NULL THEN RAISE EXCEPTION 'SEASON_MATCH_CASE_REQUIRED';END IF;
  UPDATE season_result_sources SET status='ineligible',last_error=p_reason WHERE season_id=s.id AND match_id=c.match_id;
  UPDATE season_match_admissions SET status='excluded',terminal_reason=p_reason WHERE season_id=s.id AND match_id=c.match_id;
 END IF;
 UPDATE season_cases SET state=CASE p_decision WHEN 'release' THEN 'released' WHEN 'disqualify' THEN 'disqualified' ELSE 'excluded' END,resolved_at=clock_timestamp(),decision_reason=p_reason,actor_id=p_actor WHERE id=c.id;
 UPDATE seasons SET revision=revision+1,evidence_revision=evidence_revision+1 WHERE id=s.id;
 -- A sealed result remains immutable until the separately approved correction.
 IF s.lifecycle NOT IN('finalized','archived') AND NOT EXISTS(SELECT 1 FROM season_cases WHERE season_id=s.id AND state='open') AND EXISTS(SELECT 1 FROM season_rating_ledger l JOIN season_result_sources x ON x.id=l.source_id WHERE x.season_id=s.id AND x.status='ineligible') THEN PERFORM season_rebuild(s.id);END IF;
 INSERT INTO season_mutations(operation_id,actor_id,season_id,request_hash,action,result) VALUES(p_operation,p_actor,s.id,p_hash,'review',jsonb_build_object('seasonId',s.id,'response',season_admin_detail(s.id)));
 INSERT INTO season_audit(season_id,operation_id,actor_id,action,reason,before_data,after_data) VALUES(s.id,p_operation,p_actor,'review',p_reason,to_jsonb(c),jsonb_build_object('decision',p_decision));
 RETURN s.id;
END $$;

CREATE OR REPLACE FUNCTION season_operation(p_actor uuid,p_operation uuid,p_season uuid,p_expected bigint,p_action text,p_body jsonb,p_hash text) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE s seasons%ROWTYPE;r jsonb;prior jsonb;v jsonb;next_r integer;pr season_previews%ROWTYPE;e uuid;reason text=p_body->>'reason';
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended(p_operation::text,410));prior=season_mutation_receipt(p_actor,p_operation,p_hash);IF prior IS NOT NULL THEN RETURN p_season;END IF;
 IF p_action='reschedule' THEN PERFORM singleton FROM ranked_reset_control WHERE singleton FOR UPDATE;PERFORM id FROM season_competition_slot WHERE id='main' FOR UPDATE;END IF;
 SELECT * INTO s FROM seasons WHERE id=p_season AND schema_version=1 FOR UPDATE;
 IF NOT FOUND OR s.revision<>p_expected THEN RAISE EXCEPTION 'SEASON_REVISION_CONFLICT';END IF;
 IF length(trim(reason))<5 THEN RAISE EXCEPTION 'SEASON_REASON_REQUIRED';END IF;
 IF p_action='pause' THEN
  IF s.lifecycle<>'active' THEN RAISE EXCEPTION 'SEASON_ACTIVE_REQUIRED';END IF;UPDATE seasons SET admissions_paused=true,pause_reason=reason,revision=revision+1 WHERE id=s.id;
 ELSIF p_action='resume' THEN
  IF s.lifecycle<>'active' THEN RAISE EXCEPTION 'SEASON_ACTIVE_REQUIRED';END IF;
  IF season_hash(season_dependency_manifest(season_rules(s.id)))<>(SELECT dependency_hash FROM season_rule_revisions WHERE season_id=s.id AND revision=s.rules_revision) THEN RAISE EXCEPTION 'SEASON_DEPENDENCIES_CHANGED';END IF;
  UPDATE seasons SET admissions_paused=false,pause_reason=NULL,revision=revision+1 WHERE id=s.id;
 ELSIF p_action='cancel' THEN
  IF s.lifecycle NOT IN('draft','scheduled','active','settling') THEN RAISE EXCEPTION 'SEASON_CANNOT_CANCEL';END IF;
  UPDATE seasons SET lifecycle='cancelled',admissions_paused=true,cancellation_reason=reason,delivery_state='complete',revision=revision+1 WHERE id=s.id;
  UPDATE season_reward_entitlements SET state='revoked' WHERE season_id=s.id;
  UPDATE season_result_sources SET status='ineligible',last_error='season_cancelled: '||reason WHERE season_id=s.id AND status IN('pending','review');
  UPDATE season_match_admissions a SET status='excluded',terminal_reason='season_cancelled: '||reason WHERE season_id=s.id AND status IN('captured','review') AND EXISTS(SELECT 1 FROM season_result_sources WHERE admission_id=a.id);
 ELSIF p_action='archive' THEN
  IF s.lifecycle NOT IN('finalized','cancelled') THEN RAISE EXCEPTION 'SEASON_FINAL_REQUIRED';END IF;UPDATE seasons SET lifecycle='archived',revision=revision+1 WHERE id=s.id;
 ELSIF p_action='finalize' THEN PERFORM season_finalize(s.id);
 ELSIF p_action='retry_awards' THEN
  e=(p_body->>'entitlementId')::uuid;
  IF e IS NULL OR NOT EXISTS(SELECT 1 FROM season_reward_entitlements WHERE id=e AND season_id=s.id) THEN RAISE EXCEPTION 'SEASON_ENTITLEMENT_REQUIRED';END IF;
  UPDATE season_reward_entitlements SET state='pending',attempts=0,retry_at=clock_timestamp(),last_error=NULL WHERE id=e AND state='review';
  PERFORM season_grant_entitlement(e);UPDATE seasons SET revision=revision+1 WHERE id=s.id;
 ELSIF p_action='reconcile' THEN
  INSERT INTO season_jobs(season_id,kind) VALUES(s.id,'apply') ON CONFLICT(season_id,kind) DO NOTHING;
  UPDATE season_jobs SET state='pending',next_attempt_at=now(),consecutive_failures=0,error=NULL WHERE season_id=s.id AND (lease_expires_at IS NULL OR lease_expires_at<clock_timestamp());
  UPDATE seasons SET revision=revision+1 WHERE id=s.id;
 ELSIF p_action IN('reschedule','presentation') THEN
  IF p_action='reschedule' AND(s.lifecycle<>'scheduled' OR EXISTS(SELECT 1 FROM season_match_admissions WHERE season_id=s.id)) THEN RAISE EXCEPTION 'SEASON_ZERO_ADMISSION_SCHEDULE_REQUIRED';END IF;
  IF p_action='presentation' AND s.lifecycle='draft' THEN RAISE EXCEPTION 'SEASON_USE_DRAFT_SAVE';END IF;
  r=season_rules(s.id);
  IF p_action='reschedule' THEN r=r||jsonb_build_object('startsAtMs',p_body->'startsAtMs','endsAtMs',p_body->'endsAtMs');v=season_validation(r,s.id);IF NOT (v->>'valid')::boolean THEN RAISE EXCEPTION 'SEASON_RESCHEDULE_BLOCKED: %',v;END IF;
  ELSE
   IF p_body ? 'name' THEN r=jsonb_set(r,'{name}',p_body->'name');END IF;
   IF p_body ? 'description' THEN r=jsonb_set(r,'{description}',p_body->'description');END IF;
  END IF;
  next_r=s.rules_revision+1;
  INSERT INTO season_rule_revisions(season_id,revision,rules,rules_hash,dependency_manifest,dependency_hash,published_at,published_by)
   VALUES(s.id,next_r,r,season_hash(r),season_dependency_manifest(r),season_hash(season_dependency_manifest(r)),clock_timestamp(),p_actor);
  UPDATE seasons SET rules_revision=next_r,presentation_revision=presentation_revision+1,revision=revision+1,name=r#>>'{name,en}',
   start_date=to_timestamp((r->>'startsAtMs')::bigint/1000.0),end_date=to_timestamp((r->>'endsAtMs')::bigint/1000.0),settles_by=to_timestamp(((r->>'endsAtMs')::bigint+(r->>'maxMatchDurationMs')::bigint)/1000.0) WHERE id=s.id;
  IF p_action='reschedule' THEN
   INSERT INTO season_jobs(season_id,kind,next_attempt_at) VALUES(s.id,'lifecycle',to_timestamp((r->>'startsAtMs')::bigint/1000.0))
   ON CONFLICT(season_id,kind) DO UPDATE SET state='pending',next_attempt_at=excluded.next_attempt_at,
    generation=season_jobs.generation+1,lease_owner=NULL,lease_expires_at=NULL,consecutive_failures=0,error=NULL,updated_at=clock_timestamp();
  END IF;
 ELSIF p_action='correct_outcome' THEN
  SELECT * INTO pr FROM season_previews WHERE id=(p_body->>'correctionPreviewId')::uuid AND season_id=s.id AND revision=s.revision AND expires_at>clock_timestamp() AND document->>'kind'='correction';
  IF NOT FOUND THEN RAISE EXCEPTION 'SEASON_CORRECTION_PREVIEW_REQUIRED';END IF;
  IF pr.dependency_hash<>season_hash(jsonb_build_object('evidence',s.evidence_revision,'revision',s.revision)) THEN RAISE EXCEPTION 'SEASON_CORRECTION_PREVIEW_STALE';END IF;
  PERFORM season_rebuild(s.id);PERFORM season_finalize(s.id,reason);
 ELSE RAISE EXCEPTION 'SEASON_UNSUPPORTED_OPERATION';END IF;
 INSERT INTO season_mutations(operation_id,actor_id,season_id,request_hash,action,result) VALUES(p_operation,p_actor,s.id,p_hash,p_action,jsonb_build_object('seasonId',s.id,'response',season_admin_detail(s.id)));
 INSERT INTO season_audit(season_id,operation_id,actor_id,action,reason,before_data,after_data) VALUES(s.id,p_operation,p_actor,p_action,reason,to_jsonb(s),season_summary(s.id));
 RETURN s.id;
END $$;

CREATE OR REPLACE FUNCTION season_run_job(p_job uuid,p_owner text,p_generation integer,p_limit integer DEFAULT 20) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE j season_jobs%ROWTYPE;src record;e record;n integer=0;blocked integer=0;result jsonb;done boolean=false;
BEGIN
 SELECT * INTO j FROM season_jobs WHERE id=p_job;
 IF j.kind='lifecycle' THEN
  PERFORM singleton FROM ranked_reset_control WHERE singleton FOR UPDATE;
  PERFORM id FROM season_competition_slot WHERE id='main' FOR UPDATE;
  PERFORM id FROM seasons WHERE id=j.season_id FOR UPDATE;
 ELSE PERFORM id FROM seasons WHERE id=j.season_id FOR SHARE;END IF;
 SELECT * INTO j FROM season_jobs WHERE id=p_job FOR UPDATE;
 IF NOT FOUND OR j.lease_owner<>p_owner OR j.generation<>p_generation OR j.lease_expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'SEASON_STALE_LEASE';END IF;
 p_limit=least(50,greatest(1,p_limit));
 IF j.kind='lifecycle' THEN
  IF EXISTS(SELECT 1 FROM seasons WHERE id=j.season_id AND lifecycle='scheduled') THEN result=season_activate(j.season_id);
   done=coalesce((result->>'active')::boolean,false);
  ELSE
   UPDATE seasons SET lifecycle='settling',revision=revision+1 WHERE id=j.season_id AND lifecycle='active' AND end_date<=clock_timestamp();
   done=NOT EXISTS(SELECT 1 FROM seasons WHERE id=j.season_id AND lifecycle IN('scheduled','active'));
  END IF;
 ELSIF j.kind='apply' THEN
  FOR src IN SELECT x.id FROM season_result_sources x JOIN season_match_admissions a ON a.id=x.admission_id
   WHERE x.season_id=j.season_id AND x.status='pending' AND x.retry_at<=clock_timestamp()
    AND NOT EXISTS(SELECT 1 FROM season_match_admissions earlier WHERE earlier.season_id=a.season_id AND earlier.ordinal<a.ordinal
      AND(earlier.user_low IN(a.user_low,a.user_high) OR earlier.user_high IN(a.user_low,a.user_high)) AND earlier.status NOT IN('applied','excluded','cancelled'))
    AND NOT EXISTS(SELECT 1 FROM season_cases held WHERE held.season_id=a.season_id AND held.match_id=a.match_id AND held.state='open')
    AND NOT EXISTS(SELECT 1 FROM season_entries held WHERE held.season_id=a.season_id AND held.user_id IN(a.user_low,a.user_high) AND held.eligibility='review')
    ORDER BY a.ordinal LIMIT p_limit LOOP
   BEGIN
    IF season_apply_source(src.id) THEN n=n+1;ELSE
     UPDATE season_result_sources SET retry_at=clock_timestamp()+interval '5 seconds' WHERE id=src.id AND status='pending';
     blocked=blocked+1;END IF;
   EXCEPTION WHEN OTHERS THEN
    UPDATE season_result_sources SET attempts=attempts+1,last_error=left(SQLERRM,500),retry_at=clock_timestamp()+season_retry_delay(attempts+1),status=CASE WHEN attempts>=7 THEN 'review' ELSE status END WHERE id=src.id;
    UPDATE season_match_admissions a SET status='review' FROM season_result_sources x WHERE x.id=src.id AND x.admission_id=a.id AND x.status='review';
    INSERT INTO season_cases(season_id,match_id,reason,evidence) SELECT season_id,match_id,'application_retry_exhausted',jsonb_build_array(id) FROM season_result_sources x WHERE x.id=src.id AND x.status='review' AND NOT EXISTS(SELECT 1 FROM season_cases WHERE season_id=x.season_id AND match_id=x.match_id AND state='open');blocked=blocked+1;
   END;
  END LOOP;
  done=NOT EXISTS(SELECT 1 FROM season_result_sources WHERE season_id=j.season_id AND status='pending');
 ELSIF j.kind='awards' THEN
  FOR e IN SELECT id FROM season_reward_entitlements WHERE season_id=j.season_id AND state='pending' AND retry_at<=clock_timestamp() ORDER BY id LIMIT p_limit FOR UPDATE SKIP LOCKED LOOP
   BEGIN
    result=season_grant_entitlement(e.id);IF coalesce((result->>'granted')::boolean,false) THEN n=n+1;ELSE blocked=blocked+1;END IF;
   EXCEPTION WHEN OTHERS THEN UPDATE season_reward_entitlements SET attempts=attempts+1,last_error=left(SQLERRM,500),retry_at=clock_timestamp()+season_retry_delay(attempts+1),state=CASE WHEN attempts>=7 THEN 'review' ELSE state END WHERE id=e.id;blocked=blocked+1;END;
  END LOOP;
  done=NOT EXISTS(SELECT 1 FROM season_reward_entitlements WHERE season_id=j.season_id AND state='pending');
  -- Delivery state is derived from entitlement receipts; avoid upgrading the shared seal lock.
 END IF;
 -- Every effect above commits in the same transaction as its guarded checkpoint.
 UPDATE season_jobs SET state=CASE WHEN done THEN 'complete' ELSE 'pending' END,checkpoint=checkpoint+n,
  lease_owner=NULL,lease_expires_at=NULL,next_attempt_at=clock_timestamp()+interval '5 seconds',updated_at=clock_timestamp(),consecutive_failures=0,error=NULL WHERE id=j.id AND generation=p_generation AND lease_owner=p_owner;
 RETURN jsonb_build_object('processed',n,'blocked',blocked,'complete',done,'result',result);
END $$;

CREATE OR REPLACE FUNCTION season_maintenance(p_owner text,p_limit integer DEFAULT 20) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE s record;j jsonb;r jsonb;n integer=0;
BEGIN
 UPDATE season_control SET worker_heartbeat_at=clock_timestamp() WHERE singleton;
 UPDATE seasons SET lifecycle='settling',revision=revision+1 WHERE schema_version=1 AND lifecycle='active' AND end_date<=clock_timestamp();
 INSERT INTO season_jobs(season_id,kind,next_attempt_at)
 SELECT id,'lifecycle',start_date FROM seasons WHERE schema_version=1 AND lifecycle='scheduled'
 ON CONFLICT(season_id,kind) DO UPDATE SET state=CASE WHEN season_jobs.state='complete' THEN 'pending' ELSE season_jobs.state END;
 INSERT INTO season_jobs(season_id,kind) SELECT DISTINCT season_id,'apply' FROM season_result_sources WHERE status='pending'
 ON CONFLICT(season_id,kind) DO UPDATE SET state=CASE WHEN season_jobs.state='complete' THEN 'pending' ELSE season_jobs.state END;
 INSERT INTO season_jobs(season_id,kind) SELECT DISTINCT season_id,'awards' FROM season_reward_entitlements WHERE state='pending'
 ON CONFLICT(season_id,kind) DO UPDATE SET state=CASE WHEN season_jobs.state='complete' THEN 'pending' ELSE season_jobs.state END;
 -- Expiry creates a review blocker, never an invented forfeit or deletion.
 WITH expired AS(SELECT id FROM season_match_admissions WHERE status IN('reserved','started') AND completion_deadline<clock_timestamp() ORDER BY completion_deadline LIMIT 50 FOR UPDATE SKIP LOCKED),
 held AS(UPDATE season_match_admissions a SET status='review',terminal_reason='deadline_without_evidence' FROM expired e WHERE a.id=e.id RETURNING a.*)
 INSERT INTO season_cases(season_id,match_id,reason,evidence) SELECT season_id,match_id,'deadline_without_evidence',jsonb_build_array(id) FROM held;
 j=season_claim_job(p_owner);
 IF j IS NOT NULL THEN
  BEGIN r=season_run_job((j->>'id')::uuid,p_owner,(j->>'generation')::integer,p_limit);n=coalesce((r->>'processed')::integer,0);
  EXCEPTION WHEN OTHERS THEN
   UPDATE season_jobs SET state=CASE WHEN consecutive_failures>=7 THEN 'review' ELSE 'retry' END,
    consecutive_failures=consecutive_failures+1,error=left(SQLERRM,500),lease_owner=NULL,lease_expires_at=NULL,
    next_attempt_at=clock_timestamp()+season_retry_delay(consecutive_failures+1),updated_at=clock_timestamp()
   WHERE id=(j->>'id')::uuid AND generation=(j->>'generation')::integer AND lease_owner=p_owner;
  END;
 END IF;
 FOR s IN SELECT id FROM seasons WHERE schema_version=1 AND lifecycle='settling'
  AND NOT EXISTS(SELECT 1 FROM season_match_admissions WHERE season_id=seasons.id AND status NOT IN('applied','excluded','cancelled'))
  AND NOT EXISTS(SELECT 1 FROM season_cases WHERE season_id=seasons.id AND state='open') LIMIT 1 LOOP
  BEGIN PERFORM season_finalize(s.id);EXCEPTION WHEN OTHERS THEN UPDATE season_jobs SET error=left(SQLERRM,500),updated_at=clock_timestamp() WHERE season_id=s.id AND kind='lifecycle';END;
 END LOOP;
 DELETE FROM season_board_snapshots WHERE id IN(SELECT id FROM season_board_snapshots WHERE expires_at<clock_timestamp() ORDER BY expires_at LIMIT 20);
 DELETE FROM season_previews WHERE id IN(SELECT id FROM season_previews WHERE expires_at<clock_timestamp()-interval '1 day' ORDER BY expires_at LIMIT 20);
 RETURN jsonb_build_object('processed',n,'job',r,'serverNowMs',season_ms(clock_timestamp()));
END $$;

CREATE OR REPLACE FUNCTION season_board(p_season uuid,p_user uuid,p_snapshot uuid DEFAULT NULL,p_offset integer DEFAULT 0,p_limit integer DEFAULT 30,p_nearby boolean DEFAULT false) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE s seasons%ROWTYPE;b season_board_snapshots%ROWTYPE;offset_row integer=p_offset;rows jsonb;own jsonb;total integer;final boolean=false;max_pos integer;final_id uuid;
BEGIN
 SELECT * INTO s FROM seasons WHERE id=p_season AND schema_version=1;
 IF NOT FOUND OR s.lifecycle='draft' THEN RAISE EXCEPTION 'SEASON_NOT_FOUND';END IF;
 p_limit=least(100,greatest(1,p_limit));
 -- Archiving a cancellation never creates a final competitive outcome.
 IF s.lifecycle IN('finalized','archived') AND s.outcome_revision>0 AND s.cancellation_reason IS NULL THEN
  final=true;SELECT snapshot_id INTO final_id FROM season_finalizations WHERE season_id=s.id AND revision=s.outcome_revision;
  IF p_snapshot IS NOT NULL AND p_snapshot<>final_id THEN RETURN jsonb_build_object('schemaVersion',1,'seasonId',s.id,'snapshotId',final_id,'refreshRequired',true,'rows','[]'::jsonb,'ownStanding',NULL,'total',0,'evidenceRevision',s.outcome_revision,'createdAtMs',0,'expiresAtMs',NULL,'serverNowMs',season_ms(clock_timestamp()),'nextCursor',NULL,'final',true);END IF;
  SELECT count(*) INTO total FROM season_outcomes WHERE season_id=s.id AND revision=s.outcome_revision AND qualified AND eligibility='eligible';
  IF p_nearby THEN SELECT greatest(0,position-p_limit/2-1) INTO offset_row FROM(SELECT user_id,row_number() OVER(ORDER BY place,user_id)::integer position FROM season_outcomes WHERE season_id=s.id AND revision=s.outcome_revision AND qualified AND eligibility='eligible') q WHERE user_id=p_user;offset_row=coalesce(offset_row,0);END IF;
  SELECT coalesce(jsonb_agg(data ORDER BY position),'[]') INTO rows FROM(
   SELECT row_number() OVER(ORDER BY o.place,o.user_id)::integer position,jsonb_build_object('userId',o.user_id,'displayName','Player','avatarUrl','','place',o.place,'rating',o.rating,'earnedPeakRating',o.earned_peak_rating,'gamesPlayed',o.games_played,'ratedGames',o.rated_games,'qualifyingGames',o.qualifying_games,'distinctOpponents',o.distinct_opponents,'eligibility',o.eligibility,'qualified',o.qualified,'revision',s.outcome_revision) data
   FROM season_outcomes o WHERE o.season_id=s.id AND o.revision=s.outcome_revision AND o.qualified AND o.eligibility='eligible') q WHERE position>offset_row AND position<=offset_row+p_limit;
  SELECT jsonb_build_object('userId',o.user_id,'displayName','Player','avatarUrl','','place',o.place,'rating',o.rating,'earnedPeakRating',o.earned_peak_rating,'gamesPlayed',o.games_played,'ratedGames',o.rated_games,'qualifyingGames',o.qualifying_games,'distinctOpponents',o.distinct_opponents,'eligibility',o.eligibility,'qualified',o.qualified,'revision',s.outcome_revision) INTO own FROM season_outcomes o WHERE o.season_id=s.id AND o.revision=s.outcome_revision AND user_id=p_user;
  RETURN jsonb_build_object('schemaVersion',1,'seasonId',s.id,'snapshotId',final_id,'evidenceRevision',s.outcome_revision,'createdAtMs',(SELECT season_ms(published_at) FROM season_finalizations WHERE season_id=s.id AND revision=s.outcome_revision),'expiresAtMs',NULL,'serverNowMs',season_ms(clock_timestamp()),'total',total,'rows',rows,'ownStanding',own,'nextCursor',CASE WHEN offset_row+p_limit<total THEN final_id::text||':'||(offset_row+p_limit) ELSE NULL END,'refreshRequired',false,'final',true);
 END IF;
 IF p_snapshot IS NULL THEN
  PERFORM pg_advisory_xact_lock(hashtextextended(p_season::text,911));
  SELECT * INTO b FROM season_board_snapshots WHERE season_id=s.id AND created_at>clock_timestamp()-interval '15 seconds' ORDER BY created_at DESC LIMIT 1;
  IF NOT FOUND THEN
   -- Header and all rows observe the same compact projection snapshot.
   WITH ranked AS MATERIALIZED(SELECT e.*,rank() OVER(ORDER BY rating DESC)::integer shared_place,row_number() OVER(ORDER BY rating DESC,user_id)::integer position
    FROM season_entries e WHERE season_id=s.id AND eligibility='eligible' AND qualified_at IS NOT NULL),
   header AS(INSERT INTO season_board_snapshots(season_id,evidence_revision,eligible_population) VALUES(s.id,(SELECT coalesce(max(id),0) FROM season_rating_ledger WHERE season_id=s.id),(SELECT count(*) FROM ranked)) RETURNING *)
   INSERT INTO season_board_rows(snapshot_id,user_id,position,place,row_data)
   SELECT h.id,e.user_id,e.position,e.shared_place,season_entry_json((SELECT x FROM season_entries x WHERE x.season_id=s.id AND x.user_id=e.user_id),e.shared_place) FROM ranked e CROSS JOIN header h;
   SELECT * INTO b FROM season_board_snapshots WHERE season_id=s.id ORDER BY created_at DESC LIMIT 1;
  END IF;
 ELSE SELECT * INTO b FROM season_board_snapshots WHERE id=p_snapshot AND season_id=s.id;END IF;
 IF b.id IS NULL OR b.expires_at<=clock_timestamp() THEN RETURN jsonb_build_object('schemaVersion',1,'seasonId',s.id,'snapshotId',p_snapshot,'evidenceRevision',s.evidence_revision,'createdAtMs',0,'expiresAtMs',0,'serverNowMs',season_ms(clock_timestamp()),'total',0,'rows','[]'::jsonb,'ownStanding',NULL,'nextCursor',NULL,'refreshRequired',true,'final',false);END IF;
 IF p_nearby THEN SELECT greatest(0,position-p_limit/2-1) INTO offset_row FROM season_board_rows WHERE snapshot_id=b.id AND user_id=p_user;offset_row=coalesce(offset_row,0);END IF;
 SELECT coalesce(jsonb_agg(row_data ORDER BY position),'[]') INTO rows FROM season_board_rows WHERE snapshot_id=b.id AND position>offset_row AND position<=offset_row+p_limit;
 SELECT row_data INTO own FROM season_board_rows WHERE snapshot_id=b.id AND user_id=p_user;
 RETURN jsonb_build_object('schemaVersion',1,'seasonId',s.id,'snapshotId',b.id,'evidenceRevision',b.evidence_revision,'createdAtMs',season_ms(b.created_at),'expiresAtMs',season_ms(b.expires_at),'serverNowMs',season_ms(clock_timestamp()),'total',b.eligible_population,'rows',rows,'ownStanding',own,'nextCursor',CASE WHEN offset_row+p_limit<b.eligible_population THEN b.id::text||':'||(offset_row+p_limit) ELSE NULL END,'refreshRequired',false,'final',false);
END $$;

CREATE OR REPLACE FUNCTION season_finalize(p_season uuid,p_correction text DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE s seasons%ROWTYPE;r jsonb;rev integer;field integer;evidence_count integer;h text;watermark bigint;
BEGIN
 SELECT * INTO s FROM seasons WHERE id=p_season AND schema_version=1 FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'SEASON_NOT_FOUND';END IF;
 IF s.cancellation_reason IS NOT NULL OR s.lifecycle='cancelled' THEN RAISE EXCEPTION 'SEASON_CANCELLED';END IF;
 IF s.lifecycle IN('finalized','archived') AND p_correction IS NULL THEN RETURN jsonb_build_object('finalized',true,'revision',s.outcome_revision,'alreadyFinalized',true);END IF;
 IF p_correction IS NULL AND (clock_timestamp()<s.end_date OR s.lifecycle NOT IN('active','settling')) THEN RAISE EXCEPTION 'SEASON_NOT_READY_TO_FINALIZE';END IF;
 IF p_correction IS NOT NULL AND s.lifecycle NOT IN('finalized','archived') THEN RAISE EXCEPTION 'SEASON_CORRECTION_REQUIRES_FINAL';END IF;
 IF EXISTS(SELECT 1 FROM season_match_admissions WHERE season_id=s.id AND status NOT IN('applied','excluded','cancelled'))
  OR EXISTS(SELECT 1 FROM season_result_sources WHERE season_id=s.id AND status IN('pending','review'))
  OR EXISTS(SELECT 1 FROM season_entries WHERE season_id=s.id AND eligibility='review')
  OR EXISTS(SELECT 1 FROM season_cases WHERE season_id=s.id AND state='open') THEN RAISE EXCEPTION 'SEASON_UNRESOLVED_EVIDENCE';END IF;
 r=season_rules(s.id);rev=s.outcome_revision+1;
 SELECT count(*) INTO field FROM season_entries WHERE season_id=s.id AND eligibility='eligible' AND qualified_at IS NOT NULL;
 SELECT count(*),coalesce(max(a.ordinal),0),season_hash(coalesce(jsonb_agg(jsonb_build_object('id',a.id,'ordinal',a.ordinal,'status',a.status,'hash',src.facts_hash) ORDER BY a.ordinal),'[]'))
 INTO evidence_count,watermark,h FROM season_match_admissions a LEFT JOIN season_result_sources src ON src.admission_id=a.id WHERE a.season_id=s.id;
 INSERT INTO season_finalizations(season_id,revision,cutoff_at,evidence_watermark,evidence_count,evidence_hash,rules_hash,qualified_field,correction_notice)
 SELECT s.id,rev,s.end_date,watermark,evidence_count,h,rules_hash,field,p_correction FROM season_rule_revisions WHERE season_id=s.id AND revision=s.rules_revision;
 INSERT INTO season_outcomes(season_id,user_id,revision,place,rating,earned_peak_rating,games_played,rated_games,qualifying_games,distinct_opponents,eligibility,qualified)
 SELECT s.id,e.user_id,rev,places.place,e.rating,e.earned_peak_rating,e.games_played,e.rated_games,e.qualifying_games,e.distinct_opponents,e.eligibility,e.qualified_at IS NOT NULL
 FROM season_entries e LEFT JOIN(SELECT user_id,rank() OVER(ORDER BY rating DESC)::integer place FROM season_entries WHERE season_id=s.id AND eligibility='eligible' AND qualified_at IS NOT NULL) places ON places.user_id=e.user_id WHERE e.season_id=s.id;
 -- Durable identity is stable across result corrections and re-entitlement.
 INSERT INTO season_reward_entitlements(season_id,user_id,instance_id,definition,reward_rule,outcome_revision)
 SELECT s.id,c.user_id,c.instance_id,c.definition,c.reward_rule,rev FROM season_reward_candidates(s.id,rev) c
 ON CONFLICT(season_id,user_id,instance_id) DO UPDATE SET outcome_revision=excluded.outcome_revision,reward_rule=excluded.reward_rule,
 state=CASE WHEN season_reward_entitlements.state='revoked' THEN 'pending' ELSE season_reward_entitlements.state END,retry_at=now();
 UPDATE season_reward_entitlements e SET state='revoked',outcome_revision=rev WHERE season_id=s.id AND state<>'revoked'
  AND NOT EXISTS(SELECT 1 FROM season_reward_candidates(s.id,rev) c WHERE c.user_id=e.user_id AND c.instance_id=e.instance_id);
 UPDATE season_cosmetic_grants g SET valid=false,revoked_at=clock_timestamp() FROM season_reward_entitlements e
 WHERE g.entitlement_id=e.id AND e.season_id=s.id AND e.state='revoked' AND g.valid;
 UPDATE seasons SET lifecycle=CASE WHEN lifecycle='archived' THEN 'archived' ELSE 'finalized' END,outcome_revision=rev,
  revision=revision+1,delivery_state=CASE WHEN EXISTS(SELECT 1 FROM season_reward_entitlements WHERE season_id=s.id AND state='pending') THEN 'pending' ELSE 'complete' END WHERE id=s.id;
 INSERT INTO season_jobs(season_id,kind) VALUES(s.id,'awards') ON CONFLICT(season_id,kind) DO NOTHING;
 IF coalesce((r#>>'{notifications,results}')::boolean,false) THEN
  INSERT INTO season_delivery_outbox(season_id,user_id,event_key,document)
  SELECT s.id,user_id,'outcome:'||rev,jsonb_build_object('type','season_result','seasonId',s.id,'revision',rev,'correction',p_correction)
  FROM season_entries WHERE season_id=s.id ON CONFLICT DO NOTHING;
 END IF;
 RETURN jsonb_build_object('finalized',true,'revision',rev,'qualifiedField',field,'evidenceHash',h);
END $$;

CREATE OR REPLACE FUNCTION season_correction_preview(p_season uuid,p_expected bigint,p_reason text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE s seasons%ROWTYPE;new_id uuid=gen_random_uuid();affected integer;added integer;revoked integer;result jsonb;
BEGIN
 SELECT * INTO s FROM seasons WHERE id=p_season FOR UPDATE;
 IF NOT FOUND OR s.revision<>p_expected OR s.lifecycle NOT IN('finalized','archived') OR s.outcome_revision=0 OR s.cancellation_reason IS NOT NULL THEN RAISE EXCEPTION 'SEASON_FINAL_REVISION_REQUIRED';END IF;
 -- Compute through the production replay/finalizer in a rolled-back subtransaction.
 -- The preview commits only its bounded diff and never changes ownership.
 BEGIN
  PERFORM season_rebuild(s.id);PERFORM season_finalize(s.id,p_reason);
  SELECT count(*) INTO affected FROM season_outcomes n FULL JOIN season_outcomes o
   ON o.season_id=n.season_id AND o.user_id=n.user_id AND o.revision=s.outcome_revision
   WHERE n.season_id=s.id AND n.revision=s.outcome_revision+1 AND
    ROW(n.place,n.rating,n.earned_peak_rating,n.qualifying_games,n.eligibility) IS DISTINCT FROM ROW(o.place,o.rating,o.earned_peak_rating,o.qualifying_games,o.eligibility);
  SELECT count(*) INTO added FROM season_reward_entitlements WHERE season_id=s.id AND state='pending';
  SELECT count(*) INTO revoked FROM season_reward_entitlements WHERE season_id=s.id AND state='revoked' AND outcome_revision=s.outcome_revision+1;
  RAISE EXCEPTION USING ERRCODE='ZS001',MESSAGE='rollback_correction_preview';
 EXCEPTION WHEN SQLSTATE 'ZS001' THEN NULL;END;
 result=jsonb_build_object('kind','correction','previewId',new_id,'revision',s.revision,'affectedPlayers',affected,'grantsAdded',added,'grantsRevoked',revoked,'expiresAtMs',season_ms(clock_timestamp()+interval '15 minutes'));
 INSERT INTO season_previews(id,season_id,revision,rules_hash,dependency_hash,document) VALUES(new_id,s.id,s.revision,season_hash(season_rules(s.id)),season_hash(jsonb_build_object('evidence',s.evidence_revision,'revision',s.revision)),result);
 RETURN result-'kind';
END $$;

-- Repair unambiguous projection/queue damage left by the previous review transitions.
-- Accepted facts, ledger entries, sealed outcomes and ownership are never rewritten.
UPDATE season_match_admissions a SET status='applied',terminal_reason=NULL
FROM season_result_sources x WHERE x.admission_id=a.id AND x.status='applied' AND a.status='captured';
UPDATE season_result_sources x SET status='review'
WHERE x.status='pending' AND EXISTS(SELECT 1 FROM season_cases c WHERE c.season_id=x.season_id AND c.match_id=x.match_id AND c.state='open');
UPDATE season_match_admissions a SET status='review'
FROM season_result_sources x WHERE x.admission_id=a.id AND x.status='review' AND a.status='captured';
UPDATE season_jobs j SET next_attempt_at=s.start_date,state=CASE WHEN j.state='complete' THEN 'pending' ELSE j.state END,updated_at=clock_timestamp()
FROM seasons s WHERE j.season_id=s.id AND j.kind='lifecycle' AND s.schema_version=1 AND s.lifecycle='scheduled'
 AND j.error IS NULL AND (j.lease_expires_at IS NULL OR j.lease_expires_at<clock_timestamp());

