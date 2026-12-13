-- Keep the app inbox in the same transaction as Nakama's incoming invitation.
-- A blocked, withdrawn, accepted or declined request must not remain actionable.
CREATE INDEX IF NOT EXISTS notifications_friend_request_sender
  ON notifications(user_id, (data->>'fromUserId')) WHERE type='friend_request';

CREATE OR REPLACE FUNCTION sync_friend_request_notification()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' AND OLD.state=2 THEN
    IF TG_OP='UPDATE' AND NEW.state=2 THEN RETURN NULL; END IF;
    DELETE FROM notifications WHERE type='friend_request' AND user_id=OLD.source_id
      AND data->>'fromUserId'=OLD.destination_id::text;
  END IF;
  IF TG_OP='DELETE' OR NEW.state<>2 THEN RETURN NULL; END IF;

  IF EXISTS (SELECT 1 FROM blocked_users WHERE
        (user_id=NEW.source_id AND blocked_user_id=NEW.destination_id) OR
        (user_id=NEW.destination_id AND blocked_user_id=NEW.source_id))
    OR EXISTS (SELECT 1 FROM storage WHERE user_id=NEW.source_id AND collection='settings'
        AND key='preferences' AND value->>'friendRequestNotification'='false') THEN
    RETURN NULL;
  END IF;
  INSERT INTO notifications(user_id,type,title,data)
    VALUES (NEW.source_id,'friend_request','Friend request',
      jsonb_build_object('type','friend_request','fromUserId',NEW.destination_id));
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS app_friend_request_notification ON user_edge;
CREATE TRIGGER app_friend_request_notification AFTER INSERT OR UPDATE OF state OR DELETE ON user_edge
  FOR EACH ROW EXECUTE FUNCTION sync_friend_request_notification();

-- The block is authoritative even if the native friendship API needs a retry.
CREATE OR REPLACE FUNCTION retire_blocked_invitations()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE pending_challenges SET status='auto_declined' WHERE status='pending'
    AND ((challenger_id=NEW.user_id AND challenged_id=NEW.blocked_user_id)
      OR (challenger_id=NEW.blocked_user_id AND challenged_id=NEW.user_id));
  DELETE FROM notifications WHERE type IN ('friend_request','friend_challenge')
    AND ((user_id=NEW.user_id AND data->>'fromUserId'=NEW.blocked_user_id::text)
      OR (user_id=NEW.blocked_user_id AND data->>'fromUserId'=NEW.user_id::text));
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS app_block_invitation_cleanup ON blocked_users;
CREATE TRIGGER app_block_invitation_cleanup AFTER INSERT ON blocked_users
  FOR EACH ROW EXECUTE FUNCTION retire_blocked_invitations();

-- A previous server could have failed to remove the friendship after blocking.
-- Enqueue any stranded pairs as well as jobs already scheduled for retry.
INSERT INTO blocked_relationship_cleanup(user_id,blocked_user_id)
SELECT b.user_id,b.blocked_user_id FROM blocked_users b WHERE EXISTS (
  SELECT 1 FROM user_edge e WHERE e.state IN (0,1,2) AND
    ((e.source_id=b.user_id AND e.destination_id=b.blocked_user_id)
    OR (e.source_id=b.blocked_user_id AND e.destination_id=b.user_id)))
ON CONFLICT (user_id,blocked_user_id) DO UPDATE SET next_attempt_at=now();
