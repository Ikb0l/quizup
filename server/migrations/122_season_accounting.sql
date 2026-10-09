CREATE FUNCTION season_admit(p_match text,p_users uuid[],p_topic uuid,p_mode text,p_duration bigint,p_category text DEFAULT NULL,p_policy jsonb DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql AS $$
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
 IF NOT season_topics_ready(r) THEN RAISE EXCEPTION 'SEASON_CONTENT_UNREADY';END IF;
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
CREATE FUNCTION season_start_admission(p_admission uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE a season_match_admissions%ROWTYPE;
BEGIN
 SELECT * INTO a FROM season_match_admissions WHERE id=p_admission FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'SEASON_ADMISSION_NOT_FOUND';END IF;
 IF a.status='started' OR a.started_at IS NOT NULL THEN RETURN;END IF;
 IF a.status<>'reserved' OR clock_timestamp()>=a.completion_deadline THEN RAISE EXCEPTION 'SEASON_ADMISSION_TERMINAL';END IF;
 UPDATE season_match_admissions SET started_at=clock_timestamp(),status='started' WHERE id=a.id;
END $$;
CREATE FUNCTION season_cancel_admission(p_admission uuid,p_reason text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE a season_match_admissions%ROWTYPE;
BEGIN
 SELECT * INTO a FROM season_match_admissions WHERE id=p_admission FOR UPDATE;
 IF NOT FOUND OR a.status IN('applied','excluded','cancelled') THEN RETURN;END IF;
 IF EXISTS(SELECT 1 FROM season_result_sources WHERE admission_id=a.id) THEN RAISE EXCEPTION 'SEASON_SOURCE_ALREADY_CAPTURED';END IF;
 IF a.rated AND a.started_at IS NULL THEN UPDATE season_pair_days SET reserved=reserved-1
 WHERE season_id=a.season_id AND user_low=a.user_low AND user_high=a.user_high AND utc_day=a.pair_day;END IF;
 UPDATE season_match_admissions SET status='cancelled',terminal_reason=left(p_reason,500) WHERE id=a.id;
END $$;
CREATE FUNCTION accept_season_match_completion(p_match text,p_input jsonb,p_facts jsonb) RETURNS void LANGUAGE plpgsql AS $$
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
    CASE WHEN preplay_cancel OR s.cancellation_reason IS NOT NULL THEN 'ineligible' WHEN completed>a.completion_deadline OR completed<a.admitted_at OR a.started_at IS NULL THEN 'review' ELSE 'pending' END);
   IF preplay_cancel THEN UPDATE season_cases SET state='excluded',resolved_at=clock_timestamp(),decision_reason='Authoritative pre-play cancellation: '||(p_facts->>'reason') WHERE season_id=a.season_id AND match_id=p_match AND state='open' AND reason='deadline_without_evidence';END IF;
   IF preplay_cancel AND a.rated THEN UPDATE season_pair_days SET reserved=reserved-1 WHERE season_id=a.season_id AND user_low=a.user_low AND user_high=a.user_high AND utc_day=a.pair_day;END IF;
   UPDATE season_match_admissions SET status=CASE WHEN preplay_cancel OR s.cancellation_reason IS NOT NULL THEN 'excluded' WHEN completed>a.completion_deadline OR a.started_at IS NULL THEN 'review' ELSE 'captured' END,terminal_reason=CASE WHEN preplay_cancel OR s.cancellation_reason IS NOT NULL THEN p_facts->>'reason' ELSE NULL END WHERE id=a.id;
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
CREATE FUNCTION season_verify_ordinary_receipts(p_source uuid) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE src season_result_sources%ROWTYPE;a season_match_admissions%ROWTYPE;p jsonb;r jsonb;opponent text;expected text;n integer=0;
BEGIN
 SELECT * INTO src FROM season_result_sources WHERE id=p_source;
 IF NOT FOUND THEN RETURN false;END IF;
 IF coalesce((src.facts->>'ordinaryReceiptRequired')::boolean,true)=false THEN RETURN true;END IF;
 SELECT * INTO a FROM season_match_admissions WHERE id=src.admission_id;
 FOR p IN SELECT value FROM jsonb_array_elements(src.facts->'players') LOOP
  SELECT value INTO r FROM storage WHERE collection='effect_receipts' AND key='ranked:'||src.match_id AND user_id=(p->>'userId')::uuid;
  IF NOT FOUND THEN RETURN false;END IF;
  opponent=CASE WHEN p->>'userId'=a.user_low::text THEN a.user_high::text ELSE a.user_low::text END;
  expected=CASE WHEN src.facts->>'winnerId' IS NULL THEN 'draw' WHEN src.facts->>'winnerId'=p->>'userId' THEN 'win' ELSE 'loss' END;
  IF r->>'result' IS DISTINCT FROM expected OR r->>'opponentId' IS DISTINCT FROM opponent OR r->>'category' IS DISTINCT FROM src.facts->>'category' OR r->>'updateFailed'='true' THEN
   UPDATE season_result_sources SET status='review',last_error='ordinary_receipt_conflict' WHERE id=src.id;
   UPDATE season_match_admissions SET status='review' WHERE id=a.id;
   INSERT INTO season_cases(season_id,match_id,reason,evidence) SELECT a.season_id,a.match_id,'ordinary_receipt_conflict',jsonb_build_array(src.facts_hash)
    WHERE NOT EXISTS(SELECT 1 FROM season_cases WHERE season_id=a.season_id AND match_id=a.match_id AND state='open');
   RETURN false;
  END IF;
 END LOOP;
 UPDATE season_result_sources SET ordinary_receipt_verified=true WHERE id=src.id;
 RETURN true;
END $$;
CREATE FUNCTION season_apply_source(p_source uuid,p_projection integer DEFAULT 1,p_rebuild boolean DEFAULT false) RETURNS boolean LANGUAGE plpgsql AS $$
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
