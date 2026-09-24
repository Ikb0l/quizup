-- Match history and per-user daily counters remain exact and receipt guarded.
-- The dashboard reads the latest match timestamp from the existing
-- idx_match_history_completed index. Updating one pipeline row from every
-- match serialized otherwise independent completions on that row lock.
CREATE OR REPLACE FUNCTION record_match_activity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO analytics_match_activity_receipts(history_id) VALUES(NEW.id) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN NEW; END IF;
  INSERT INTO user_activity_daily(user_id,activity_date,session_count,matches_played,matches_won)
  SELECT u.id,(NEW.completed_at AT TIME ZONE 'UTC')::date,0,1,
    CASE WHEN NEW.winner_id=u.id THEN 1 ELSE 0 END
  FROM users u WHERE u.id IN (NEW.player1_id,NEW.player2_id)
  ON CONFLICT(user_id,activity_date) DO UPDATE SET
    matches_played=user_activity_daily.matches_played+1,
    matches_won=user_activity_daily.matches_won+EXCLUDED.matches_won;
  RETURN NEW;
END;
$$;
