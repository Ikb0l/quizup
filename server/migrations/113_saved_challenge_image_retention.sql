-- A question may be edited or deleted between two independent attempts. Keep
-- its immutable image for as long as a saved challenge can be played/reviewed.
CREATE OR REPLACE FUNCTION prune_unused_question_images(p_apply boolean DEFAULT false)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE candidates uuid[];
BEGIN
  SELECT array_agg(id) INTO candidates FROM (
    SELECT i.id FROM question_images i WHERE i.last_used_at<now()-interval '7 days'
      AND NOT EXISTS(SELECT 1 FROM questions q WHERE q.image_id=i.id)
      AND NOT EXISTS(SELECT 1 FROM question_revisions r WHERE r.content->'image'->>'id'=i.id::text)
      AND NOT EXISTS(SELECT 1 FROM admin_question_drafts d WHERE d.content->'image'->>'id'=i.id::text)
      AND NOT EXISTS(SELECT 1 FROM admin_question_import_rows r JOIN admin_question_imports j ON j.id=r.import_id
        WHERE j.status<>'cancelled' AND r.content->'image'->>'id'=i.id::text)
      AND NOT EXISTS(SELECT 1 FROM tournament_question_snapshots s WHERE s.content->'image'->>'id'=i.id::text)
      AND NOT EXISTS(SELECT 1 FROM saved_challenge_questions s WHERE s.snapshot->'image'->>'id'=i.id::text)
    ORDER BY i.created_at,i.id LIMIT 100 FOR UPDATE OF i SKIP LOCKED
  ) pending;
  IF p_apply THEN DELETE FROM question_images WHERE id=ANY(candidates); END IF;
  RETURN coalesce(cardinality(candidates),0);
END; $$;

CREATE INDEX saved_challenge_question_image ON saved_challenge_questions((snapshot->'image'->>'id'))
  WHERE snapshot->'image'->>'id' IS NOT NULL;
