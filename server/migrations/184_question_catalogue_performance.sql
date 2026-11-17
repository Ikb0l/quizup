-- Count calls only need category/selection-key metadata. Keep the full
-- public_question_catalogue function for match content, and avoid detoasting
-- passages, options and images while listing topics.
CREATE OR REPLACE FUNCTION public_question_catalogue_counts(p_categories text[] DEFAULT NULL)
RETURNS TABLE(
  category text,
  total_count bigint,
  unique_count bigint,
  easy_count bigint,
  medium_count bigint,
  hard_count bigint
) LANGUAGE sql STABLE AS $$
 WITH requested_visibility AS MATERIALIZED (
   SELECT c.category_key,
     public_category_available(c.category_key) AS publicly_available
   FROM categories c
   WHERE p_categories IS NULL OR c.category_key=ANY(p_categories)
 ), private_categories AS MATERIALIZED (
   SELECT c.category_key
   FROM categories c
   WHERE tournament_category_private(c.category_key)
 ), reserved_keys AS MATERIALIZED (
   -- Privacy checks intentionally include inactive and selection-invalid
   -- copies. Indexing only private categories keeps this branch narrow.
   SELECT q.selection_key
   FROM questions q
   JOIN private_categories p ON p.category_key=q.category
   WHERE q.selection_key IS NOT NULL
   UNION
   SELECT coalesce(s.content->>'selection_key',question_selection_key(s.content))
   FROM tournament_question_snapshots s
   JOIN tournaments t ON t.id=s.tournament_id
   WHERE t.status IN('upcoming','registration','in_progress','paused')
 )
 SELECT q.category,
   count(*)::bigint AS total_count,
   count(DISTINCT q.selection_key)::bigint AS unique_count,
   count(*) FILTER (WHERE q.difficulty='easy')::bigint AS easy_count,
   count(*) FILTER (WHERE q.difficulty='medium')::bigint AS medium_count,
   count(*) FILTER (WHERE q.difficulty='hard')::bigint AS hard_count
 FROM questions q
 JOIN requested_visibility v ON v.category_key=q.category
 WHERE q.is_active AND q.selection_valid AND v.publicly_available
   AND NOT EXISTS(SELECT 1 FROM reserved_keys r WHERE r.selection_key=q.selection_key)
 GROUP BY q.category
$$;

-- The existing valid-only selection index cannot locate inactive or invalid
-- private copies, which must still reserve identical public content.
CREATE INDEX IF NOT EXISTS questions_category_privacy_lookup
  ON questions(category) INCLUDE(selection_key);

-- Frozen tournament copies can reserve a public key without scanning every
-- snapshot and recomputing the expression for each reservation check.
CREATE INDEX IF NOT EXISTS tournament_snapshot_selection_key_lookup
  ON tournament_question_snapshots(
    (coalesce(content->>'selection_key',question_selection_key(content)))
  )
  WHERE coalesce(content->>'selection_key',question_selection_key(content)) IS NOT NULL;

-- The dashboard's recent-action card orders the full audit ledger. Existing
-- indexes lead with admin, target or action type and cannot serve this limit.
CREATE INDEX IF NOT EXISTS admin_audit_log_recent
  ON admin_audit_log(created_at DESC);
