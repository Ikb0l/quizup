-- Every Home writer advances the same revision, including older banner APIs.
CREATE TABLE home_control_revision (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0)
);
INSERT INTO home_control_revision(singleton) VALUES(true);
ALTER TABLE home_publish_receipts ADD COLUMN published_revision bigint;

CREATE FUNCTION advance_home_control_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE home_control_revision SET revision=revision+1 WHERE singleton;
  RETURN NULL;
END $$;
CREATE TRIGGER home_banners_revision AFTER INSERT OR UPDATE OR DELETE ON home_banners
  FOR EACH STATEMENT EXECUTE FUNCTION advance_home_control_revision();
CREATE TRIGGER home_sections_revision AFTER INSERT OR UPDATE OR DELETE ON home_sections
  FOR EACH STATEMENT EXECUTE FUNCTION advance_home_control_revision();
CREATE TRIGGER home_featured_revision AFTER INSERT OR UPDATE OR DELETE ON featured_items
  FOR EACH STATEMENT EXECUTE FUNCTION advance_home_control_revision();

ALTER FUNCTION publish_home_draft(uuid,text,jsonb) RENAME TO apply_home_draft;
CREATE FUNCTION publish_home_draft(p_actor uuid,p_operation text,p_expected bigint,p_payload jsonb)
RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE previous home_publish_receipts%ROWTYPE; current_revision bigint;
BEGIN
  -- Lock the same tables as all legacy Home writers before reading the version.
  LOCK TABLE home_banners,home_sections,featured_items IN SHARE ROW EXCLUSIVE MODE;
  SELECT * INTO previous FROM home_publish_receipts WHERE actor_id=p_actor AND operation_id=p_operation;
  IF FOUND THEN
    IF previous.payload IS DISTINCT FROM p_payload || jsonb_build_object('expectedRevision',p_expected) THEN
      RAISE EXCEPTION 'HOME_OPERATION_CONFLICT: Publish operation was reused for another draft';
    END IF;
    RETURN previous.published_revision;
  END IF;
  SELECT revision INTO current_revision FROM home_control_revision WHERE singleton;
  IF p_expected IS NULL OR p_expected<>current_revision THEN
    RAISE EXCEPTION 'HOME_REVISION_CONFLICT: Home changed since this draft was loaded. Refresh and review the latest snapshot';
  END IF;
  PERFORM apply_home_draft(p_actor,p_operation,p_payload || jsonb_build_object('expectedRevision',p_expected));
  SELECT revision INTO current_revision FROM home_control_revision WHERE singleton;
  UPDATE home_publish_receipts SET published_revision=current_revision WHERE actor_id=p_actor AND operation_id=p_operation;
  RETURN current_revision;
END $$;

-- A pre-update server/client must fail safely instead of publishing without a version.
CREATE FUNCTION publish_home_draft(p_actor uuid,p_operation text,p_payload jsonb)
RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'HOME_REVISION_REQUIRED: Reload the Home composer before publishing';
END $$;

-- A rejected AI request is also a durable outcome. It cannot race a delayed
-- retry into creating jobs after the editor has been allowed to replace it.
ALTER TABLE ai_generation_requests ADD COLUMN rejection_reason text;
CREATE FUNCTION reject_ai_generation_request(p_actor uuid,p_operation text,p_intent jsonb,p_reason text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE saved ai_generation_requests%ROWTYPE;
BEGIN
  INSERT INTO ai_generation_requests(actor_id,operation_id,payload_hash,payload,rejection_reason)
    VALUES(p_actor,p_operation,md5(p_intent::text),jsonb_build_object('intent',p_intent),p_reason)
    ON CONFLICT DO NOTHING;
  SELECT * INTO saved FROM ai_generation_requests WHERE actor_id=p_actor AND operation_id=p_operation FOR UPDATE;
  IF saved.payload->'intent' IS DISTINCT FROM p_intent THEN RAISE EXCEPTION 'AI_GENERATION_OPERATION_CONFLICT'; END IF;
  RETURN jsonb_build_object('rejected',saved.rejection_reason IS NOT NULL,'reason',saved.rejection_reason);
END $$;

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
  IF v_request.rejection_reason IS NOT NULL THEN
    RAISE EXCEPTION 'AI_GENERATION_REJECTED: %',v_request.rejection_reason;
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
