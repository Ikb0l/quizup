-- Called in the parent's UPDATE, so parent edits, descendant policy changes,
-- content revisions and the existing per-row admin audit commit together.
CREATE FUNCTION inherit_subtopic_rating_policy(p_parent uuid,p_policy text,p_expected jsonb,p_parent_revision integer)
RETURNS text LANGUAGE plpgsql VOLATILE AS $$
DECLARE actual jsonb; expected jsonb;
BEGIN
 IF p_policy IS NULL OR p_policy NOT IN('inherit','learning','topic','global')
  OR p_expected IS NULL OR jsonb_typeof(p_expected)<>'array' THEN
  RAISE EXCEPTION 'Choose a rating policy and reload the subtopic list before saving';
 END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_expected) x WHERE jsonb_typeof(x)<>'object'
  OR NOT(x ?& ARRAY['id','revision']) OR (x-'id'-'revision')<>'{}'::jsonb
  OR jsonb_typeof(x->'id')<>'string' OR x->>'id'!~*'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  OR jsonb_typeof(x->'revision')<>'number' OR (x->>'revision')!~'^[1-9][0-9]*$') THEN
  RAISE EXCEPTION 'Invalid subtopic revision';
 END IF;
 IF (SELECT count(DISTINCT (x->>'id')::uuid) FROM jsonb_array_elements(p_expected) x)<>jsonb_array_length(p_expected) THEN
  RAISE EXCEPTION 'Duplicate subtopic revision';
 END IF;

 -- Use the hierarchy writers' lock, then fresh reads inside this volatile
 -- function. Concurrent edits cannot silently replace the reviewed subtree.
 PERFORM pg_advisory_xact_lock(66001);
 -- UPDATE may evaluate SET expressions before waiting for the parent row.
 -- Recheck its revision after locking it so an overlapping edit cannot leave
 -- descendant changes behind when the outer UPDATE fails its revision check.
 PERFORM 1 FROM categories WHERE id=p_parent AND revision=p_parent_revision FOR UPDATE;
 IF NOT FOUND THEN
  RAISE EXCEPTION 'EDIT_CONFLICT: Parent settings changed. Review the latest settings before saving.';
 END IF;
 WITH RECURSIVE tree AS (
  SELECT id FROM categories WHERE parent_id=p_parent
  UNION SELECT c.id FROM categories c JOIN tree t ON c.parent_id=t.id
 ), locked AS MATERIALIZED (
  SELECT c.id,c.revision FROM categories c JOIN tree t ON t.id=c.id
  WHERE c.id<>p_parent ORDER BY c.id FOR UPDATE OF c
 ) SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'revision',revision) ORDER BY id),'[]') INTO actual FROM locked;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',(x->>'id')::uuid,'revision',(x->>'revision')::bigint)
  ORDER BY (x->>'id')::uuid),'[]') INTO expected FROM jsonb_array_elements(p_expected) x;
 IF actual IS DISTINCT FROM expected THEN
  RAISE EXCEPTION 'EDIT_CONFLICT: Subtopics changed since you selected them. Review the latest settings before saving.';
 END IF;

 -- Include archived and nested topics. Already-inheriting topics keep their
 -- revision; published-season dependency guards remain authoritative.
 UPDATE categories SET rating_policy='inherit',updated_at=now()
 WHERE id IN(SELECT (x->>'id')::uuid FROM jsonb_array_elements(actual) x)
  AND rating_policy IS DISTINCT FROM 'inherit';
 RETURN p_policy;
END $$;
