-- Question banks have no arbitrary row limit. Per-game question and overtime limits remain.
-- Content is stored as individual frozen rows and hydrated only after selection.
CREATE OR REPLACE FUNCTION tournament_content_base_readiness(p_category text,p_pool uuid[],p_count integer)
RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE available integer; requested integer; eligible integer; tracks jsonb; problems jsonb='[]';
BEGIN
  IF p_count NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'Question count must be between 1 and 1000'; END IF;
  requested=coalesce(cardinality(p_pool),0);
  IF p_category IS NOT NULL AND NOT EXISTS(SELECT 1 FROM categories WHERE category_key=p_category AND is_active) THEN
    problems=problems||jsonb_build_array('The selected topic is archived or missing');
  END IF;
  SELECT count(*) INTO available FROM tournament_eligible_questions(p_category,p_pool);
  SELECT coalesce(jsonb_agg(jsonb_build_object('category',category,'count',n,'ready',n>=p_count) ORDER BY category),'[]'),
    count(*) FILTER(WHERE n>=p_count) INTO tracks,eligible
    FROM (SELECT category,count(*) n FROM tournament_eligible_questions(p_category,p_pool) GROUP BY category) t;
  IF requested>0 AND available<>requested THEN problems=problems||jsonb_build_array('Some selected questions are missing, archived, invalid or outside this topic'); END IF;
  IF eligible=0 THEN problems=problems||jsonb_build_array('No topic has enough valid questions for a full match'); END IF;
  IF requested>0 AND EXISTS(SELECT 1 FROM jsonb_array_elements(tracks) t WHERE NOT (t->>'ready')::boolean) THEN
    problems=problems||jsonb_build_array('Every selected topic must contain enough questions for a full match');
  END IF;
  RETURN jsonb_build_object('ready',jsonb_array_length(problems)=0,'available',available,'required',p_count,'topics',tracks,'errors',problems);
END; $$;

CREATE OR REPLACE FUNCTION season_championship_validate_legacy_config(p jsonb) RETURNS void LANGUAGE plpgsql AS $$
DECLARE o jsonb; k text;
BEGIN
 PERFORM season_championship_validate_base_config(p);
 IF p ? 'delivery' AND (jsonb_typeof(p->'delivery')<>'string' OR p->>'delivery' NOT IN('online','in_person')) THEN RAISE EXCEPTION 'CHAMPIONSHIP_INVALID_DELIVERY'; END IF;
 IF p->>'delivery'='online' THEN
  o=p->'online';
  IF (p->>'capacity')::integer NOT BETWEEN 2 AND 128 OR o IS NULL OR jsonb_typeof(o)<>'object'
   OR NOT(o ?& ARRAY['format','qualificationMode','reserveCount','minParticipants','questionCount','timePerQuestionMs','earlyBestOf','semifinalBestOf','finalBestOf','grandFinalReset','allowSpectators','startMode','resultsMode','startGraceMinutes'])
   OR EXISTS(SELECT 1 FROM jsonb_object_keys(o) key WHERE key NOT IN('format','qualificationMode','reserveCount','minParticipants','questionCount','timePerQuestionMs','earlyBestOf','semifinalBestOf','finalBestOf','grandFinalReset','allowSpectators','startMode','resultsMode','startGraceMinutes','topicKey','questionPoolIds')) THEN RAISE EXCEPTION 'CHAMPIONSHIP_INVALID_ONLINE_CONFIG'; END IF;
  FOREACH k IN ARRAY ARRAY['questionCount','timePerQuestionMs','minParticipants','reserveCount','earlyBestOf','semifinalBestOf','finalBestOf','startGraceMinutes'] LOOP
   IF jsonb_typeof(o->k) IS DISTINCT FROM 'number' OR (o->>k)::numeric<>trunc((o->>k)::numeric) THEN RAISE EXCEPTION 'CHAMPIONSHIP_INVALID_ONLINE_CONFIG'; END IF;
  END LOOP;
  FOREACH k IN ARRAY ARRAY['format','qualificationMode','startMode','resultsMode'] LOOP
   IF jsonb_typeof(o->k) IS DISTINCT FROM 'string' THEN RAISE EXCEPTION 'CHAMPIONSHIP_INVALID_ONLINE_CONFIG'; END IF;
  END LOOP;
  IF (o->>'questionCount')::integer NOT BETWEEN 3 AND 50 OR (o->>'timePerQuestionMs')::integer NOT BETWEEN 5000 AND 60000
   OR (o->>'minParticipants')::integer NOT BETWEEN 2 AND (p->>'capacity')::integer OR (o->>'reserveCount')::integer NOT BETWEEN 0 AND 1000
   OR (o->>'startGraceMinutes')::integer NOT BETWEEN 5 AND 120
   OR (o->>'earlyBestOf')::integer NOT IN(1,3,5) OR (o->>'semifinalBestOf')::integer NOT IN(1,3,5) OR (o->>'finalBestOf')::integer NOT IN(1,3,5)
   OR jsonb_typeof(o->'grandFinalReset') IS DISTINCT FROM 'boolean' OR jsonb_typeof(o->'allowSpectators') IS DISTINCT FROM 'boolean'
   OR o->>'format' NOT IN('single_elimination','double_elimination') OR o->>'qualificationMode' NOT IN('automatic','review')
   OR o->>'startMode' NOT IN('scheduled','manual') OR o->>'resultsMode' NOT IN('automatic','review') THEN RAISE EXCEPTION 'CHAMPIONSHIP_INVALID_ONLINE_CONFIG'; END IF;
  IF o ? 'topicKey' AND (jsonb_typeof(o->'topicKey') IS DISTINCT FROM 'string' OR o->>'topicKey'!~'^[a-zA-Z0-9_-]{1,100}$') THEN RAISE EXCEPTION 'CHAMPIONSHIP_INVALID_ONLINE_TOPIC'; END IF;
  IF o ? 'questionPoolIds' THEN
   IF jsonb_typeof(o->'questionPoolIds') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'CHAMPIONSHIP_INVALID_QUESTION_POOL'; END IF;
   IF EXISTS(SELECT 1 FROM jsonb_array_elements(o->'questionPoolIds') v WHERE jsonb_typeof(v) IS DISTINCT FROM 'string' OR v#>>'{}' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
    OR (SELECT count(DISTINCT v) FROM jsonb_array_elements_text(o->'questionPoolIds') v)<>jsonb_array_length(o->'questionPoolIds') THEN RAISE EXCEPTION 'CHAMPIONSHIP_INVALID_QUESTION_POOL'; END IF;
  END IF;
 ELSIF p ? 'online' THEN RAISE EXCEPTION 'CHAMPIONSHIP_ONLINE_SETTINGS_REQUIRE_ONLINE'; END IF;
END $$;
