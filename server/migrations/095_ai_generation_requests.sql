-- One immutable parent request owns the full batch/schedule plan.
CREATE TABLE IF NOT EXISTS ai_generation_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid NOT NULL,
  operation_id text NOT NULL CHECK(length(operation_id) BETWEEN 1 AND 128),
  payload_hash text NOT NULL,
  payload jsonb NOT NULL,
  job_ids uuid[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(actor_id,operation_id)
);

CREATE OR REPLACE FUNCTION create_ai_generation_plan(p_actor uuid,p_operation text,p_plan jsonb)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE v_request ai_generation_requests%ROWTYPE; v_job jsonb; v_job_id uuid;
  v_ids uuid[] := '{}'; v_hash text; v_replayed boolean := false;
BEGIN
  IF p_actor IS NULL OR p_operation IS NULL OR length(p_operation) NOT BETWEEN 1 AND 128
      OR jsonb_typeof(p_plan) <> 'object' OR jsonb_typeof(p_plan->'intent') <> 'object'
      OR jsonb_typeof(p_plan->'jobs') <> 'array'
      OR jsonb_array_length(p_plan->'jobs') NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Invalid AI generation plan';
  END IF;
  v_hash := md5((p_plan->'intent')::text);
  INSERT INTO ai_generation_requests(actor_id,operation_id,payload_hash,payload)
  VALUES(p_actor,p_operation,v_hash,p_plan) ON CONFLICT DO NOTHING;
  SELECT * INTO v_request FROM ai_generation_requests
  WHERE actor_id=p_actor AND operation_id=p_operation FOR UPDATE;
  IF v_request.payload_hash <> v_hash OR v_request.payload->'intent' <> p_plan->'intent' THEN
    RAISE EXCEPTION 'AI_GENERATION_OPERATION_CONFLICT';
  END IF;
  IF cardinality(v_request.job_ids)>0 THEN
    RETURN jsonb_build_object('jobIds',v_request.job_ids,'replayed',true);
  END IF;
  FOR v_job IN SELECT value FROM jsonb_array_elements(p_plan->'jobs') LOOP
    INSERT INTO ai_generation_jobs(requested_by,trigger_type,status,category_key,source_pack_id,profile_id,
      question_target_count,auto_publish,strict_mode,allowed_question_types,schedule_interval_minutes,next_run_at)
    VALUES(p_actor,v_job->>'triggerType',v_job->>'status',v_job->>'categoryKey',
      NULLIF(v_job->>'sourcePackId','')::uuid,NULLIF(v_job->>'profileId','')::uuid,
      (v_job->>'count')::integer,(v_job->>'autoPublish')::boolean,(v_job->>'strictMode')::boolean,
      v_job->'allowedTypes',(v_job->>'intervalMinutes')::integer,
      CASE WHEN v_job->>'status'='scheduled' THEN now() ELSE NULL END)
    RETURNING id INTO v_job_id;
    v_ids := array_append(v_ids,v_job_id);
  END LOOP;
  UPDATE ai_generation_requests SET job_ids=v_ids WHERE id=v_request.id;
  RETURN jsonb_build_object('jobIds',v_ids,'replayed',v_replayed);
END;
$$;
