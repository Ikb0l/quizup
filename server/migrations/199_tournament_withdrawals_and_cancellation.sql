-- A pre-draw withdrawal is kept for invitation history. It never enters
-- the draw, unlike a forfeit after admission (including a first-game no-show).
ALTER TABLE tournament_participants ADD COLUMN withdrawn_before_draw boolean NOT NULL DEFAULT false;

CREATE FUNCTION track_tournament_withdrawal() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status IN ('registered','checked_in','active') THEN
    NEW.withdrawn_before_draw=false;
  ELSIF NEW.status='forfeited' AND OLD.status IN ('registered','checked_in') THEN
    NEW.withdrawn_before_draw=EXISTS (
      SELECT 1 FROM tournaments WHERE id=NEW.tournament_id AND status IN ('registration','upcoming')
    );
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER tournament_withdrawal BEFORE UPDATE OF status ON tournament_participants
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION track_tournament_withdrawal();

-- Preserve historical payouts. An opening slot (including a bye) or an
-- elimination timestamp (including a later substitution) proves admission.
UPDATE tournament_participants p SET withdrawn_before_draw=true
  FROM tournaments t WHERE t.id=p.tournament_id AND t.eligibility_mode IN ('selected','mixed')
    AND t.status IN ('upcoming','registration','in_progress','paused')
    AND p.status='forfeited' AND p.matches_played=0 AND p.eliminated_at IS NULL AND NOT p.is_bot
    AND NOT EXISTS (SELECT 1 FROM tournament_matches m WHERE m.tournament_id=t.id
      AND p.id IN (m.player1_participant_id,m.player2_participant_id));

CREATE OR REPLACE FUNCTION begin_tournament_finalization_unmanaged(p_tournament uuid,p_winner uuid)
RETURNS TABLE(winner_id uuid) LANGUAGE plpgsql AS $$
DECLARE t tournaments%ROWTYPE; champion uuid;
BEGIN
  SELECT * INTO t FROM tournaments WHERE id=p_tournament FOR UPDATE;
  IF NOT FOUND OR t.status NOT IN ('in_progress','paused','completed') THEN RETURN; END IF;
  IF p_winner IS NOT NULL THEN
    SELECT user_id INTO champion FROM tournament_participants
      WHERE id=p_winner AND tournament_id=p_tournament AND NOT withdrawn_before_draw
        AND status NOT IN ('disqualified','forfeited');
    IF NOT FOUND THEN RAISE EXCEPTION 'Winner is not an eligible tournament participant'; END IF;
    UPDATE tournament_participants SET status='winner',final_placement=1 WHERE id=p_winner;
  END IF;
  UPDATE tournament_participants SET status='eliminated',eliminated_at=COALESCE(eliminated_at,NOW())
    WHERE tournament_id=p_tournament AND status NOT IN ('winner','eliminated','forfeited','disqualified');
  UPDATE tournament_participants SET final_placement=NULL
    WHERE tournament_id=p_tournament AND (status='disqualified' OR withdrawn_before_draw);
  WITH placements AS (
    SELECT id,ROW_NUMBER() OVER(ORDER BY
      CASE status WHEN 'winner' THEN 0 WHEN 'forfeited' THEN 2 ELSE 1 END,
      elimination_round DESC NULLS LAST,total_score DESC,id)::integer AS placement
    FROM tournament_participants WHERE tournament_id=p_tournament
      AND status<>'disqualified' AND NOT withdrawn_before_draw
  ) UPDATE tournament_participants p SET final_placement=placements.placement
    FROM placements WHERE p.id=placements.id;
  UPDATE tournaments SET status='completed',completed_at=COALESCE(completed_at,NOW()),
    winner_id=COALESCE(champion,t.winner_id),finalization_attempted_at=NOW(),updated_at=NOW()
    WHERE id=p_tournament;
  RETURN QUERY SELECT COALESCE(champion,t.winner_id);
END $$;

-- Keep the existing correction, publication and notice contracts. In particular,
-- a withdrawn invitee has no match baseline and cannot participate in a recount.
DO $$
DECLARE definition text; updated text; change record;
BEGIN
  FOR change IN SELECT * FROM (VALUES
    ('tournament_operations_recount(uuid)',
     'WHERE tournament_id=p_event ORDER BY id FOR UPDATE LOOP',
     'WHERE tournament_id=p_event AND NOT withdrawn_before_draw ORDER BY id FOR UPDATE LOOP'),
    ('tournament_operations_publish_snapshot(uuid)',
     'FROM tournament_participants p WHERE p.tournament_id=p_event',
     'FROM tournament_participants p WHERE p.tournament_id=p_event AND NOT p.withdrawn_before_draw'),
    ('tournament_operations_notice(uuid,text,text,jsonb,uuid,timestamptz)',
     'FROM tournament_participants p WHERE p.tournament_id=p_event',
     'FROM tournament_participants p WHERE p.tournament_id=p_event AND NOT p.withdrawn_before_draw')
  ) AS edits(signature,original,replacement) LOOP
    definition=pg_get_functiondef(change.signature::regprocedure);
    updated=replace(definition,change.original,change.replacement);
    IF updated=definition THEN RAISE EXCEPTION 'Unexpected tournament roster query in %',change.signature; END IF;
    EXECUTE updated;
  END LOOP;
END $$;

-- Direct cancellation and status-triggered cancellation share one closing
-- policy. An explicit repeat also closes a tiebreak left by an older worker.
CREATE FUNCTION close_tournament_entries(p_event uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  UPDATE tournament_matches SET status='forfeit',nakama_match_id=NULL,ready_player1=false,ready_player2=false,
    ready_at=NULL,completed_at=NOW(),winner_participant_id=NULL,forfeit_reason='tournament_cancelled',spectator_count=0
    WHERE tournament_id=p_event AND status IN ('pending','ready','in_progress','tiebreak_pending');
  UPDATE tournament_participants SET status='forfeited',eliminated_at=COALESCE(eliminated_at,NOW())
    WHERE tournament_id=p_event AND status IN ('registered','checked_in','active');
  UPDATE tournament_waitlist SET status='expired' WHERE tournament_id=p_event AND status='waiting';
END $$;

CREATE OR REPLACE FUNCTION close_cancelled_tournament() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status='cancelled' AND OLD.status IS DISTINCT FROM NEW.status THEN
    PERFORM close_tournament_entries(NEW.id);
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION cancel_tournament(p_tournament uuid) RETURNS TABLE(runtime_id text) LANGUAGE plpgsql AS $$
DECLARE current_status text;
BEGIN
  SELECT status INTO current_status FROM tournaments WHERE id=p_tournament FOR UPDATE;
  IF NOT FOUND OR current_status='completed' THEN RETURN; END IF;
  RETURN QUERY SELECT nakama_match_id::text FROM tournament_matches
    WHERE tournament_id=p_tournament AND status='in_progress' AND nakama_match_id IS NOT NULL;
  IF NOT FOUND THEN RETURN QUERY SELECT NULL::text; END IF;
  IF current_status='cancelled' THEN
    PERFORM close_tournament_entries(p_tournament);
  ELSE
    UPDATE tournaments SET status='cancelled',completed_at=COALESCE(completed_at,NOW()),updated_at=NOW() WHERE id=p_tournament;
  END IF;
END $$;
