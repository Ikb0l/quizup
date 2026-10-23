-- Keep removal side effects inside the reviewed competition. Existing receipts
-- and accounting evidence remain unchanged; migrations177–179 stay immutable.
CREATE OR REPLACE FUNCTION competition_remove(p_actor uuid,p_preview uuid,p_name text,p_reason text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE preview competition_removal_previews%ROWTYPE; prior competition_removal_receipts%ROWTYPE;
 impact jsonb; snapshot jsonb; response jsonb; r record; col text; lock_deadline timestamptz=clock_timestamp()+interval '5 seconds'; remaining_ms integer;
BEGIN
 IF p_actor IS NULL OR length(btrim(p_reason)) NOT BETWEEN 5 AND 1000 THEN RAISE EXCEPTION 'A reason of 5–1000 characters is required'; END IF;
 PERFORM set_config('lock_timeout','2000ms',true);
 PERFORM pg_advisory_xact_lock(hashtextextended(p_preview::text,178));
 SELECT * INTO prior FROM competition_removal_receipts WHERE preview_id=p_preview;
 IF FOUND THEN
  IF prior.actor_id<>p_actor OR prior.entity_name IS DISTINCT FROM p_name OR prior.reason<>btrim(p_reason) THEN RAISE EXCEPTION 'Removal request changed';END IF;
  RETURN prior.response;
 END IF;
 SELECT * INTO preview FROM competition_removal_previews WHERE id=p_preview AND actor_id=p_actor FOR UPDATE;
 IF NOT FOUND OR preview.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'Removal preview expired. Review the current impact again.';END IF;
 -- A rare administrative deletion takes brief write locks on related tables.
 -- Existing child updates as well as new FK inserts must be fenced; locking
 -- only the parent would not protect an already present reward or match row.
 col=CASE WHEN preview.kind='tournament' THEN 'tournament_id' ELSE 'season_id' END;
 FOR r IN SELECT DISTINCT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  LEFT JOIN pg_attribute a ON a.attrelid=c.oid AND a.attname=col AND NOT a.attisdropped
  WHERE n.nspname='public' AND c.relkind='r' AND (a.atttypid='uuid'::regtype OR c.relname=CASE WHEN preview.kind='tournament' THEN 'tournaments' ELSE 'seasons' END
   OR preview.kind='season' AND c.relname='season_series' OR EXISTS(SELECT 1 FROM pg_constraint fk WHERE fk.conrelid=c.oid AND fk.contype='f' AND fk.confrelid=CASE WHEN preview.kind='tournament' THEN 'tournaments'::regclass ELSE 'seasons'::regclass END) OR c.relname IN('accepted_match_results','progression_sources') OR preview.kind='tournament' AND c.relname='storage') ORDER BY c.relname LOOP
  remaining_ms=floor(extract(epoch FROM(lock_deadline-clock_timestamp()))*1000)::integer;
  IF remaining_ms<=0 THEN RAISE EXCEPTION 'Removal is busy. Retry after current game updates finish.';END IF;
  PERFORM set_config('lock_timeout',least(remaining_ms,2000)::text||'ms',true);
  EXECUTE format('LOCK TABLE public.%I IN SHARE ROW EXCLUSIVE MODE',r.relname);
 END LOOP;
 IF preview.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'Removal preview expired. Review the current impact again.';END IF;
 impact=competition_removal_impact(preview.kind,preview.entity_id);
 IF impact->>'fingerprint'<>preview.fingerprint THEN RAISE EXCEPTION 'Competition changed. Review the current removal impact again.'; END IF;
 IF NOT(impact->>'allowed')::boolean THEN RAISE EXCEPTION 'Removal blocked: %',impact->'blockers';END IF;
 IF p_name IS DISTINCT FROM impact->>'name' THEN RAISE EXCEPTION 'Type the exact competition name to confirm';END IF;
 snapshot=competition_removal_snapshot(preview.kind,preview.entity_id);
 response=jsonb_build_object('success',true,'mode',impact->>'mode','kind',preview.kind,'entityId',preview.entity_id,'receiptId',p_preview,'retainedMatches',impact->'retainedMatches');
 INSERT INTO competition_removal_receipts VALUES(p_preview,p_actor,preview.kind,preview.entity_id,p_name,btrim(p_reason),preview.fingerprint,snapshot,response,now());
 INSERT INTO admin_audit_log(admin_id,action_type,target_type,target_id,old_value,new_value,metadata)
 VALUES(p_actor,CASE WHEN impact->>'mode'='remove_from_app' THEN 'competition_remove_from_app' ELSE 'competition_delete' END,preview.kind,preview.entity_id::text,
  jsonb_build_object('name',p_name,'state',impact->>'state','counts',impact->'counts'),response,jsonb_build_object('reason',btrim(p_reason),'removalReceiptId',p_preview,'fingerprint',preview.fingerprint));
 IF preview.kind='tournament' THEN
  UPDATE match_history SET tournament_id=NULL WHERE tournament_id=preview.entity_id;
  DELETE FROM tournament_match_dependencies WHERE tournament_id=preview.entity_id;
  DELETE FROM tournament_round_windows WHERE tournament_id=preview.entity_id;
  DELETE FROM tournament_staff WHERE tournament_id=preview.entity_id;
  DELETE FROM tournament_day_checkins WHERE tournament_id=preview.entity_id;
  DELETE FROM tournament_availability WHERE tournament_id=preview.entity_id;
  DELETE FROM tournament_operations_outbox WHERE tournament_id=preview.entity_id;
  DELETE FROM tournament_operations WHERE tournament_id=preview.entity_id;
  DELETE FROM tournament_matches WHERE tournament_id=preview.entity_id;
  -- The original waiting state is already sealed in the immutable receipt.
  -- Participant DELETE triggers normally promote reserves. Remove the reviewed
  -- waitlist first so deleting an event cannot confirm places or send notices.
  DELETE FROM tournament_waitlist WHERE tournament_id=preview.entity_id;
  DELETE FROM tournament_participants WHERE tournament_id=preview.entity_id;
  DELETE FROM tournaments WHERE id=preview.entity_id;
 ELSIF impact->>'mode'='remove_from_app' THEN
  UPDATE seasons SET removed_from_app_at=clock_timestamp(),revision=revision+1 WHERE id=preview.entity_id;
 ELSE
  DELETE FROM season_workflow_reviews WHERE season_id=preview.entity_id;
  DELETE FROM season_previews WHERE season_id=preview.entity_id;
  DELETE FROM season_workflows WHERE season_id=preview.entity_id;
  DELETE FROM season_rule_revisions WHERE season_id=preview.entity_id;
  DELETE FROM seasons WHERE id=preview.entity_id;
 END IF;
 RETURN response;
END $$;
