-- Versioned administrative drafts and idempotent request receipts. No player state changes.
CREATE TABLE IF NOT EXISTS progression_release_drafts (
  id uuid PRIMARY KEY,
  name text NOT NULL CHECK(length(name) BETWEEN 1 AND 100),
  revision bigint NOT NULL DEFAULT 1 CHECK(revision > 0),
  catalogue jsonb NOT NULL,
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS progression_admin_requests (
  actor_id uuid NOT NULL,
  request_id text NOT NULL CHECK(length(request_id) BETWEEN 8 AND 100),
  operation text NOT NULL,
  request jsonb NOT NULL,
  result jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(actor_id, request_id)
);
CREATE INDEX IF NOT EXISTS progression_drafts_updated_idx ON progression_release_drafts(updated_at DESC);
CREATE OR REPLACE FUNCTION progression_save_draft(actor uuid, request jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE p_actor ALIAS FOR $1; p_request ALIAS FOR $2; old_row progression_release_drafts%ROWTYPE; previous progression_admin_requests%ROWTYPE;
  saved progression_release_drafts%ROWTYPE; result jsonb; draft_id uuid := (p_request->>'id')::uuid;
BEGIN
  IF p_actor IS NULL OR length(coalesce(p_request->>'requestId','')) NOT BETWEEN 8 AND 100 THEN
    RAISE EXCEPTION 'Invalid administrative request';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_actor::text || ':' || (p_request->>'requestId'), 630));
  SELECT * INTO previous FROM progression_admin_requests WHERE actor_id=p_actor AND request_id=p_request->>'requestId';
  IF FOUND THEN
    IF previous.operation <> 'draft_save' OR previous.request <> p_request THEN RAISE EXCEPTION 'Request ID conflict'; END IF;
    RETURN previous.result;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(draft_id::text, 631));
  SELECT * INTO old_row FROM progression_release_drafts WHERE id=draft_id FOR UPDATE;
  IF coalesce(old_row.revision,0) <> (p_request->>'expectedRevision')::bigint THEN RAISE EXCEPTION 'Draft revision conflict; reload the draft'; END IF;
  INSERT INTO progression_release_drafts(id,name,catalogue,updated_by)
    VALUES(draft_id,p_request->>'name',p_request->'catalogue',p_actor)
    ON CONFLICT(id) DO UPDATE SET name=excluded.name,catalogue=excluded.catalogue,updated_by=p_actor,
      updated_at=now(),revision=progression_release_drafts.revision+1
    RETURNING * INTO saved;
  result := jsonb_build_object('success',true,'id',saved.id,'revision',saved.revision,'updatedAt',saved.updated_at);
  INSERT INTO admin_audit_log(admin_id,action_type,target_type,target_id,old_value,new_value)
    VALUES(p_actor,'progression_draft_save','progression_draft',saved.id::text,to_jsonb(old_row),to_jsonb(saved));
  INSERT INTO progression_admin_requests(actor_id,request_id,operation,request,result)
    VALUES(p_actor,p_request->>'requestId','draft_save',p_request,result);
  RETURN result;
END $$;

CREATE OR REPLACE FUNCTION progression_admin_diagnostics(epoch text, batch_limit integer, after_user uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE AS $$
  WITH accounts AS (
    SELECT a.user_id,a.xp,coalesce((SELECT sum(l.granted) FROM progression_ledger l
      WHERE l.epoch_id=a.epoch_id AND l.user_id=a.user_id AND l.scope='overall'),0) ledger_xp
    FROM progression_accounts a WHERE a.epoch_id=epoch AND (after_user IS NULL OR a.user_id>after_user) ORDER BY a.user_id LIMIT greatest(1,least(batch_limit,100))+1
  ), examined AS (SELECT * FROM accounts ORDER BY user_id LIMIT greatest(1,least(batch_limit,100))) SELECT jsonb_build_object(
    'checkedAccounts',(SELECT count(*) FROM examined),
    'nextCursor',CASE WHEN (SELECT count(*) FROM accounts)>greatest(1,least(batch_limit,100)) THEN (SELECT user_id::text FROM examined ORDER BY user_id DESC LIMIT 1) ELSE NULL END,
    'mismatches',coalesce((SELECT jsonb_agg(jsonb_build_object('userId',user_id,'xp',xp,'ledgerXp',ledger_xp)) FROM examined WHERE xp<>ledger_xp),'[]'::jsonb),
    'missingReceipts',(SELECT count(*) FROM progression_sources WHERE epoch_id=epoch AND status IN ('applied','ineligible') AND receipt IS NULL),
    'unsupportedVersions',(SELECT count(*) FROM progression_sources s WHERE s.epoch_id=epoch AND NOT EXISTS(
      SELECT 1 FROM progression_releases r WHERE r.rules_version=s.rules_version AND r.catalogue_version=s.catalogue_version)),
    'runner',(SELECT jsonb_build_object('lastRunAt',last_run_at,'summary',summary) FROM progression_runner_health WHERE singleton=true)
  );
$$;

CREATE OR REPLACE FUNCTION progression_begin_admin_reconcile(actor uuid, request jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE p_actor ALIAS FOR $1; p_request ALIAS FOR $2; prior progression_admin_requests%ROWTYPE; lease uuid := gen_random_uuid();
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(p_actor::text || ':' || (p_request->>'requestId'),630));
  SELECT * INTO prior FROM progression_admin_requests WHERE actor_id=p_actor AND request_id=p_request->>'requestId' FOR UPDATE;
  IF FOUND THEN
    IF prior.operation <> 'reconcile' OR prior.request <> p_request THEN RAISE EXCEPTION 'Request ID conflict'; END IF;
    IF prior.result->>'status'='running' AND prior.created_at < now()-interval '2 minutes' THEN
      UPDATE progression_admin_requests SET created_at=now(),result=jsonb_build_object('success',true,'status','running','leaseId',lease) WHERE actor_id=p_actor AND request_id=p_request->>'requestId';
      RETURN jsonb_build_object('execute',true,'leaseId',lease);
    END IF;
    RETURN jsonb_build_object('execute',false,'result',prior.result);
  END IF;
  INSERT INTO progression_admin_requests(actor_id,request_id,operation,request,result)
    VALUES(p_actor,p_request->>'requestId','reconcile',p_request,jsonb_build_object('success',true,'status','running','leaseId',lease));
  INSERT INTO admin_audit_log(admin_id,action_type,target_type,target_id,metadata)
    VALUES(p_actor,'progression_reconcile_start','progression','queue',p_request);
  RETURN jsonb_build_object('execute',true,'leaseId',lease);
END $$;
CREATE OR REPLACE FUNCTION progression_finish_admin_reconcile(actor uuid, request_id_arg text, lease_arg uuid, outcome jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE p_actor ALIAS FOR $1; saved progression_admin_requests%ROWTYPE;
BEGIN
  SELECT * INTO saved FROM progression_admin_requests WHERE actor_id=p_actor AND request_id=request_id_arg AND operation='reconcile' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Reconciliation request is missing'; END IF;
  IF saved.result->>'leaseId' IS DISTINCT FROM lease_arg::text THEN RETURN saved.result; END IF;
  UPDATE progression_admin_requests SET result=outcome WHERE actor_id=p_actor AND request_id=request_id_arg AND operation='reconcile'
    RETURNING * INTO saved;
  IF NOT FOUND THEN RAISE EXCEPTION 'Reconciliation request is missing'; END IF;
  INSERT INTO admin_audit_log(admin_id,action_type,target_type,target_id,new_value,metadata)
    VALUES(p_actor,'progression_reconcile_finish','progression','queue',outcome,saved.request);
  RETURN outcome;
END $$;
