-- Additive content revisions. Gameplay statistics do not invalidate an editor.
ALTER TABLE questions ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 1;
ALTER TABLE categories ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 1;
ALTER TABLE tournaments ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 1;

CREATE TABLE IF NOT EXISTS question_revisions (
  question_id uuid NOT NULL,
  revision integer NOT NULL,
  content jsonb NOT NULL,
  actor_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(question_id, revision)
);
INSERT INTO question_revisions(question_id,revision,content,actor_id)
SELECT id,revision,to_jsonb(q),updated_by FROM questions q ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION advance_admin_content_revision() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ignored text[] := ARRAY['revision','updated_at'];
BEGIN
  IF TG_TABLE_NAME='questions' THEN
    ignored := ignored || ARRAY['times_shown','times_correct','average_answer_time_ms','updated_by','image_id'];
  ELSIF TG_TABLE_NAME='tournaments' THEN
    ignored := ignored || ARRAY['registered_count','spectator_count'];
  END IF;
  NEW.revision := OLD.revision;
  IF (to_jsonb(NEW)-ignored) IS DISTINCT FROM (to_jsonb(OLD)-ignored) THEN
    NEW.revision := OLD.revision+1;
  END IF;
  RETURN NEW;
END; $$;
CREATE OR REPLACE FUNCTION retain_question_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO question_revisions(question_id,revision,content,actor_id)
  VALUES(NEW.id,NEW.revision,to_jsonb(NEW),coalesce(NEW.updated_by,NEW.created_by))
  ON CONFLICT DO NOTHING;
  RETURN NULL;
END; $$;
DO $$ DECLARE target text; BEGIN
  FOREACH target IN ARRAY ARRAY['questions','categories','tournaments'] LOOP
    EXECUTE format('CREATE TRIGGER admin_content_revision BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION advance_admin_content_revision()',target);
  END LOOP;
END; $$;
CREATE TRIGGER question_revision_history AFTER INSERT OR UPDATE ON questions
FOR EACH ROW EXECUTE FUNCTION retain_question_revision();
