-- Personal history is account state. Shared conversation/message rows remain intact.
CREATE TABLE IF NOT EXISTS direct_chat_members (
  conversation_id uuid NOT NULL REFERENCES direct_conversations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  cleared_through bigint NOT NULL DEFAULT 0 CHECK(cleared_through>=0),
  hidden_through bigint CHECK(hidden_through>=0),
  version bigint NOT NULL DEFAULT 0 CHECK(version BETWEEN 0 AND 9007199254740990),
  draft_epoch bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(conversation_id,user_id)
);
CREATE TABLE IF NOT EXISTS direct_chat_hidden_messages (
  message_id uuid NOT NULL REFERENCES direct_messages(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  change_revision bigint NOT NULL,
  PRIMARY KEY(message_id,user_id)
);
-- Keep receipts for the lifetime of the conversation: an old retry must not clear new history.
CREATE TABLE IF NOT EXISTS direct_chat_member_actions (
  user_id uuid NOT NULL,
  request_id uuid NOT NULL,
  conversation_id uuid NOT NULL REFERENCES direct_conversations(id) ON DELETE CASCADE,
  expected_version bigint NOT NULL,
  action text NOT NULL,
  through_sequence bigint,
  message_id uuid,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(user_id,request_id)
);

CREATE OR REPLACE FUNCTION direct_message_visible(p_message direct_messages,p_owner uuid)
RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS(SELECT 1 FROM direct_conversations c
    LEFT JOIN direct_chat_members s ON s.conversation_id=c.id AND s.user_id=p_owner
    WHERE c.id=p_message.conversation_id AND p_owner IN(c.user_low,c.user_high)
      AND p_message.sequence>COALESCE(s.cleared_through,0))
    AND NOT EXISTS(SELECT 1 FROM direct_chat_hidden_messages h WHERE h.message_id=p_message.id AND h.user_id=p_owner);
$$;

CREATE OR REPLACE FUNCTION direct_message_json(p_message direct_messages,p_owner uuid)
RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN direct_message_visible(p_message,p_owner) THEN
    direct_message_json(p_message) || jsonb_build_object('replyTo',
      CASE WHEN p_message.reply_to_id IS NULL OR p_message.deleted_at IS NOT NULL THEN NULL
      ELSE (SELECT CASE WHEN direct_message_visible(r,p_owner) THEN
        jsonb_build_object('id',r.id,'sequence',r.sequence,'body',r.body,'sender',r.sender_identity,
          'version',r.version,'deletedAt',to_char(r.deleted_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'))
        ELSE jsonb_build_object('id',r.id,'unavailable',true) END FROM direct_messages r WHERE r.id=p_message.reply_to_id)
      END) ELSE NULL END;
$$;

CREATE OR REPLACE FUNCTION direct_chat_summary(p_conversation direct_conversations,p_owner uuid)
RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object('id',p_conversation.id,
    'peerId',CASE WHEN p_owner=p_conversation.user_low THEN p_conversation.user_high ELSE p_conversation.user_low END,
    'peer',CASE WHEN u.id IS NULL OR direct_chat_permission(p_owner,u.id)='unavailable'
      THEN CASE WHEN p_owner=p_conversation.user_low THEN p_conversation.identity_high ELSE p_conversation.identity_low END
      ELSE jsonb_build_object('userId',u.id,'username',u.username,'displayName',COALESCE(NULLIF(u.display_name,''),u.username),'avatarUrl',COALESCE(u.avatar_url,'')) END,
    'permission',direct_chat_permission(p_owner,CASE WHEN p_owner=p_conversation.user_low THEN p_conversation.user_high ELSE p_conversation.user_low END),
    'lastSequence',p_conversation.last_sequence,'lastRevision',p_conversation.last_revision,
    'readSequence',COALESCE(r.read_sequence,0),'stateVersion',COALESCE(s.version,0),
    'clearedThrough',COALESCE(s.cleared_through,0),'draftEpoch',COALESCE(s.draft_epoch,0),
    'inboxHidden',s.hidden_through IS NOT NULL AND (latest.sequence IS NULL OR latest.sequence<=s.hidden_through),
    'unreadCount',(SELECT COUNT(*) FROM direct_messages m WHERE m.conversation_id=p_conversation.id
      AND m.sender_id<>p_owner AND m.deleted_at IS NULL AND m.sequence>COALESCE(r.read_sequence,0) AND direct_message_visible(m,p_owner)),
    'lastMessage',direct_message_json(latest::direct_messages,p_owner),
    'updatedAt',to_char(COALESCE(latest.created_at,s.updated_at,p_conversation.last_message_at) AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'))
  FROM (SELECT 1) seed
  LEFT JOIN users u ON u.id=CASE WHEN p_owner=p_conversation.user_low THEN p_conversation.user_high ELSE p_conversation.user_low END
  LEFT JOIN direct_chat_members s ON s.conversation_id=p_conversation.id AND s.user_id=p_owner
  LEFT JOIN direct_chat_reads r ON r.conversation_id=p_conversation.id AND r.user_id=p_owner
  LEFT JOIN LATERAL (SELECT m.* FROM direct_messages m WHERE m.conversation_id=p_conversation.id AND direct_message_visible(m,p_owner)
    ORDER BY m.sequence DESC LIMIT 1) latest ON true
  WHERE p_owner IN(p_conversation.user_low,p_conversation.user_high);
$$;

CREATE OR REPLACE FUNCTION direct_chat_message_receipt(p_message uuid,p_owner uuid,p_duplicate boolean)
RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object('messageId',m.id,'requestId',m.request_id,'message',direct_message_json(m,p_owner),
    'conversation',direct_chat_summary(c,p_owner),'duplicate',p_duplicate)
  FROM direct_messages m JOIN direct_conversations c ON c.id=m.conversation_id
  WHERE m.id=p_message AND p_owner IN(c.user_low,c.user_high);
$$;

-- Wrap the already-tested text persistence/time-window routines with owner-aware receipts.
DO $$ BEGIN
  IF to_regprocedure(format('%I.send_direct_message_content(uuid,uuid,uuid,text,uuid)',current_schema())) IS NULL THEN
    ALTER FUNCTION send_direct_message(uuid,uuid,uuid,text,uuid) RENAME TO send_direct_message_content;
  END IF;
  IF to_regprocedure(format('%I.mutate_direct_message_content(uuid,uuid,uuid,uuid,integer,text,text)',current_schema())) IS NULL THEN
    ALTER FUNCTION mutate_direct_message(uuid,uuid,uuid,uuid,integer,text,text) RENAME TO mutate_direct_message_content;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION send_direct_message(p_sender uuid,p_peer uuid,p_request uuid,p_body text,p_reply uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE AS $$
DECLARE v_result jsonb;
BEGIN
  PERFORM lock_player_relationship(p_sender,p_peer);
  IF p_reply IS NOT NULL AND NOT EXISTS(SELECT 1 FROM direct_messages WHERE sender_id=p_sender AND request_id=p_request)
    AND NOT EXISTS(SELECT 1 FROM direct_messages m WHERE m.id=p_reply AND direct_message_visible(m,p_sender)) THEN
    RAISE EXCEPTION 'Reply unavailable';
  END IF;
  v_result := send_direct_message_content(p_sender,p_peer,p_request,p_body,p_reply);
  RETURN direct_chat_message_receipt((v_result->'message'->>'id')::uuid,p_sender,(v_result->>'duplicate')::boolean);
END;
$$;
CREATE OR REPLACE FUNCTION send_direct_message(p_sender uuid,p_peer uuid,p_request uuid,p_body text)
RETURNS jsonb LANGUAGE sql VOLATILE AS $$ SELECT send_direct_message(p_sender,p_peer,p_request,p_body,NULL::uuid); $$;

CREATE OR REPLACE FUNCTION mutate_direct_message(p_owner uuid,p_peer uuid,p_message uuid,p_request uuid,
  p_version int,p_action text,p_body text) RETURNS jsonb LANGUAGE plpgsql VOLATILE AS $$
DECLARE v_result jsonb;
BEGIN
  PERFORM lock_player_relationship(p_owner,p_peer);
  IF NOT EXISTS(SELECT 1 FROM direct_chat_actions WHERE user_id=p_owner AND request_id=p_request)
    AND NOT EXISTS(SELECT 1 FROM direct_messages m WHERE m.id=p_message AND direct_message_visible(m,p_owner)) THEN
    RAISE EXCEPTION 'Message unavailable';
  END IF;
  v_result := mutate_direct_message_content(p_owner,p_peer,p_message,p_request,p_version,p_action,p_body);
  RETURN direct_chat_message_receipt(p_message,p_owner,(v_result->>'duplicate')::boolean);
END;
$$;

CREATE OR REPLACE FUNCTION manage_direct_chat(p_owner uuid,p_peer uuid,p_request uuid,p_version bigint,
  p_action text,p_through bigint,p_message uuid) RETURNS jsonb LANGUAGE plpgsql VOLATILE AS $$
DECLARE
  v_conversation direct_conversations%ROWTYPE;
  v_state direct_chat_members%ROWTYPE;
  v_previous direct_chat_member_actions%ROWTYPE;
  v_revision bigint;
  v_attempts int;
BEGIN
  IF p_owner IS NULL OR p_peer IS NULL OR p_owner=p_peer OR p_request IS NULL OR p_version IS NULL OR p_version<0
    OR p_action IS NULL OR p_action NOT IN('hide_message','clear','delete','restore')
    OR (p_action='hide_message' AND (p_message IS NULL OR p_through IS NOT NULL))
    OR (p_action IN('clear','delete') AND (p_through IS NULL OR p_message IS NOT NULL))
    OR (p_action='restore' AND (p_message IS NOT NULL OR p_through IS NOT NULL)) THEN
    RAISE EXCEPTION 'Invalid chat action';
  END IF;
  PERFORM lock_player_relationship(p_owner,p_peer);
  SELECT * INTO v_conversation FROM direct_conversations
    WHERE user_low=LEAST(p_owner,p_peer) AND user_high=GREATEST(p_owner,p_peer) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Chat unavailable'; END IF;
  SELECT * INTO v_previous FROM direct_chat_member_actions WHERE user_id=p_owner AND request_id=p_request;
  IF FOUND THEN
    IF v_previous.conversation_id<>v_conversation.id OR v_previous.action<>p_action OR v_previous.expected_version<>p_version
      OR v_previous.through_sequence IS DISTINCT FROM p_through OR v_previous.message_id IS DISTINCT FROM p_message THEN
      RAISE EXCEPTION 'Request ID already used';
    END IF;
    RETURN jsonb_build_object('conversation',direct_chat_summary(v_conversation,p_owner),'duplicate',true);
  END IF;
  INSERT INTO direct_chat_members(conversation_id,user_id) VALUES(v_conversation.id,p_owner) ON CONFLICT DO NOTHING;
  SELECT * INTO v_state FROM direct_chat_members WHERE conversation_id=v_conversation.id AND user_id=p_owner FOR UPDATE;
  IF v_state.version<>p_version THEN RAISE EXCEPTION 'Chat changed'; END IF;
  IF p_action IN('clear','delete') AND (p_through<0 OR p_through>v_conversation.last_sequence) THEN RAISE EXCEPTION 'Invalid history boundary'; END IF;
  IF p_action='hide_message' AND NOT EXISTS(SELECT 1 FROM direct_messages m
    WHERE m.id=p_message AND m.conversation_id=v_conversation.id AND direct_message_visible(m,p_owner)) THEN
    RAISE EXCEPTION 'Message unavailable';
  END IF;
  INSERT INTO direct_chat_change_limits(user_id,minute,attempts) VALUES(p_owner,date_trunc('minute',clock_timestamp()),1)
    ON CONFLICT(user_id) DO UPDATE SET minute=EXCLUDED.minute,
      attempts=CASE WHEN direct_chat_change_limits.minute=EXCLUDED.minute THEN direct_chat_change_limits.attempts+1 ELSE 1 END
    RETURNING attempts INTO v_attempts;
  IF v_attempts>60 THEN RAISE EXCEPTION 'Message limit reached'; END IF;
  UPDATE direct_conversations SET last_revision=last_revision+1 WHERE id=v_conversation.id RETURNING * INTO v_conversation;
  v_revision := v_conversation.last_revision;
  IF p_action='hide_message' THEN
    INSERT INTO direct_chat_hidden_messages VALUES(p_message,p_owner,v_revision) ON CONFLICT DO NOTHING;
  END IF;
  UPDATE direct_chat_members SET version=version+1,updated_at=clock_timestamp(),
    cleared_through=CASE WHEN p_action IN('clear','delete') THEN GREATEST(cleared_through,p_through) ELSE cleared_through END,
    hidden_through=CASE WHEN p_action='delete' THEN GREATEST(cleared_through,p_through)
      WHEN p_action IN('clear','restore') THEN NULL ELSE hidden_through END,
    draft_epoch=draft_epoch+CASE WHEN p_action='delete' THEN 1 ELSE 0 END
    WHERE conversation_id=v_conversation.id AND user_id=p_owner;
  INSERT INTO direct_chat_member_actions(user_id,request_id,conversation_id,expected_version,action,through_sequence,message_id)
    VALUES(p_owner,p_request,v_conversation.id,p_version,p_action,p_through,p_message);
  RETURN jsonb_build_object('conversation',direct_chat_summary(v_conversation,p_owner),'duplicate',false);
END;
$$;
