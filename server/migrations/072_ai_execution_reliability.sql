-- Append-only provider attempt history; uncertain requests retain their reservation.
CREATE TABLE ai_generation_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id uuid REFERENCES ai_generation_jobs(id) ON DELETE SET NULL,
  profile_id uuid REFERENCES ai_provider_profiles(id) ON DELETE SET NULL,
  category_key text NOT NULL,
  phase text NOT NULL,
  reserved_usd numeric NOT NULL CHECK(reserved_usd >= 0),
  actual_usd numeric CHECK(actual_usd >= 0),
  usage jsonb,
  status text NOT NULL DEFAULT 'reserved' CHECK(status IN ('reserved','recorded','uncertain','legacy')),
  http_code integer,
  error_summary text,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);
CREATE INDEX ai_attempts_budget_window ON ai_generation_attempts(created_at,profile_id,category_key);
-- Preserve the known historical totals; overwritten/omitted historical calls cannot be reconstructed.
INSERT INTO ai_generation_attempts(job_id,profile_id,category_key,phase,reserved_usd,actual_usd,status,created_at,completed_at)
SELECT id,profile_id,category_key,'legacy',0,(stats->>'estimatedUsd')::numeric,'legacy',
  COALESCE(last_run_at,finished_at,created_at),COALESCE(last_run_at,finished_at,created_at)
FROM ai_generation_jobs WHERE stats->>'estimatedUsd' ~ '^[0-9]+(\.[0-9]+)?$';

CREATE OR REPLACE FUNCTION reserve_ai_attempt(p_job uuid,p_profile uuid,p_category text,p_phase text,p_cost numeric,
  p_global_daily numeric,p_global_monthly numeric,p_profile_daily numeric,p_profile_monthly numeric,
  p_category_daily numeric,p_category_monthly numeric) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE attempt_id uuid; d numeric; m numeric; scope integer;
BEGIN
  IF p_cost < 0 OR p_cost IS NULL THEN RAISE EXCEPTION 'Invalid AI cost reservation'; END IF;
  -- One global transaction lock protects overlapping global/profile/category budgets.
  PERFORM pg_advisory_xact_lock(178974,72001);
  FOR scope IN 1..3 LOOP
    SELECT COALESCE(SUM(COALESCE(actual_usd,reserved_usd)) FILTER(WHERE created_at >= now()-interval '1 day'),0),
      COALESCE(SUM(COALESCE(actual_usd,reserved_usd)),0) INTO d,m
    FROM ai_generation_attempts WHERE created_at >= now()-interval '30 days'
      AND (scope=1 OR (scope=2 AND profile_id=p_profile) OR (scope=3 AND category_key=p_category));
    IF (CASE scope WHEN 1 THEN p_global_daily WHEN 2 THEN p_profile_daily ELSE p_category_daily END)>0
      AND d+p_cost>(CASE scope WHEN 1 THEN p_global_daily WHEN 2 THEN p_profile_daily ELSE p_category_daily END)
      THEN RAISE EXCEPTION 'Daily AI budget exceeded'; END IF;
    IF (CASE scope WHEN 1 THEN p_global_monthly WHEN 2 THEN p_profile_monthly ELSE p_category_monthly END)>0
      AND m+p_cost>(CASE scope WHEN 1 THEN p_global_monthly WHEN 2 THEN p_profile_monthly ELSE p_category_monthly END)
      THEN RAISE EXCEPTION 'Monthly AI budget exceeded'; END IF;
  END LOOP;
  INSERT INTO ai_generation_attempts(job_id,profile_id,category_key,phase,reserved_usd)
  VALUES(p_job,p_profile,p_category,p_phase,p_cost) RETURNING id INTO attempt_id;
  RETURN attempt_id;
END;
$$;

-- Locking the candidate makes parallel approval and retried publication idempotent.
CREATE OR REPLACE FUNCTION publish_ai_candidate(p_candidate uuid,p_question jsonb,p_gates jsonb,p_user uuid)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE candidate ai_generated_candidates%ROWTYPE; question_id uuid;
BEGIN
  SELECT * INTO candidate FROM ai_generated_candidates WHERE id=p_candidate FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Candidate not found'; END IF;
  IF candidate.published_question_id IS NOT NULL THEN RETURN candidate.published_question_id; END IF;
  -- Repair a legacy insert that committed before its candidate receipt.
  SELECT id INTO question_id FROM questions WHERE ai_candidate_id=p_candidate ORDER BY created_at,id LIMIT 1;
  IF question_id IS NULL THEN
    IF candidate.status NOT IN ('needs_review','approved','published') THEN RAISE EXCEPTION 'Candidate is not publishable'; END IF;
    IF candidate.question_data IS DISTINCT FROM p_question THEN RAISE EXCEPTION 'Candidate changed during review'; END IF;
    INSERT INTO questions(category,category_id,difficulty,question_text,options,correct_index,explanation,source_reference,
      question_type,created_by,created_via,ai_candidate_id,source_pack_id,citation_data,quality_gate_report)
    VALUES(candidate.category_key,(SELECT id FROM categories WHERE category_key=candidate.category_key),
      p_question->>'difficulty',p_question->>'questionText',p_question->'options',(p_question->>'correctIndex')::integer,
      p_question->>'explanation',COALESCE(p_question->>'sourceReference',''),p_question->>'questionType',p_user,'ai',
      p_candidate,candidate.source_pack_id,jsonb_build_object('citations',p_question->'citations'),p_gates)
    RETURNING id INTO question_id;
  END IF;
  UPDATE ai_generated_candidates SET status='published',published_question_id=question_id,reviewed_by=p_user,
    reviewed_at=now(),updated_at=now(),gate_report=p_gates WHERE id=p_candidate;
  RETURN question_id;
END;
$$;
