-- A freshly imported category can have thousands of questions before PostgreSQL
-- has statistics for it. Probe existing public copies by selection key so a
-- low row estimate cannot rescan a materialized public catalogue for each row.
CREATE OR REPLACE FUNCTION private_question_catalogue(p_categories text[] DEFAULT NULL,p_pool uuid[] DEFAULT NULL)
RETURNS SETOF questions LANGUAGE sql STABLE AS $$
 WITH visibility AS MATERIALIZED (
   SELECT category_key,is_active,tournament_category_private(category_key) AS private,
          public_category_available(category_key) AS public
   FROM categories
 )
 SELECT q.*
 FROM questions q JOIN visibility v ON v.category_key=q.category
 WHERE v.is_active AND v.private AND q.is_active AND q.selection_valid
   AND (p_categories IS NULL OR q.category=ANY(p_categories))
   AND (p_pool IS NULL OR q.id=ANY(p_pool))
   AND NOT EXISTS (SELECT 1 FROM public_question_exposures e WHERE e.selection_key=q.selection_key)
   AND NOT EXISTS (
     SELECT 1 FROM questions copy
     WHERE copy.selection_key=q.selection_key
       AND copy.category=ANY(ARRAY(SELECT category_key FROM visibility WHERE public))
   )
$$;
