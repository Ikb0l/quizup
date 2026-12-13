-- Ordinary result acceptance and seasonal credit are separate decisions.
-- Serialize with review/finalization using the parent season lock, then reload
-- the admission so a concurrent exclusion cannot be overwritten.
CREATE OR REPLACE FUNCTION accept_season_match_completion(p_match text,p_input jsonb,p_facts jsonb)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
 a season_match_admissions%ROWTYPE;
 s seasons%ROWTYPE;
 source season_result_sources%ROWTYPE;
 h text;
 completed_ms bigint;
 existing jsonb;
 preplay_cancel boolean;
 excluded boolean;
 review_reason text;
 held boolean;
BEGIN
 IF p_facts IS NOT NULL THEN
  SELECT * INTO a FROM season_match_admissions WHERE match_id=p_match;
  IF NOT FOUND OR p_facts->>'admissionId' IS DISTINCT FROM a.id::text
    OR p_facts->>'seasonId' IS DISTINCT FROM a.season_id::text THEN
   RAISE EXCEPTION 'SEASON_CONTEXT_CONFLICT';
  END IF;
  SELECT * INTO s FROM seasons WHERE id=a.season_id FOR SHARE;
  SELECT * INTO a FROM season_match_admissions WHERE id=a.id FOR UPDATE;
  IF jsonb_typeof(p_facts->'players') IS DISTINCT FROM 'array' OR jsonb_array_length(p_facts->'players')<>2
   OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p_facts->'players') p WHERE p->>'userId'=a.user_low::text)
   OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p_facts->'players') p WHERE p->>'userId'=a.user_high::text)
   OR p_facts->>'rulesHash' IS DISTINCT FROM a.context->>'rulesHash' THEN
   RAISE EXCEPTION 'SEASON_FACTS_CONFLICT';
  END IF;
  h=season_hash(p_facts);
  completed_ms=(p_facts->>'completedAtMs')::bigint;
  SELECT * INTO source FROM season_result_sources WHERE admission_id=a.id;
  IF FOUND THEN
   IF source.facts_hash<>h THEN RAISE EXCEPTION 'SEASON_SOURCE_CONFLICT'; END IF;
  ELSIF s.outcome_revision>0 THEN
   -- A reviewed exclusion can outlive the season. Preserve its published
   -- evidence hash and accept only the ordinary result after the seal.
   IF a.status<>'excluded' THEN RAISE EXCEPTION 'SEASON_SEALED_REQUIRES_CORRECTION'; END IF;
  ELSE
   IF a.status IN('cancelled','applied') THEN RAISE EXCEPTION 'SEASON_ADMISSION_TERMINAL'; END IF;
   -- Only the trusted runtime acceptance snapshot can identify this cancellation.
   -- A committed start whose acknowledgement was lost may precede publication
   -- of question one. Retain started_at as immutable evidence, but release its
   -- unused reservation when both authoritative snapshots say zero play.
   preplay_cancel=(a.started_at IS NULL AND p_facts->>'reason' IN('cancelled','no_show','insufficient_questions','media_unavailable','configuration_unavailable','server_fault','terminated','ranked_reset','tournament_cancelled'))
    OR coalesce((p_facts->>'reason'='cancelled' AND p_facts->>'playedQuestions'='0'
     AND p_input#>>'{state,questionsAsked}'='0'
     AND jsonb_typeof(p_input#>'{state,rankedAdmissionError}')='object'
     AND jsonb_typeof(p_input#>'{state,rankedAdmissionError,retryable}')='boolean'
     AND coalesce(p_input#>>'{state,isTournament}','false')<>'true'
     AND coalesce(p_input#>>'{state,practiceMode}','false')<>'true'
     AND coalesce(p_input#>>'{state,botMatch}','false')<>'true'
     AND coalesce(p_input#>>'{state,isChallenge}','false')<>'true'
     AND coalesce(p_input#>>'{state,isRematch}','false')<>'true'),false);
   excluded=a.status='excluded' OR s.cancellation_reason IS NOT NULL OR preplay_cancel;
   -- Compare the same integral millisecond bounds exposed to the runtime.
   IF NOT excluded THEN
    IF completed_ms<season_ms(a.admitted_at) THEN review_reason='completion_before_admission';
    ELSIF completed_ms>season_ms(a.completion_deadline) OR a.started_at IS NULL THEN
     review_reason='completion_requires_review';
    END IF;
   END IF;
   held=EXISTS(SELECT 1 FROM season_cases WHERE season_id=a.season_id AND match_id=p_match AND state='open');
   INSERT INTO season_result_sources(season_id,admission_id,match_id,facts,facts_hash,completed_at,status)
   VALUES(a.season_id,a.id,p_match,p_facts,h,to_timestamp(completed_ms/1000.0),
    CASE WHEN excluded THEN 'ineligible' WHEN held OR review_reason IS NOT NULL THEN 'review' ELSE 'pending' END);
   IF preplay_cancel THEN
    UPDATE season_cases SET state='excluded',resolved_at=clock_timestamp(),
     decision_reason='Authoritative pre-play cancellation: '||(p_facts->>'reason')
    WHERE season_id=a.season_id AND match_id=p_match AND state='open' AND reason='deadline_without_evidence' AND actor_id IS NULL;
    IF a.rated THEN
     UPDATE season_pair_days SET reserved=reserved-1
     WHERE season_id=a.season_id AND user_low=a.user_low AND user_high=a.user_high AND utc_day=a.pair_day;
    END IF;
   END IF;
   UPDATE season_match_admissions SET
    status=CASE WHEN excluded THEN 'excluded' WHEN held OR review_reason IS NOT NULL THEN 'review' ELSE 'captured' END,
    terminal_reason=CASE WHEN a.status='excluded' THEN a.terminal_reason WHEN excluded THEN p_facts->>'reason' END
   WHERE id=a.id;
   IF review_reason IS NOT NULL AND NOT held THEN
    INSERT INTO season_cases(season_id,match_id,reason,evidence)
    VALUES(a.season_id,p_match,review_reason,jsonb_build_array(h));
   END IF;
  END IF;
 ELSIF EXISTS(SELECT 1 FROM season_match_admissions WHERE match_id=p_match) THEN
  RAISE EXCEPTION 'SEASON_CONTEXT_REQUIRED';
 END IF;
 INSERT INTO accepted_match_results(match_id,input,retry_at)
 VALUES(p_match,p_input,now()+interval '30 seconds') ON CONFLICT DO NOTHING;
 SELECT input INTO existing FROM accepted_match_results WHERE match_id=p_match;
 IF season_hash(existing)<>season_hash(p_input) THEN RAISE EXCEPTION 'ACCEPTED_COMPLETION_CONFLICT'; END IF;
END $$;

-- The caller holds the parent season lock. A delayed arrival either commits
-- before the decision or sees the intact case after a rejected release.
CREATE OR REPLACE FUNCTION season_release_match_hold(p_season uuid,p_match text,p_case uuid)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE admission season_match_admissions%ROWTYPE;
BEGIN
 IF p_match IS NULL OR EXISTS(SELECT 1 FROM season_cases WHERE season_id=p_season
    AND match_id=p_match AND state='open' AND id<>p_case) THEN RETURN; END IF;
 SELECT * INTO admission FROM season_match_admissions WHERE season_id=p_season AND match_id=p_match FOR UPDATE;
 IF NOT FOUND OR admission.status<>'review' THEN RETURN; END IF;
 UPDATE season_result_sources SET status='pending',attempts=0,retry_at=clock_timestamp(),last_error=NULL
 WHERE admission_id=admission.id AND status='review';
 IF EXISTS(SELECT 1 FROM season_result_sources WHERE admission_id=admission.id AND status='pending') THEN
  UPDATE season_match_admissions SET status='captured',terminal_reason=NULL WHERE id=admission.id;
 ELSIF NOT EXISTS(SELECT 1 FROM season_result_sources WHERE admission_id=admission.id) THEN
  IF admission.completion_deadline<=clock_timestamp() THEN
   RAISE EXCEPTION 'SEASON_EXPIRED_ADMISSION_WITHOUT_EVIDENCE: Wait for the result or exclude this match from season credit.';
  END IF;
  UPDATE season_match_admissions SET status=CASE WHEN started_at IS NULL THEN 'reserved' ELSE 'started' END,
   terminal_reason=NULL WHERE id=admission.id;
 END IF;
END $$;

-- Keep the public visibility guard installed by migration 178. A case may
-- hold a player and a match simultaneously, each with other independent holds.
CREATE OR REPLACE FUNCTION season_review_case_before_removal(p_actor uuid,p_operation uuid,p_season uuid,
 p_expected bigint,p_case uuid,p_decision text,p_reason text,p_hash text)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE s seasons%ROWTYPE; c season_cases%ROWTYPE; prior jsonb; remaining_reason text;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended(p_operation::text,410));
 prior=season_mutation_receipt(p_actor,p_operation,p_hash);
 IF prior IS NOT NULL THEN RETURN p_season; END IF;
 SELECT * INTO s FROM seasons WHERE id=p_season FOR UPDATE;
 IF NOT FOUND OR s.revision<>p_expected THEN RAISE EXCEPTION 'SEASON_REVISION_CONFLICT'; END IF;
 SELECT * INTO c FROM season_cases WHERE id=p_case AND season_id=p_season FOR UPDATE;
 IF NOT FOUND OR c.state<>'open' THEN RAISE EXCEPTION 'SEASON_OPEN_CASE_REQUIRED'; END IF;
 IF p_decision NOT IN('release','disqualify','exclude') OR length(trim(p_reason))<5 THEN
  RAISE EXCEPTION 'SEASON_INVALID_REVIEW_DECISION';
 END IF;
 IF p_decision='disqualify' THEN
  IF c.user_id IS NULL THEN RAISE EXCEPTION 'SEASON_PLAYER_CASE_REQUIRED'; END IF;
  UPDATE season_entries SET eligibility='disqualified',eligibility_reason=p_reason,revision=revision+1
  WHERE season_id=s.id AND user_id=c.user_id;
 ELSIF c.user_id IS NOT NULL THEN
  SELECT reason INTO remaining_reason FROM season_cases WHERE season_id=s.id AND user_id=c.user_id
   AND state='open' AND id<>c.id ORDER BY created_at,id LIMIT 1;
  UPDATE season_entries SET eligibility=CASE WHEN remaining_reason IS NULL THEN 'eligible' ELSE 'review' END,
   eligibility_reason=remaining_reason,revision=revision+1
  WHERE season_id=s.id AND user_id=c.user_id AND eligibility='review';
 END IF;
 IF p_decision='exclude' THEN
  IF c.match_id IS NULL THEN RAISE EXCEPTION 'SEASON_MATCH_CASE_REQUIRED'; END IF;
  UPDATE season_result_sources SET status='ineligible',last_error=p_reason WHERE season_id=s.id AND match_id=c.match_id;
  UPDATE season_match_admissions SET status='excluded',terminal_reason=p_reason WHERE season_id=s.id AND match_id=c.match_id;
 ELSE
  PERFORM season_release_match_hold(s.id,c.match_id,c.id);
 END IF;
 UPDATE season_cases SET state=CASE p_decision WHEN 'release' THEN 'released' WHEN 'disqualify' THEN 'disqualified' ELSE 'excluded' END,
  resolved_at=clock_timestamp(),decision_reason=p_reason,actor_id=p_actor WHERE id=c.id;
 UPDATE seasons SET revision=revision+1,evidence_revision=evidence_revision+1 WHERE id=s.id;
 IF s.lifecycle NOT IN('finalized','archived') AND NOT EXISTS(SELECT 1 FROM season_cases WHERE season_id=s.id AND state='open')
   AND EXISTS(SELECT 1 FROM season_rating_ledger l JOIN season_result_sources x ON x.id=l.source_id
    WHERE x.season_id=s.id AND x.status='ineligible') THEN
  PERFORM season_rebuild(s.id);
 END IF;
 INSERT INTO season_mutations(operation_id,actor_id,season_id,request_hash,action,result)
 VALUES(p_operation,p_actor,s.id,p_hash,'review',jsonb_build_object('seasonId',s.id,'response',season_admin_detail(s.id)));
 INSERT INTO season_audit(season_id,operation_id,actor_id,action,reason,before_data,after_data)
 VALUES(s.id,p_operation,p_actor,'review',p_reason,to_jsonb(c),jsonb_build_object('decision',p_decision));
 RETURN s.id;
END $$;

-- Distinguish absent receipts (ordinary accounting may still be retrying)
-- from conflicts. Use the same eight failed attempts as the application job.
CREATE OR REPLACE FUNCTION season_verify_ordinary_receipts(p_source uuid)
RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE
 src season_result_sources%ROWTYPE;
 a season_match_admissions%ROWTYPE;
 p jsonb;
 r jsonb;
 expected text;
 opponent text;
BEGIN
 SELECT * INTO src FROM season_result_sources WHERE id=p_source FOR UPDATE;
 IF NOT FOUND OR src.status IN('review','ineligible') THEN RETURN false; END IF;
 IF src.status='applied' THEN RETURN src.ordinary_receipt_verified; END IF;
 IF coalesce((src.facts->>'ordinaryReceiptRequired')::boolean,true)=false
  AND NOT (src.facts->>'reason'='afk' AND NOT coalesce((src.facts->>'ratingSuppressed')::boolean,false)) THEN
  RETURN true;
 END IF;
 SELECT * INTO a FROM season_match_admissions WHERE id=src.admission_id;
 FOR p IN SELECT value FROM jsonb_array_elements(src.facts->'players') LOOP
  SELECT value INTO r FROM storage WHERE collection='effect_receipts' AND key='ranked:'||src.match_id AND user_id=(p->>'userId')::uuid;
  IF NOT FOUND THEN
   UPDATE season_result_sources SET attempts=attempts+1,last_error='ordinary_receipt_missing',
    status=CASE WHEN attempts>=7 THEN 'review' ELSE 'pending' END
   WHERE id=src.id RETURNING * INTO src;
   IF src.status='review' THEN
    UPDATE season_match_admissions SET status='review' WHERE id=a.id;
    INSERT INTO season_cases(season_id,match_id,reason,evidence)
    VALUES(a.season_id,a.match_id,'ordinary_receipt_missing',jsonb_build_array(src.id,src.facts_hash));
   END IF;
   RETURN false;
  END IF;
  opponent=CASE WHEN p->>'userId'=a.user_low::text THEN a.user_high::text ELSE a.user_low::text END;
  expected=CASE WHEN src.facts->>'winnerId' IS NULL THEN 'draw' WHEN src.facts->>'winnerId'=p->>'userId' THEN 'win' ELSE 'loss' END;
  IF r->>'result' IS DISTINCT FROM expected OR r->>'opponentId' IS DISTINCT FROM opponent
    OR r->>'category' IS DISTINCT FROM src.facts->>'category' OR r->>'updateFailed'='true' THEN
   UPDATE season_result_sources SET status='review',last_error='ordinary_receipt_conflict' WHERE id=src.id;
   UPDATE season_match_admissions SET status='review' WHERE id=a.id;
   INSERT INTO season_cases(season_id,match_id,reason,evidence)
   SELECT a.season_id,a.match_id,'ordinary_receipt_conflict',jsonb_build_array(src.facts_hash)
   WHERE NOT EXISTS(SELECT 1 FROM season_cases WHERE season_id=a.season_id AND match_id=a.match_id AND state='open');
   RETURN false;
  END IF;
 END LOOP;
 UPDATE season_result_sources SET ordinary_receipt_verified=true WHERE id=src.id;
 RETURN true;
END $$;

-- Resume only a machine-created missing-receipt hold. Requeue verification,
-- never grant credit here. Independent operator holds still block the source.
CREATE FUNCTION season_resume_receipt_checks(p_limit integer) RETURNS void LANGUAGE plpgsql AS $$
DECLARE held record;
BEGIN
 FOR held IN
  SELECT c.id,c.season_id,c.match_id
  FROM season_cases c
  JOIN seasons s ON s.id=c.season_id AND s.lifecycle IN('active','settling') AND s.removed_from_app_at IS NULL
  JOIN season_result_sources x ON x.season_id=c.season_id AND x.match_id=c.match_id
  JOIN season_match_admissions a ON a.id=x.admission_id
  WHERE c.state='open' AND c.actor_id IS NULL AND c.user_id IS NULL AND c.reason='ordinary_receipt_missing'
    AND x.last_error='ordinary_receipt_missing' AND x.status='review' AND a.status='review'
    AND c.evidence=jsonb_build_array(x.id,x.facts_hash)
    AND EXISTS(SELECT 1 FROM storage WHERE collection='effect_receipts' AND key='ranked:'||x.match_id AND user_id=a.user_low)
    AND EXISTS(SELECT 1 FROM storage WHERE collection='effect_receipts' AND key='ranked:'||x.match_id AND user_id=a.user_high)
  ORDER BY c.created_at,c.id LIMIT least(50,greatest(1,p_limit))
  FOR SHARE OF s SKIP LOCKED FOR UPDATE OF c,x,a SKIP LOCKED
 LOOP
  PERFORM season_release_match_hold(held.season_id,held.match_id,held.id);
  UPDATE season_cases SET state='released',resolved_at=clock_timestamp(),
   decision_reason='Both ordinary rating receipts arrived. Resume verification under the admitted rules.'
  WHERE id=held.id;
 END LOOP;
END $$;

ALTER FUNCTION season_maintenance(text,integer) RENAME TO season_maintenance_before_receipt_checks;
CREATE FUNCTION season_maintenance(p_owner text,p_limit integer DEFAULT 20) RETURNS jsonb LANGUAGE plpgsql AS $$
BEGIN
 IF (SELECT application_enabled FROM season_control WHERE singleton FOR UPDATE) THEN
  PERFORM season_resume_receipt_checks(p_limit);
 END IF;
 RETURN season_maintenance_before_receipt_checks(p_owner,p_limit);
END $$;

-- Restore operator visibility for old orphaned holds without changing
-- eligibility, accepted facts, published outcomes or past review decisions.
INSERT INTO season_cases(season_id,match_id,reason,evidence)
SELECT a.season_id,a.match_id,
 CASE WHEN x.id IS NULL THEN 'deadline_without_evidence'
      WHEN season_ms(x.completed_at)<season_ms(a.admitted_at) THEN 'completion_before_admission'
      ELSE 'completion_requires_review' END,
 jsonb_build_array(coalesce(x.facts_hash,a.id::text))
FROM season_match_admissions a JOIN seasons s ON s.id=a.season_id
LEFT JOIN season_result_sources x ON x.admission_id=a.id
WHERE s.lifecycle IN('active','settling') AND s.removed_from_app_at IS NULL
 AND a.status='review' AND (x.status='review' OR (x.id IS NULL AND a.completion_deadline<=clock_timestamp()))
 AND NOT EXISTS(SELECT 1 FROM season_cases c WHERE c.season_id=a.season_id AND c.match_id=a.match_id AND c.state='open');

INSERT INTO season_cases(season_id,user_id,reason,evidence)
SELECT e.season_id,e.user_id,'participant_review_required',jsonb_build_array(e.user_id)
FROM season_entries e JOIN seasons s ON s.id=e.season_id
WHERE s.lifecycle IN('active','settling') AND s.removed_from_app_at IS NULL AND e.eligibility='review'
 AND NOT EXISTS(SELECT 1 FROM season_cases c WHERE c.season_id=e.season_id AND c.user_id=e.user_id AND c.state='open');
