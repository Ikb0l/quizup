-- Versioned presentation settings and recorded award components. Scoring weights are unchanged.
CREATE OR REPLACE FUNCTION apply_game_settings_revision(p_expected bigint, p_changes jsonb)
RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE current_revision bigint; config_name text; config_value jsonb;
BEGIN
  IF p_expected IS NULL OR p_expected < 0 OR jsonb_typeof(p_changes) <> 'object' THEN
    RAISE EXCEPTION 'Invalid game settings revision request';
  END IF;
  SELECT revision INTO current_revision FROM game_settings_revision WHERE singleton=true FOR UPDATE;
  IF current_revision IS DISTINCT FROM p_expected THEN
    RAISE EXCEPTION 'GAME_SETTINGS_CONFLICT: current revision %', current_revision;
  END IF;
  FOR config_name,config_value IN SELECT key,value FROM jsonb_each(p_changes) LOOP
    IF config_name <> ALL(ARRAY[
      'question_counts','time_per_question_ms','flow_pacing_profiles',
      'bot_tournament_default_policy','bot_tournament_difficulty_profile',
      'community_alerts_enabled','community_online_threshold',
      'community_online_cooldown_minutes','community_dispatch_batch_size',
      'telegram_dispatch_per_run','telegram_miniapp_deeplink_base',
      'ranked_conduct_policy','match_feedback'
    ]) THEN
      RAISE EXCEPTION 'Unsupported game setting: %', config_name;
    END IF;
    INSERT INTO game_config(config_key,config_value,updated_at)
    VALUES(config_name,config_value,now())
    ON CONFLICT(config_key) DO UPDATE SET config_value=excluded.config_value,updated_at=excluded.updated_at;
  END LOOP;
  IF p_changes <> '{}'::jsonb THEN
    UPDATE game_settings_revision SET revision=revision+1,updated_at=now() WHERE singleton=true
    RETURNING revision INTO current_revision;
  END IF;
  RETURN current_revision;
END;
$$;

CREATE OR REPLACE FUNCTION record_saved_challenge_answer(p_id uuid,p_user uuid,p_index integer,p_now timestamptz,p_timeout boolean)
RETURNS void LANGUAGE plpgsql VOLATILE AS $$
DECLARE v_attempt saved_challenge_attempts%ROWTYPE; v_challenge saved_challenges%ROWTYPE;
  v_question jsonb; v_correct boolean; v_time integer; v_streak integer; v_score integer; v_base integer; v_speed integer; v_bonus integer; v_answer jsonb;
BEGIN
  SELECT * INTO v_attempt FROM saved_challenge_attempts WHERE challenge_id=p_id AND user_id=p_user FOR UPDATE;
  IF v_attempt.status<>'in_progress' OR v_attempt.phase NOT IN('reading','answering') THEN RETURN; END IF;
  SELECT * INTO v_challenge FROM saved_challenges WHERE id=p_id;
  SELECT snapshot INTO v_question FROM saved_challenge_questions WHERE challenge_id=p_id AND question_number=v_attempt.question_number;
  v_time := CASE WHEN p_timeout THEN (v_challenge.pacing->>'timePerQuestionMs')::integer
    ELSE GREATEST(0,FLOOR(EXTRACT(EPOCH FROM(p_now-v_attempt.answers_open_at))*1000)::integer) END;
  v_correct := NOT p_timeout AND p_index=(v_question->>'correctIndex')::integer;
  v_streak := CASE WHEN v_correct THEN v_attempt.streak+1 ELSE 0 END;
  v_base := CASE WHEN v_correct THEN 100 ELSE 0 END;
  v_speed := CASE WHEN NOT v_correct THEN 0 WHEN v_time<=3000 THEN 50 WHEN v_time<=5000 THEN 35
    WHEN v_time<=8000 THEN 20 WHEN v_time<=10000 THEN 10 ELSE 0 END;
  v_bonus := CASE WHEN NOT v_correct THEN 0 WHEN v_streak>=5 THEN 60 WHEN v_streak>=4 THEN 40
    WHEN v_streak>=3 THEN 25 WHEN v_streak>=2 THEN 10 ELSE 0 END;
  v_score := v_base+v_speed+v_bonus;
  v_answer := jsonb_build_object('questionNumber',v_attempt.question_number,'questionIndex',v_attempt.question_number-1,
    'answerIndex',CASE WHEN p_timeout THEN NULL ELSE p_index END,'correct',v_correct,'timeMs',v_time,
    'scoreBreakdown',jsonb_build_object('base',v_base,'speed',v_speed,'streak',v_bonus,'total',v_score),
    'scoreGained',v_score,'streakAfter',v_streak,'timeout',p_timeout,
    'acceptedAtMs',FLOOR(EXTRACT(EPOCH FROM p_now)*1000));
  UPDATE saved_challenge_attempts SET answers=answers||jsonb_build_array(v_answer),score=score+v_score,
    correct_count=correct_count+CASE WHEN v_correct THEN 1 ELSE 0 END,streak=v_streak,phase='reveal',
    next_available_at=p_now+(v_challenge.pacing->>'revealDelayMs')::integer*interval '1 millisecond'
    WHERE challenge_id=p_id AND user_id=p_user;
  IF v_attempt.question_number=v_challenge.question_count THEN PERFORM finish_saved_challenge_attempt(p_id,p_user,p_now); END IF;
END;
$$;
