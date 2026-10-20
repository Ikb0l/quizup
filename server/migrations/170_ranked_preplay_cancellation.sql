-- Preserve season accounting and published policy. An ordinary ranked game
-- cancelled before its first published question releases its reservation even
-- when season_start_admission committed before a lost acknowledgement.
-- The immutable accepted result and terminal season source commit together.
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
