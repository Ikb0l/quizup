-- Saved challenges retain immutable content and identities across edits/deletion.
-- Every state transition runs in one SQL invocation: Nakama does not pin SQL calls
-- to one session, so BEGIN/UPDATE/COMMIT calls cannot safely implement this flow.
CREATE TABLE IF NOT EXISTS saved_challenges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_id uuid NOT NULL,
  recipient_id uuid NOT NULL,
  request_id uuid NOT NULL,
  category_id text NOT NULL,
  topic_name text NOT NULL,
  creator_identity jsonb NOT NULL,
  recipient_identity jsonb NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK(status IN('draft','pending','completed','expired','declined','cancelled')),
  question_count integer NOT NULL CHECK(question_count BETWEEN 1 AND 1000),
  pacing jsonb NOT NULL,
  scoring_version text NOT NULL CHECK(scoring_version='quiz-speed-streak-v1'),
  selection_context jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  published_at timestamptz,
  expires_at timestamptz,
  completed_at timestamptz,
  terminal_reason text,
  UNIQUE(creator_id,request_id),
  CHECK(creator_id<>recipient_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS saved_challenges_one_open_pair
  ON saved_challenges(LEAST(creator_id,recipient_id),GREATEST(creator_id,recipient_id)) WHERE status IN('draft','pending');
CREATE INDEX IF NOT EXISTS saved_challenges_creator_list ON saved_challenges(creator_id,created_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS saved_challenges_recipient_list ON saved_challenges(recipient_id,created_at DESC,id DESC) WHERE status<>'draft';
CREATE INDEX IF NOT EXISTS saved_challenges_expiry ON saved_challenges(expires_at) WHERE status='pending';

CREATE TABLE IF NOT EXISTS saved_challenge_questions (
  challenge_id uuid NOT NULL REFERENCES saved_challenges(id) ON DELETE CASCADE,
  question_number integer NOT NULL CHECK(question_number BETWEEN 1 AND 1000),
  snapshot jsonb NOT NULL,
  PRIMARY KEY(challenge_id,question_number)
);
CREATE TABLE IF NOT EXISTS saved_challenge_attempts (
  challenge_id uuid NOT NULL REFERENCES saved_challenges(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'not_started' CHECK(status IN('not_started','in_progress','completed','abandoned')),
  phase text NOT NULL DEFAULT 'idle' CHECK(phase IN('idle','media_ready','reading','answering','reveal','ended')),
  question_number integer NOT NULL DEFAULT 0,
  score integer NOT NULL DEFAULT 0,
  correct_count integer NOT NULL DEFAULT 0,
  streak integer NOT NULL DEFAULT 0,
  answers jsonb NOT NULL DEFAULT '[]' CHECK(jsonb_typeof(answers)='array'),
  started_at timestamptz,
  completed_at timestamptz,
  completion_deadline_at timestamptz,
  question_shown_at timestamptz,
  answers_open_at timestamptz,
  answer_deadline_at timestamptz,
  media_deadline_at timestamptz,
  next_available_at timestamptz,
  progression_context jsonb,
  progression_question_facts jsonb,
  progression_eligible boolean NOT NULL DEFAULT false,
  PRIMARY KEY(challenge_id,user_id),
  CHECK(score>=0 AND correct_count>=0 AND streak>=0)
);
CREATE UNIQUE INDEX IF NOT EXISTS saved_challenge_one_active_attempt
  ON saved_challenge_attempts(user_id) WHERE status='in_progress';
CREATE INDEX IF NOT EXISTS saved_challenge_attempt_deadline ON saved_challenge_attempts(completion_deadline_at) WHERE status='in_progress';

-- Side effects (progression/history/notifications) have durable, unique receipts.
CREATE TABLE IF NOT EXISTS saved_challenge_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_key text NOT NULL UNIQUE,
  challenge_id uuid NOT NULL REFERENCES saved_challenges(id) ON DELETE CASCADE,
  event_type text NOT NULL,
  user_id uuid,
  payload jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS saved_challenge_events_created ON saved_challenge_events(created_at,id);

CREATE OR REPLACE FUNCTION emit_saved_challenge_event(p_id uuid,p_type text,p_user uuid DEFAULT NULL)
RETURNS void LANGUAGE sql VOLATILE AS $$
  INSERT INTO saved_challenge_events(event_key,challenge_id,event_type,user_id,payload)
  VALUES(p_id::text||':'||p_type||':'||COALESCE(p_user::text,''),p_id,p_type,p_user,
    jsonb_build_object('challengeId',p_id,'userId',p_user)) ON CONFLICT(event_key) DO NOTHING;
$$;

CREATE OR REPLACE FUNCTION emit_saved_challenge_exposure(p_id uuid,p_user uuid,p_number integer,p_now timestamptz)
RETURNS void LANGUAGE sql VOLATILE AS $$
  INSERT INTO saved_challenge_events(event_key,challenge_id,event_type,user_id,payload)
  VALUES(p_id::text||':question_exposed:'||p_user::text||':'||p_number::text,p_id,'question_exposed',p_user,
    jsonb_build_object('challengeId',p_id,'userId',p_user,'questionNumber',p_number,
      'shownAtMs',FLOOR(EXTRACT(EPOCH FROM p_now)*1000))) ON CONFLICT(event_key) DO NOTHING;
$$;

CREATE OR REPLACE FUNCTION end_saved_challenge(p_id uuid,p_status text,p_reason text,p_now timestamptz)
RETURNS void LANGUAGE plpgsql VOLATILE AS $$
BEGIN
  UPDATE saved_challenges SET status=p_status,terminal_reason=p_reason,completed_at=p_now
    WHERE id=p_id AND status IN('draft','pending');
  IF FOUND THEN
    UPDATE saved_challenge_attempts SET status='abandoned',phase='ended',completed_at=p_now
      WHERE challenge_id=p_id AND status='in_progress';
    PERFORM emit_saved_challenge_event(p_id,p_status);
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION finish_saved_challenge_attempt(p_id uuid,p_user uuid,p_now timestamptz)
RETURNS void LANGUAGE plpgsql VOLATILE AS $$
DECLARE v_challenge saved_challenges%ROWTYPE;
BEGIN
  SELECT * INTO v_challenge FROM saved_challenges WHERE id=p_id;
  UPDATE saved_challenge_attempts SET status='completed',phase='ended',completed_at=p_now
    WHERE challenge_id=p_id AND user_id=p_user AND status='in_progress'
      AND jsonb_array_length(answers)=v_challenge.question_count;
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM emit_saved_challenge_event(p_id,'attempt_completed',p_user);
  IF p_user=v_challenge.creator_id AND v_challenge.status='draft' THEN
    UPDATE saved_challenges SET status='pending',published_at=p_now,expires_at=p_now+interval '72 hours' WHERE id=p_id;
    PERFORM emit_saved_challenge_event(p_id,'published',v_challenge.recipient_id);
  ELSIF (SELECT COUNT(*) FROM saved_challenge_attempts WHERE challenge_id=p_id AND status='completed')=2 THEN
    UPDATE saved_challenges SET status='completed',completed_at=p_now WHERE id=p_id;
    PERFORM emit_saved_challenge_event(p_id,'completed');
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION release_saved_challenge_question(p_id uuid,p_user uuid,p_number integer,p_now timestamptz)
RETURNS void LANGUAGE plpgsql VOLATILE AS $$
DECLARE v_question jsonb; v_pacing jsonb; v_media boolean;
BEGIN
  SELECT snapshot INTO v_question FROM saved_challenge_questions WHERE challenge_id=p_id AND question_number=p_number;
  SELECT pacing INTO v_pacing FROM saved_challenges WHERE id=p_id;
  v_media := COALESCE((v_question->'image'->>'essential')::boolean,false);
  UPDATE saved_challenge_attempts SET question_number=p_number,
    phase=CASE WHEN v_media THEN 'media_ready' ELSE 'reading' END,
    media_deadline_at=CASE WHEN v_media THEN p_now+(v_pacing->>'mediaWaitMs')::integer*interval '1 millisecond' END,
    question_shown_at=CASE WHEN NOT v_media THEN p_now END,
    answers_open_at=CASE WHEN NOT v_media THEN p_now+(v_pacing->>'questionReadMs')::integer*interval '1 millisecond' END,
    answer_deadline_at=CASE WHEN NOT v_media THEN p_now+((v_pacing->>'questionReadMs')::integer+(v_pacing->>'timePerQuestionMs')::integer)*interval '1 millisecond' END,
    next_available_at=NULL WHERE challenge_id=p_id AND user_id=p_user;
  IF NOT v_media THEN PERFORM emit_saved_challenge_exposure(p_id,p_user,p_number,p_now); END IF;
END;
$$;

-- Records the first answer (or timeout) only, while the challenge row is locked.
-- The scoring-version literal freezes the established live speed/streak rules.
CREATE OR REPLACE FUNCTION record_saved_challenge_answer(p_id uuid,p_user uuid,p_index integer,p_now timestamptz,p_timeout boolean)
RETURNS void LANGUAGE plpgsql VOLATILE AS $$
DECLARE v_attempt saved_challenge_attempts%ROWTYPE; v_challenge saved_challenges%ROWTYPE;
  v_question jsonb; v_correct boolean; v_time integer; v_streak integer; v_score integer; v_answer jsonb;
BEGIN
  SELECT * INTO v_attempt FROM saved_challenge_attempts WHERE challenge_id=p_id AND user_id=p_user FOR UPDATE;
  IF v_attempt.status<>'in_progress' OR v_attempt.phase NOT IN('reading','answering') THEN RETURN; END IF;
  SELECT * INTO v_challenge FROM saved_challenges WHERE id=p_id;
  SELECT snapshot INTO v_question FROM saved_challenge_questions WHERE challenge_id=p_id AND question_number=v_attempt.question_number;
  v_time := CASE WHEN p_timeout THEN (v_challenge.pacing->>'timePerQuestionMs')::integer
    ELSE GREATEST(0,FLOOR(EXTRACT(EPOCH FROM(p_now-v_attempt.answers_open_at))*1000)::integer) END;
  v_correct := NOT p_timeout AND p_index=(v_question->>'correctIndex')::integer;
  v_streak := CASE WHEN v_correct THEN v_attempt.streak+1 ELSE 0 END;
  v_score := CASE WHEN v_correct THEN 100+
    CASE WHEN v_time<=3000 THEN 50 WHEN v_time<=5000 THEN 35 WHEN v_time<=8000 THEN 20 WHEN v_time<=10000 THEN 10 ELSE 0 END+
    CASE WHEN v_streak>=5 THEN 60 WHEN v_streak>=4 THEN 40 WHEN v_streak>=3 THEN 25 WHEN v_streak>=2 THEN 10 ELSE 0 END ELSE 0 END;
  v_answer := jsonb_build_object('questionNumber',v_attempt.question_number,'questionIndex',v_attempt.question_number-1,
    'answerIndex',CASE WHEN p_timeout THEN NULL ELSE p_index END,'correct',v_correct,'timeMs',v_time,
    'scoreGained',v_score,'streakAfter',v_streak,'timeout',p_timeout,
    'acceptedAtMs',FLOOR(EXTRACT(EPOCH FROM p_now)*1000));
  UPDATE saved_challenge_attempts SET answers=answers||jsonb_build_array(v_answer),score=score+v_score,
    correct_count=correct_count+CASE WHEN v_correct THEN 1 ELSE 0 END,streak=v_streak,phase='reveal',
    next_available_at=p_now+(v_challenge.pacing->>'revealDelayMs')::integer*interval '1 millisecond'
    WHERE challenge_id=p_id AND user_id=p_user;
  IF v_attempt.question_number=v_challenge.question_count THEN PERFORM finish_saved_challenge_attempt(p_id,p_user,p_now); END IF;
END;
$$;

CREATE OR REPLACE FUNCTION refresh_saved_challenge(p_id uuid)
RETURNS boolean LANGUAGE plpgsql VOLATILE AS $$
DECLARE v_challenge saved_challenges%ROWTYPE; v_attempt saved_challenge_attempts%ROWTYPE;
  v_now timestamptz; v_changed boolean := false;
BEGIN
  SELECT * INTO v_challenge FROM saved_challenges WHERE id=p_id;
  IF NOT FOUND THEN RETURN false; END IF;
  -- Same serialization boundary as native friendship/block APIs.
  PERFORM lock_player_relationship(v_challenge.creator_id,v_challenge.recipient_id);
  SELECT * INTO v_challenge FROM saved_challenges WHERE id=p_id FOR UPDATE;
  IF v_challenge.status NOT IN('draft','pending') THEN RETURN false; END IF;
  v_now := clock_timestamp();
  IF direct_chat_permission(v_challenge.creator_id,v_challenge.recipient_id)<>'allowed' THEN
    PERFORM end_saved_challenge(p_id,'cancelled','relationship_unavailable',v_now); RETURN true;
  END IF;
  IF v_challenge.status='draft' AND v_challenge.created_at+interval '10 minutes'<=v_now
    AND EXISTS(SELECT 1 FROM saved_challenge_attempts WHERE challenge_id=p_id AND user_id=v_challenge.creator_id AND status='not_started') THEN
    PERFORM end_saved_challenge(p_id,'expired','draft_expired',v_now); RETURN true;
  END IF;
  IF v_challenge.status='pending' AND v_challenge.expires_at<=v_now
    AND EXISTS(SELECT 1 FROM saved_challenge_attempts WHERE challenge_id=p_id AND user_id=v_challenge.recipient_id AND status='not_started') THEN
    PERFORM end_saved_challenge(p_id,'expired','start_deadline',v_now); RETURN true;
  END IF;
  FOR v_attempt IN SELECT * FROM saved_challenge_attempts WHERE challenge_id=p_id AND status='in_progress' ORDER BY user_id LOOP
    IF v_attempt.completion_deadline_at<=v_now THEN
      PERFORM end_saved_challenge(p_id,'expired','completion_deadline',v_now); RETURN true;
    ELSIF v_attempt.phase='media_ready' AND v_attempt.media_deadline_at<=v_now THEN
      PERFORM end_saved_challenge(p_id,'expired','media_timeout',v_now); RETURN true;
    ELSIF v_attempt.phase IN('reading','answering') AND v_attempt.answer_deadline_at<=v_now THEN
      PERFORM record_saved_challenge_answer(p_id,v_attempt.user_id,NULL,v_now,true); v_changed:=true;
    ELSIF v_attempt.phase='reading' AND v_attempt.answers_open_at<=v_now THEN
      UPDATE saved_challenge_attempts SET phase='answering' WHERE challenge_id=p_id AND user_id=v_attempt.user_id;
      v_changed:=true;
    END IF;
  END LOOP;
  RETURN v_changed;
END;
$$;

CREATE OR REPLACE FUNCTION create_saved_challenge(p_owner uuid,p_peer uuid,p_request uuid,p_category text,p_topic text,
  p_questions jsonb,p_pacing jsonb,p_selection jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE AS $$
DECLARE v_challenge saved_challenges%ROWTYPE; v_id uuid; v_permission text; v_owner jsonb; v_peer jsonb; v_old uuid;
BEGIN
  -- Serialize bounded incoming/outgoing limits, including opposite-direction creation.
  PERFORM pg_advisory_xact_lock(hashtextextended('saved-challenge-cap:'||LEAST(p_owner,p_peer)::text,0));
  PERFORM pg_advisory_xact_lock(hashtextextended('saved-challenge-cap:'||GREATEST(p_owner,p_peer)::text,0));
  PERFORM lock_player_relationship(p_owner,p_peer);
  SELECT * INTO v_challenge FROM saved_challenges WHERE creator_id=p_owner AND request_id=p_request;
  IF FOUND THEN
    IF v_challenge.recipient_id<>p_peer OR v_challenge.category_id<>p_category THEN
      RETURN jsonb_build_object('errorCode','request_conflict');
    END IF;
    RETURN jsonb_build_object('challengeId',v_challenge.id,'duplicate',true);
  END IF;
  v_permission:=direct_chat_permission(p_owner,p_peer);
  IF v_permission<>'allowed' THEN RETURN jsonb_build_object('errorCode',CASE WHEN v_permission='friends_required' THEN 'friends_required' ELSE 'unavailable' END); END IF;
  IF NOT EXISTS(SELECT 1 FROM categories WHERE category_key=p_category AND is_active=true)
    OR jsonb_typeof(p_questions)<>'array' OR jsonb_array_length(p_questions) NOT BETWEEN 1 AND 1000
    OR (p_pacing->>'questionReadMs')::integer NOT BETWEEN 0 AND 10000
    OR (p_pacing->>'timePerQuestionMs')::integer NOT BETWEEN 5000 AND 200000
    OR (p_pacing->>'mediaWaitMs')::integer<>10000
    OR (p_pacing->>'revealDelayMs')::integer NOT BETWEEN 0 AND 60000 THEN
    RETURN jsonb_build_object('errorCode','invalid_request');
  END IF;
  -- Refresh only this pair while its relationship lock is held. Locking unrelated
  -- relationships here can deadlock overlapping creation/cancellation requests.
  -- Other expiry cleanup runs in separate invocations before creation and cron.
  FOR v_old IN SELECT id FROM saved_challenges WHERE status IN('draft','pending')
    AND LEAST(creator_id,recipient_id)=LEAST(p_owner,p_peer)
    AND GREATEST(creator_id,recipient_id)=GREATEST(p_owner,p_peer) ORDER BY id LOOP
    PERFORM refresh_saved_challenge(v_old);
  END LOOP;
  IF EXISTS(SELECT 1 FROM saved_challenges WHERE status IN('draft','pending')
    AND LEAST(creator_id,recipient_id)=LEAST(p_owner,p_peer) AND GREATEST(creator_id,recipient_id)=GREATEST(p_owner,p_peer)) THEN
    RETURN jsonb_build_object('errorCode','pair_open');
  END IF;
  IF (SELECT COUNT(*) FROM saved_challenges WHERE creator_id=p_owner AND status IN('draft','pending'))>=5 THEN
    RETURN jsonb_build_object('errorCode','outgoing_limit');
  END IF;
  IF (SELECT COUNT(*) FROM saved_challenges WHERE recipient_id=p_peer AND status IN('draft','pending'))>=10 THEN
    RETURN jsonb_build_object('errorCode','incoming_limit');
  END IF;
  IF (SELECT COUNT(*) FROM saved_challenges WHERE creator_id=p_owner AND created_at>clock_timestamp()-interval '24 hours')>=30 THEN
    RETURN jsonb_build_object('errorCode','creation_limit');
  END IF;
  SELECT jsonb_build_object('id',id,'displayName',COALESCE(NULLIF(display_name,''),username),'avatarUrl',COALESCE(avatar_url,''))
    INTO v_owner FROM users WHERE id=p_owner;
  SELECT jsonb_build_object('id',id,'displayName',COALESCE(NULLIF(display_name,''),username),'avatarUrl',COALESCE(avatar_url,''))
    INTO v_peer FROM users WHERE id=p_peer;
  INSERT INTO saved_challenges(creator_id,recipient_id,request_id,category_id,topic_name,creator_identity,recipient_identity,
    question_count,pacing,scoring_version,selection_context)
    VALUES(p_owner,p_peer,p_request,p_category,p_topic,v_owner,v_peer,jsonb_array_length(p_questions),p_pacing,'quiz-speed-streak-v1',p_selection)
    RETURNING id INTO v_id;
  INSERT INTO saved_challenge_questions(challenge_id,question_number,snapshot)
    SELECT v_id,n::integer,value FROM jsonb_array_elements(p_questions) WITH ORDINALITY AS q(value,n);
  INSERT INTO saved_challenge_attempts(challenge_id,user_id) VALUES(v_id,p_owner),(v_id,p_peer);
  RETURN jsonb_build_object('challengeId',v_id,'duplicate',false);
END;
$$;

CREATE OR REPLACE FUNCTION mutate_saved_challenge(p_owner uuid,p_id uuid,p_operation text,p_number integer DEFAULT NULL,
  p_index integer DEFAULT NULL,p_media text DEFAULT NULL,p_progression jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql VOLATILE AS $$
DECLARE v_challenge saved_challenges%ROWTYPE; v_attempt saved_challenge_attempts%ROWTYPE;
  v_now timestamptz; v_question jsonb; v_duration bigint; v_owner_state jsonb;
BEGIN
  IF p_operation='start' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('saved-challenge-active:'||p_owner::text,0));
  END IF;
  SELECT * INTO v_challenge FROM saved_challenges WHERE id=p_id;
  IF NOT FOUND OR p_owner NOT IN(v_challenge.creator_id,v_challenge.recipient_id)
    OR (v_challenge.published_at IS NULL AND p_owner<>v_challenge.creator_id) THEN
    RETURN jsonb_build_object('errorCode','not_found');
  END IF;
  PERFORM refresh_saved_challenge(p_id);
  SELECT * INTO v_challenge FROM saved_challenges WHERE id=p_id FOR UPDATE;
  SELECT * INTO v_attempt FROM saved_challenge_attempts WHERE challenge_id=p_id AND user_id=p_owner FOR UPDATE;
  v_now:=clock_timestamp();
  IF p_operation='get' THEN RETURN jsonb_build_object('challengeId',p_id); END IF;
  IF p_operation='start' AND v_attempt.status<>'not_started' THEN
    RETURN jsonb_build_object('challengeId',p_id,'duplicate',true);
  END IF;
  IF p_operation IN('decline','cancel') AND v_challenge.status=(CASE WHEN p_operation='decline' THEN 'declined' ELSE 'cancelled' END) THEN
    RETURN jsonb_build_object('challengeId',p_id,'duplicate',true);
  END IF;
  IF p_operation='answer' AND EXISTS(SELECT 1 FROM jsonb_array_elements(v_attempt.answers) a
    WHERE (a->>'questionNumber')::integer=p_number) THEN
    RETURN jsonb_build_object('challengeId',p_id,'duplicate',true);
  END IF;
  IF v_challenge.status NOT IN('draft','pending') THEN RETURN jsonb_build_object('errorCode','not_available'); END IF;
  IF p_operation='start' THEN
    IF (p_owner=v_challenge.creator_id AND v_challenge.status<>'draft') OR (p_owner=v_challenge.recipient_id AND v_challenge.status<>'pending') THEN
      RETURN jsonb_build_object('errorCode','not_available');
    END IF;
    IF EXISTS(SELECT 1 FROM saved_challenge_attempts WHERE user_id=p_owner AND status='in_progress') THEN
      RETURN jsonb_build_object('errorCode','busy');
    END IF;
    -- Nakama storage CAS and this transaction share the row lock. An expired
    -- provisional owner cannot start after a live game has acquired that row.
    SELECT value INTO v_owner_state FROM storage WHERE user_id=p_owner AND collection='player_state' AND key='game_state' FOR UPDATE;
    IF v_owner_state IS NULL OR v_owner_state->>'matchId'<>'saved_challenge:'||p_id::text
      OR v_owner_state->>'phase'<>'saved_challenge'
      OR COALESCE((v_owner_state->>'reservationUntilMs')::numeric,0)<=EXTRACT(EPOCH FROM v_now)*1000 THEN
      RETURN jsonb_build_object('errorCode','busy');
    END IF;
    -- Fixed total budget plus five minutes of navigation/disconnection grace.
    v_duration:=v_challenge.question_count*((v_challenge.pacing->>'questionReadMs')::bigint+
      (v_challenge.pacing->>'timePerQuestionMs')::bigint+(v_challenge.pacing->>'revealDelayMs')::bigint+
      (v_challenge.pacing->>'mediaWaitMs')::bigint)+300000;
    UPDATE saved_challenge_attempts SET status='in_progress',started_at=v_now,
      completion_deadline_at=v_now+v_duration*interval '1 millisecond',
      progression_context=p_progression->'context',progression_question_facts=p_progression->'questionFacts',
      progression_eligible=COALESCE((p_progression->>'eligible')::boolean,false)
      WHERE challenge_id=p_id AND user_id=p_owner;
    PERFORM release_saved_challenge_question(p_id,p_owner,1,v_now);
  ELSIF p_operation='decline' THEN
    IF p_owner<>v_challenge.recipient_id OR v_challenge.status<>'pending' OR v_attempt.status<>'not_started' THEN
      RETURN jsonb_build_object('errorCode','not_available');
    END IF;
    PERFORM end_saved_challenge(p_id,'declined','recipient_declined',v_now);
  ELSIF p_operation='cancel' THEN
    IF p_owner<>v_challenge.creator_id OR EXISTS(SELECT 1 FROM saved_challenge_attempts
      WHERE challenge_id=p_id AND user_id=v_challenge.recipient_id AND status<>'not_started') THEN
      RETURN jsonb_build_object('errorCode','not_available');
    END IF;
    PERFORM end_saved_challenge(p_id,'cancelled','creator_cancelled',v_now);
  ELSIF p_operation IN('answer','next','media_ready') THEN
    IF v_attempt.status='not_started' THEN RETURN jsonb_build_object('errorCode','not_started'); END IF;
    IF v_attempt.status<>'in_progress' THEN RETURN jsonb_build_object('errorCode','not_available'); END IF;
    IF p_number IS DISTINCT FROM v_attempt.question_number THEN
      -- A retry of next for the previous round cannot advance twice.
      IF p_operation='next' AND p_number=v_attempt.question_number-1 THEN RETURN jsonb_build_object('challengeId',p_id,'duplicate',true); END IF;
      RETURN jsonb_build_object('errorCode','question_mismatch');
    END IF;
    SELECT snapshot INTO v_question FROM saved_challenge_questions WHERE challenge_id=p_id AND question_number=p_number;
    IF p_operation='answer' THEN
      IF v_attempt.phase='media_ready' THEN RETURN jsonb_build_object('errorCode','media_wait'); END IF;
      IF v_attempt.phase NOT IN('reading','answering') THEN RETURN jsonb_build_object('errorCode','not_available'); END IF;
      IF v_now<v_attempt.answers_open_at THEN RETURN jsonb_build_object('errorCode','reading'); END IF;
      IF p_index IS NULL OR p_index<0 OR p_index>=jsonb_array_length(v_question->'options') THEN
        RETURN jsonb_build_object('errorCode','invalid_request');
      END IF;
      PERFORM record_saved_challenge_answer(p_id,p_owner,p_index,v_now,v_now>=v_attempt.answer_deadline_at);
    ELSIF p_operation='next' THEN
      IF v_attempt.phase<>'reveal' THEN RETURN jsonb_build_object('errorCode','not_available'); END IF;
      IF v_now<v_attempt.next_available_at THEN RETURN jsonb_build_object('errorCode','reveal_wait'); END IF;
      PERFORM release_saved_challenge_question(p_id,p_owner,p_number+1,v_now);
    ELSE
      IF v_attempt.phase<>'media_ready' THEN RETURN jsonb_build_object('challengeId',p_id,'duplicate',true); END IF;
      IF p_media='failed' THEN
        PERFORM end_saved_challenge(p_id,'expired','media_failed',v_now);
      ELSIF p_media='ready' THEN
        UPDATE saved_challenge_attempts SET phase='reading',question_shown_at=v_now,
          answers_open_at=v_now+(v_challenge.pacing->>'questionReadMs')::integer*interval '1 millisecond',
          answer_deadline_at=v_now+((v_challenge.pacing->>'questionReadMs')::integer+
            (v_challenge.pacing->>'timePerQuestionMs')::integer)*interval '1 millisecond',media_deadline_at=NULL
          WHERE challenge_id=p_id AND user_id=p_owner;
        PERFORM emit_saved_challenge_exposure(p_id,p_owner,p_number,v_now);
      ELSE RETURN jsonb_build_object('errorCode','invalid_request'); END IF;
    END IF;
  ELSE RETURN jsonb_build_object('errorCode','invalid_request'); END IF;
  RETURN jsonb_build_object('challengeId',p_id);
END;
$$;

-- Internal server document. The RPC projects this into a participant-safe DTO.
CREATE OR REPLACE FUNCTION saved_challenge_document(p_id uuid,p_owner uuid,p_detail boolean DEFAULT true)
RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE v_challenge saved_challenges%ROWTYPE;
BEGIN
  SELECT * INTO v_challenge FROM saved_challenges WHERE id=p_id;
  IF NOT FOUND OR p_owner NOT IN(v_challenge.creator_id,v_challenge.recipient_id)
    OR (v_challenge.published_at IS NULL AND p_owner<>v_challenge.creator_id) THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('challenge',to_jsonb(v_challenge),'attempts',
    (SELECT jsonb_agg(to_jsonb(a) ORDER BY user_id) FROM saved_challenge_attempts a WHERE challenge_id=p_id),
    'questions',CASE WHEN p_detail THEN (SELECT jsonb_agg(snapshot ORDER BY question_number) FROM saved_challenge_questions WHERE challenge_id=p_id) ELSE '[]'::jsonb END,
    'serverTimeMs',FLOOR(EXTRACT(EPOCH FROM clock_timestamp())*1000));
END;
$$;
