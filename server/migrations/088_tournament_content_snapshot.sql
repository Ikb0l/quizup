-- Freeze validated content in the same transaction that commits a bracket.
ALTER TABLE tournaments ADD COLUMN content_frozen_at timestamptz;
ALTER TABLE tournaments ADD COLUMN frozen_bot_policy jsonb;
CREATE TABLE tournament_question_snapshots (
  tournament_id uuid NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
  question_id uuid NOT NULL,
  category text NOT NULL,
  revision integer NOT NULL,
  content jsonb NOT NULL,
  PRIMARY KEY(tournament_id,question_id)
);
CREATE INDEX tournament_snapshot_category ON tournament_question_snapshots(tournament_id,category);

CREATE FUNCTION tournament_eligible_questions(p_category text,p_pool uuid[])
RETURNS SETOF questions LANGUAGE sql STABLE AS $$
  WITH RECURSIVE topics AS (
    SELECT id,category_key FROM categories WHERE is_active AND (p_category IS NULL OR category_key=p_category)
    UNION SELECT c.id,c.category_key FROM categories c JOIN topics p ON c.parent_id=p.id WHERE c.is_active
  ) SELECT q.* FROM questions q JOIN topics c ON c.category_key=q.category
  WHERE q.is_active AND (p_pool IS NULL OR q.id=ANY(p_pool))
    AND length(btrim(q.question_text))>0 AND jsonb_typeof(q.options)='array'
    AND jsonb_array_length(q.options) BETWEEN 2 AND 6
    AND q.correct_index BETWEEN 0 AND jsonb_array_length(q.options)-1
    AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(q.options) x WHERE jsonb_typeof(x)<>'string' OR length(btrim(x#>>'{}'))=0)
    AND (SELECT count(DISTINCT regexp_replace(btrim(x),'\s+',' ','g')) FROM jsonb_array_elements_text(q.options) x)=jsonb_array_length(q.options)
$$;

CREATE FUNCTION tournament_content_readiness(p_category text,p_pool uuid[],p_count integer)
RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE available integer; requested integer; eligible integer; tracks jsonb; problems jsonb='[]';
BEGIN
  IF p_count NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'Question count must be between 1 and 1000'; END IF;
  requested=coalesce(cardinality(p_pool),0);
  IF requested>500 THEN problems=problems||jsonb_build_array('Select no more than 500 questions'); END IF;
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
  IF available>5000 THEN problems=problems||jsonb_build_array('This bank exceeds 5,000 questions; select a topic or a custom pool'); END IF;
  RETURN jsonb_build_object('ready',jsonb_array_length(problems)=0,'available',available,'required',p_count,'topics',tracks,'errors',problems);
END; $$;

CREATE FUNCTION validate_and_freeze_tournament_content() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE readiness jsonb; starting boolean=false; configuring boolean=false;
BEGIN
  IF TG_OP='INSERT' THEN configuring=true;
  ELSE
    starting=NEW.status='in_progress' AND OLD.status IN ('upcoming','registration');
    configuring=ROW(NEW.category,NEW.question_pool_ids,NEW.question_count) IS DISTINCT FROM ROW(OLD.category,OLD.question_pool_ids,OLD.question_count);
  END IF;
  IF NOT starting AND NOT configuring THEN RETURN NEW; END IF;
  IF TG_OP='UPDATE' AND OLD.content_frozen_at IS NOT NULL AND configuring THEN RAISE EXCEPTION 'Tournament content is fixed after it starts'; END IF;
  -- Serialize topic availability with hierarchy changes; lock selected questions
  -- so an archive/edit cannot race the validated snapshot.
  PERFORM pg_advisory_xact_lock(66001);
  PERFORM q.id FROM questions q JOIN tournament_eligible_questions(NEW.category,NEW.question_pool_ids) e ON e.id=q.id ORDER BY q.id FOR SHARE OF q;
  readiness=tournament_content_readiness(NEW.category,NEW.question_pool_ids,NEW.question_count);
  IF NOT (readiness->>'ready')::boolean THEN RAISE EXCEPTION 'Tournament content is not ready: %',readiness->'errors'; END IF;
  IF starting THEN
    INSERT INTO tournament_question_snapshots(tournament_id,question_id,category,revision,content)
    SELECT NEW.id,q.id,q.category,q.revision,to_jsonb(q) FROM tournament_eligible_questions(NEW.category,NEW.question_pool_ids) q
    WHERE q.category IN (SELECT t->>'category' FROM jsonb_array_elements(readiness->'topics') t WHERE (t->>'ready')::boolean);
    NEW.content_frozen_at=now();
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER tournament_content_guard BEFORE INSERT OR UPDATE ON tournaments
FOR EACH ROW EXECUTE FUNCTION validate_and_freeze_tournament_content();

-- The overload keeps the existing bracket validation and transaction intact.
CREATE FUNCTION initialize_tournament_bracket(event_id uuid,seed_plan jsonb,match_plan jsonb,resolved_bots jsonb)
RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM tournaments WHERE id=event_id FOR UPDATE;
  UPDATE tournaments SET frozen_bot_policy=resolved_bots WHERE id=event_id AND status IN ('upcoming','registration');
  RETURN initialize_tournament_bracket(event_id,seed_plan,match_plan);
END; $$;

CREATE FUNCTION protect_topic_availability() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(66001);
  IF NEW.is_active AND NEW.parent_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM categories WHERE id=NEW.parent_id AND is_active) THEN
    RAISE EXCEPTION 'Choose an active parent topic';
  END IF;
  IF TG_OP='UPDATE' AND OLD.is_active AND NOT NEW.is_active THEN
    IF EXISTS(SELECT 1 FROM categories WHERE parent_id=NEW.id AND is_active) THEN RAISE EXCEPTION 'Move or archive active child topics first'; END IF;
    IF EXISTS(WITH RECURSIVE ancestors AS (
      SELECT id,parent_id,category_key FROM categories WHERE id=NEW.id
      UNION ALL SELECT c.id,c.parent_id,c.category_key FROM categories c JOIN ancestors a ON c.id=a.parent_id
    ) SELECT 1 FROM tournaments WHERE category IN (SELECT category_key FROM ancestors) AND status IN ('upcoming','registration')) THEN
      RAISE EXCEPTION 'Reassign or cancel upcoming tournaments before archiving this topic';
    END IF;
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER category_availability_guard BEFORE INSERT OR UPDATE OF parent_id,is_active ON categories
FOR EACH ROW EXECUTE FUNCTION protect_topic_availability();
