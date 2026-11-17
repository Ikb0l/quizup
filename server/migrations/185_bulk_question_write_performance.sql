-- Bulk topic operations used to update the shared bank-revision row and audit
-- ledger once per question. Transition tables keep one exact audit/history row
-- per question while replacing row-trigger calls with set-based inserts.
DROP TRIGGER IF EXISTS questions_bank_revision ON questions;
DROP TRIGGER IF EXISTS question_revision_history ON questions;
DROP TRIGGER IF EXISTS admin_mutation_row_audit ON questions;

CREATE OR REPLACE FUNCTION bump_question_bank_revision_insert() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO question_bank_revisions(category,revision)
  SELECT category,1 FROM new_rows GROUP BY category
  ON CONFLICT(category) DO UPDATE
    SET revision=question_bank_revisions.revision+EXCLUDED.revision;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION bump_question_bank_revision_update() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ignored text[] := ARRAY['revision','updated_at','times_shown','times_correct',
  'average_answer_time_ms','progression_item_id'];
BEGIN
  WITH changed AS (
    SELECT o.category AS old_category,n.category AS new_category
    FROM old_rows o
    JOIN new_rows n ON n.id=o.id
    WHERE (to_jsonb(n)-ignored) IS DISTINCT FROM (to_jsonb(o)-ignored)
  ), affected AS (
    SELECT old_category AS category FROM changed
    UNION
    SELECT new_category FROM changed
  )
  INSERT INTO question_bank_revisions(category,revision)
  SELECT category,1 FROM affected WHERE category IS NOT NULL
  ON CONFLICT(category) DO UPDATE
    SET revision=question_bank_revisions.revision+EXCLUDED.revision;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION bump_question_bank_revision_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO question_bank_revisions(category,revision)
  SELECT category,1 FROM old_rows GROUP BY category
  ON CONFLICT(category) DO UPDATE
    SET revision=question_bank_revisions.revision+EXCLUDED.revision;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION retain_question_revision_insert() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO question_revisions(question_id,revision,content,actor_id)
  SELECT n.id,n.revision,to_jsonb(n),coalesce(n.updated_by,n.created_by)
  FROM new_rows n
  ON CONFLICT DO NOTHING;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION retain_question_revision_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO question_revisions(question_id,revision,content,actor_id)
  SELECT n.id,n.revision,to_jsonb(n),coalesce(n.updated_by,n.created_by)
  FROM new_rows n
  JOIN old_rows o ON o.id=n.id
  WHERE n.revision IS DISTINCT FROM o.revision
  ON CONFLICT DO NOTHING;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION audit_question_rows_insert() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE actor text := current_setting('quizzy.admin_actor',true);
  operation text := current_setting('quizzy.admin_operation',true);
BEGIN
  IF actor IS NULL OR actor='' OR operation IS NULL OR operation='' THEN RETURN NULL; END IF;
  INSERT INTO admin_audit_log(admin_id,admin_telegram_id,action_type,target_type,target_id,old_value,new_value,metadata)
  SELECT actor::uuid,nullif(current_setting('quizzy.admin_telegram',true),'')::bigint,
    left(current_setting('quizzy.admin_action',true),50),'questions',n.id::text,
    NULL,to_jsonb(n),jsonb_build_object('operationId',operation,
      'step',current_setting('quizzy.admin_step',true)::integer,'mutation','INSERT',
      'authoritative',true,'reason',nullif(current_setting('quizzy.admin_reason',true),''))
  FROM new_rows n;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION audit_question_rows_update() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE actor text := current_setting('quizzy.admin_actor',true);
  operation text := current_setting('quizzy.admin_operation',true);
BEGIN
  IF actor IS NULL OR actor='' OR operation IS NULL OR operation='' THEN RETURN NULL; END IF;
  INSERT INTO admin_audit_log(admin_id,admin_telegram_id,action_type,target_type,target_id,old_value,new_value,metadata)
  SELECT actor::uuid,nullif(current_setting('quizzy.admin_telegram',true),'')::bigint,
    left(current_setting('quizzy.admin_action',true),50),'questions',n.id::text,
    to_jsonb(o),to_jsonb(n),jsonb_build_object('operationId',operation,
      'step',current_setting('quizzy.admin_step',true)::integer,'mutation','UPDATE',
      'authoritative',true,'reason',nullif(current_setting('quizzy.admin_reason',true),''))
  FROM new_rows n
  JOIN old_rows o ON o.id=n.id;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION audit_question_rows_delete() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE actor text := current_setting('quizzy.admin_actor',true);
  operation text := current_setting('quizzy.admin_operation',true);
BEGIN
  IF actor IS NULL OR actor='' OR operation IS NULL OR operation='' THEN RETURN NULL; END IF;
  INSERT INTO admin_audit_log(admin_id,admin_telegram_id,action_type,target_type,target_id,old_value,new_value,metadata)
  SELECT actor::uuid,nullif(current_setting('quizzy.admin_telegram',true),'')::bigint,
    left(current_setting('quizzy.admin_action',true),50),'questions',o.id::text,
    to_jsonb(o),NULL,jsonb_build_object('operationId',operation,
      'step',current_setting('quizzy.admin_step',true)::integer,'mutation','DELETE',
      'authoritative',true,'reason',nullif(current_setting('quizzy.admin_reason',true),''))
  FROM old_rows o;
  RETURN NULL;
END $$;

CREATE TRIGGER questions_bank_revision_insert
  AFTER INSERT ON questions
  REFERENCING NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION bump_question_bank_revision_insert();
CREATE TRIGGER questions_bank_revision_update
  AFTER UPDATE ON questions
  REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION bump_question_bank_revision_update();
CREATE TRIGGER questions_bank_revision_delete
  AFTER DELETE ON questions
  REFERENCING OLD TABLE AS old_rows
  FOR EACH STATEMENT EXECUTE FUNCTION bump_question_bank_revision_delete();

CREATE TRIGGER question_revision_history_insert
  AFTER INSERT ON questions
  REFERENCING NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION retain_question_revision_insert();
CREATE TRIGGER question_revision_history_update
  AFTER UPDATE ON questions
  REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION retain_question_revision_update();

CREATE TRIGGER admin_question_rows_audit_insert
  AFTER INSERT ON questions
  REFERENCING NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION audit_question_rows_insert();
CREATE TRIGGER admin_question_rows_audit_update
  AFTER UPDATE ON questions
  REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION audit_question_rows_update();
CREATE TRIGGER admin_question_rows_audit_delete
  AFTER DELETE ON questions
  REFERENCING OLD TABLE AS old_rows
  FOR EACH STATEMENT EXECUTE FUNCTION audit_question_rows_delete();
