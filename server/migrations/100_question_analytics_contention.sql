-- Gameplay counters and progression identity bookkeeping do not change the
-- playable content bank. Updating its shared revision row for every answer
-- aggregate serialized completions and introduced question/category lock cycles.
CREATE OR REPLACE FUNCTION bump_question_bank_revision() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ignored text[] := ARRAY['revision','updated_at','times_shown','times_correct',
  'average_answer_time_ms','progression_item_id'];
BEGIN
  IF TG_OP='UPDATE' AND (to_jsonb(NEW)-ignored) IS NOT DISTINCT FROM (to_jsonb(OLD)-ignored) THEN
    RETURN NULL;
  END IF;
  IF TG_OP <> 'INSERT' THEN
    INSERT INTO question_bank_revisions(category,revision) VALUES(OLD.category,1)
      ON CONFLICT(category) DO UPDATE SET revision=question_bank_revisions.revision+1;
  END IF;
  IF TG_OP <> 'DELETE' AND (TG_OP='INSERT' OR NEW.category IS DISTINCT FROM OLD.category) THEN
    INSERT INTO question_bank_revisions(category,revision) VALUES(NEW.category,1)
      ON CONFLICT(category) DO UPDATE SET revision=question_bank_revisions.revision+1;
  END IF;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION advance_admin_content_revision() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ignored text[] := ARRAY['revision','updated_at'];
BEGIN
  IF TG_TABLE_NAME='questions' THEN
    ignored := ignored || ARRAY['times_shown','times_correct','average_answer_time_ms',
      'updated_by','image_id','progression_item_id'];
  ELSIF TG_TABLE_NAME='tournaments' THEN
    ignored := ignored || ARRAY['registered_count','spectator_count'];
  END IF;
  NEW.revision := OLD.revision;
  IF (to_jsonb(NEW)-ignored) IS DISTINCT FROM (to_jsonb(OLD)-ignored) THEN
    NEW.revision := OLD.revision+1;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION retain_question_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='UPDATE' AND NEW.revision IS NOT DISTINCT FROM OLD.revision THEN RETURN NULL; END IF;
  INSERT INTO question_revisions(question_id,revision,content,actor_id)
  VALUES(NEW.id,NEW.revision,to_jsonb(NEW),coalesce(NEW.updated_by,NEW.created_by))
  ON CONFLICT DO NOTHING;
  RETURN NULL;
END $$;
