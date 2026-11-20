-- Ranked admission uses the match's frozen timings. Publication estimates
-- those same inputs for each selected topic before any games are promised.
CREATE FUNCTION season_game_duration_ms(p_count int,p_overtime boolean,p_countdown int,p_intro int,p_read int,p_answer int,p_reveal int,p_headline int)
RETURNS bigint LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
 SELECT greatest(60000::bigint,150000::bigint+p_countdown*1000+
   (p_count+CASE WHEN p_overtime THEN 15 ELSE 0 END)::bigint*
   (p_intro+p_read+p_answer+greatest(1300,p_reveal,p_headline+900)+12000))
$$;

-- Legacy game settings accept both numeric JSON and integer-prefixed strings.
-- Clamp before converting to int so an old oversized value cannot abort review.
CREATE FUNCTION season_config_integer(value jsonb, fallback int, minimum int, maximum int)
RETURNS int LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
 SELECT CASE WHEN parsed IS NULL THEN fallback ELSE greatest(minimum,least(maximum,parsed))::int END
 FROM (SELECT CASE jsonb_typeof(value)
   WHEN 'number' THEN floor((value#>>'{}')::numeric)
   WHEN 'string' THEN left(substring(ltrim(value#>>'{}') FROM '^[+-]?[0-9]+'),1000)::numeric
 END AS parsed) n
$$;

CREATE FUNCTION season_planned_topic_duration(p_topic uuid) RETURNS bigint LANGUAGE plpgsql STABLE AS $$
DECLARE c categories%ROWTYPE; counts jsonb; flow jsonb; feedback jsonb; seconds_ms integer; cap integer;
 questions integer; preset text; countdown integer; reveal integer; intro integer; headline integer; available integer; hold numeric;
BEGIN
 SELECT * INTO STRICT c FROM categories WHERE id=p_topic;
 SELECT config_value INTO counts FROM game_config WHERE config_key='question_counts';
 SELECT config_value INTO flow FROM game_config WHERE config_key='flow_pacing_profiles';
 SELECT config_value INTO feedback FROM game_config WHERE config_key='match_feedback';
 IF lower(trim(c.category_type))='vocabulary' THEN
   cap=season_config_integer(counts->'max_vocabulary',300,1,1000);
   questions=season_config_integer(counts->'default_vocabulary',300,1,1000);
 ELSE
   cap=season_config_integer(counts->'max_normal',50,1,1000);
   questions=season_config_integer(coalesce(counts->'default',counts),7,1,1000);
   questions=season_config_integer(counts->'default_normal',questions,1,1000);
 END IF;
 IF c.questions_per_match>0 THEN questions=c.questions_per_match; END IF;
 questions=least(questions,cap);
 SELECT season_config_integer(config_value,15000,0,200000) INTO seconds_ms FROM game_config WHERE config_key='time_per_question_ms';
 IF seconds_ms IS NULL OR seconds_ms<5000 THEN seconds_ms=15000; END IF;
 IF c.use_global_answer_time=false AND coalesce(nullif(c.time_per_question,0),15) BETWEEN 5 AND 200 THEN
   seconds_ms=1000*coalesce(nullif(c.time_per_question,0),15);
 END IF;
 preset=lower(trim(coalesce(flow->>'rankedPreset','balanced')));
 countdown=CASE preset WHEN 'classic' THEN 3 WHEN 'turbo' THEN 1 ELSE 2 END;
 reveal=CASE WHEN competition_number(flow->'revealDelayMs') BETWEEN 0 AND 10000
   AND trunc(competition_number(flow->'revealDelayMs'))=competition_number(flow->'revealDelayMs') THEN (flow->'revealDelayMs')::numeric::int
   ELSE CASE preset WHEN 'classic' THEN 5000 WHEN 'turbo' THEN 250 ELSE 700 END END;
 intro=CASE WHEN competition_number(flow->'roundIntroMs') BETWEEN 0 AND 10000
   AND trunc(competition_number(flow->'roundIntroMs'))=competition_number(flow->'roundIntroMs') THEN (flow->'roundIntroMs')::numeric::int ELSE 1200 END;
 hold=coalesce(competition_number(feedback#>'{overrides,ranked,headlineHoldMs}'),competition_number(feedback#>'{global,headlineHoldMs}'),2000);
 headline=CASE WHEN hold BETWEEN 1200 AND 3000 AND trunc(hold)=hold THEN hold::int ELSE 2000 END;
 SELECT coalesce(max(unique_count),0) INTO available FROM public_question_catalogue_counts(ARRAY[c.category_key]);
 RETURN season_game_duration_ms(questions,questions+15<=1000 AND available>=questions+15,countdown,intro,2000,least(200000,seconds_ms),reveal,headline);
END $$;

ALTER FUNCTION season_validation(jsonb,uuid) RENAME TO season_validation_before_duration;
CREATE FUNCTION season_validation(p_rules jsonb,p_exclude uuid DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE result jsonb; topic record; required_ms bigint; issues jsonb='[]';
BEGIN
 result=season_validation_before_duration(p_rules,p_exclude);
 FOR topic IN SELECT c.id,c.name FROM jsonb_array_elements(p_rules->'topics') t JOIN categories c ON c.id=(t->>'id')::uuid LOOP
   required_ms=season_planned_topic_duration(topic.id);
   IF required_ms>(p_rules->>'maxMatchDurationMs')::bigint THEN
     issues=issues||jsonb_build_array(jsonb_build_object('code','match_duration_unsupported','path','maxMatchDurationMs','severity','blocking',
       'message',format('%s requires up to %s minutes for ranked play. Increase maximum match duration or adjust this topic before scheduling.',topic.name,ceil(required_ms/60000.0))));
   END IF;
 END LOOP;
 IF issues<>'[]'::jsonb THEN result=result||jsonb_build_object('valid',false,'issues',(result->'issues')||issues); END IF;
 RETURN result;
END $$;

-- Recheck a scheduled season if topic settings changed after publication.
DO $$ DECLARE d text; before text='IF NOT season_topics_ready(r) THEN'; updated text;
BEGIN
 d=pg_get_functiondef('season_activate(uuid)'::regprocedure);
 updated=replace(d,before,$patch$IF EXISTS(SELECT 1 FROM jsonb_array_elements(r->'topics') topic
    JOIN categories chosen ON chosen.id=(topic->>'id')::uuid WHERE season_planned_topic_duration(chosen.id)>(r->>'maxMatchDurationMs')::bigint) THEN
   RETURN jsonb_build_object('active',false,'reason','match_duration_unsupported');
 END IF;
 IF NOT season_topics_ready(r) THEN$patch$);
 IF updated=d THEN RAISE EXCEPTION 'Unexpected season activation definition'; END IF;
 EXECUTE updated;
END $$;

CREATE OR REPLACE FUNCTION tournament_operations_content_budget(p_event uuid) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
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
  SELECT count(DISTINCT selection_key) INTO pool FROM tournament_question_index WHERE tournament_id=p_event;
 ELSE
  SELECT count(DISTINCT bank.selection_key) INTO pool FROM (
   SELECT q.selection_key,count(*) OVER (PARTITION BY q.category) AS category_size
   FROM tournament_eligible_questions(e.category,e.question_pool_ids) q
  ) bank WHERE bank.category_size>=e.question_count+CASE WHEN e.overtime_enabled THEN 15 ELSE 0 END;
 END IF;
 RETURN jsonb_build_object('availableQuestions',pool,'recommendedQuestions',need,'maximumGamesPerPlayer',games,'sufficientForWorstCase',pool>=need,
  'message',CASE WHEN pool>=need THEN 'The bank covers the conservative full-event budget.' ELSE 'The bank may run out after long series or replays. Add questions before freezing the event; exhausted matches require referee review.' END);
END $$;
