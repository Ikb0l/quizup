-- Saved challenges and live games have independent lifecycles. Keep saved
-- attempts serialized against each other, without reserving live matchmaking.
DROP TRIGGER IF EXISTS guard_saved_challenge_game_owner ON storage;
DROP FUNCTION IF EXISTS guard_saved_challenge_game_owner();

-- Remove only obsolete saved-attempt mirrors. Durable challenge data is intact.
DELETE FROM storage WHERE collection='player_state' AND key='game_state'
  AND left(value->>'matchId',16)='saved_challenge:';

CREATE OR REPLACE FUNCTION mutate_saved_challenge(p_owner uuid,p_id uuid,p_operation text,p_number integer DEFAULT NULL,
  p_index integer DEFAULT NULL,p_media text DEFAULT NULL,p_progression jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql VOLATILE AS $$
DECLARE v_challenge saved_challenges%ROWTYPE; v_attempt saved_challenge_attempts%ROWTYPE;
  v_now timestamptz; v_question jsonb; v_duration bigint;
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

-- Social cleanup only cancels saved challenges, never a separate live match.
CREATE OR REPLACE FUNCTION cancel_saved_challenge_contact(p_first uuid,p_second uuid,p_reason text) RETURNS void LANGUAGE plpgsql AS $$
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
END $$;
