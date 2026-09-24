-- Tournament row locks serialize deletion, manual seeding, shuffle and start.
-- A generated live seed permits historical DQ/forfeit/replaced rows to retain
-- their original seed while preventing two current occupants of one slot.
ALTER TABLE tournament_participants
  ADD COLUMN live_seed_number integer GENERATED ALWAYS AS
    (CASE WHEN status IN ('registered', 'checked_in', 'active') THEN seed_number ELSE NULL END) STORED;
ALTER TABLE tournament_participants
  ADD CONSTRAINT tournament_live_seed_unique UNIQUE (tournament_id, live_seed_number)
  DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE tournament_matches ADD COLUMN ready_revision bigint NOT NULL DEFAULT 0;
ALTER TABLE tournaments ALTER COLUMN rewards SET DEFAULT
  '{"1st":{"mmr_bonus":100},"2nd":{"mmr_bonus":50},"3rd":{"mmr_bonus":25},"top8":{"mmr_bonus":10},"participant":{}}'::jsonb;

CREATE FUNCTION delete_unplayed_tournament(p_tournament uuid)
RETURNS TABLE(name text, status text) LANGUAGE plpgsql AS $$
DECLARE event tournaments%ROWTYPE;
BEGIN
  SELECT * INTO event FROM tournaments WHERE id=p_tournament FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  IF event.status NOT IN ('upcoming', 'registration', 'cancelled') THEN
    RAISE EXCEPTION 'Only an unplayed upcoming, registration, or cancelled tournament can be deleted';
  END IF;
  IF EXISTS (SELECT 1 FROM match_history WHERE tournament_id=p_tournament)
    OR EXISTS (SELECT 1 FROM tournament_reward_claims WHERE tournament_id=p_tournament)
    OR EXISTS (SELECT 1 FROM tournament_matches m WHERE m.tournament_id=p_tournament
               AND (m.status IN ('in_progress', 'completed', 'forfeit')
                    OR m.started_at IS NOT NULL OR m.nakama_match_id IS NOT NULL
                    OR m.series_game_count > 0))
    OR EXISTS (SELECT 1 FROM tournament_participants WHERE tournament_id=p_tournament
               AND (matches_played > 0 OR matches_won > 0)) THEN
    RAISE EXCEPTION 'Tournament has played or rewarded history and cannot be deleted';
  END IF;
  DELETE FROM tournament_matches WHERE tournament_id=p_tournament;
  DELETE FROM tournament_participants WHERE tournament_id=p_tournament;
  DELETE FROM tournaments WHERE id=p_tournament;
  RETURN QUERY SELECT event.name::text,event.status::text;
END $$;

CREATE FUNCTION assign_tournament_seed(p_tournament uuid,p_participant uuid,p_seed integer)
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
    WHERE id=p_participant AND tournament_id=p_tournament AND status='registered' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Registered participant not found in this tournament'; END IF;
  IF EXISTS (SELECT 1 FROM tournament_participants WHERE tournament_id=p_tournament
             AND live_seed_number=p_seed AND id<>p_participant) THEN
    RAISE EXCEPTION 'Seed % is already assigned to another participant',p_seed;
  END IF;
  UPDATE tournament_participants SET seed_number=p_seed WHERE id=p_participant;
  RETURN QUERY SELECT previous,p_seed;
END $$;

CREATE FUNCTION shuffle_tournament_seeds(p_tournament uuid,p_plan jsonb)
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
    WHERE tournament_id=p_tournament AND status='registered';
  SELECT COUNT(*),COUNT(DISTINCT id),COUNT(DISTINCT seed_number)
    INTO plan_count,affected,shuffled_count
    FROM jsonb_to_recordset(p_plan) AS p(id uuid,seed_number integer);
  IF entrant_count<2 OR plan_count<>entrant_count OR affected<>entrant_count
     OR shuffled_count<>entrant_count
     OR EXISTS (SELECT 1 FROM jsonb_to_recordset(p_plan) AS p(id uuid,seed_number integer)
                WHERE p.id IS NULL OR p.seed_number NOT BETWEEN 1 AND entrant_count)
     OR EXISTS (SELECT 1 FROM tournament_participants tp WHERE tp.tournament_id=p_tournament
                 AND tp.status='registered' AND NOT EXISTS
                   (SELECT 1 FROM jsonb_to_recordset(p_plan) AS p(id uuid,seed_number integer) WHERE p.id=tp.id)) THEN
    RAISE EXCEPTION 'Tournament entrants changed; retry shuffle';
  END IF;
  UPDATE tournament_participants tp SET seed_number=p.seed_number
    FROM jsonb_to_recordset(p_plan) AS p(id uuid,seed_number integer)
    WHERE tp.tournament_id=p_tournament AND tp.id=p.id AND tp.status='registered';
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
  IF (SELECT COUNT(*) FROM tournament_participants WHERE tournament_id=event_id AND status='registered')<>expected_players
     OR EXISTS (SELECT 1 FROM jsonb_to_recordset(seed_plan) AS p(id uuid,seed_number integer)
                WHERE p.id IS NULL OR p.seed_number NOT BETWEEN 1 AND event.bracket_size)
     OR (SELECT COUNT(DISTINCT id) FROM jsonb_to_recordset(seed_plan) AS p(id uuid,seed_number integer))<>expected_players
     OR (SELECT COUNT(DISTINCT seed_number) FROM jsonb_to_recordset(seed_plan) AS p(id uuid,seed_number integer))<>expected_players
     OR EXISTS (
       SELECT 1 FROM tournament_participants tp
       LEFT JOIN jsonb_to_recordset(seed_plan) AS p(id uuid,seed_number integer,expected_seed_number integer) ON p.id=tp.id
       WHERE tp.tournament_id=event_id AND tp.status='registered'
         AND (p.id IS NULL OR (EXISTS (SELECT 1 FROM jsonb_array_elements(seed_plan) s
                                  WHERE s->>'id'=tp.id::text AND s ? 'expected_seed_number')
                            AND tp.seed_number IS DISTINCT FROM p.expected_seed_number))
     ) THEN RAISE EXCEPTION 'Tournament entrants or seeds changed; retry start'; END IF;
  UPDATE tournament_participants tp SET seed_number=p.seed_number,status='active'
    FROM jsonb_to_recordset(seed_plan) AS p(id uuid,seed_number integer)
    WHERE tp.id=p.id AND tp.tournament_id=event_id AND tp.status='registered';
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

-- Disqualified entrants keep disciplinary state and receive no place. Forfeits
-- remain distinguishable and rank after competitors who finished normally.
CREATE OR REPLACE FUNCTION begin_tournament_finalization(p_tournament uuid,p_winner uuid)
RETURNS TABLE(winner_id uuid) LANGUAGE plpgsql AS $$
DECLARE t tournaments%ROWTYPE; champion uuid;
BEGIN
  SELECT * INTO t FROM tournaments WHERE id=p_tournament FOR UPDATE;
  IF NOT FOUND OR t.status NOT IN ('in_progress','paused','completed') THEN RETURN; END IF;
  IF p_winner IS NOT NULL THEN
    SELECT user_id INTO champion FROM tournament_participants
      WHERE id=p_winner AND tournament_id=p_tournament AND status NOT IN ('disqualified','forfeited');
    IF NOT FOUND THEN RAISE EXCEPTION 'Winner is not an eligible tournament participant'; END IF;
    UPDATE tournament_participants SET status='winner',final_placement=1 WHERE id=p_winner;
  END IF;
  UPDATE tournament_participants SET status='eliminated',eliminated_at=COALESCE(eliminated_at,NOW())
    WHERE tournament_id=p_tournament AND status NOT IN ('winner','eliminated','forfeited','disqualified');
  UPDATE tournament_participants SET final_placement=NULL
    WHERE tournament_id=p_tournament AND status='disqualified';
  WITH placements AS (
    SELECT id,ROW_NUMBER() OVER(ORDER BY
      CASE status WHEN 'winner' THEN 0 WHEN 'forfeited' THEN 2 ELSE 1 END,
      elimination_round DESC NULLS LAST,total_score DESC,id)::integer AS placement
    FROM tournament_participants WHERE tournament_id=p_tournament AND status<>'disqualified'
  ) UPDATE tournament_participants p SET final_placement=placements.placement
    FROM placements WHERE p.id=placements.id;
  UPDATE tournaments SET status='completed',completed_at=COALESCE(completed_at,NOW()),
    winner_id=COALESCE(champion,t.winner_id),finalization_attempted_at=NOW(),updated_at=NOW()
    WHERE id=p_tournament;
  RETURN QUERY SELECT COALESCE(champion,t.winner_id);
END $$;
