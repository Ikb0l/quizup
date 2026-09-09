ALTER TABLE direct_chat_members ADD COLUMN IF NOT EXISTS archived boolean NOT NULL DEFAULT false;
ALTER TABLE direct_chat_members ADD COLUMN IF NOT EXISTS pinned_at timestamptz;
ALTER TABLE direct_chat_members ADD COLUMN IF NOT EXISTS muted_until timestamptz;
ALTER TABLE direct_chat_members ADD COLUMN IF NOT EXISTS unread_reminder boolean NOT NULL DEFAULT false;
ALTER TABLE direct_chat_member_actions ADD COLUMN IF NOT EXISTS value text;
CREATE INDEX IF NOT EXISTS direct_chat_member_pins ON direct_chat_members(user_id,pinned_at) WHERE pinned_at IS NOT NULL;

DO $$ BEGIN
  IF to_regprocedure(format('%I.direct_chat_summary_visibility(%I.direct_conversations,uuid)',current_schema(),current_schema())) IS NULL THEN
    ALTER FUNCTION direct_chat_summary(direct_conversations,uuid) RENAME TO direct_chat_summary_visibility;
  END IF;
  IF to_regprocedure(format('%I.manage_direct_chat_history(uuid,uuid,uuid,bigint,text,bigint,uuid)',current_schema())) IS NULL THEN
    ALTER FUNCTION manage_direct_chat(uuid,uuid,uuid,bigint,text,bigint,uuid) RENAME TO manage_direct_chat_history;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION direct_chat_summary(p_conversation direct_conversations,p_owner uuid)
RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT direct_chat_summary_visibility(p_conversation,p_owner) || jsonb_build_object(
    'archived',COALESCE(s.archived,false),'unreadReminder',COALESCE(s.unread_reminder,false),
    'pinnedAt',to_char(s.pinned_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'muted',COALESCE(s.muted_until>statement_timestamp(),false),
    'mutedUntil',CASE WHEN s.muted_until='infinity'::timestamptz THEN 'forever'
      ELSE to_char(s.muted_until AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') END)
  FROM (SELECT 1) seed LEFT JOIN direct_chat_members s ON s.conversation_id=p_conversation.id AND s.user_id=p_owner;
$$;

CREATE OR REPLACE FUNCTION manage_direct_chat(p_owner uuid,p_peer uuid,p_request uuid,p_version bigint,
  p_action text,p_through bigint,p_message uuid) RETURNS jsonb LANGUAGE plpgsql VOLATILE AS $$
DECLARE v_result jsonb; v_conversation direct_conversations%ROWTYPE;
BEGIN
  v_result := manage_direct_chat_history(p_owner,p_peer,p_request,p_version,p_action,p_through,p_message);
  IF NOT (v_result->>'duplicate')::boolean AND p_action IN('delete','clear') THEN
    UPDATE direct_chat_members SET unread_reminder=false,
      archived=CASE WHEN p_action='delete' THEN false ELSE archived END,
      pinned_at=CASE WHEN p_action='delete' THEN NULL ELSE pinned_at END
      WHERE conversation_id=(v_result->'conversation'->>'id')::uuid AND user_id=p_owner;
    SELECT * INTO v_conversation FROM direct_conversations WHERE id=(v_result->'conversation'->>'id')::uuid;
    v_result := v_result || jsonb_build_object('conversation',direct_chat_summary(v_conversation,p_owner));
  END IF;
  RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION set_direct_chat_preference(p_owner uuid,p_peer uuid,p_request uuid,p_version bigint,
  p_action text,p_value text,p_through bigint) RETURNS jsonb LANGUAGE plpgsql VOLATILE AS $$
DECLARE
  v_conversation direct_conversations%ROWTYPE;
  v_state direct_chat_members%ROWTYPE;
  v_previous direct_chat_member_actions%ROWTYPE;
  v_attempts int;
BEGIN
  IF p_owner IS NULL OR p_peer IS NULL OR p_owner=p_peer OR p_request IS NULL OR p_version IS NULL OR p_version<0
    OR p_action IS NULL OR p_action NOT IN('archive','pin','mute','reminder','read')
    OR (p_action IN('archive','pin','reminder') AND (p_value IS NULL OR p_value NOT IN('true','false')))
    OR (p_action='mute' AND (p_value IS NULL OR p_value NOT IN('off','60','480','forever')))
    OR (p_action='read' AND (p_value IS NOT NULL OR p_through IS NULL))
    OR (p_action<>'read' AND p_through IS NOT NULL) THEN RAISE EXCEPTION 'Invalid chat preference'; END IF;
  PERFORM lock_player_relationship(p_owner,p_peer);
  -- Serialize pin-cap checks across different conversations belonging to this owner.
  PERFORM pg_advisory_xact_lock(hashtextextended('direct-chat-owner:' || p_owner::text,0));
  SELECT * INTO v_conversation FROM direct_conversations
    WHERE user_low=LEAST(p_owner,p_peer) AND user_high=GREATEST(p_owner,p_peer) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Chat unavailable'; END IF;
  SELECT * INTO v_previous FROM direct_chat_member_actions WHERE user_id=p_owner AND request_id=p_request;
  IF FOUND THEN
    IF v_previous.conversation_id<>v_conversation.id OR v_previous.expected_version<>p_version OR v_previous.action<>p_action
      OR v_previous.value IS DISTINCT FROM p_value OR v_previous.through_sequence IS DISTINCT FROM p_through THEN
      RAISE EXCEPTION 'Request ID already used';
    END IF;
    RETURN jsonb_build_object('conversation',direct_chat_summary(v_conversation,p_owner),'duplicate',true);
  END IF;
  INSERT INTO direct_chat_members(conversation_id,user_id) VALUES(v_conversation.id,p_owner) ON CONFLICT DO NOTHING;
  SELECT * INTO v_state FROM direct_chat_members WHERE conversation_id=v_conversation.id AND user_id=p_owner FOR UPDATE;
  IF v_state.version<>p_version THEN RAISE EXCEPTION 'Chat changed'; END IF;
  IF p_action='pin' AND p_value='true' THEN
    IF v_state.archived THEN RAISE EXCEPTION 'Unarchive chat first'; END IF;
    IF v_state.pinned_at IS NULL AND (SELECT COUNT(*) FROM direct_chat_members WHERE user_id=p_owner AND pinned_at IS NOT NULL)>=5 THEN
      RAISE EXCEPTION 'Pin limit reached';
    END IF;
  END IF;
  IF p_action='read' AND (p_through<0 OR p_through>v_conversation.last_sequence) THEN RAISE EXCEPTION 'Invalid read sequence'; END IF;
  INSERT INTO direct_chat_change_limits(user_id,minute,attempts) VALUES(p_owner,date_trunc('minute',clock_timestamp()),1)
    ON CONFLICT(user_id) DO UPDATE SET minute=EXCLUDED.minute,
      attempts=CASE WHEN direct_chat_change_limits.minute=EXCLUDED.minute THEN direct_chat_change_limits.attempts+1 ELSE 1 END
    RETURNING attempts INTO v_attempts;
  IF v_attempts>60 THEN RAISE EXCEPTION 'Message limit reached'; END IF;
  IF p_action='read' THEN
    INSERT INTO direct_chat_reads(conversation_id,user_id,read_sequence) VALUES(v_conversation.id,p_owner,p_through)
      ON CONFLICT(conversation_id,user_id) DO UPDATE SET read_sequence=GREATEST(direct_chat_reads.read_sequence,EXCLUDED.read_sequence);
  END IF;
  UPDATE direct_chat_members SET version=version+1,
    archived=CASE WHEN p_action='archive' THEN p_value::boolean ELSE archived END,
    pinned_at=CASE WHEN p_action='archive' AND p_value='true' OR p_action='pin' AND p_value='false' THEN NULL
      WHEN p_action='pin' AND p_value='true' THEN COALESCE(pinned_at,clock_timestamp()) ELSE pinned_at END,
    muted_until=CASE WHEN p_action='mute' THEN CASE p_value WHEN 'off' THEN NULL WHEN 'forever' THEN 'infinity'::timestamptz
      ELSE clock_timestamp()+p_value::int*interval '1 minute' END ELSE muted_until END,
    unread_reminder=CASE WHEN p_action='reminder' THEN p_value::boolean WHEN p_action='read' THEN false ELSE unread_reminder END
    WHERE conversation_id=v_conversation.id AND user_id=p_owner;
  INSERT INTO direct_chat_member_actions(user_id,request_id,conversation_id,expected_version,action,value,through_sequence)
    VALUES(p_owner,p_request,v_conversation.id,p_version,p_action,p_value,p_through);
  RETURN jsonb_build_object('conversation',direct_chat_summary(v_conversation,p_owner),'duplicate',false);
END;
$$;
