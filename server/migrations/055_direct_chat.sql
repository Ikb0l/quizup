-- Participant IDs and identity snapshots deliberately survive account deletion.
-- Only authenticated surviving participants can retrieve the retained conversation.
CREATE TABLE IF NOT EXISTS direct_conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_low uuid NOT NULL,
  user_high uuid NOT NULL,
  identity_low jsonb NOT NULL,
  identity_high jsonb NOT NULL,
  last_sequence bigint NOT NULL DEFAULT 0 CHECK(last_sequence BETWEEN 0 AND 9007199254740990),
  last_message_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(user_low,user_high), CHECK(user_low<user_high)
);
CREATE INDEX IF NOT EXISTS direct_conversations_low_cursor ON direct_conversations(user_low,last_message_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS direct_conversations_high_cursor ON direct_conversations(user_high,last_message_at DESC,id DESC);
CREATE TABLE IF NOT EXISTS direct_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES direct_conversations(id) ON DELETE CASCADE,
  sequence bigint NOT NULL,
  sender_id uuid NOT NULL,
  sender_identity jsonb NOT NULL,
  request_id uuid NOT NULL,
  body text NOT NULL CHECK(length(btrim(body)) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(conversation_id,sequence), UNIQUE(sender_id,request_id)
);
CREATE TABLE IF NOT EXISTS direct_chat_reads (
  conversation_id uuid NOT NULL REFERENCES direct_conversations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  read_sequence bigint NOT NULL DEFAULT 0,
  PRIMARY KEY(conversation_id,user_id)
);
CREATE TABLE IF NOT EXISTS direct_chat_send_limits (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  minute timestamptz NOT NULL,
  attempts int NOT NULL
);

-- Native friendship/block APIs and app RPCs must share the send serialization boundary.
CREATE OR REPLACE FUNCTION lock_direct_chat_friendship() RETURNS trigger LANGUAGE plpgsql VOLATILE AS $$
BEGIN
  IF TG_OP='DELETE' THEN
    PERFORM lock_player_relationship(OLD.source_id,OLD.destination_id);
    RETURN OLD;
  END IF;
  PERFORM lock_player_relationship(NEW.source_id,NEW.destination_id);
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS user_edge_direct_chat_lock ON user_edge;
CREATE TRIGGER user_edge_direct_chat_lock BEFORE INSERT OR UPDATE OR DELETE ON user_edge
  FOR EACH ROW EXECUTE FUNCTION lock_direct_chat_friendship();

CREATE OR REPLACE FUNCTION direct_chat_permission(p_owner uuid,p_peer uuid) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT CASE
    WHEN p_owner=p_peer OR (SELECT COUNT(*) FROM users WHERE id IN(p_owner,p_peer)
      AND (disable_time IS NULL OR disable_time<='1970-01-02 00:00:00 UTC'))<>2
      OR EXISTS(SELECT 1 FROM blocked_users WHERE (user_id=p_owner AND blocked_user_id=p_peer)
        OR (user_id=p_peer AND blocked_user_id=p_owner)) THEN 'unavailable'
    WHEN (SELECT COUNT(*) FROM user_edge WHERE state=0 AND
      ((source_id=p_owner AND destination_id=p_peer) OR (source_id=p_peer AND destination_id=p_owner)))<>2 THEN 'friends_required'
    ELSE 'allowed' END;
$$;

CREATE OR REPLACE FUNCTION direct_message_json(p_message direct_messages) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_build_object('id',p_message.id,'conversationId',p_message.conversation_id,
    'sequence',p_message.sequence,'requestId',p_message.request_id,'sender',p_message.sender_identity,
    'body',p_message.body,'createdAt',to_char(p_message.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'));
$$;

CREATE OR REPLACE FUNCTION send_direct_message(p_sender uuid,p_peer uuid,p_request uuid,p_body text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE AS $$
DECLARE
  v_message direct_messages%ROWTYPE;
  v_conversation direct_conversations%ROWTYPE;
  v_sender jsonb;
  v_peer jsonb;
  v_permission text;
  v_attempts int;
BEGIN
  IF p_sender IS NULL OR p_peer IS NULL OR p_request IS NULL OR p_sender=p_peer
    OR p_body IS NULL OR length(btrim(p_body)) NOT BETWEEN 1 AND 2000 THEN
    RAISE EXCEPTION 'Invalid message';
  END IF;
  PERFORM lock_player_relationship(p_sender,p_peer);
  SELECT * INTO v_message FROM direct_messages WHERE sender_id=p_sender AND request_id=p_request;
  IF FOUND THEN
    IF v_message.body<>p_body OR NOT EXISTS(SELECT 1 FROM direct_conversations WHERE id=v_message.conversation_id
      AND user_low=LEAST(p_sender,p_peer) AND user_high=GREATEST(p_sender,p_peer)) THEN
      RAISE EXCEPTION 'Request ID already used';
    END IF;
    RETURN jsonb_build_object('message',direct_message_json(v_message),'duplicate',true);
  END IF;
  -- VOLATILE PL/pgSQL obtains a new snapshot after waiting for the relationship lock.
  v_permission := direct_chat_permission(p_sender,p_peer);
  IF v_permission='unavailable' THEN RAISE EXCEPTION 'Chat unavailable'; END IF;
  IF v_permission<>'allowed' THEN RAISE EXCEPTION 'Mutual friends required'; END IF;
  INSERT INTO direct_chat_send_limits(user_id,minute,attempts) VALUES(p_sender,date_trunc('minute',clock_timestamp()),1)
    ON CONFLICT(user_id) DO UPDATE SET minute=EXCLUDED.minute,
      attempts=CASE WHEN direct_chat_send_limits.minute=EXCLUDED.minute THEN direct_chat_send_limits.attempts+1 ELSE 1 END
    RETURNING attempts INTO v_attempts;
  IF v_attempts>30 THEN RAISE EXCEPTION 'Message limit reached'; END IF;
  SELECT jsonb_build_object('userId',id,'username',username,'displayName',COALESCE(NULLIF(display_name,''),username),
    'avatarUrl',COALESCE(avatar_url,'')) INTO v_sender FROM users WHERE id=p_sender;
  SELECT jsonb_build_object('userId',id,'username',username,'displayName',COALESCE(NULLIF(display_name,''),username),
    'avatarUrl',COALESCE(avatar_url,'')) INTO v_peer FROM users WHERE id=p_peer;
  INSERT INTO direct_conversations(user_low,user_high,identity_low,identity_high)
    VALUES(LEAST(p_sender,p_peer),GREATEST(p_sender,p_peer),
      CASE WHEN p_sender<p_peer THEN v_sender ELSE v_peer END,
      CASE WHEN p_sender<p_peer THEN v_peer ELSE v_sender END)
    ON CONFLICT(user_low,user_high) DO NOTHING;
  UPDATE direct_conversations SET last_sequence=last_sequence+1,last_message_at=clock_timestamp()
    WHERE user_low=LEAST(p_sender,p_peer) AND user_high=GREATEST(p_sender,p_peer) RETURNING * INTO v_conversation;
  INSERT INTO direct_messages(conversation_id,sequence,sender_id,sender_identity,request_id,body,created_at)
    VALUES(v_conversation.id,v_conversation.last_sequence,p_sender,v_sender,p_request,p_body,v_conversation.last_message_at)
    RETURNING * INTO v_message;
  RETURN jsonb_build_object('message',direct_message_json(v_message),'duplicate',false);
END;
$$;
