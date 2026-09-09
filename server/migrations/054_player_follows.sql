CREATE TABLE IF NOT EXISTS player_follows (
  follower_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  followed_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (follower_id, followed_id),
  CHECK (follower_id <> followed_id)
);
CREATE INDEX IF NOT EXISTS player_follows_following_cursor ON player_follows(follower_id, created_at DESC, followed_id DESC);
CREATE INDEX IF NOT EXISTS player_follows_followers_cursor ON player_follows(followed_id, created_at DESC, follower_id DESC);

-- Every relationship mutation uses one transaction-scoped lock for this unordered pair.
CREATE OR REPLACE FUNCTION lock_player_relationship(p_first uuid, p_second uuid)
RETURNS void LANGUAGE sql VOLATILE AS $$
  SELECT pg_advisory_xact_lock(hashtextextended('player_relationship:' || LEAST(p_first::text,p_second::text)
    || ':' || GREATEST(p_first::text,p_second::text), 0));
$$;

CREATE OR REPLACE FUNCTION set_player_follow(p_follower uuid, p_followed uuid, p_following boolean)
RETURNS boolean LANGUAGE plpgsql VOLATILE AS $$
BEGIN
  IF p_follower IS NULL OR p_followed IS NULL OR p_follower=p_followed OR p_following IS NULL THEN
    RAISE EXCEPTION 'Invalid follow target';
  END IF;
  PERFORM lock_player_relationship(p_follower,p_followed);
  IF NOT p_following THEN
    DELETE FROM player_follows WHERE follower_id=p_follower AND followed_id=p_followed;
    RETURN false;
  END IF;
  -- This query obtains a fresh snapshot after waiting for the pair lock.
  IF (SELECT COUNT(*) FROM users WHERE id IN (p_follower,p_followed)
      AND (disable_time IS NULL OR disable_time <= '1970-01-02 00:00:00 UTC')) <> 2
    OR EXISTS (SELECT 1 FROM blocked_users WHERE
      (user_id=p_follower AND blocked_user_id=p_followed) OR
      (user_id=p_followed AND blocked_user_id=p_follower)) THEN
    RAISE EXCEPTION 'Player unavailable';
  END IF;
  INSERT INTO player_follows(follower_id,followed_id) VALUES(p_follower,p_followed) ON CONFLICT DO NOTHING;
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION remove_blocked_player_follows()
RETURNS trigger LANGUAGE plpgsql VOLATILE AS $$
BEGIN
  PERFORM lock_player_relationship(NEW.user_id,NEW.blocked_user_id);
  DELETE FROM player_follows WHERE
    (follower_id=NEW.user_id AND followed_id=NEW.blocked_user_id) OR
    (follower_id=NEW.blocked_user_id AND followed_id=NEW.user_id);
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS blocked_users_remove_follows ON blocked_users;
CREATE TRIGGER blocked_users_remove_follows BEFORE INSERT OR UPDATE OF user_id,blocked_user_id ON blocked_users
  FOR EACH ROW EXECUTE FUNCTION remove_blocked_player_follows();
