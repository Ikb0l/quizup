-- Match JavaScript \s/trim exactly, independently of the database locale.
-- In particular NBSP, narrow NBSP and BOM must not become playable blank text.
CREATE OR REPLACE FUNCTION question_selection_text(value text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT btrim(regexp_replace(coalesce(value,''),
    U&'[\0009-\000D\0020\00A0\1680\2000-\200A\2028\2029\202F\205F\3000\FEFF]+',' ','g'))
$$;

CREATE OR REPLACE FUNCTION prepare_question_selection() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='UPDATE' AND ROW(NEW.question_text,NEW.options,NEW.correct_index,NEW.passage_text,NEW.question_type,NEW.image,NEW.option_order,NEW.selection_key,NEW.selection_valid)
    IS NOT DISTINCT FROM ROW(OLD.question_text,OLD.options,OLD.correct_index,OLD.passage_text,OLD.question_type,OLD.image,OLD.option_order,OLD.selection_key,OLD.selection_valid) THEN
    NEW.selection_key=OLD.selection_key; NEW.selection_valid=OLD.selection_valid;
  ELSE
    NEW.selection_key=question_selection_key(to_jsonb(NEW));
    NEW.selection_valid=question_selection_valid(to_jsonb(NEW));
  END IF;
  IF coalesce(current_setting('app.restore_question_bank',true),'')<>'true' AND NEW.is_active AND NEW.selection_valid AND (TG_OP='INSERT' OR NEW.selection_key IS DISTINCT FROM OLD.selection_key OR NOT OLD.is_active OR NEW.category IS DISTINCT FROM OLD.category) THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(NEW.category||':'||NEW.selection_key,104));
    IF EXISTS(SELECT 1 FROM questions WHERE category=NEW.category AND is_active AND selection_valid AND selection_key=NEW.selection_key AND id<>NEW.id) THEN
      RAISE EXCEPTION 'DUPLICATE_QUESTION: This playable question is already active in this topic' USING ERRCODE='23505';
    END IF;
  END IF;
  RETURN NEW;
END; $$;

-- Reclassify existing rows too, preserving historical duplicates. The selector
-- excludes extra copies; the normal duplicate guard is restored before commit.
SELECT set_config('app.restore_question_bank','true',true);
UPDATE questions q SET selection_key=question_selection_key(to_jsonb(q)),selection_valid=question_selection_valid(to_jsonb(q))
  WHERE selection_key IS DISTINCT FROM question_selection_key(to_jsonb(q))
     OR selection_valid IS DISTINCT FROM question_selection_valid(to_jsonb(q));
SELECT set_config('app.restore_question_bank','false',true);

CREATE OR REPLACE FUNCTION question_import_scope_changed(p_id uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS(
    SELECT 1 FROM questions q LEFT JOIN admin_question_import_rows r
      ON r.import_id=p_id AND r.question_id=q.id AND r.error IS NULL
    WHERE q.bank_import_id=p_id AND (r.question_id IS NULL OR q.category IS DISTINCT FROM r.content->>'category')
  )
$$;

CREATE OR REPLACE FUNCTION activate_question_import(p_actor uuid,p_id uuid,p_expected jsonb,p_restore boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE job admin_question_imports%ROWTYPE; prior question_bank_activations%ROWTYPE; topics text[];
  old_ids uuid[]; new_ids uuid[]; topic text; revisions jsonb; new_revisions jsonb; actual bigint; required integer; counts jsonb;
BEGIN
  SELECT * INTO job FROM admin_question_imports WHERE id=p_id FOR UPDATE;
  IF NOT FOUND OR job.status<>'published' OR NOT coalesce((job.metadata->>'stageOnly')::boolean,false) THEN RAISE EXCEPTION 'Publish a staged collection first'; END IF;
  -- Serialize activation with authors/importers, including inserts that are not
  -- present in an earlier preview. No intermediate empty bank is observable.
  LOCK TABLE questions IN SHARE ROW EXCLUSIVE MODE;
  SELECT * INTO prior FROM question_bank_activations WHERE import_id=p_id FOR UPDATE;
  IF p_restore AND (NOT FOUND OR prior.restored) THEN RAISE EXCEPTION 'This collection has no active replacement to restore'; END IF;
  IF NOT p_restore AND FOUND THEN RAISE EXCEPTION 'This collection was already activated'; END IF;
  SELECT array_agg(DISTINCT content->>'category' ORDER BY content->>'category') INTO topics
    FROM admin_question_import_rows WHERE import_id=p_id AND error IS NULL;
  IF topics IS NULL THEN RAISE EXCEPTION 'Collection has no topics'; END IF;
  IF question_import_scope_changed(p_id) THEN
    RAISE EXCEPTION 'Staged questions changed topics. Move them back or create a new reviewed import';
  END IF;
  FOREACH topic IN ARRAY topics LOOP
    SELECT revision INTO actual FROM question_bank_revisions WHERE category=topic;
    IF p_expected->>topic IS NULL OR (p_expected->>topic)::bigint IS DISTINCT FROM actual THEN
      RAISE EXCEPTION 'EDIT_CONFLICT: Question bank changed; review the replacement again';
    END IF;
  END LOOP;
  IF p_restore THEN
    IF EXISTS(SELECT 1 FROM questions WHERE category=ANY(topics) AND is_active AND NOT(id=ANY(prior.activated_ids)))
      OR (SELECT count(*) FROM questions WHERE id=ANY(prior.activated_ids) AND is_active)<>cardinality(prior.activated_ids)
      OR EXISTS(SELECT 1 FROM jsonb_each_text(prior.previous_revisions) r LEFT JOIN questions q ON q.id=r.key::uuid WHERE q.id IS NULL OR q.revision<>r.value::integer)
      OR EXISTS(SELECT 1 FROM jsonb_each_text(prior.activated_revisions) r LEFT JOIN questions q ON q.id=r.key::uuid WHERE q.id IS NULL OR q.revision<>r.value::integer)
      THEN RAISE EXCEPTION 'Question bank changed since activation; restore requires a new reviewed collection'; END IF;
    UPDATE questions SET is_active=false,updated_by=p_actor WHERE id=ANY(prior.activated_ids);
    -- Restore an exact historical bank, even when that bank contained duplicates.
    -- The selector still excludes duplicate content. This bypass is transaction-local.
    PERFORM set_config('app.restore_question_bank','true',true);
    UPDATE questions SET is_active=true,updated_by=p_actor WHERE id=ANY(prior.previous_ids);
    PERFORM set_config('app.restore_question_bank','false',true);
    UPDATE question_bank_activations SET restored=true WHERE import_id=p_id;
    RETURN jsonb_build_object('restored',true,'count',cardinality(prior.previous_ids));
  END IF;
  FOREACH topic IN ARRAY topics LOOP
    IF NOT EXISTS(SELECT 1 FROM categories WHERE category_key=topic AND is_active) THEN RAISE EXCEPTION 'A topic is no longer active'; END IF;
    SELECT config_value INTO counts FROM game_config WHERE config_key='question_counts';
    SELECT greatest(coalesce(min_questions_required,1),least(
      CASE WHEN category_type='vocabulary' THEN coalesce((counts->>'max_vocabulary')::int,300) ELSE coalesce((counts->>'max_normal')::int,50) END,
      coalesce(questions_per_match,CASE WHEN category_type='vocabulary' THEN coalesce((counts->>'default_vocabulary')::int,300)
        ELSE coalesce((counts->>'default_normal')::int,(counts->>'default')::int,7) END))) INTO required
      FROM categories WHERE category_key=topic;
    IF (SELECT count(DISTINCT selection_key) FROM questions WHERE bank_import_id=p_id AND category=topic AND selection_valid)<required THEN
      RAISE EXCEPTION 'Staged collection is too small for topic %: need % valid unique questions',topic,required;
    END IF;
    IF NOT EXISTS(SELECT 1 FROM questions WHERE bank_import_id=p_id AND category=topic AND selection_valid)
      OR EXISTS(SELECT 1 FROM questions WHERE bank_import_id=p_id AND category=topic AND NOT selection_valid)
      OR EXISTS(SELECT 1 FROM questions WHERE bank_import_id=p_id AND category=topic GROUP BY selection_key HAVING count(*)>1)
      THEN RAISE EXCEPTION 'Staged collection contains invalid, missing or duplicate questions'; END IF;
  END LOOP;
  SELECT coalesce(array_agg(id ORDER BY id),'{}') INTO old_ids FROM questions WHERE category=ANY(topics) AND is_active;
  SELECT coalesce(array_agg(id ORDER BY id),'{}') INTO new_ids FROM questions WHERE bank_import_id=p_id;
  UPDATE questions SET is_active=false,updated_by=p_actor WHERE id=ANY(old_ids);
  UPDATE questions SET is_active=true,updated_by=p_actor WHERE id=ANY(new_ids);
  SELECT coalesce(jsonb_object_agg(id::text,revision),'{}') INTO revisions FROM questions WHERE id=ANY(old_ids);
  SELECT coalesce(jsonb_object_agg(id::text,revision),'{}') INTO new_revisions FROM questions WHERE id=ANY(new_ids);
  INSERT INTO question_bank_activations(import_id,actor_id,previous_ids,previous_revisions,activated_ids,activated_revisions,categories)
    VALUES(p_id,p_actor,old_ids,revisions,new_ids,new_revisions,topics);
  RETURN jsonb_build_object('activated',true,'count',cardinality(new_ids),'archived',cardinality(old_ids));
END; $$;
