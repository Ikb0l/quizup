-- Match the effective normal/vocabulary length used by getCategoriesFromDb.
-- Resolve inheritance before applying the category cap. Planning, publication,
-- activation and individual admissions all use this function.
CREATE FUNCTION season_match_question_count(c categories) RETURNS integer LANGUAGE plpgsql STABLE AS $$
DECLARE counts jsonb; cap integer; questions integer;
BEGIN
 SELECT config_value INTO counts FROM game_config WHERE config_key='question_counts';
 IF lower(trim(c.category_type))='vocabulary' THEN
  cap=season_config_integer(counts->'max_vocabulary',300,1,1000);
  questions=season_config_integer(counts->'default_vocabulary',300,1,1000);
 ELSE
  cap=season_config_integer(counts->'max_normal',50,1,1000);
  questions=season_config_integer(coalesce(counts->'default',counts),7,1,1000);
  questions=season_config_integer(counts->'default_normal',questions,1,1000);
 END IF;
 IF c.questions_per_match>0 THEN questions=c.questions_per_match; END IF;
 RETURN least(questions,cap);
END $$;

CREATE FUNCTION season_topic_problem(c categories,p_minimum integer)
RETURNS text LANGUAGE plpgsql STABLE AS $$
DECLARE
 length integer=season_match_question_count(c);
 required integer=greatest(3,coalesce(nullif(c.min_questions_required,0),10),length);
 available integer;
BEGIN
 SELECT coalesce(max(unique_count),0) INTO available FROM public_question_catalogue_counts(ARRAY[c.category_key]);
 IF available<required THEN
  RETURN format('has %s distinct public playable questions. It needs at least %s for a game of %s questions',available,required,length);
 ELSIF length<p_minimum THEN
  RETURN format('uses %s questions per game. Qualification requires at least %s',length,p_minimum);
 END IF;
 RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION season_topics_ready(p_rules jsonb) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT jsonb_array_length(p_rules->'topics')>0 AND NOT EXISTS(
  SELECT 1 FROM jsonb_array_elements(p_rules->'topics') t LEFT JOIN categories c ON c.id=(t->>'id')::uuid
  WHERE c.id IS NULL OR NOT public_category_available(c.category_key) OR c.category_key<>t->>'key'
   OR season_topic_problem(c,(p_rules#>>'{qualification,minimumQuestions}')::integer) IS NOT NULL)
$$;

CREATE OR REPLACE FUNCTION season_planned_topic_duration(p_topic uuid) RETURNS bigint LANGUAGE plpgsql STABLE AS $$
DECLARE c categories%ROWTYPE; flow jsonb; feedback jsonb; seconds_ms integer;
 questions integer; preset text; countdown integer; reveal integer; intro integer; headline integer; available integer; hold numeric;
BEGIN
 SELECT * INTO STRICT c FROM categories WHERE id=p_topic;
 SELECT config_value INTO flow FROM game_config WHERE config_key='flow_pacing_profiles';
 SELECT config_value INTO feedback FROM game_config WHERE config_key='match_feedback';
 questions=season_match_question_count(c);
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

-- Preserve the remaining setup diagnostics and all publication checks.
DO $migration$
DECLARE d text; revised text;
BEGIN
 d=pg_get_functiondef('season_validation_before_duration(jsonb,uuid)'::regprocedure);
 revised=replace(d,$old$   SELECT count(*) INTO available FROM public_question_catalogue(ARRAY[c.category_key]);
   required=greatest(3,coalesce(c.min_questions_required,1));
   IF available<required THEN problem=format('has %s public playable questions; at least %s are required',available,required);
   ELSIF coalesce(c.questions_per_match,10)<(p_rules#>>'{qualification,minimumQuestions}')::integer THEN problem='has too few questions per game for season qualification';END IF;$old$,
 $new$   problem=season_topic_problem(c,(p_rules#>>'{qualification,minimumQuestions}')::integer);$new$);
 IF revised=d THEN RAISE EXCEPTION 'Unexpected season topic diagnostics'; END IF;
 revised=replace(revised,'c record; p record;','c categories%ROWTYPE; p record;');
 EXECUTE replace(revised,'available integer; required integer; overlap record;','overlap record;');
END $migration$;

-- Rescheduling appends new rules to a scheduled, zero-admission season. The
-- existing operation already locks the season before changing those dates.
-- Never move a frozen championship or a monthly series anchor implicitly.
CREATE FUNCTION season_guard_reschedule() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE final_config jsonb; deadline bigint; following_start timestamptz;
BEGIN
 SELECT config INTO final_config FROM season_championships WHERE season_id=NEW.id AND state='published';
 IF FOUND THEN
  deadline=(final_config->>'rsvpDeadlineMs')::bigint;
  IF deadline<=season_ms(NEW.end_date) OR (final_config->>'delivery'='online' AND
      (deadline<season_ms(NEW.settles_by)+3600000 OR (final_config->>'eventStartsAtMs')::bigint<deadline+60000)) THEN
   RAISE EXCEPTION 'SEASON_FINAL_SCHEDULE_CONFLICT: The published final needs time for settlement and invitations. Choose an earlier season end.';
  END IF;
 END IF;
 SELECT season_calendar_start(series.anchor_start,series.timezone,
   series.next_index+CASE WHEN series.pending_season_id=NEW.id THEN 1 ELSE 0 END)
 INTO following_start FROM season_workflows w JOIN season_series series ON series.id=w.series_id
 WHERE w.season_id=NEW.id AND NEW.id IN(series.pending_season_id,series.last_season_id);
 IF following_start IS NOT NULL AND NEW.settles_by>following_start THEN
  RAISE EXCEPTION 'SEASON_SERIES_SCHEDULE_CONFLICT: Settlement must finish before the next monthly season starts.';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER season_guard_reschedule BEFORE UPDATE OF start_date,end_date ON seasons
 FOR EACH ROW WHEN (OLD.lifecycle='scheduled' AND NEW.lifecycle='scheduled'
  AND OLD.rules_revision<>NEW.rules_revision AND (OLD.start_date<>NEW.start_date OR OLD.end_date<>NEW.end_date))
 EXECUTE FUNCTION season_guard_reschedule();

-- Closing the parent and its unstarted final is one audited operation.
-- The existing idempotency receipt is still checked by the lifecycle writer.
CREATE OR REPLACE FUNCTION season_operation(p_actor uuid,p_operation uuid,p_season uuid,p_expected bigint,
 p_action text,p_body jsonb,p_hash text) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE result uuid; final_revision bigint;
BEGIN
 IF p_season IS NOT NULL THEN PERFORM season_require_visible(p_season); END IF;
 result=season_operation_before_removal(p_actor,p_operation,p_season,p_expected,p_action,p_body,p_hash);
 IF p_action='cancel' THEN
  SELECT revision INTO final_revision FROM season_championships
  WHERE season_id=result AND state='published' AND tournament_id IS NULL;
  IF FOUND THEN
   PERFORM season_championship_mutate(p_actor,gen_random_uuid(),result,final_revision,'cancel',
    jsonb_build_object('reason','Source season cancelled by operation '||p_operation::text),p_hash);
  END IF;
 END IF;
 RETURN result;
END $$;

-- An archived cancellation is still a cancellation. Block attempts to publish
-- a leftover championship draft, including races with season cancellation.
CREATE FUNCTION season_guard_final_publication() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM seasons WHERE id=NEW.season_id AND cancellation_reason IS NOT NULL) THEN
  RAISE EXCEPTION 'SEASON_CANCELLED';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER season_guard_final_publication BEFORE UPDATE OF state ON season_championships
 FOR EACH ROW WHEN (NEW.state='published' AND OLD.state='draft')
 EXECUTE FUNCTION season_guard_final_publication();

-- Stop retrying impossible work left by older servers. Preserve any frozen
-- roster, linked bracket, issued award or completed result.
UPDATE season_championships c SET state='cancelled',
 automation_reason=CASE WHEN c.config->>'delivery'='online' THEN 'cancelled' END,
 revision=c.revision+1,updated_at=clock_timestamp()
FROM seasons s WHERE s.id=c.season_id AND s.removed_from_app_at IS NULL
 AND s.cancellation_reason IS NOT NULL AND s.outcome_revision=0
 AND c.state='published' AND c.tournament_id IS NULL AND c.frozen_at IS NULL;
