-- Nakama sqlExec/sqlQuery use a connection pool; separate BEGIN/COMMIT calls
-- cannot form a transaction. Commit the prepared bracket in one function call.
CREATE OR REPLACE FUNCTION initialize_tournament_bracket(
    event_id UUID, seed_plan JSONB, match_plan JSONB
) RETURNS BOOLEAN LANGUAGE plpgsql AS $$
DECLARE
    event tournaments%ROWTYPE;
    expected_players INTEGER := jsonb_array_length(seed_plan);
    affected INTEGER;
BEGIN
    SELECT * INTO event FROM tournaments WHERE id = event_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Tournament not found'; END IF;
    IF event.status = 'in_progress' AND EXISTS (
        SELECT 1 FROM tournament_matches WHERE tournament_id = event_id
    ) THEN RETURN FALSE; END IF;
    IF event.status NOT IN ('registration', 'upcoming') THEN
        RAISE EXCEPTION 'Tournament cannot start from status %', event.status;
    END IF;
    IF EXISTS (SELECT 1 FROM tournament_matches WHERE tournament_id = event_id) THEN
        RAISE EXCEPTION 'Tournament already has a bracket; inspect its state before retrying';
    END IF;
    IF expected_players < 2 OR expected_players > event.bracket_size OR jsonb_array_length(match_plan) = 0 THEN
        RAISE EXCEPTION 'Invalid tournament bracket plan';
    END IF;
    -- Lock actual entrants as well as the event. Never commit a stale roster.
    PERFORM id FROM tournament_participants WHERE tournament_id = event_id FOR UPDATE;
    IF (SELECT COUNT(*) FROM tournament_participants WHERE tournament_id = event_id AND status = 'registered') <> expected_players THEN
        RAISE EXCEPTION 'Tournament entrants changed; retry start';
    END IF;
    UPDATE tournament_participants p SET seed_number = plan.seed_number, status = 'active'
    FROM jsonb_to_recordset(seed_plan) AS plan(id UUID, seed_number INTEGER)
    WHERE p.id = plan.id AND p.tournament_id = event_id AND p.status = 'registered';
    GET DIAGNOSTICS affected = ROW_COUNT;
    IF affected <> expected_players THEN RAISE EXCEPTION 'Tournament entrants changed; retry start'; END IF;

    INSERT INTO tournament_matches (
        tournament_id, round_number, match_number, bracket_type,
        player1_participant_id, player2_participant_id, status,
        winner_participant_id, completed_at, best_of, ready_player1, ready_player2, ready_at
    )
    SELECT event_id, p.round_number, p.match_number, p.bracket_type,
        p.player1_participant_id, p.player2_participant_id, p.status,
        p.winner_participant_id, p.completed_at, p.best_of, FALSE, FALSE,
        CASE WHEN p.status = 'ready' THEN NOW() ELSE NULL END
    FROM jsonb_to_recordset(match_plan) AS p(
        round_number INTEGER, match_number INTEGER, bracket_type TEXT,
        player1_participant_id UUID, player2_participant_id UUID, status TEXT,
        winner_participant_id UUID, completed_at TIMESTAMPTZ, best_of INTEGER
    );
    UPDATE tournaments SET status = 'in_progress', current_round = 1,
        last_progression_at = NOW(), updated_at = NOW() WHERE id = event_id;
    RETURN TRUE;
END;
$$;
