ALTER TABLE ai_generation_jobs ADD COLUMN IF NOT EXISTS schedule_state text NOT NULL DEFAULT 'active'
  CHECK(schedule_state IN ('active','paused','cancelled'));
ALTER TABLE ai_generation_jobs ADD COLUMN IF NOT EXISTS revision bigint NOT NULL DEFAULT 0;
ALTER TABLE ai_generation_jobs ADD COLUMN IF NOT EXISTS claim_token uuid;
ALTER TABLE ai_generation_jobs ADD COLUMN IF NOT EXISTS lease_expires_at timestamptz;
ALTER TABLE ai_generation_jobs ADD COLUMN IF NOT EXISTS last_attempt_at timestamptz;
ALTER TABLE ai_generation_jobs DROP CONSTRAINT IF EXISTS ai_generation_jobs_status_check;
ALTER TABLE ai_generation_jobs ADD CONSTRAINT ai_generation_jobs_status_check
  CHECK(status IN ('scheduled','pending','running','completed','failed','cancelled','paused','review_required'));
UPDATE ai_generation_jobs SET status='review_required',schedule_state=CASE WHEN trigger_type='scheduled' THEN 'paused' ELSE schedule_state END,
  error_summary='Pre-upgrade running occurrence needs provider/receipt review',next_run_at=NULL,revision=revision+1
  WHERE status='running';
UPDATE ai_generation_jobs SET schedule_state='paused',revision=revision+1 WHERE trigger_type='scheduled' AND status='failed';

CREATE OR REPLACE FUNCTION claim_ai_generation_job(p_job uuid,p_token uuid)
RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
  IF p_token IS NULL THEN RAISE EXCEPTION 'AI claim token required'; END IF;
  UPDATE ai_generation_jobs SET status='running',started_at=now(),last_attempt_at=now(),
    updated_at=now(),error_summary='',claim_token=p_token,lease_expires_at=now()+interval '15 minutes'
  WHERE id=p_job AND schedule_state='active' AND
    (status='pending' OR (status='scheduled' AND next_run_at<=now()));
  RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION renew_ai_generation_claim(p_job uuid,p_token uuid)
RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
  UPDATE ai_generation_jobs SET lease_expires_at=now()+interval '15 minutes'
  WHERE id=p_job AND claim_token=p_token AND status='running' AND lease_expires_at>now();
  RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION reconcile_ai_generation_jobs() RETURNS integer LANGUAGE plpgsql AS $$
DECLARE recovered integer;
BEGIN
  UPDATE ai_generation_jobs SET status='review_required',
    schedule_state=CASE WHEN trigger_type='scheduled' AND schedule_state='active' THEN 'paused' ELSE schedule_state END,
    claim_token=NULL,lease_expires_at=NULL,next_run_at=NULL,revision=revision+1,updated_at=now(),
    error_summary='Worker lease expired; review provider attempts and candidates before resuming'
  WHERE status='running' AND lease_expires_at<now();
  GET DIAGNOSTICS recovered=ROW_COUNT;
  RETURN recovered;
END;
$$;

CREATE TABLE IF NOT EXISTS ai_schedule_control_receipts (
  actor_id uuid NOT NULL,
  operation_id uuid NOT NULL,
  job_id uuid NOT NULL,
  action text NOT NULL,
  expected_revision bigint NOT NULL,
  acknowledge_uncertain boolean NOT NULL,
  result jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(actor_id,operation_id)
);

CREATE OR REPLACE FUNCTION control_ai_schedule(p_actor uuid,p_admin_telegram bigint,p_job uuid,
  p_expected bigint,p_action text,p_operation uuid,p_acknowledge_uncertain boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE previous ai_schedule_control_receipts%ROWTYPE; job ai_generation_jobs%ROWTYPE;
  before_row jsonb; result jsonb; changed boolean := false;
BEGIN
  IF p_actor IS NULL OR p_job IS NULL OR p_operation IS NULL OR p_expected IS NULL OR p_expected < 0
      OR p_action NOT IN ('pause','resume','cancel') THEN RAISE EXCEPTION 'Invalid AI schedule control'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_actor::text || ':' || p_operation::text,0));
  SELECT * INTO previous FROM ai_schedule_control_receipts WHERE actor_id=p_actor AND operation_id=p_operation;
  IF FOUND THEN
    IF previous.job_id<>p_job OR previous.action<>p_action OR previous.expected_revision<>p_expected
        OR previous.acknowledge_uncertain<>p_acknowledge_uncertain THEN
      RAISE EXCEPTION 'AI schedule operation identity conflict';
    END IF;
    RETURN previous.result;
  END IF;
  SELECT * INTO job FROM ai_generation_jobs WHERE id=p_job FOR UPDATE;
  IF NOT FOUND OR job.trigger_type<>'scheduled' THEN RAISE EXCEPTION 'AI schedule not found'; END IF;
  IF job.revision<>p_expected THEN RAISE EXCEPTION 'AI_SCHEDULE_CONFLICT: current revision %',job.revision; END IF;
  before_row:=to_jsonb(job);
  IF p_action='pause' THEN
    IF job.schedule_state='cancelled' THEN RAISE EXCEPTION 'Cancelled schedule cannot be paused'; END IF;
    IF job.schedule_state<>'paused' THEN
      UPDATE ai_generation_jobs SET schedule_state='paused',
        status=CASE WHEN status='scheduled' THEN 'paused' ELSE status END,
        next_run_at=NULL,revision=revision+1,updated_at=now() WHERE id=p_job;
      changed:=true;
    END IF;
  ELSIF p_action='cancel' THEN
    IF job.schedule_state<>'cancelled' THEN
      UPDATE ai_generation_jobs SET schedule_state='cancelled',
        status=CASE WHEN status='running' THEN status ELSE 'cancelled' END,
        next_run_at=NULL,revision=revision+1,updated_at=now() WHERE id=p_job;
      changed:=true;
    END IF;
  ELSE
    IF job.schedule_state='cancelled' THEN RAISE EXCEPTION 'Cancelled schedule cannot resume'; END IF;
    IF job.status='review_required' AND NOT p_acknowledge_uncertain THEN
      RAISE EXCEPTION 'Uncertain occurrence needs explicit review acknowledgement';
    END IF;
    IF job.schedule_state<>'active' THEN
      UPDATE ai_generation_jobs SET schedule_state='active',
        status=CASE WHEN status='running' THEN status ELSE 'scheduled' END,
        next_run_at=CASE WHEN status='running' THEN next_run_at
          ELSE now()+schedule_interval_minutes*interval '1 minute' END,
        revision=revision+1,updated_at=now() WHERE id=p_job;
      changed:=true;
    END IF;
  END IF;
  SELECT * INTO job FROM ai_generation_jobs WHERE id=p_job;
  result:=jsonb_build_object('jobId',p_job,'status',job.status,'scheduleState',job.schedule_state,
    'revision',job.revision,'nextRunAt',job.next_run_at,'changed',changed);
  IF changed THEN
    INSERT INTO admin_audit_log(admin_id,admin_telegram_id,action_type,target_type,target_id,old_value,new_value,metadata)
    VALUES(p_actor,p_admin_telegram,'ai_schedule_' || p_action,'ai_generation_jobs',p_job::text,before_row,to_jsonb(job),
      jsonb_build_object('operationId',p_operation,'expectedRevision',p_expected,'acknowledgeUncertain',p_acknowledge_uncertain));
  END IF;
  INSERT INTO ai_schedule_control_receipts(actor_id,operation_id,job_id,action,expected_revision,acknowledge_uncertain,result)
  VALUES(p_actor,p_operation,p_job,p_action,p_expected,p_acknowledge_uncertain,result);
  RETURN result;
END;
$$;
