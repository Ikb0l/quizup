ALTER TABLE tournaments ADD COLUMN operations_policy jsonb;

CREATE FUNCTION tournament_operations_event_contract() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE active_policy jsonb;
BEGIN
 -- Operations may have been configured separately from the original setup.
 -- Subsequent bot-only edits must still enforce the currently published policy.
 IF TG_OP='UPDATE' AND NEW.operations_policy IS NOT DISTINCT FROM OLD.operations_policy THEN
  SELECT policy INTO active_policy FROM tournament_operations WHERE tournament_id=NEW.id AND enabled;
  IF active_policy IS NOT NULL THEN NEW.operations_policy=active_policy; END IF;
 END IF;
 IF TG_OP='UPDATE' AND active_policy IS NULL AND NEW.operations_policy IS DISTINCT FROM OLD.operations_policy AND OLD.status NOT IN('registration','upcoming') THEN RAISE EXCEPTION 'Operations rules are fixed after play starts'; END IF;
 IF TG_OP='UPDATE' AND active_policy IS NULL AND NEW.operations_policy IS DISTINCT FROM OLD.operations_policy
  AND EXISTS(SELECT 1 FROM season_championships WHERE tournament_id=NEW.id AND state NOT IN('draft','cancelled')) THEN RAISE EXCEPTION 'Published season final rules must be revised through the season review workflow'; END IF;
 IF NEW.operations_policy IS NOT NULL THEN
  NEW.operations_policy=tournament_operations_policy(NEW.operations_policy);
  IF NEW.operations_policy->>'mode'='multi_day' THEN NEW.bot_policy=coalesce(NEW.bot_policy,'{}')||'{"enabled":false,"fillOnStart":false,"replaceMissingBeforeMatch":false}'::jsonb; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER tournament_operations_event_contract BEFORE INSERT OR UPDATE OF operations_policy,bot_policy ON tournaments FOR EACH ROW EXECUTE FUNCTION tournament_operations_event_contract();

CREATE FUNCTION tournament_operations_event_setup() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE p jsonb; plan jsonb; op uuid; before_policy jsonb;
BEGIN
 SELECT policy INTO before_policy FROM tournament_operations WHERE tournament_id=NEW.id AND enabled;
 p=coalesce(NEW.operations_policy,before_policy);
 IF p IS NULL THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' THEN
  IF ROW(NEW.operations_policy,NEW.tournament_start,NEW.question_count,NEW.time_per_question_ms,NEW.best_of_by_round,NEW.format,NEW.bracket_size,NEW.grand_final_reset)
    IS NOT DISTINCT FROM ROW(OLD.operations_policy,OLD.tournament_start,OLD.question_count,OLD.time_per_question_ms,OLD.best_of_by_round,OLD.format,OLD.bracket_size,OLD.grand_final_reset) THEN RETURN NEW; END IF;
  IF NEW.operations_policy IS NOT DISTINCT FROM OLD.operations_policy THEN p=coalesce(before_policy,NEW.operations_policy); END IF;
 END IF;
 IF NEW.status NOT IN('upcoming','registration') OR EXISTS(SELECT 1 FROM tournament_matches WHERE tournament_id=NEW.id) THEN RAISE EXCEPTION 'Operations schedule and rules are fixed after bracket creation'; END IF;
 IF p->>'mode'='multi_day' AND EXISTS(SELECT 1 FROM tournament_participants WHERE tournament_id=NEW.id AND is_bot) THEN RAISE EXCEPTION 'Multi-day events require a human roster'; END IF;
 plan=tournament_operations_calendar(NEW.id,p);
 INSERT INTO tournament_operations(tournament_id,policy,created_by) VALUES(NEW.id,plan->'policy',NEW.created_by)
 ON CONFLICT(tournament_id) DO UPDATE SET policy=excluded.policy,revision=tournament_operations.revision+1,enabled=true,updated_at=now();
 PERFORM tournament_operations_apply_calendar(NEW.id,plan);
 op=gen_random_uuid();
 INSERT INTO tournament_operation_receipts VALUES(op,NEW.id,NEW.created_by,'setup',encode(digest(plan::text,'sha256'),'hex'),
  'Tournament setup and calendar saved together',coalesce(before_policy,'{}'),jsonb_build_object('success',true,'tournamentId',NEW.id),now());
 RETURN NEW;
END $$;
CREATE TRIGGER tournament_operations_event_setup AFTER INSERT OR UPDATE OF operations_policy,tournament_start,question_count,time_per_question_ms,best_of_by_round,format,bracket_size,grand_final_reset ON tournaments FOR EACH ROW EXECUTE FUNCTION tournament_operations_event_setup();

CREATE FUNCTION tournament_operations_delete_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM tournament_operations WHERE tournament_id=OLD.id) THEN RAISE EXCEPTION 'Tournament operations history is retained; cancel and archive this event'; END IF;
 RETURN OLD;
END $$;
CREATE TRIGGER tournament_operations_delete_guard BEFORE DELETE ON tournaments FOR EACH ROW EXECUTE FUNCTION tournament_operations_delete_guard();
