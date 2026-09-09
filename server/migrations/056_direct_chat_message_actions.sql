-- Message content is mutable for its author during the first 15 minutes.
-- Reports already submitted keep their independent, immutable evidence snapshot.
ALTER TABLE direct_conversations ADD COLUMN IF NOT EXISTS last_revision bigint NOT NULL DEFAULT 0;
UPDATE direct_conversations SET last_revision=GREATEST(last_revision,last_sequence);
ALTER TABLE direct_messages ADD COLUMN IF NOT EXISTS version int NOT NULL DEFAULT 1;
ALTER TABLE direct_messages ADD COLUMN IF NOT EXISTS change_revision bigint NOT NULL DEFAULT 0;
ALTER TABLE direct_messages ADD COLUMN IF NOT EXISTS edited_at timestamptz;
ALTER TABLE direct_messages ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
ALTER TABLE direct_messages ADD COLUMN IF NOT EXISTS reply_to_id uuid REFERENCES direct_messages(id) ON DELETE SET NULL;
ALTER TABLE direct_messages ADD COLUMN IF NOT EXISTS original_body_hash text;
UPDATE direct_messages SET change_revision=sequence WHERE change_revision=0;
UPDATE direct_messages SET original_body_hash=encode(sha256(convert_to(body,'UTF8')),'hex') WHERE original_body_hash IS NULL;
ALTER TABLE direct_messages ALTER COLUMN original_body_hash SET NOT NULL;
ALTER TABLE direct_messages DROP CONSTRAINT IF EXISTS direct_messages_body_check;
ALTER TABLE direct_messages ADD CONSTRAINT direct_messages_body_check CHECK(
  (deleted_at IS NULL AND length(btrim(body)) BETWEEN 1 AND 2000) OR (deleted_at IS NOT NULL AND body=''));
CREATE INDEX IF NOT EXISTS direct_messages_changes ON direct_messages(conversation_id,change_revision);
CREATE TABLE IF NOT EXISTS direct_chat_actions (
  user_id uuid NOT NULL,
  request_id uuid NOT NULL,
  message_id uuid NOT NULL REFERENCES direct_messages(id) ON DELETE CASCADE,
  action text NOT NULL,
  expected_version int NOT NULL,
  body_hash text NOT NULL,
  PRIMARY KEY(user_id,request_id)
);
CREATE TABLE IF NOT EXISTS direct_chat_change_limits (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  minute timestamptz NOT NULL,
  attempts int NOT NULL
);

CREATE OR REPLACE FUNCTION direct_message_json(p_message direct_messages) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object('id',p_message.id,'conversationId',p_message.conversation_id,
    'sequence',p_message.sequence,'requestId',p_message.request_id,'sender',p_message.sender_identity,
    'body',p_message.body,'createdAt',to_char(p_message.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'version',p_message.version,'changeRevision',p_message.change_revision,
    'editedAt',to_char(p_message.edited_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'deletedAt',to_char(p_message.deleted_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'replyTo',(SELECT jsonb_build_object('id',r.id,'sequence',r.sequence,'body',r.body,'sender',r.sender_identity,
      'version',r.version,'deletedAt',to_char(r.deleted_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'))
      FROM direct_messages r WHERE r.id=p_message.reply_to_id));
$$;

CREATE OR REPLACE FUNCTION send_direct_message(p_sender uuid,p_peer uuid,p_request uuid,p_body text,p_reply uuid)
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
    IF v_message.original_body_hash<>encode(sha256(convert_to(p_body,'UTF8')),'hex') OR v_message.reply_to_id IS DISTINCT FROM p_reply OR NOT EXISTS(SELECT 1 FROM direct_conversations WHERE id=v_message.conversation_id
      AND user_low=LEAST(p_sender,p_peer) AND user_high=GREATEST(p_sender,p_peer)) THEN
      RAISE EXCEPTION 'Request ID already used';
    END IF;
    RETURN jsonb_build_object('message',direct_message_json(v_message),'duplicate',true);
  END IF;
  -- VOLATILE PL/pgSQL obtains a new snapshot after waiting for the relationship lock.
  v_permission := direct_chat_permission(p_sender,p_peer);
  IF v_permission='unavailable' THEN RAISE EXCEPTION 'Chat unavailable'; END IF;
  IF v_permission<>'allowed' THEN RAISE EXCEPTION 'Mutual friends required'; END IF;
  IF p_reply IS NOT NULL AND NOT EXISTS(SELECT 1 FROM direct_messages m JOIN direct_conversations c ON c.id=m.conversation_id
    WHERE m.id=p_reply AND m.deleted_at IS NULL AND c.user_low=LEAST(p_sender,p_peer) AND c.user_high=GREATEST(p_sender,p_peer)) THEN
    RAISE EXCEPTION 'Reply unavailable';
  END IF;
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
  UPDATE direct_conversations SET last_sequence=last_sequence+1,last_revision=last_revision+1,last_message_at=clock_timestamp()
    WHERE user_low=LEAST(p_sender,p_peer) AND user_high=GREATEST(p_sender,p_peer) RETURNING * INTO v_conversation;
  INSERT INTO direct_messages(conversation_id,sequence,sender_id,sender_identity,request_id,body,created_at,original_body_hash,reply_to_id,change_revision)
    VALUES(v_conversation.id,v_conversation.last_sequence,p_sender,v_sender,p_request,p_body,v_conversation.last_message_at,encode(sha256(convert_to(p_body,'UTF8')),'hex'),p_reply,v_conversation.last_revision)
    RETURNING * INTO v_message;
  RETURN jsonb_build_object('message',direct_message_json(v_message),'duplicate',false);
END;
$$;

-- Keep the original four-argument entry point for existing callers.
CREATE OR REPLACE FUNCTION send_direct_message(p_sender uuid,p_peer uuid,p_request uuid,p_body text)
RETURNS jsonb LANGUAGE sql VOLATILE AS $$ SELECT send_direct_message(p_sender,p_peer,p_request,p_body,NULL::uuid); $$;

CREATE OR REPLACE FUNCTION mutate_direct_message(p_owner uuid,p_peer uuid,p_message uuid,p_request uuid,
  p_version int,p_action text,p_body text) RETURNS jsonb LANGUAGE plpgsql VOLATILE AS $$
DECLARE
  v_message direct_messages%ROWTYPE;
  v_previous direct_chat_actions%ROWTYPE;
  v_revision bigint;
  v_attempts int;
  v_hash text;
BEGIN
  IF p_owner IS NULL OR p_peer IS NULL OR p_owner=p_peer OR p_message IS NULL OR p_request IS NULL
    OR p_version IS NULL OR p_version<1 OR p_action IS NULL OR p_action NOT IN('edit','delete') OR p_body IS NULL
    OR (p_action='edit' AND length(btrim(p_body)) NOT BETWEEN 1 AND 2000) OR (p_action='delete' AND p_body<>'') THEN
    RAISE EXCEPTION 'Invalid message action';
  END IF;
  PERFORM lock_player_relationship(p_owner,p_peer);
  SELECT m.* INTO v_message FROM direct_messages m JOIN direct_conversations c ON c.id=m.conversation_id
    WHERE m.id=p_message AND m.sender_id=p_owner AND c.user_low=LEAST(p_owner,p_peer) AND c.user_high=GREATEST(p_owner,p_peer)
    FOR UPDATE OF m;
  IF NOT FOUND THEN RAISE EXCEPTION 'Message unavailable'; END IF;
  v_hash := encode(sha256(convert_to(p_body,'UTF8')),'hex');
  SELECT * INTO v_previous FROM direct_chat_actions WHERE user_id=p_owner AND request_id=p_request;
  IF FOUND THEN
    IF v_previous.message_id<>p_message OR v_previous.action<>p_action OR v_previous.expected_version<>p_version OR v_previous.body_hash<>v_hash THEN
      RAISE EXCEPTION 'Request ID already used';
    END IF;
    RETURN jsonb_build_object('message',direct_message_json(v_message),'duplicate',true);
  END IF;
  IF v_message.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'Message deleted'; END IF;
  IF clock_timestamp()>=v_message.created_at+interval '15 minutes' THEN RAISE EXCEPTION '15 minute window ended'; END IF;
  IF v_message.version<>p_version THEN RAISE EXCEPTION 'Message changed'; END IF;
  IF p_action='edit' AND direct_chat_permission(p_owner,p_peer)<>'allowed' THEN RAISE EXCEPTION 'Chat unavailable'; END IF;
  INSERT INTO direct_chat_change_limits(user_id,minute,attempts) VALUES(p_owner,date_trunc('minute',clock_timestamp()),1)
    ON CONFLICT(user_id) DO UPDATE SET minute=EXCLUDED.minute,
      attempts=CASE WHEN direct_chat_change_limits.minute=EXCLUDED.minute THEN direct_chat_change_limits.attempts+1 ELSE 1 END
    RETURNING attempts INTO v_attempts;
  IF v_attempts>60 THEN RAISE EXCEPTION 'Message limit reached'; END IF;
  UPDATE direct_conversations SET last_revision=last_revision+1 WHERE id=v_message.conversation_id RETURNING last_revision INTO v_revision;
  UPDATE direct_messages SET body=CASE WHEN p_action='delete' THEN '' ELSE p_body END,
    deleted_at=CASE WHEN p_action='delete' THEN clock_timestamp() ELSE NULL END,
    edited_at=CASE WHEN p_action='edit' THEN clock_timestamp() ELSE edited_at END,
    version=version+1,change_revision=v_revision WHERE id=p_message RETURNING * INTO v_message;
  INSERT INTO direct_chat_actions VALUES(p_owner,p_request,p_message,p_action,p_version,v_hash);
  RETURN jsonb_build_object('message',direct_message_json(v_message),'duplicate',false);
END;
$$;
