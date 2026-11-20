ALTER TABLE tournaments ADD COLUMN bank_policy text NOT NULL DEFAULT 'private'
 CHECK (bank_policy IN ('private','ordinary'));
ALTER TABLE tournaments ADD CONSTRAINT ordinary_tournament_scope CHECK (
 bank_policy='private' OR (category IS NOT NULL AND match_rating_mode='unrated' AND NOT progression_eligible
 AND eligibility_mode='open' AND qualification_rules->>'source' IS DISTINCT FROM 'season_final'
 AND rewards='{}'::jsonb) IS TRUE);

DO $migration$
DECLARE previous text; updated text;
BEGIN
  updated := pg_get_functiondef('public_question_catalogue(text[],uuid[])'::regprocedure);
  previous := updated;
  updated := replace(previous, $old$t.status IN('upcoming','registration','in_progress','paused')$old$, $new$t.bank_policy='private' AND t.status IN('upcoming','registration','in_progress','paused')$new$);
  IF updated = previous THEN RAISE EXCEPTION 'Unexpected definition of public_question_catalogue(text[],uuid[])'; END IF;
  EXECUTE updated;
END $migration$;

DO $migration$
DECLARE previous text; updated text;
BEGIN
  updated := pg_get_functiondef('public_question_catalogue_counts(text[])'::regprocedure);
  previous := updated;
  updated := replace(previous, $old$t.status IN('upcoming','registration','in_progress','paused')$old$, $new$t.bank_policy='private' AND t.status IN('upcoming','registration','in_progress','paused')$new$);
  IF updated = previous THEN RAISE EXCEPTION 'Unexpected definition of public_question_catalogue_counts(text[])'; END IF;
  EXECUTE updated;
END $migration$;

DO $migration$
DECLARE previous text; updated text;
BEGIN
  updated := pg_get_functiondef('question_publicly_available(uuid)'::regprocedure);
  previous := updated;
  updated := replace(previous, $old$t.status IN('upcoming','registration','in_progress','paused')$old$, $new$t.bank_policy='private' AND t.status IN('upcoming','registration','in_progress','paused')$new$);
  IF updated = previous THEN RAISE EXCEPTION 'Unexpected definition of question_publicly_available(uuid)'; END IF;
  EXECUTE updated;
END $migration$;

CREATE FUNCTION event_bank_questions(p_category text,p_pool uuid[],p_policy text)
RETURNS SETOF questions LANGUAGE plpgsql STABLE AS $$
BEGIN
 IF p_policy='private' THEN
   RETURN QUERY SELECT * FROM tournament_eligible_questions(p_category,p_pool);
 ELSIF p_policy='ordinary' THEN
   RETURN QUERY WITH RECURSIVE tree AS (
     SELECT c.id,c.category_key FROM categories c WHERE c.category_key=p_category AND public_category_available(c.category_key)
     UNION ALL SELECT c.id,c.category_key FROM categories c JOIN tree ON c.parent_id=tree.id WHERE c.is_active AND NOT c.tournament_only
   ) SELECT DISTINCT ON(q.category,q.selection_key) q.* FROM public_question_catalogue(ARRAY(SELECT category_key FROM tree),p_pool) q
     ORDER BY q.category,q.selection_key,q.id;
 ELSE RAISE EXCEPTION 'Unknown question bank policy';
 END IF;
END $$;

CREATE OR REPLACE FUNCTION event_bank_readiness(p_category text,p_pool uuid[],p_count integer,p_policy text)
RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE available integer; requested integer; eligible integer; tracks jsonb; problems jsonb='[]';
BEGIN
  IF p_count NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'Question count must be between 1 and 1000'; END IF;
  requested=coalesce(cardinality(p_pool),0);
  IF p_category IS NOT NULL AND NOT EXISTS(SELECT 1 FROM categories WHERE category_key=p_category AND is_active) THEN
    problems=problems||jsonb_build_array('The selected topic is archived or missing');
  END IF;
  IF p_policy='ordinary' AND NOT coalesce(public_category_available(p_category),false) THEN
    problems=problems||jsonb_build_array('Choose a public topic for this casual event.');
  ELSIF p_policy='private' AND p_category IS NOT NULL AND NOT tournament_category_private(p_category) THEN
    problems=problems||jsonb_build_array('Choose a tournament-only topic for a private competition.');
  END IF;
  SELECT coalesce(sum(n),0),coalesce(jsonb_agg(jsonb_build_object('category',category,'count',n,'ready',n>=p_count) ORDER BY category),'[]'),
    count(*) FILTER(WHERE n>=p_count) INTO available,tracks,eligible
    FROM (SELECT category,count(*) n FROM event_bank_questions(p_category,p_pool,p_policy) GROUP BY category) t;
  IF requested>0 AND available<>requested THEN problems=problems||jsonb_build_array('Some selected questions are missing, archived, invalid, duplicated or outside the eligible bank.'); END IF;
  IF eligible=0 THEN problems=problems||jsonb_build_array('No topic has enough eligible unique questions for one game, including any overtime reserve'); END IF;
  IF requested>0 AND EXISTS(SELECT 1 FROM jsonb_array_elements(tracks) t WHERE NOT (t->>'ready')::boolean) THEN
    problems=problems||jsonb_build_array('Every selected topic must contain enough questions for a full match');
  END IF;
  RETURN jsonb_build_object('ready',jsonb_array_length(problems)=0,'available',available,'required',p_count,'topics',tracks,'errors',problems);
END; $$;

CREATE OR REPLACE FUNCTION tournament_content_readiness(p_category text,p_pool uuid[],p_count integer)
RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT event_bank_readiness(p_category,p_pool,p_count,'private')
$$;

DO $migration$
DECLARE previous text; updated text;
BEGIN
  updated := pg_get_functiondef('validate_and_freeze_tournament_content()'::regprocedure);
  previous := updated;
  updated := replace(previous, $old$ROW(NEW.category,NEW.question_pool_ids,NEW.question_count,NEW.overtime_enabled)$old$, $new$ROW(NEW.category,NEW.question_pool_ids,NEW.question_count,NEW.overtime_enabled,NEW.bank_policy)$new$);
  IF updated = previous THEN RAISE EXCEPTION 'Unexpected definition of validate_and_freeze_tournament_content()'; END IF;
  previous := updated;
  updated := replace(previous, $old$ROW(OLD.category,OLD.question_pool_ids,OLD.question_count,OLD.overtime_enabled)$old$, $new$ROW(OLD.category,OLD.question_pool_ids,OLD.question_count,OLD.overtime_enabled,OLD.bank_policy)$new$);
  IF updated = previous THEN RAISE EXCEPTION 'Unexpected definition of validate_and_freeze_tournament_content()'; END IF;
  previous := updated;
  updated := replace(previous, $old$tournament_eligible_questions(NEW.category,NEW.question_pool_ids)$old$, $new$event_bank_questions(NEW.category,NEW.question_pool_ids,NEW.bank_policy)$new$);
  IF updated = previous THEN RAISE EXCEPTION 'Unexpected definition of validate_and_freeze_tournament_content()'; END IF;
  previous := updated;
  updated := replace(previous, $old$tournament_content_readiness(NEW.category,NEW.question_pool_ids,required)$old$, $new$event_bank_readiness(NEW.category,NEW.question_pool_ids,required,NEW.bank_policy)$new$);
  IF updated = previous THEN RAISE EXCEPTION 'Unexpected definition of validate_and_freeze_tournament_content()'; END IF;
  EXECUTE updated;
END $migration$;

DO $migration$
DECLARE previous text; updated text;
BEGIN
  updated := pg_get_functiondef('guard_season_final_tournament()'::regprocedure);
  previous := updated;
  updated := replace(previous, $old$IF ROW(NEW.name$old$, $new$IF NEW.bank_policy IS DISTINCT FROM OLD.bank_policy THEN RAISE EXCEPTION 'CHAMPIONSHIP_LINKED_TOURNAMENT_CONFIG_FROZEN'; END IF;
 IF ROW(NEW.name$new$);
  IF updated = previous THEN RAISE EXCEPTION 'Unexpected definition of guard_season_final_tournament()'; END IF;
  EXECUTE updated;
END $migration$;

CREATE FUNCTION tournament_budget_games(p_size integer,p_format text,p_series jsonb,p_reset boolean,p_replays integer) RETURNS integer LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE games integer; round_count integer;
BEGIN
 round_count=round(ln(p_size)/ln(2))::integer;
 SELECT sum(tournament_operations_round_games(p_series,'winners',v)) INTO games FROM generate_series(1,round_count) v;
 IF p_format='double_elimination' THEN
  games=games+(SELECT sum(tournament_operations_round_games(p_series,'losers',v)) FROM generate_series(1,2*(round_count-1)) v)
   +tournament_operations_round_games(p_series,'grand_final',1)*CASE WHEN p_reset THEN 2 ELSE 1 END;
  round_count=2*round_count+1;
 END IF;
 games=games+round_count*p_replays;
 RETURN games;
END $$;

CREATE OR REPLACE FUNCTION tournament_operations_content_budget(p_event uuid) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE e tournaments%ROWTYPE; o tournament_operations%ROWTYPE; games integer; pool integer; need integer; round_count integer;
BEGIN
 SELECT * INTO STRICT e FROM tournaments WHERE id=p_event;SELECT * INTO o FROM tournament_operations WHERE tournament_id=p_event;
 games=tournament_budget_games(e.bracket_size,e.format,e.best_of_by_round,e.grand_final_reset,coalesce((o.policy->>'replayBudget')::integer,2));
 need=games*(e.question_count+CASE WHEN e.overtime_enabled THEN 15 ELSE 0 END);
 IF e.content_frozen_at IS NOT NULL THEN
  SELECT count(DISTINCT selection_key) INTO pool FROM tournament_question_index WHERE tournament_id=p_event;
 ELSE
  SELECT count(DISTINCT bank.selection_key) INTO pool FROM (
   SELECT q.selection_key,count(*) OVER (PARTITION BY q.category) AS category_size
   FROM event_bank_questions(e.category,e.question_pool_ids,e.bank_policy) q
  ) bank WHERE bank.category_size>=e.question_count+CASE WHEN e.overtime_enabled THEN 15 ELSE 0 END;
 END IF;
 RETURN jsonb_build_object('availableQuestions',pool,'recommendedQuestions',need,'maximumGamesPerPlayer',games,'sufficientForWorstCase',pool>=need,
  'message',CASE WHEN pool>=need THEN 'The bank covers the conservative full-event budget.' ELSE 'The bank may run out after long series or replays. Add questions before freezing the event; exhausted matches require referee review.' END);
END $$;

-- A saved operations preset carries the same question policy as the source event.
DO $migration$
DECLARE previous text; updated text;
BEGIN
 previous=pg_get_functiondef('tournament_operations_mutate(uuid,bigint,boolean,jsonb,text)'::regprocedure);
 updated=replace(previous,'''questionPoolIds'',e.question_pool_ids','''bankPolicy'',e.bank_policy,''questionPoolIds'',e.question_pool_ids');
 IF updated=previous THEN RAISE EXCEPTION 'Unexpected tournament preset definition'; END IF;
 EXECUTE updated;
END $migration$;
