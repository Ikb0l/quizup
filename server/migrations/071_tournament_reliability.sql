-- Durable tournament lifecycle and reward delivery. Existing claim rows do not
-- prove payout: retain them as legacy_unknown rather than replaying money.
ALTER TABLE tournaments ADD COLUMN IF NOT EXISTS paused_at timestamptz;
ALTER TABLE tournaments ADD COLUMN IF NOT EXISTS finalization_completed_at timestamptz;
ALTER TABLE tournaments ADD COLUMN IF NOT EXISTS finalization_attempted_at timestamptz;
UPDATE tournaments SET paused_at = updated_at WHERE status = 'paused' AND paused_at IS NULL;
ALTER TABLE tournament_reward_claims ADD COLUMN IF NOT EXISTS grant_status text NOT NULL DEFAULT 'legacy_unknown';
ALTER TABLE tournament_reward_claims ALTER COLUMN grant_status SET DEFAULT 'pending';
ALTER TABLE tournament_reward_claims ADD COLUMN IF NOT EXISTS granted_at timestamptz;

-- Keep internal allocation stable; public positions are ranks among waiting rows.
WITH ranked AS (
  SELECT id,ROW_NUMBER() OVER(PARTITION BY tournament_id ORDER BY position,created_at,id)::integer AS n
  FROM tournament_waitlist WHERE status='waiting'
) UPDATE tournament_waitlist w SET position=ranked.n FROM ranked WHERE w.id=ranked.id;
CREATE UNIQUE INDEX IF NOT EXISTS tournament_waitlist_waiting_position
  ON tournament_waitlist(tournament_id,position) WHERE status='waiting';

CREATE OR REPLACE FUNCTION join_tournament_waitlist(p_tournament uuid, p_user uuid, p_mmr integer)
RETURNS TABLE("position" integer, participant_id uuid) LANGUAGE plpgsql AS $$
DECLARE t tournaments%ROWTYPE; next_position integer; admitted uuid;
BEGIN
  SELECT * INTO t FROM tournaments WHERE id = p_tournament FOR UPDATE;
  IF NOT FOUND OR t.status <> 'registration' OR NOW() NOT BETWEEN t.registration_start AND t.registration_end THEN
    RAISE EXCEPTION 'Registration is not open';
  END IF;
  IF p_mmr NOT BETWEEN t.min_mmr AND t.max_mmr THEN RAISE EXCEPTION 'Rating outside tournament range'; END IF;
  IF EXISTS (SELECT 1 FROM tournament_participants WHERE tournament_id=p_tournament AND user_id=p_user) THEN
    RAISE EXCEPTION 'Already registered for this tournament';
  END IF;
  SELECT tw.position INTO next_position FROM tournament_waitlist tw
    WHERE tw.tournament_id=p_tournament AND tw.user_id=p_user AND tw.status='waiting';
  IF FOUND THEN
    RETURN QUERY SELECT COUNT(*)::integer, NULL::uuid FROM tournament_waitlist w
      WHERE w.tournament_id=p_tournament AND w.status='waiting' AND w.position<=next_position;
    RETURN;
  END IF;
  IF (SELECT COUNT(*) FROM tournament_participants WHERE tournament_id=p_tournament) < t.bracket_size THEN
    INSERT INTO tournament_participants(tournament_id,user_id,mmr_at_registration)
      VALUES(p_tournament,p_user,p_mmr) RETURNING id INTO admitted;
    RETURN QUERY SELECT 0, admitted; RETURN;
  END IF;
  -- All admissions serialize on the tournament row, including allocation and
  -- rejoining after withdrawal. Positions are monotonic and never collide.
  SELECT COALESCE(MAX(tw.position),0)+1 INTO next_position FROM tournament_waitlist tw WHERE tw.tournament_id=p_tournament;
  INSERT INTO tournament_waitlist(tournament_id,user_id,mmr_at_join,position)
    VALUES(p_tournament,p_user,p_mmr,next_position)
    ON CONFLICT(tournament_id,user_id) DO UPDATE SET status='waiting', position=EXCLUDED.position,
      mmr_at_join=EXCLUDED.mmr_at_join, created_at=NOW(), promoted_at=NULL;
  RETURN QUERY SELECT COUNT(*)::integer, NULL::uuid FROM tournament_waitlist w
    WHERE w.tournament_id=p_tournament AND w.status='waiting' AND w.position<=next_position;
END $$;

CREATE OR REPLACE FUNCTION promote_first_waitlisted() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE t tournaments%ROWTYPE; candidate tournament_waitlist%ROWTYPE; admitted uuid;
BEGIN
  SELECT * INTO t FROM tournaments WHERE id=OLD.tournament_id FOR UPDATE;
  IF NOT FOUND OR t.status NOT IN ('registration','upcoming') THEN RETURN OLD; END IF;
  FOR candidate IN SELECT * FROM tournament_waitlist WHERE tournament_id=t.id AND status='waiting'
    ORDER BY position, created_at, id FOR UPDATE
  LOOP
    IF (SELECT COUNT(*) FROM tournament_participants WHERE tournament_id=t.id) >= t.bracket_size THEN EXIT; END IF;
    IF candidate.mmr_at_join NOT BETWEEN t.min_mmr AND t.max_mmr THEN
      UPDATE tournament_waitlist SET status='expired' WHERE id=candidate.id;
      CONTINUE;
    END IF;
    admitted := NULL;
    INSERT INTO tournament_participants(tournament_id,user_id,mmr_at_registration)
      VALUES(t.id,candidate.user_id,candidate.mmr_at_join)
      ON CONFLICT(tournament_id,user_id) DO NOTHING RETURNING id INTO admitted;
    IF admitted IS NOT NULL OR EXISTS (SELECT 1 FROM tournament_participants WHERE tournament_id=t.id AND user_id=candidate.user_id) THEN
      UPDATE tournament_waitlist SET status='promoted',promoted_at=NOW() WHERE id=candidate.id;
    END IF;
    -- A conflicting existing participant consumed no vacancy: keep promoting.
    IF admitted IS NOT NULL THEN EXIT; END IF;
  END LOOP;
  RETURN OLD;
END $$;

CREATE OR REPLACE FUNCTION resume_tournament(p_tournament uuid) RETURNS TABLE(id uuid) LANGUAGE plpgsql AS $$
DECLARE pause_started timestamptz;
BEGIN
  SELECT COALESCE(paused_at,updated_at) INTO pause_started FROM tournaments WHERE tournaments.id=p_tournament AND status='paused' FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  -- Ready windows created during pause receive only their own elapsed pause.
  UPDATE tournament_matches SET ready_at=ready_at + (NOW()-GREATEST(ready_at,pause_started))
    WHERE tournament_id=p_tournament AND status='ready' AND ready_at IS NOT NULL;
  UPDATE tournaments SET status='in_progress',paused_at=NULL,updated_at=NOW() WHERE tournaments.id=p_tournament;
  RETURN QUERY SELECT p_tournament;
END $$;

CREATE OR REPLACE FUNCTION cancel_tournament(p_tournament uuid) RETURNS TABLE(runtime_id text) LANGUAGE plpgsql AS $$
DECLARE current_status text;
BEGIN
  SELECT status INTO current_status FROM tournaments WHERE id=p_tournament FOR UPDATE;
  IF NOT FOUND OR current_status='completed' THEN RETURN; END IF;
  RETURN QUERY SELECT nakama_match_id::text FROM tournament_matches
    WHERE tournament_id=p_tournament AND status='in_progress' AND nakama_match_id IS NOT NULL;
  IF NOT FOUND THEN RETURN QUERY SELECT NULL::text; END IF;
  UPDATE tournaments SET status='cancelled',completed_at=COALESCE(completed_at,NOW()),updated_at=NOW() WHERE id=p_tournament;
  UPDATE tournament_matches SET status='forfeit',nakama_match_id=NULL,ready_player1=false,ready_player2=false,
    ready_at=NULL,completed_at=NOW(),winner_participant_id=NULL,forfeit_reason='tournament_cancelled',spectator_count=0
    WHERE tournament_id=p_tournament AND status IN ('pending','ready','in_progress');
  UPDATE tournament_participants SET status='forfeited',eliminated_at=COALESCE(eliminated_at,NOW())
    WHERE tournament_id=p_tournament AND status IN ('registered','checked_in','active');
  UPDATE tournament_waitlist SET status='expired' WHERE tournament_id=p_tournament AND status='waiting';
END $$;

CREATE OR REPLACE FUNCTION grant_tournament_sql_reward(p_tournament uuid,p_user uuid,p_key text,p_type text,p_amount integer,p_badge text)
RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE claim tournament_reward_claims%ROWTYPE; new_balance integer; badge_id_value uuid;
BEGIN
  INSERT INTO tournament_reward_claims(tournament_id,user_id,reward_key,reward_type,grant_status)
    VALUES(p_tournament,p_user,p_key,p_type,'pending') ON CONFLICT DO NOTHING;
  SELECT * INTO claim FROM tournament_reward_claims
    WHERE tournament_id=p_tournament AND user_id=p_user AND reward_key=p_key AND reward_type=p_type FOR UPDATE;
  IF claim.grant_status = 'legacy_unknown' THEN RAISE EXCEPTION 'Legacy reward claim requires payout reconciliation'; END IF;
  IF claim.grant_status <> 'pending' THEN RETURN false; END IF;
  IF p_type='coins' THEN
    IF p_amount <= 0 THEN RAISE EXCEPTION 'Reward must be positive'; END IF;
    INSERT INTO user_wallets(user_id,coins,lifetime_coins_earned,updated_at) VALUES(p_user,p_amount,p_amount,NOW())
      ON CONFLICT(user_id) DO UPDATE SET coins=user_wallets.coins+p_amount,
        lifetime_coins_earned=user_wallets.lifetime_coins_earned+p_amount,updated_at=NOW()
      RETURNING coins INTO new_balance;
    INSERT INTO coin_transactions(user_id,amount,balance_after,transaction_type,reference_type,reference_id,description)
      VALUES(p_user,p_amount,new_balance,'tournament_reward','tournament',p_tournament::text,'Tournament reward ('||p_key||')');
  ELSIF p_type='badge' THEN
    SELECT id INTO badge_id_value FROM badges WHERE badge_key=p_badge AND is_active=true;
    IF NOT FOUND THEN RAISE EXCEPTION 'Tournament badge unavailable: %',p_badge; END IF;
    INSERT INTO user_badges(user_id,badge_id,earned_from,earned_metadata)
      VALUES(p_user,badge_id_value,'tournament',jsonb_build_object('tournamentId',p_tournament,'rewardKey',p_key))
      ON CONFLICT(user_id,badge_id) DO NOTHING;
  ELSE RAISE EXCEPTION 'Unsupported SQL reward type'; END IF;
  UPDATE tournament_reward_claims SET grant_status='granted',granted_at=NOW() WHERE id=claim.id;
  RETURN true;
END $$;

-- Persist final standings and completion together. Remaining external grants
-- are retried while finalization_completed_at is NULL.
CREATE OR REPLACE FUNCTION begin_tournament_finalization(p_tournament uuid,p_winner uuid)
RETURNS TABLE(winner_id uuid) LANGUAGE plpgsql AS $$
DECLARE t tournaments%ROWTYPE; champion uuid;
BEGIN
  SELECT * INTO t FROM tournaments WHERE id=p_tournament FOR UPDATE;
  IF NOT FOUND OR t.status NOT IN ('in_progress','paused','completed') THEN RETURN; END IF;
  IF p_winner IS NOT NULL THEN
    SELECT user_id INTO champion FROM tournament_participants WHERE id=p_winner AND tournament_id=p_tournament;
    IF NOT FOUND THEN RAISE EXCEPTION 'Winner is not in tournament'; END IF;
    UPDATE tournament_participants SET status='winner',final_placement=1 WHERE id=p_winner;
  END IF;
  UPDATE tournament_participants SET status='eliminated',eliminated_at=COALESCE(eliminated_at,NOW())
    WHERE tournament_id=p_tournament AND status NOT IN ('winner','eliminated','forfeited','disqualified');
  WITH placements AS (
    SELECT id,ROW_NUMBER() OVER(ORDER BY CASE WHEN status='winner' THEN 0 ELSE 1 END,
      elimination_round DESC NULLS LAST,total_score DESC,id)::integer AS placement
    FROM tournament_participants WHERE tournament_id=p_tournament
  ) UPDATE tournament_participants p SET final_placement=placements.placement FROM placements WHERE p.id=placements.id;
  UPDATE tournaments SET status='completed',completed_at=COALESCE(completed_at,NOW()),
    winner_id=COALESCE(champion,t.winner_id),finalization_attempted_at=NOW(),updated_at=NOW() WHERE id=p_tournament;
  RETURN QUERY SELECT COALESCE(champion,t.winner_id);
END $$;

CREATE OR REPLACE FUNCTION close_cancelled_tournament() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status='cancelled' AND OLD.status IS DISTINCT FROM NEW.status THEN
    UPDATE tournament_matches SET status='forfeit',nakama_match_id=NULL,ready_player1=false,ready_player2=false,
      ready_at=NULL,completed_at=NOW(),winner_participant_id=NULL,forfeit_reason='tournament_cancelled',spectator_count=0
      WHERE tournament_id=NEW.id AND status IN ('pending','ready','in_progress');
    UPDATE tournament_participants SET status='forfeited',eliminated_at=COALESCE(eliminated_at,NOW())
      WHERE tournament_id=NEW.id AND status IN ('registered','checked_in','active');
    UPDATE tournament_waitlist SET status='expired' WHERE tournament_id=NEW.id AND status='waiting';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS close_cancelled_tournament ON tournaments;
CREATE TRIGGER close_cancelled_tournament AFTER UPDATE OF status ON tournaments
  FOR EACH ROW EXECUTE FUNCTION close_cancelled_tournament();
