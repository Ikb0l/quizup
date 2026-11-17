-- An admitted pre-start roster includes ordinary registrations and completed
-- invitation check-ins. Preserve the admission state until the atomic start.
CREATE OR REPLACE FUNCTION assign_tournament_seed(p_tournament uuid,p_participant uuid,p_seed integer)
RETURNS TABLE(old_seed integer,new_seed integer) LANGUAGE plpgsql AS $$
DECLARE event tournaments%ROWTYPE; previous integer;
BEGIN
  SELECT * INTO event FROM tournaments WHERE id=p_tournament FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Tournament not found'; END IF;
  IF event.status NOT IN ('upcoming','registration')
     OR EXISTS (SELECT 1 FROM tournament_matches WHERE tournament_id=p_tournament) THEN
    RAISE EXCEPTION 'Seeds can only be changed before the tournament starts';
  END IF;
  IF p_seed IS NULL OR p_seed NOT BETWEEN 1 AND event.bracket_size THEN
    RAISE EXCEPTION 'Seed number must be between 1 and %',event.bracket_size;
  END IF;
  SELECT seed_number INTO previous FROM tournament_participants
    WHERE id=p_participant AND tournament_id=p_tournament AND status IN ('registered','checked_in') FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Admitted participant not found in this tournament'; END IF;
  IF EXISTS (SELECT 1 FROM tournament_participants WHERE tournament_id=p_tournament
             AND live_seed_number=p_seed AND id<>p_participant) THEN
    RAISE EXCEPTION 'Seed % is already assigned to another participant',p_seed;
  END IF;
  UPDATE tournament_participants SET seed_number=p_seed WHERE id=p_participant;
  RETURN QUERY SELECT previous,p_seed;
END $$;

CREATE OR REPLACE FUNCTION shuffle_tournament_seeds(p_tournament uuid,p_plan jsonb)
RETURNS TABLE(shuffled_count integer) LANGUAGE plpgsql AS $$
DECLARE event tournaments%ROWTYPE; entrant_count integer; plan_count integer; affected integer;
BEGIN
  SELECT * INTO event FROM tournaments WHERE id=p_tournament FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Tournament not found'; END IF;
  IF event.status NOT IN ('upcoming','registration') OR event.seeding_mode<>'random_opening_round'
     OR EXISTS (SELECT 1 FROM tournament_matches WHERE tournament_id=p_tournament) THEN
    RAISE EXCEPTION 'Seeds cannot be shuffled after bracket generation or outside random seeding';
  END IF;
  IF jsonb_typeof(p_plan)<>'array' THEN RAISE EXCEPTION 'Invalid shuffle plan'; END IF;
  SELECT COUNT(*) INTO entrant_count FROM tournament_participants
    WHERE tournament_id=p_tournament AND status IN ('registered','checked_in');
  SELECT COUNT(*),COUNT(DISTINCT id),COUNT(DISTINCT seed_number)
    INTO plan_count,affected,shuffled_count
    FROM jsonb_to_recordset(p_plan) AS p(id uuid,seed_number integer);
  IF entrant_count<2 OR plan_count<>entrant_count OR affected<>entrant_count
     OR shuffled_count<>entrant_count
     OR EXISTS (SELECT 1 FROM jsonb_to_recordset(p_plan) AS p(id uuid,seed_number integer)
                WHERE p.id IS NULL OR p.seed_number NOT BETWEEN 1 AND entrant_count)
     OR EXISTS (SELECT 1 FROM tournament_participants tp WHERE tp.tournament_id=p_tournament
                 AND tp.status IN ('registered','checked_in') AND NOT EXISTS
                   (SELECT 1 FROM jsonb_to_recordset(p_plan) AS p(id uuid,seed_number integer) WHERE p.id=tp.id)) THEN
    RAISE EXCEPTION 'Tournament entrants changed; retry shuffle';
  END IF;
  UPDATE tournament_participants tp SET seed_number=p.seed_number
    FROM jsonb_to_recordset(p_plan) AS p(id uuid,seed_number integer)
    WHERE tp.tournament_id=p_tournament AND tp.id=p.id AND tp.status IN ('registered','checked_in');
  GET DIAGNOSTICS affected=ROW_COUNT;
  IF affected<>entrant_count THEN RAISE EXCEPTION 'Tournament entrants changed; retry shuffle'; END IF;
  RETURN QUERY SELECT affected;
END $$;

-- The start plan is prepared outside the transaction. Verify its seed snapshot
-- under the same event lock before committing the bracket.
CREATE OR REPLACE FUNCTION initialize_tournament_bracket(
    event_id uuid, seed_plan jsonb, match_plan jsonb
) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE event tournaments%ROWTYPE; expected_players integer; affected integer;
BEGIN
  SELECT * INTO event FROM tournaments WHERE id=event_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Tournament not found'; END IF;
  IF event.status='in_progress' AND EXISTS (SELECT 1 FROM tournament_matches WHERE tournament_id=event_id) THEN RETURN FALSE; END IF;
  IF event.status NOT IN ('registration','upcoming') THEN RAISE EXCEPTION 'Tournament cannot start from status %',event.status; END IF;
  IF EXISTS (SELECT 1 FROM tournament_matches WHERE tournament_id=event_id) THEN
    RAISE EXCEPTION 'Tournament already has a bracket; inspect its state before retrying';
  END IF;
  IF jsonb_typeof(seed_plan)<>'array' OR jsonb_typeof(match_plan)<>'array' THEN RAISE EXCEPTION 'Invalid tournament bracket plan'; END IF;
  expected_players=jsonb_array_length(seed_plan);
  IF expected_players<2 OR expected_players>event.bracket_size OR jsonb_array_length(match_plan)=0 THEN
    RAISE EXCEPTION 'Invalid tournament bracket plan';
  END IF;
  PERFORM id FROM tournament_participants WHERE tournament_id=event_id FOR UPDATE;
  IF (SELECT COUNT(*) FROM tournament_participants WHERE tournament_id=event_id AND status IN ('registered','checked_in'))<>expected_players
     OR EXISTS (SELECT 1 FROM jsonb_to_recordset(seed_plan) AS p(id uuid,seed_number integer)
                WHERE p.id IS NULL OR p.seed_number NOT BETWEEN 1 AND event.bracket_size)
     OR (SELECT COUNT(DISTINCT id) FROM jsonb_to_recordset(seed_plan) AS p(id uuid,seed_number integer))<>expected_players
     OR (SELECT COUNT(DISTINCT seed_number) FROM jsonb_to_recordset(seed_plan) AS p(id uuid,seed_number integer))<>expected_players
     OR EXISTS (
       SELECT 1 FROM tournament_participants tp
       LEFT JOIN jsonb_to_recordset(seed_plan) AS p(id uuid,seed_number integer,expected_seed_number integer) ON p.id=tp.id
       WHERE tp.tournament_id=event_id AND tp.status IN ('registered','checked_in')
         AND (p.id IS NULL OR (EXISTS (SELECT 1 FROM jsonb_array_elements(seed_plan) s
                                  WHERE s->>'id'=tp.id::text AND s ? 'expected_seed_number')
                            AND tp.seed_number IS DISTINCT FROM p.expected_seed_number))
     ) THEN RAISE EXCEPTION 'Tournament entrants or seeds changed; retry start'; END IF;
  IF EXISTS (SELECT 1 FROM tournament_participants WHERE tournament_id=event_id
    AND status IN ('registered','checked_in') AND NOT is_bot AND NOT competition_account_eligible(user_id)) THEN
    RAISE EXCEPTION 'Remove ineligible entrants before starting';
  END IF;
  UPDATE tournament_participants tp SET seed_number=p.seed_number,status='active'
    FROM jsonb_to_recordset(seed_plan) AS p(id uuid,seed_number integer)
    WHERE tp.id=p.id AND tp.tournament_id=event_id AND tp.status IN ('registered','checked_in');
  GET DIAGNOSTICS affected=ROW_COUNT;
  IF affected<>expected_players THEN RAISE EXCEPTION 'Tournament entrants changed; retry start'; END IF;
  INSERT INTO tournament_matches (
    tournament_id,round_number,match_number,bracket_type,player1_participant_id,
    player2_participant_id,status,winner_participant_id,completed_at,best_of,
    ready_player1,ready_player2,ready_at
  ) SELECT event_id,p.round_number,p.match_number,p.bracket_type,p.player1_participant_id,
      p.player2_participant_id,p.status,p.winner_participant_id,p.completed_at,p.best_of,
      FALSE,FALSE,CASE WHEN p.status='ready' THEN NOW() ELSE NULL END
    FROM jsonb_to_recordset(match_plan) AS p(
      round_number integer,match_number integer,bracket_type text,
      player1_participant_id uuid,player2_participant_id uuid,status text,
      winner_participant_id uuid,completed_at timestamptz,best_of integer
    );
  UPDATE tournaments SET status='in_progress',current_round=1,
    last_progression_at=NOW(),updated_at=NOW() WHERE id=event_id;
  RETURN TRUE;
END $$;


-- Overtime changes the worst-case game budget and must revalidate the calendar.
CREATE OR REPLACE FUNCTION tournament_operations_event_setup() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE p jsonb; plan jsonb; op uuid; before_policy jsonb;
BEGIN
 SELECT policy INTO before_policy FROM tournament_operations WHERE tournament_id=NEW.id AND enabled;
 p=coalesce(NEW.operations_policy,before_policy);
 IF p IS NULL THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' THEN
  IF ROW(NEW.operations_policy,NEW.tournament_start,NEW.question_count,NEW.time_per_question_ms,NEW.best_of_by_round,NEW.format,NEW.bracket_size,NEW.grand_final_reset,NEW.overtime_enabled)
    IS NOT DISTINCT FROM ROW(OLD.operations_policy,OLD.tournament_start,OLD.question_count,OLD.time_per_question_ms,OLD.best_of_by_round,OLD.format,OLD.bracket_size,OLD.grand_final_reset,OLD.overtime_enabled) THEN RETURN NEW; END IF;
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
DROP TRIGGER tournament_operations_event_setup ON tournaments;
CREATE TRIGGER tournament_operations_event_setup AFTER INSERT OR UPDATE OF operations_policy,tournament_start,question_count,time_per_question_ms,best_of_by_round,format,bracket_size,grand_final_reset,overtime_enabled ON tournaments FOR EACH ROW EXECUTE FUNCTION tournament_operations_event_setup();

-- An abandoned legacy event has no champion or placement rewards. Keep all
-- accepted results and disciplinary states; close only unfinished branches.
CREATE FUNCTION cancel_empty_legacy_tournament(p_event uuid) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE e tournaments%ROWTYPE;
BEGIN
 SELECT * INTO e FROM tournaments WHERE id=p_event FOR UPDATE;
 IF NOT FOUND OR e.status<>'in_progress'
  OR EXISTS(SELECT 1 FROM tournament_operations WHERE tournament_id=p_event AND enabled)
  OR EXISTS(SELECT 1 FROM tournament_participants WHERE tournament_id=p_event AND status IN('registered','checked_in','active','winner'))
 THEN RETURN false; END IF;
 UPDATE tournament_matches SET status='forfeit',winner_participant_id=NULL,
  nakama_match_id=NULL,spectator_count=0,ready_player1=false,ready_player2=false,ready_at=NULL,
  completed_at=now(),last_activity_at=now(),forfeit_reason='no_remaining_participants'
 WHERE tournament_id=p_event AND status IN('pending','ready','in_progress','tiebreak_pending');
 UPDATE tournaments SET status='cancelled',winner_id=NULL,completed_at=coalesce(completed_at,now()),updated_at=now()
 WHERE id=p_event;
 RETURN true;
END $$;

-- A double departure is a terminal empty branch, never a synthetic game or
-- seed win. The row/event locks and assignment/ordinal fence make retries safe.
CREATE FUNCTION resolve_empty_legacy_tournament_match(p_match uuid,p_player1 uuid,p_player2 uuid,p_ordinal integer,p_reason text)
RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE e tournaments%ROWTYPE; m tournament_matches%ROWTYPE;
BEGIN
 SELECT t.* INTO e FROM tournaments t JOIN tournament_matches tm ON tm.tournament_id=t.id WHERE tm.id=p_match FOR UPDATE OF t;
 IF NOT FOUND OR e.status<>'in_progress' OR EXISTS(SELECT 1 FROM tournament_operations WHERE tournament_id=e.id AND enabled) THEN RETURN false; END IF;
 SELECT * INTO m FROM tournament_matches WHERE id=p_match FOR UPDATE;
 IF m.status NOT IN('ready','in_progress','tiebreak_pending') OR m.series_game_count<>p_ordinal
  OR m.player1_participant_id IS DISTINCT FROM p_player1 OR m.player2_participant_id IS DISTINCT FROM p_player2
  OR p_player1 IS NULL OR p_player2 IS NULL THEN RETURN false; END IF;
 PERFORM id FROM tournament_participants WHERE id IN(p_player1,p_player2) FOR UPDATE;
 IF (SELECT count(*) FROM tournament_participants WHERE tournament_id=e.id AND id IN(p_player1,p_player2)
   AND status IN('forfeited','disqualified','eliminated'))<>2 THEN RETURN false; END IF;
 UPDATE tournament_matches SET status='forfeit',winner_participant_id=NULL,
  nakama_match_id=NULL,spectator_count=0,ready_player1=false,ready_player2=false,ready_at=NULL,
  completed_at=now(),last_activity_at=now(),forfeit_reason=p_reason
 WHERE id=p_match;
 PERFORM cancel_empty_legacy_tournament(e.id);
 RETURN true;
END $$;

