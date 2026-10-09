-- Resolve visibility once per topic, including public copies of private content.
-- This is the same eligibility contract as 130, without per-question ancestry reads.
CREATE FUNCTION private_question_catalogue(p_categories text[] DEFAULT NULL,p_pool uuid[] DEFAULT NULL)
RETURNS SETOF questions LANGUAGE sql STABLE AS $$
 WITH visibility AS MATERIALIZED (
  SELECT category_key,is_active,tournament_category_private(category_key) private,public_category_available(category_key) public FROM categories
 ), public_keys AS MATERIALIZED (
  -- Even an inactive public copy prevents treating its content as a fresh secret.
  SELECT DISTINCT q.selection_key FROM questions q JOIN visibility v ON v.category_key=q.category WHERE v.public
 )
 SELECT q.* FROM questions q JOIN visibility v ON v.category_key=q.category
 WHERE v.is_active AND v.private AND q.is_active AND q.selection_valid
  AND(p_categories IS NULL OR q.category=ANY(p_categories)) AND(p_pool IS NULL OR q.id=ANY(p_pool))
  AND NOT EXISTS(SELECT 1 FROM public_question_exposures e WHERE e.selection_key=q.selection_key)
  AND NOT EXISTS(SELECT 1 FROM public_keys k WHERE k.selection_key=q.selection_key)
$$;

CREATE OR REPLACE FUNCTION tournament_eligible_questions(p_category text,p_pool uuid[])
RETURNS SETOF questions LANGUAGE sql STABLE AS $$
 WITH RECURSIVE topics AS (
  SELECT id,category_key FROM categories WHERE is_active AND(p_category IS NULL OR category_key=p_category)
  UNION SELECT c.id,c.category_key FROM categories c JOIN topics p ON c.parent_id=p.id WHERE c.is_active
 )
 SELECT DISTINCT ON(q.category,q.selection_key) q.* FROM private_question_catalogue(
  (SELECT coalesce(array_agg(category_key),'{}'::text[]) FROM topics),p_pool) q
 ORDER BY q.category,q.selection_key,q.id
$$;
