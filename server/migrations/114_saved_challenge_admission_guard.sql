-- Native storage CAS can have read its version before SQL start commits. It
-- then waits for the owner row and could overwrite an unchanged version. This
-- trigger reads the committed attempt after obtaining that same row lock.
CREATE FUNCTION guard_saved_challenge_game_owner() RETURNS trigger LANGUAGE plpgsql VOLATILE AS $$
DECLARE target_user uuid; active_challenge uuid;
BEGIN
  IF TG_OP='DELETE' THEN
    IF OLD.collection<>'player_state' OR OLD.key<>'game_state' THEN RETURN OLD; END IF;
    target_user:=OLD.user_id;
  ELSE
    IF NEW.collection<>'player_state' OR NEW.key<>'game_state' THEN RETURN NEW; END IF;
    target_user:=NEW.user_id;
  END IF;
  SELECT challenge_id INTO active_challenge FROM saved_challenge_attempts
    WHERE user_id=target_user AND status='in_progress' AND completion_deadline_at>clock_timestamp()
    LIMIT 1;
  IF FOUND THEN
    IF TG_OP='DELETE' THEN
      RAISE EXCEPTION 'Finish your saved challenge before starting another game';
    ELSIF NEW.value->>'phase' IS DISTINCT FROM 'saved_challenge'
      OR NEW.value->>'matchId' IS DISTINCT FROM ('saved_challenge:'||active_challenge::text) THEN
      RAISE EXCEPTION 'Finish your saved challenge before starting another game';
    END IF;
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER guard_saved_challenge_game_owner
  BEFORE INSERT OR UPDATE OR DELETE ON storage
  FOR EACH ROW EXECUTE FUNCTION guard_saved_challenge_game_owner();
