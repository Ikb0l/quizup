-- Participant snapshots are independent of mutable source questions and PvP analytics.
CREATE TABLE IF NOT EXISTS player_match_archive (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  match_id text NOT NULL,
  completed_at_ms bigint NOT NULL,
  category text NOT NULL,
  mode text NOT NULL,
  result text NOT NULL,
  summary jsonb NOT NULL,
  review jsonb,
  PRIMARY KEY (user_id, match_id)
);
CREATE INDEX IF NOT EXISTS player_match_archive_cursor
  ON player_match_archive(user_id, completed_at_ms DESC, match_id DESC);
CREATE TABLE IF NOT EXISTS player_match_archive_imports (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE
);

-- The authorized profile/history RPCs remain the gateway for legacy summaries.
UPDATE storage SET read = 0
  WHERE collection = 'player_data' AND key = 'match_history' AND read <> 0;
