ALTER TABLE question_images ADD COLUMN last_used_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX question_revision_image ON question_revisions((content->'image'->>'id'));
CREATE INDEX question_draft_image ON admin_question_drafts((content->'image'->>'id'));
CREATE INDEX question_import_image ON admin_question_import_rows((content->'image'->>'id'));
CREATE INDEX tournament_snapshot_image ON tournament_question_snapshots((content->'image'->>'id'));

-- Validate all selected revisions before changing any publication state.
CREATE FUNCTION set_question_publication(p_actor uuid,p_selection jsonb,p_active boolean)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE entry jsonb; target questions%ROWTYPE; changed integer=0;
BEGIN
  IF jsonb_typeof(p_selection)<>'array' OR jsonb_array_length(p_selection) NOT BETWEEN 1 AND 100 OR p_active IS NULL THEN RAISE EXCEPTION 'Select 1–100 questions'; END IF;
  FOR entry IN SELECT value FROM jsonb_array_elements(p_selection) ORDER BY value->>'id' LOOP
    SELECT * INTO target FROM questions WHERE id=(entry->>'id')::uuid FOR UPDATE;
    IF NOT FOUND OR target.revision<>(entry->>'revision')::integer THEN RAISE EXCEPTION 'EDIT_CONFLICT: A selected question changed; reload the selection'; END IF;
    UPDATE questions SET is_active=p_active,updated_by=p_actor,updated_at=now() WHERE id=target.id;
    changed=changed+1;
  END LOOP;
  RETURN changed;
END; $$;

-- Keep every asset referenced by published history, drafts or frozen events.
-- New uploads have a seven-day grace period; cleanup is bounded and opt-in.
CREATE FUNCTION prune_unused_question_images(p_apply boolean DEFAULT false)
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
    ORDER BY i.created_at,i.id LIMIT 100 FOR UPDATE OF i SKIP LOCKED
  ) pending;
  IF p_apply THEN DELETE FROM question_images WHERE id=ANY(candidates); END IF;
  RETURN coalesce(cardinality(candidates),0);
END; $$;
