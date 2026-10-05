-- Side effects are recovered from events committed with the challenge transition.
ALTER TABLE saved_challenge_events ADD COLUMN processed_at timestamptz;
ALTER TABLE saved_challenge_events ADD COLUMN attempts integer NOT NULL DEFAULT 0;
ALTER TABLE saved_challenge_events ADD COLUMN next_attempt_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE saved_challenge_events ADD COLUMN claim_id uuid;
ALTER TABLE saved_challenge_events ADD COLUMN claim_until timestamptz;
ALTER TABLE saved_challenge_events ADD COLUMN last_error text;
CREATE INDEX saved_challenge_events_pending ON saved_challenge_events(next_attempt_at,id) WHERE processed_at IS NULL AND attempts<10;

CREATE TABLE saved_challenge_delivery_outbox (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),challenge_id uuid NOT NULL REFERENCES saved_challenges(id) ON DELETE CASCADE,
 user_id uuid NOT NULL,event_key text NOT NULL UNIQUE,
 kind text NOT NULL CHECK(kind IN('invitation','reminder','completed')),
 inbox_status text NOT NULL DEFAULT 'pending' CHECK(inbox_status IN('pending','sent','skipped')),
 realtime_status text NOT NULL DEFAULT 'pending' CHECK(realtime_status IN('pending','sent','skipped')),
 telegram_status text NOT NULL DEFAULT 'pending' CHECK(telegram_status IN('pending','uncertain','sent','skipped','failed')),
 telegram_claim uuid,attempts integer NOT NULL DEFAULT 0,next_attempt_at timestamptz NOT NULL DEFAULT now(),
 claim_id uuid,claim_until timestamptz,last_error text,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX saved_challenge_delivery_pending ON saved_challenge_delivery_outbox(next_attempt_at,id)
 WHERE inbox_status='pending' OR realtime_status='pending' OR telegram_status='pending';
CREATE INDEX saved_challenge_delivery_owner ON saved_challenge_delivery_outbox(challenge_id,user_id);

-- Preserve all previously installed types, including optional community types.
DO $$ DECLARE definition text; BEGIN
 SELECT pg_get_constraintdef(oid) INTO definition FROM pg_constraint WHERE conrelid='notifications'::regclass AND conname='notifications_type_check';
 IF definition IS NOT NULL THEN
  ALTER TABLE notifications DROP CONSTRAINT notifications_type_check;
  EXECUTE 'ALTER TABLE notifications ADD CONSTRAINT notifications_type_check CHECK ('||substring(definition FROM 8 FOR length(definition)-8)||' OR type IN(''saved_challenge_invitation'',''saved_challenge_reminder'',''saved_challenge_completed''))';
 END IF;
END $$;
CREATE UNIQUE INDEX notifications_saved_challenge_receipt ON notifications(user_id,(data->>'deliveryId'))
 WHERE type IN('saved_challenge_invitation','saved_challenge_reminder','saved_challenge_completed');

CREATE FUNCTION saved_challenge_contact_allowed(p_challenge uuid,p_user uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM saved_challenges c WHERE c.id=p_challenge AND p_user IN(c.creator_id,c.recipient_id)
  AND (SELECT count(*) FROM users u WHERE u.id IN(c.creator_id,c.recipient_id)
   AND (u.disable_time IS NULL OR u.disable_time<='1970-01-02 00:00:00 UTC')
   AND NOT EXISTS(SELECT 1 FROM user_bans b WHERE b.user_id=u.id AND b.is_active AND (b.is_permanent OR b.expires_at>now())))=2
  AND NOT EXISTS(SELECT 1 FROM blocked_users b WHERE (b.user_id=c.creator_id AND b.blocked_user_id=c.recipient_id) OR(b.user_id=c.recipient_id AND b.blocked_user_id=c.creator_id))
  AND (SELECT count(*) FROM user_edge e WHERE e.state=0 AND ((e.source_id=c.creator_id AND e.destination_id=c.recipient_id) OR(e.source_id=c.recipient_id AND e.destination_id=c.creator_id)))=2)
$$;
CREATE FUNCTION saved_challenge_delivery_allowed(p_delivery uuid,p_push boolean DEFAULT false) RETURNS boolean LANGUAGE plpgsql STABLE AS $$
DECLARE d saved_challenge_delivery_outbox%ROWTYPE;c saved_challenges%ROWTYPE;p jsonb;hour integer;start_hour integer;end_hour integer;
BEGIN
 SELECT * INTO d FROM saved_challenge_delivery_outbox WHERE id=p_delivery;
 IF NOT FOUND OR NOT saved_challenge_contact_allowed(d.challenge_id,d.user_id) THEN RETURN false;END IF;
 SELECT * INTO c FROM saved_challenges WHERE id=d.challenge_id;
 IF d.kind='completed' THEN
  IF c.status<>'completed' THEN RETURN false;END IF;
 ELSE
  IF c.status<>'pending' OR c.expires_at<=now() OR d.user_id<>c.recipient_id
   OR NOT EXISTS(SELECT 1 FROM saved_challenge_attempts WHERE challenge_id=c.id AND user_id=c.recipient_id AND status='not_started') THEN RETURN false;END IF;
 END IF;
 SELECT value INTO p FROM storage WHERE user_id=d.user_id AND collection='settings' AND key='preferences';
 IF p->>'challengeNotification'='false' THEN RETURN false;END IF;
 IF p_push THEN
  IF p->>'pushNotifications'='false' OR (NOT p ? 'pushNotifications' AND p->>'push_enabled'='false') THEN RETURN false;END IF;
  IF p->>'quietHoursEnabled'='true' AND COALESCE(p->>'quietHoursStart','')~'^[0-9]{1,2}$' AND COALESCE(p->>'quietHoursEnd','')~'^[0-9]{1,2}$' THEN
   hour:=extract(hour FROM now() AT TIME ZONE 'UTC');start_hour:=(p->>'quietHoursStart')::int;end_hour:=(p->>'quietHoursEnd')::int;
   IF start_hour BETWEEN 0 AND 23 AND end_hour BETWEEN 0 AND 23 AND start_hour<>end_hour
    AND (CASE WHEN start_hour<end_hour THEN hour>=start_hour AND hour<end_hour ELSE hour>=start_hour OR hour<end_hour END) THEN RETURN false;END IF;
  END IF;
 END IF;
 RETURN true;
END $$;

CREATE FUNCTION finish_saved_challenge_event(p_event uuid,p_claim uuid,p_archives jsonb,p_sources jsonb) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE e saved_challenge_events%ROWTYPE;c saved_challenges%ROWTYPE;
BEGIN
 SELECT * INTO e FROM saved_challenge_events WHERE id=p_event FOR UPDATE;
 IF NOT FOUND OR e.processed_at IS NOT NULL OR e.claim_id IS DISTINCT FROM p_claim OR e.claim_until<=now() THEN RETURN false;END IF;
 SELECT * INTO c FROM saved_challenges WHERE id=e.challenge_id;
 -- Capture and acknowledgement share a transaction, including a lost RPC reply.
 IF jsonb_array_length(p_archives)>0 OR jsonb_array_length(p_sources)>0 THEN PERFORM capture_progression_sources(p_archives,p_sources);END IF;
 IF e.event_type='published' THEN
  INSERT INTO saved_challenge_delivery_outbox(challenge_id,user_id,event_key,kind)
   VALUES(c.id,c.recipient_id,c.id::text||':invitation:'||c.recipient_id::text,'invitation') ON CONFLICT(event_key) DO NOTHING;
 ELSIF e.event_type='completed' THEN
  INSERT INTO saved_challenge_delivery_outbox(challenge_id,user_id,event_key,kind)
   SELECT c.id,u,c.id::text||':completed:'||u::text,'completed' FROM unnest(ARRAY[c.creator_id,c.recipient_id]) u ON CONFLICT(event_key) DO NOTHING;
 END IF;
 UPDATE saved_challenge_events SET processed_at=now(),last_error=NULL,claim_until=NULL WHERE id=e.id;
 RETURN true;
END $$;

CREATE FUNCTION enqueue_saved_challenge_reminders(p_limit integer DEFAULT 100) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE added integer;
BEGIN
 INSERT INTO saved_challenge_delivery_outbox(challenge_id,user_id,event_key,kind)
  SELECT c.id,c.recipient_id,c.id::text||':reminder:'||c.recipient_id::text,'reminder'
  FROM saved_challenges c JOIN saved_challenge_attempts a ON a.challenge_id=c.id AND a.user_id=c.recipient_id
  WHERE c.status='pending' AND a.status='not_started' AND c.expires_at>now() AND c.expires_at<=now()+interval '24 hours'
   AND NOT EXISTS(SELECT 1 FROM saved_challenge_delivery_outbox d WHERE d.event_key=c.id::text||':reminder:'||c.recipient_id::text)
  ORDER BY c.expires_at,c.id LIMIT least(100,greatest(1,p_limit)) ON CONFLICT(event_key) DO NOTHING;
 GET DIAGNOSTICS added=ROW_COUNT;RETURN added;
END $$;

CREATE FUNCTION prepare_saved_challenge_inbox(p_delivery uuid,p_claim uuid,p_title text,p_body text,p_data jsonb,p_action text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE d saved_challenge_delivery_outbox%ROWTYPE;c saved_challenges%ROWTYPE;
BEGIN
 SELECT * INTO d FROM saved_challenge_delivery_outbox WHERE id=p_delivery;
 IF NOT FOUND THEN RETURN 'unclaimed';END IF;
 SELECT * INTO c FROM saved_challenges WHERE id=d.challenge_id;
 PERFORM lock_player_relationship(c.creator_id,c.recipient_id);
 SELECT * INTO d FROM saved_challenge_delivery_outbox WHERE id=p_delivery FOR UPDATE;
 IF NOT FOUND OR d.claim_id IS DISTINCT FROM p_claim OR d.claim_until<=now() THEN RETURN 'unclaimed';END IF;
 IF NOT saved_challenge_delivery_allowed(d.id) THEN
  UPDATE saved_challenge_delivery_outbox SET inbox_status=CASE WHEN inbox_status='sent' THEN inbox_status ELSE 'skipped' END,
   realtime_status='skipped',telegram_status=CASE WHEN telegram_status IN('pending','failed') THEN 'skipped' ELSE telegram_status END,updated_at=now() WHERE id=d.id;
  RETURN 'skipped';
 END IF;
 IF d.inbox_status='pending' THEN
  INSERT INTO notifications(user_id,type,title,body,data,action_url,expires_at)
   VALUES(d.user_id,'saved_challenge_'||d.kind,p_title,p_body,p_data||jsonb_build_object('deliveryId',d.id,'challengeId',c.id,'actorId',CASE WHEN d.user_id=c.creator_id THEN c.recipient_id ELSE c.creator_id END),p_action,
    CASE WHEN d.kind='completed' THEN NULL ELSE c.expires_at END) ON CONFLICT DO NOTHING;
  UPDATE saved_challenge_delivery_outbox SET inbox_status='sent',updated_at=now() WHERE id=d.id;
 END IF;
 RETURN 'sent';
END $$;

-- Native friend/block/account operations also cancel future contact durably.
CREATE FUNCTION cancel_saved_challenge_contact(p_first uuid,p_second uuid,p_reason text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 WITH changed AS(UPDATE saved_challenges SET status='cancelled',terminal_reason=p_reason,completed_at=clock_timestamp()
  WHERE status IN('draft','pending') AND ((creator_id=p_first AND recipient_id=p_second) OR(creator_id=p_second AND recipient_id=p_first)) RETURNING id)
 INSERT INTO saved_challenge_events(event_key,challenge_id,event_type,payload)
  SELECT id::text||':cancelled:',id,'cancelled',jsonb_build_object('challengeId',id) FROM changed ON CONFLICT(event_key) DO NOTHING;
 UPDATE saved_challenge_attempts a SET status='abandoned',phase='ended',completed_at=clock_timestamp()
  FROM saved_challenges c WHERE c.id=a.challenge_id AND c.status='cancelled' AND a.status IN('not_started','in_progress')
   AND ((c.creator_id=p_first AND c.recipient_id=p_second) OR(c.creator_id=p_second AND c.recipient_id=p_first));
 UPDATE saved_challenge_delivery_outbox d SET inbox_status=CASE WHEN inbox_status='sent' THEN 'sent' ELSE 'skipped' END,realtime_status='skipped',
  telegram_status=CASE WHEN telegram_status IN('pending','failed') THEN 'skipped' ELSE telegram_status END,updated_at=now()
  FROM saved_challenges c WHERE c.id=d.challenge_id AND ((c.creator_id=p_first AND c.recipient_id=p_second) OR(c.creator_id=p_second AND c.recipient_id=p_first));
 DELETE FROM notifications n USING saved_challenges c WHERE n.type IN('saved_challenge_invitation','saved_challenge_reminder','saved_challenge_completed')
  AND n.data->>'challengeId'=c.id::text AND ((c.creator_id=p_first AND c.recipient_id=p_second) OR(c.creator_id=p_second AND c.recipient_id=p_first));
 DELETE FROM storage s USING saved_challenges c WHERE s.user_id IN(p_first,p_second) AND s.collection='player_state' AND s.key='game_state'
  AND s.value->>'matchId'='saved_challenge:'||c.id::text AND c.status='cancelled'
  AND ((c.creator_id=p_first AND c.recipient_id=p_second) OR(c.creator_id=p_second AND c.recipient_id=p_first));
END $$;
CREATE FUNCTION saved_challenge_block_cleanup() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 PERFORM cancel_saved_challenge_contact(NEW.user_id,NEW.blocked_user_id,'blocked');RETURN NEW;
END $$;
CREATE TRIGGER saved_challenge_block_cleanup AFTER INSERT ON blocked_users FOR EACH ROW EXECUTE FUNCTION saved_challenge_block_cleanup();
CREATE FUNCTION saved_challenge_friend_cleanup() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF OLD.state=0 AND (TG_OP='DELETE' OR NEW.state<>0) THEN PERFORM cancel_saved_challenge_contact(OLD.source_id,OLD.destination_id,'friend_removed');END IF;
 IF TG_OP='DELETE' THEN RETURN OLD;END IF;RETURN NEW;
END $$;
CREATE TRIGGER saved_challenge_friend_cleanup AFTER DELETE OR UPDATE ON user_edge FOR EACH ROW EXECUTE FUNCTION saved_challenge_friend_cleanup();
CREATE FUNCTION saved_challenge_account_cleanup() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE peer uuid;BEGIN
 FOR peer IN SELECT DISTINCT CASE WHEN creator_id=OLD.id THEN recipient_id ELSE creator_id END FROM saved_challenges WHERE OLD.id IN(creator_id,recipient_id) LOOP
  PERFORM cancel_saved_challenge_contact(OLD.id,peer,'account_deleted');
 END LOOP;RETURN OLD;
END $$;
CREATE TRIGGER saved_challenge_account_cleanup BEFORE DELETE ON users FOR EACH ROW EXECUTE FUNCTION saved_challenge_account_cleanup();
