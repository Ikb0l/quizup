-- Writes take shared transaction locks only on their affected competitions or
-- indirect evidence keys. Removal takes the corresponding exclusive locks.
-- Guards acquire shared keys before visibility checks and before the row changes.
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '90s';
CREATE FUNCTION competition_removal_key(scope text, identity text) RETURNS bigint
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
 SELECT hashtextextended('competition-removal/'||scope||'/'||identity, 178)
$$;

CREATE FUNCTION competition_removal_watchlist() RETURNS TABLE(rel regclass, projections text)
LANGUAGE sql STABLE AS $$
 WITH fields AS (
   SELECT DISTINCT c.oid AS rel,a.attname,
     CASE WHEN a.attname='tournament_id' OR fk.confrelid='tournaments'::regclass THEN 'tournament' ELSE 'season' END AS scope
   FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
   JOIN pg_attribute a ON a.attrelid=c.oid AND NOT a.attisdropped
   LEFT JOIN pg_constraint fk ON fk.conrelid=c.oid AND fk.contype='f'
     AND fk.conkey=ARRAY[a.attnum]::smallint[] AND fk.confrelid IN('tournaments'::regclass,'seasons'::regclass)
   WHERE n.nspname='public' AND c.relkind='r' AND a.atttypid='uuid'::regtype
     AND (a.attname IN('tournament_id','season_id') OR fk.oid IS NOT NULL)
 ), expressions AS (
   SELECT rel,format('(%L,x.%I::text)',scope,attname) AS expr FROM fields
   UNION SELECT 'tournaments'::regclass,'(''tournament'',x.id::text)'
   UNION SELECT 'seasons'::regclass,'(''season'',x.id::text)'
   UNION SELECT 'seasons'::regclass,'(''season'',x.predecessor_id::text)'
   UNION SELECT 'season_series'::regclass,format('(%L,x.%I::text)','season',col)
     FROM unnest(ARRAY['first_season_id','last_season_id','pending_season_id']) col
   UNION SELECT 'accepted_match_results'::regclass,expr FROM unnest(ARRAY[
     '(''tournament'',x.input#>>''{state,tournamentId}'')','(''pairing'',x.input#>>''{state,tournamentMatchId}'')',
     '(''season'',x.input#>>''{state,seasonContext,seasonId}'')','(''season_game'',x.match_id::text)']) expr
   UNION SELECT 'progression_sources'::regclass,expr FROM unnest(ARRAY[
     '(''tournament'',x.facts->>''tournamentId'')','(''pairing'',x.facts->>''tournamentMatchId'')','(''season_game'',x.match_id::text)']) expr
   UNION SELECT 'storage'::regclass,'(''retired_runtime'',CASE WHEN x.collection=''player_state'' AND x.key=''game_state'' AND x.value->>''phase''<>''idle'' THEN x.value->>''matchId'' END)'
   UNION SELECT 'storage'::regclass,'(''ownership'',CASE WHEN x.collection=''player_state'' AND x.key=''game_state'' THEN x.user_id::text END)'
 )
 SELECT rel::regclass,string_agg(expr,',' ORDER BY expr) FROM expressions GROUP BY rel
$$;

-- Only completed removals leave tombstones under READ COMMITTED. Ownership
-- keys fence the receipt transiently; the same player can start another game.
CREATE TABLE competition_removal_key_state(key bigint PRIMARY KEY, retired boolean NOT NULL);
-- Honor existing immutable removal receipts on upgraded installations.
INSERT INTO competition_removal_key_state(key,retired)
SELECT DISTINCT competition_removal_key(k.scope,k.identity),true
FROM competition_removal_receipts r CROSS JOIN LATERAL (
 SELECT r.kind AS scope,r.entity_id::text AS identity
 UNION ALL SELECT 'pairing',m->>'id' FROM jsonb_array_elements(r.snapshot->'tournament_matches') m WHERE r.kind='tournament'
 UNION ALL SELECT 'retired_runtime',m->>'nakama_match_id' FROM jsonb_array_elements(r.snapshot->'tournament_matches') m WHERE r.kind='tournament'
 UNION ALL SELECT 'retired_runtime',g->>'runtime_id' FROM jsonb_array_elements(r.snapshot->'tournament_game_attempts') g WHERE r.kind='tournament'
 UNION ALL SELECT 'retired_runtime',h->>'match_id' FROM jsonb_array_elements(r.snapshot->'match_history') h WHERE r.kind='tournament'
 UNION ALL SELECT 'retired_runtime',a->>'match_id' FROM jsonb_array_elements(r.snapshot->'accepted_match_results') a WHERE r.kind='tournament'
 UNION ALL SELECT 'season_game',a->>'match_id' FROM jsonb_array_elements(r.snapshot->'season_match_admissions') a WHERE r.kind='season'
) k WHERE k.identity IS NOT NULL;

CREATE FUNCTION competition_fence_key(k bigint, check_retired boolean) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE is_retired boolean;
BEGIN
 IF k IS NULL THEN RETURN false; END IF;
 IF NOT pg_try_advisory_xact_lock_shared(k) THEN
   RAISE EXCEPTION 'Competition removal in progress. Refresh and retry.' USING ERRCODE='40001';
 END IF;
 IF NOT check_retired THEN RETURN false; END IF;
 IF current_setting('transaction_isolation') IN ('repeatable read','serializable') THEN
   -- An earlier snapshot cannot see a newly committed tombstone. A conflicting
   -- INSERT instead causes PostgreSQL to serialize or reject the stale write.
   INSERT INTO competition_removal_key_state VALUES(k,false) ON CONFLICT DO NOTHING;
 END IF;
 SELECT retired INTO is_retired FROM competition_removal_key_state WHERE key=k;
 RETURN coalesce(is_retired,false);
END $$;

DO $$ DECLARE r record; old_checks text; new_checks text; clauses text; fn text; retained text;
BEGIN
 FOR r IN SELECT * FROM competition_removal_watchlist() ORDER BY rel LOOP
   fn='competition_fence_'||(SELECT relname FROM pg_class WHERE oid=r.rel);
   clauses='SELECT competition_removal_key(v.scope,v.id) FROM (VALUES '||r.projections||') v(scope,id) WHERE v.id IS NOT NULL';
   old_checks=replace(clauses,'x.','OLD.');
   new_checks=replace(clauses,'x.','NEW.');
   retained=CASE r.rel
     WHEN 'progression_sources'::regclass THEN $rule$TG_OP='UPDATE' AND OLD.status NOT IN('pending','review_required')
       AND (to_jsonb(NEW)-ARRAY['acknowledged_at','invalidated','correction_source_id','receipt'])=
           (to_jsonb(OLD)-ARRAY['acknowledged_at','invalidated','correction_source_id','receipt'])$rule$
     WHEN 'accepted_match_results'::regclass THEN $rule$(TG_OP='INSERT' AND EXISTS(
       SELECT 1 FROM accepted_match_results a WHERE a.match_id=NEW.match_id AND a.completed AND a.input=NEW.input))
       OR (TG_OP='UPDATE' AND OLD.completed AND NEW IS NOT DISTINCT FROM OLD)$rule$
     ELSE 'false' END;
   EXECUTE format('CREATE FUNCTION public.%I() RETURNS trigger LANGUAGE plpgsql AS $guard$
     DECLARE k bigint;
     BEGIN
       %s
       IF TG_OP<>''INSERT'' THEN FOR k IN %s LOOP PERFORM competition_fence_key(k,false); END LOOP; END IF;
       IF TG_OP<>''DELETE'' THEN FOR k IN %s LOOP
         IF competition_fence_key(k,true) AND NOT (%s) THEN RAISE EXCEPTION ''Competition already removed. Refresh before writing.''; END IF;
       END LOOP; RETURN NEW; END IF;
       RETURN OLD;
     END $guard$',fn,
     CASE WHEN r.rel='storage'::regclass THEN
      'IF TG_OP=''INSERT'' AND (NEW.collection<>''player_state'' OR NEW.key<>''game_state'') THEN RETURN NEW; END IF;
       IF TG_OP=''DELETE'' AND (OLD.collection<>''player_state'' OR OLD.key<>''game_state'') THEN RETURN OLD; END IF;
       IF TG_OP=''UPDATE'' AND (NEW.collection<>''player_state'' OR NEW.key<>''game_state'') AND (OLD.collection<>''player_state'' OR OLD.key<>''game_state'') THEN RETURN NEW; END IF;' ELSE '' END,
     old_checks,new_checks,retained);
   EXECUTE format('CREATE TRIGGER "00_competition_removal" BEFORE INSERT OR UPDATE OR DELETE ON %s
     FOR EACH ROW EXECUTE FUNCTION public.%I(%L)',r.rel,fn,r.projections);
 END LOOP;
END $$;

CREATE FUNCTION competition_removal_indirect_keys(kind text,entity uuid)
RETURNS TABLE(key bigint,retire boolean) LANGUAGE sql STABLE AS $$
 SELECT competition_removal_key('pairing',id::text),true FROM tournament_matches WHERE kind='tournament' AND tournament_id=entity
 UNION SELECT competition_removal_key('ownership',user_id::text),false FROM tournament_participants WHERE kind='tournament' AND tournament_id=entity AND NOT is_bot
 UNION SELECT competition_removal_key('season_game',match_id),true FROM season_match_admissions WHERE kind='season' AND season_id=entity
 UNION SELECT competition_removal_key('retired_runtime',runtime_id),true FROM tournament_game_attempts WHERE kind='tournament' AND tournament_id=entity
 UNION SELECT competition_removal_key('retired_runtime',nakama_match_id),true FROM tournament_matches WHERE kind='tournament' AND tournament_id=entity
 UNION SELECT competition_removal_key('retired_runtime',match_id),true FROM match_history WHERE kind='tournament' AND tournament_id=entity
 UNION SELECT competition_removal_key('retired_runtime',match_id),true FROM accepted_match_results
 WHERE kind='tournament' AND (input#>>'{state,tournamentId}'=entity::text OR input#>>'{state,tournamentMatchId}' IN(SELECT id::text FROM tournament_matches WHERE tournament_id=entity))
$$;

-- Acquire the event before enumerating its indirect dependencies. A concurrent
-- roster or admission write must finish before the fingerprint can be checked.
CREATE FUNCTION competition_lock_removal(p_kind text,p_id uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE k bigint;
BEGIN
 IF current_setting('transaction_isolation') NOT IN ('read committed','read uncommitted') THEN
   RAISE EXCEPTION 'Use a fresh read-committed removal transaction' USING ERRCODE='40001';
 END IF;
 IF EXISTS(SELECT 1 FROM competition_removal_watchlist() w WHERE
   NOT EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid=w.rel
     AND t.tgenabled IN('O','A') AND t.tgtype=31 AND t.tgname='00_competition_removal'
     AND t.tgargs=convert_to(w.projections,'UTF8')||decode('00','hex'))) THEN
   RAISE EXCEPTION 'Competition dependencies changed. Update the removal guards before proceeding.';
 END IF;
 IF NOT pg_try_advisory_xact_lock(competition_removal_key(p_kind,p_id::text)) THEN
   RAISE EXCEPTION 'Competition is being updated. Retry removal.' USING ERRCODE='40001';
 END IF;
 FOR k IN SELECT key FROM competition_removal_indirect_keys(p_kind,p_id) WHERE key IS NOT NULL ORDER BY key LOOP
   IF NOT pg_try_advisory_xact_lock(k) THEN RAISE EXCEPTION 'Competition accounting is busy. Retry removal.' USING ERRCODE='40001'; END IF;
 END LOOP;
END $$;

-- Reuse the installed retention policy on the exact snapshot saved in the receipt.
DO $$ DECLARE definition text;
BEGIN
 definition=pg_get_functiondef('competition_removal_impact(text,uuid)'::regprocedure);
 IF position('snapshot=competition_removal_snapshot(p_kind,p_id);' in definition)=0 THEN RAISE EXCEPTION 'Unsupported removal policy';END IF;
 definition=replace(definition,'competition_removal_impact(p_kind text, p_id uuid)','competition_removal_snapshot_impact(p_kind text, p_id uuid, snapshot jsonb)');
 definition=replace(definition,'DECLARE snapshot jsonb;','DECLARE');
 EXECUTE replace(definition,'snapshot=competition_removal_snapshot(p_kind,p_id);','');
END $$;
CREATE OR REPLACE FUNCTION competition_removal_impact(p_kind text,p_id uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT competition_removal_snapshot_impact(p_kind,p_id,competition_removal_snapshot(p_kind,p_id))
$$;

CREATE OR REPLACE FUNCTION competition_remove(p_actor uuid,p_preview uuid,p_name text,p_reason text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE preview competition_removal_previews%ROWTYPE; prior competition_removal_receipts%ROWTYPE;
 impact jsonb; snapshot jsonb; response jsonb; retired_keys bigint[];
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
 PERFORM competition_lock_removal(preview.kind,preview.entity_id);
 IF preview.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'Removal preview expired. Review the current impact again.';END IF;
 snapshot=competition_removal_snapshot(preview.kind,preview.entity_id);
 impact=competition_removal_snapshot_impact(preview.kind,preview.entity_id,snapshot);
 IF impact->>'fingerprint'<>preview.fingerprint THEN RAISE EXCEPTION 'Competition changed. Review the current removal impact again.'; END IF;
 IF NOT(impact->>'allowed')::boolean THEN RAISE EXCEPTION 'Removal blocked: %',impact->'blockers';END IF;
 IF p_name IS DISTINCT FROM impact->>'name' THEN RAISE EXCEPTION 'Type the exact competition name to confirm';END IF;
 SELECT array_agg(key) INTO retired_keys FROM competition_removal_indirect_keys(preview.kind,preview.entity_id) WHERE retire AND key IS NOT NULL;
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
 INSERT INTO competition_removal_key_state(key,retired)
 SELECT DISTINCT key,true FROM unnest(coalesce(retired_keys,'{}')||competition_removal_key(preview.kind,preview.entity_id::text)) key
 ON CONFLICT(key) DO UPDATE SET retired=true;
 RETURN response;
END $$;
