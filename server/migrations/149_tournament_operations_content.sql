-- Keep exposure even for an abandoned runtime. Replay never makes a player
-- forget a question. Selection keys also exclude duplicate question variants.
CREATE TABLE tournament_question_exposures (
 tournament_id uuid NOT NULL REFERENCES tournament_operations(tournament_id), user_id uuid NOT NULL,
 selection_key text NOT NULL, question_id uuid NOT NULL, match_id uuid NOT NULL REFERENCES tournament_matches(id),
 runtime_id text NOT NULL, ordinal integer NOT NULL, exposed_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tournament_id,user_id,selection_key)
);
CREATE INDEX tournament_exposure_match ON tournament_question_exposures(match_id,ordinal);
CREATE TRIGGER tournament_exposure_immutable BEFORE UPDATE OR DELETE ON tournament_question_exposures FOR EACH ROW EXECUTE FUNCTION tournament_operations_append_only();

CREATE FUNCTION tournament_operations_question(p_match uuid,p_runtime text,p_question uuid) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE m tournament_matches%ROWTYPE; key text; uid uuid;
BEGIN
 SELECT * INTO STRICT m FROM tournament_matches WHERE id=p_match;
 IF NOT EXISTS(SELECT 1 FROM tournament_operations WHERE tournament_id=m.tournament_id AND enabled) THEN RETURN true; END IF;
 PERFORM 1 FROM tournaments WHERE id=m.tournament_id FOR UPDATE;
 SELECT * INTO m FROM tournament_matches WHERE id=p_match FOR UPDATE;
 IF m.nakama_match_id IS DISTINCT FROM p_runtime OR m.status<>'in_progress' THEN RETURN false; END IF;
 SELECT question_selection_key(content) INTO key FROM tournament_question_snapshots WHERE tournament_id=m.tournament_id AND question_id=p_question;
 IF key IS NULL THEN RAISE EXCEPTION 'Question is not in the frozen tournament bank'; END IF;
 FOR uid IN SELECT user_id FROM tournament_participants WHERE id IN(m.player1_participant_id,m.player2_participant_id) AND NOT coalesce(is_bot,false) ORDER BY user_id LOOP
  IF EXISTS(SELECT 1 FROM tournament_question_exposures WHERE tournament_id=m.tournament_id AND user_id=uid AND selection_key=key AND runtime_id<>p_runtime) THEN RAISE EXCEPTION 'A player has already seen this tournament question'; END IF;
  INSERT INTO tournament_question_exposures VALUES(m.tournament_id,uid,key,p_question,m.id,p_runtime,m.series_game_count+1,now()) ON CONFLICT DO NOTHING;
 END LOOP;
 RETURN true;
END $$;

CREATE FUNCTION tournament_operations_runtime_lost(p_match uuid,p_runtime text) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE m tournament_matches%ROWTYPE; case_id uuid;
BEGIN
 SELECT * INTO STRICT m FROM tournament_matches WHERE id=p_match;
 PERFORM 1 FROM tournaments WHERE id=m.tournament_id FOR UPDATE;
 IF NOT EXISTS(SELECT 1 FROM tournament_operations WHERE tournament_id=m.tournament_id AND enabled) THEN RETURN NULL; END IF;
 SELECT * INTO m FROM tournament_matches WHERE id=p_match FOR UPDATE;
 IF m.status<>'in_progress' OR m.nakama_match_id IS DISTINCT FROM p_runtime THEN RETURN NULL; END IF;
 INSERT INTO tournament_cases(tournament_id,match_id,opened_by,kind,description)
 VALUES(m.tournament_id,m.id,'00000000-0000-0000-0000-000000000000','technical','The authoritative game runtime is unavailable. Review its attempt and schedule recovery without an attendance penalty.')
 ON CONFLICT DO NOTHING RETURNING id INTO case_id;
 IF case_id IS NOT NULL THEN UPDATE tournament_matches SET operations_hold='Game interrupted; recovery review required' WHERE id=m.id; END IF;
 RETURN case_id;
END $$;

CREATE FUNCTION tournament_operations_unused_questions(p_match uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT coalesce(jsonb_agg(q.question_id ORDER BY q.question_id),'[]') FROM tournament_matches m
 JOIN tournament_question_snapshots q ON q.tournament_id=m.tournament_id
 WHERE m.id=p_match AND NOT EXISTS(SELECT 1 FROM tournament_question_exposures x JOIN tournament_participants p ON p.user_id=x.user_id AND p.tournament_id=x.tournament_id
  WHERE x.tournament_id=m.tournament_id AND p.id IN(m.player1_participant_id,m.player2_participant_id) AND x.selection_key=question_selection_key(q.content))
$$;

CREATE FUNCTION tournament_operations_round_games(p_config jsonb,p_bracket text,p_round integer) RETURNS integer LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE value jsonb; fallback integer=1;
BEGIN
 IF coalesce(p_config->>'default','') ~ '^[13579]$' THEN fallback=(p_config->>'default')::integer; END IF;
 value=CASE WHEN jsonb_typeof(p_config->p_bracket)='array' THEN p_config->p_bracket->(p_round-1)
  WHEN jsonb_typeof(p_config->p_bracket)='object' THEN p_config->p_bracket->p_round::text
  ELSE p_config->p_bracket END;
 RETURN CASE WHEN value#>>'{}' ~ '^[13579]$' THEN (value#>>'{}')::integer ELSE fallback END;
END $$;

CREATE FUNCTION tournament_operations_content_budget(p_event uuid) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE e tournaments%ROWTYPE; o tournament_operations%ROWTYPE; games integer; pool integer; need integer; round_count integer;
BEGIN
 SELECT * INTO STRICT e FROM tournaments WHERE id=p_event;SELECT * INTO o FROM tournament_operations WHERE tournament_id=p_event;
 round_count=round(ln(e.bracket_size)/ln(2))::integer;
 SELECT sum(tournament_operations_round_games(e.best_of_by_round,'winners',v)) INTO games FROM generate_series(1,round_count) v;
 IF e.format='double_elimination' THEN
  games=games+(SELECT sum(tournament_operations_round_games(e.best_of_by_round,'losers',v)) FROM generate_series(1,2*(round_count-1)) v)
   +tournament_operations_round_games(e.best_of_by_round,'grand_final',1)*CASE WHEN e.grand_final_reset THEN 2 ELSE 1 END;
  round_count=2*round_count+1;
 END IF;
 games=games+round_count*coalesce((o.policy->>'replayBudget')::integer,2);
 need=games*(e.question_count+CASE WHEN e.overtime_enabled THEN 15 ELSE 0 END);
 IF e.content_frozen_at IS NOT NULL THEN
  SELECT count(DISTINCT question_selection_key(content)) INTO pool FROM tournament_question_snapshots WHERE tournament_id=p_event;
 ELSE
  SELECT count(DISTINCT selection_key) INTO pool FROM questions WHERE is_active AND selection_valid AND tournament_category_private(category)
   AND(e.category IS NULL OR category=e.category) AND(e.question_pool_ids IS NULL OR id=ANY(e.question_pool_ids));
 END IF;
 RETURN jsonb_build_object('availableQuestions',pool,'recommendedQuestions',need,'maximumGamesPerPlayer',games,'sufficientForWorstCase',pool>=need,
  'message',CASE WHEN pool>=need THEN 'The bank covers the conservative full-event budget.' ELSE 'The bank may run out after long series or replays. Add questions before freezing the event; exhausted matches require referee review.' END);
END $$;

CREATE FUNCTION tournament_operations_content_issue(p_match uuid,p_description text,p_runtime text DEFAULT NULL) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE m tournament_matches%ROWTYPE; case_id uuid;
BEGIN
 SELECT * INTO STRICT m FROM tournament_matches WHERE id=p_match;
 PERFORM 1 FROM tournaments WHERE id=m.tournament_id FOR UPDATE;
 IF NOT EXISTS(SELECT 1 FROM tournament_operations WHERE tournament_id=m.tournament_id AND enabled) THEN RETURN NULL; END IF;
 SELECT * INTO m FROM tournament_matches WHERE id=p_match FOR UPDATE;
 IF m.status NOT IN('ready','in_progress','tiebreak_pending') OR (p_runtime IS NOT NULL AND m.nakama_match_id IS DISTINCT FROM p_runtime) THEN RETURN NULL; END IF;
 INSERT INTO tournament_cases(tournament_id,match_id,opened_by,kind,description)
 VALUES(m.tournament_id,m.id,'00000000-0000-0000-0000-000000000000','technical',p_description)
 ON CONFLICT DO NOTHING RETURNING id INTO case_id;
 IF case_id IS NOT NULL THEN UPDATE tournament_matches SET operations_hold='Content or runtime review required' WHERE id=m.id; END IF;
 RETURN case_id;
END $$;
