-- Tournament banks are a separate catalogue. Public games cannot select them,
-- including through a parent topic, a stale client, or an identical public copy.
ALTER TABLE categories ADD COLUMN tournament_only boolean NOT NULL DEFAULT false;
CREATE FUNCTION tournament_category_private(p_key text) RETURNS boolean LANGUAGE sql STABLE AS $$
 WITH RECURSIVE parents AS (
  SELECT id,parent_id,tournament_only FROM categories WHERE category_key=p_key
  UNION SELECT c.id,c.parent_id,c.tournament_only FROM categories c JOIN parents p ON c.id=p.parent_id
 ) SELECT coalesce(bool_or(tournament_only),false) FROM parents
$$;
CREATE FUNCTION public_category_available(p_key text) RETURNS boolean LANGUAGE sql STABLE AS $$
 WITH RECURSIVE parents AS (
  SELECT id,parent_id,tournament_only,is_active FROM categories WHERE category_key=p_key
  UNION SELECT c.id,c.parent_id,c.tournament_only,c.is_active FROM categories c JOIN parents p ON c.id=p.parent_id
 ) SELECT coalesce(bool_and(is_active AND NOT tournament_only),false) FROM parents
$$;
CREATE INDEX questions_selection_key_lookup ON questions(selection_key) WHERE selection_valid;
CREATE TABLE public_question_exposures(selection_key text PRIMARY KEY, first_selected_at timestamptz NOT NULL DEFAULT now());
INSERT INTO public_question_exposures(selection_key,first_selected_at)
 SELECT key,min(created_at) FROM question_selection_events e CROSS JOIN unnest(e.question_keys) key
 WHERE e.mode<>'tournament' AND key<>'' GROUP BY key ON CONFLICT DO NOTHING;
CREATE FUNCTION retain_public_question_exposure() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.mode<>'tournament' THEN
  INSERT INTO public_question_exposures(selection_key,first_selected_at)
   SELECT key,NEW.created_at FROM unnest(NEW.question_keys) key WHERE key<>'' ON CONFLICT DO NOTHING;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER public_question_exposure AFTER INSERT ON question_selection_events FOR EACH ROW EXECUTE FUNCTION retain_public_question_exposure();
CREATE FUNCTION question_publicly_available(p_id uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT coalesce((SELECT public_category_available(q.category)
  AND NOT EXISTS(SELECT 1 FROM questions reserved WHERE reserved.selection_key=q.selection_key AND tournament_category_private(reserved.category))
  AND NOT EXISTS(SELECT 1 FROM tournament_question_snapshots frozen JOIN tournaments t ON t.id=frozen.tournament_id
    WHERE t.status IN('upcoming','registration','in_progress','paused') AND coalesce(frozen.content->>'selection_key',question_selection_key(frozen.content))=q.selection_key)
 FROM questions q WHERE q.id=p_id AND q.is_active AND q.selection_valid),false)
$$;

CREATE OR REPLACE FUNCTION tournament_eligible_questions(p_category text,p_pool uuid[])
RETURNS SETOF questions LANGUAGE sql STABLE AS $$
 WITH RECURSIVE topics AS (
  SELECT id,category_key FROM categories WHERE is_active AND (p_category IS NULL OR category_key=p_category)
  UNION SELECT c.id,c.category_key FROM categories c JOIN topics p ON c.parent_id=p.id WHERE c.is_active
 ) SELECT DISTINCT ON(q.category,q.selection_key) q.* FROM questions q JOIN topics c ON c.category_key=q.category
 WHERE q.is_active AND q.selection_valid AND (p_pool IS NULL OR q.id=ANY(p_pool)) AND tournament_category_private(q.category)
  AND NOT EXISTS(SELECT 1 FROM public_question_exposures e WHERE e.selection_key=q.selection_key)
  AND NOT EXISTS(SELECT 1 FROM questions public_copy WHERE public_copy.selection_key=q.selection_key AND public_category_available(public_copy.category))
 ORDER BY q.category,q.selection_key,q.id
$$;
ALTER FUNCTION tournament_content_readiness(text,uuid[],integer) RENAME TO tournament_content_base_readiness;
CREATE FUNCTION tournament_content_readiness(p_category text,p_pool uuid[],p_count integer) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE result jsonb; problems jsonb;
BEGIN
 result=tournament_content_base_readiness(p_category,p_pool,p_count); problems=result->'errors';
 IF p_category IS NOT NULL AND NOT tournament_category_private(p_category) THEN
  problems=problems||jsonb_build_array('Choose a tournament-only topic. Public practice and ranked topics cannot supply tournament questions.');
 END IF;
 IF NOT(result->>'ready')::boolean THEN
  problems=problems||jsonb_build_array('Use fresh tournament-only questions. Public copies and questions previously selected in public games are excluded.');
 END IF;
 RETURN result||jsonb_build_object('ready',jsonb_array_length(problems)=0,'errors',problems);
END $$;

CREATE OR REPLACE FUNCTION season_online_championship_topic(p_season uuid,p_config jsonb) RETURNS text LANGUAGE plpgsql STABLE AS $$
DECLARE topic text=p_config#>>'{online,topicKey}';
BEGIN
 IF topic IS NULL OR NOT EXISTS(SELECT 1 FROM categories c WHERE c.category_key=topic AND c.is_active
  AND tournament_category_private(topic) AND NOT EXISTS(SELECT 1 FROM categories child WHERE child.parent_id=c.id AND child.is_active)) THEN
  RAISE EXCEPTION 'CHAMPIONSHIP_ONLINE_REQUIRES_PRIVATE_LEAF_TOPIC';
 END IF;
 RETURN topic;
END $$;

-- Serialize visibility edits with tournament content freezing. A bank promised
-- to an upcoming final cannot be made public while players are preparing.
CREATE FUNCTION guard_tournament_topic_visibility() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE affected text[];
BEGIN
 PERFORM pg_advisory_xact_lock(66001);
 IF TG_OP='UPDATE' AND ROW(NEW.tournament_only,NEW.parent_id) IS DISTINCT FROM ROW(OLD.tournament_only,OLD.parent_id) THEN
  WITH RECURSIVE subtree AS (SELECT id,category_key FROM categories WHERE id=OLD.id UNION SELECT c.id,c.category_key FROM categories c JOIN subtree p ON c.parent_id=p.id)
   SELECT array_agg(category_key) INTO affected FROM subtree;
  IF EXISTS(SELECT 1 FROM season_championships c WHERE c.config->>'delivery'='online' AND c.state NOT IN('draft','completed','cancelled') AND c.config#>>'{online,topicKey}'=ANY(affected))
   OR EXISTS(SELECT 1 FROM tournaments t WHERE t.status IN('upcoming','registration','in_progress','paused') AND
    (t.category=ANY(affected) OR t.question_pool_ids && ARRAY(SELECT id FROM questions WHERE category=ANY(affected)) OR t.category IS NULL)) THEN
   RAISE EXCEPTION 'TOURNAMENT_BANK_RESERVED: Cancel or finish the event before changing its question-bank visibility';
  END IF;
 END IF;
 -- Visibility changes invalidate every public selection cache, including copies
 -- of the same content in another topic.
 UPDATE question_bank_revisions SET revision=revision+1;
 RETURN NEW;
END $$;
CREATE TRIGGER tournament_topic_visibility BEFORE UPDATE OF tournament_only,parent_id ON categories FOR EACH ROW EXECUTE FUNCTION guard_tournament_topic_visibility();
