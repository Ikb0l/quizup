-- Trusted bulk publication computes selection identity once per staged row.
-- The normal authoring path keeps its per-row duplicate lock and checks.
CREATE OR REPLACE FUNCTION prepare_question_selection() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='INSERT'
    AND coalesce(current_setting('app.bulk_question_import',true),'')='true'
    AND NEW.selection_key IS NOT NULL AND NEW.selection_valid THEN
    RETURN NEW;
  END IF;
  IF TG_OP='UPDATE' AND ROW(NEW.question_text,NEW.options,NEW.correct_index,NEW.passage_text,NEW.question_type,NEW.image,NEW.option_order,NEW.selection_key,NEW.selection_valid)
    IS NOT DISTINCT FROM ROW(OLD.question_text,OLD.options,OLD.correct_index,OLD.passage_text,OLD.question_type,OLD.image,OLD.option_order,OLD.selection_key,OLD.selection_valid) THEN
    NEW.selection_key=OLD.selection_key; NEW.selection_valid=OLD.selection_valid;
  ELSE
    NEW.selection_key=question_selection_key(to_jsonb(NEW));
    NEW.selection_valid=question_selection_valid(to_jsonb(NEW));
  END IF;
  IF coalesce(current_setting('app.restore_question_bank',true),'')<>'true' AND NEW.is_active AND NEW.selection_valid
    AND (TG_OP='INSERT' OR NEW.selection_key IS DISTINCT FROM OLD.selection_key OR NOT OLD.is_active OR NEW.category IS DISTINCT FROM OLD.category) THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(NEW.category||':'||NEW.selection_key,104));
    IF EXISTS(SELECT 1 FROM questions WHERE category=NEW.category AND is_active AND selection_valid AND selection_key=NEW.selection_key AND id<>NEW.id) THEN
      RAISE EXCEPTION 'DUPLICATE_QUESTION: This playable question is already active in this topic' USING ERRCODE='23505';
    END IF;
  END IF;
  RETURN NEW;
END; $$;

CREATE OR REPLACE FUNCTION commit_question_import(p_actor uuid,p_id uuid,p_revision integer,p_partial boolean)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE job admin_question_imports%ROWTYPE; added integer=0; skipped integer=0; topic jsonb;
  remaining integer; changed integer; parent uuid; missing_topic text; valid_rows integer; stage_only boolean;
BEGIN
  -- question_selection_key is PL/pgSQL and therefore cannot begin its internal
  -- subtransaction on a parallel worker. Keep this import transaction on the
  -- leader connection even when the caller has cached a parallel scan plan.
  PERFORM set_config('max_parallel_workers_per_gather','0',true);
  SELECT * INTO job FROM admin_question_imports WHERE id=p_id AND owner_id=p_actor FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Import not found'; END IF;
  IF job.status='published' THEN RETURN to_jsonb(job); END IF;
  IF job.status<>'ready' OR job.revision<>p_revision THEN RAISE EXCEPTION 'Import changed. Reload the review before publishing'; END IF;
  IF job.invalid_rows>0 AND NOT p_partial THEN RAISE EXCEPTION 'Correct invalid rows or explicitly publish only valid rows'; END IF;
  IF job.valid_rows=0 THEN RAISE EXCEPTION 'No valid questions to publish'; END IF;
  PERFORM pg_advisory_xact_lock(87001);

  IF coalesce((job.metadata->>'restoreBackup')::boolean,false) THEN
    PERFORM pg_advisory_xact_lock(66001);
    LOOP
      remaining=0; changed=0;
      FOR topic IN SELECT value FROM jsonb_array_elements(job.metadata->'categories') LOOP
        IF EXISTS(SELECT 1 FROM categories WHERE category_key=topic->>'categoryKey') THEN CONTINUE; END IF;
        parent=NULL;
        IF topic->>'parentKey' IS NOT NULL THEN
          SELECT id INTO parent FROM categories WHERE category_key=topic->>'parentKey';
          IF NOT FOUND THEN remaining=remaining+1; CONTINUE; END IF;
        END IF;
        INSERT INTO categories(category_key,name,description,icon,icon_url,parent_id,is_active,category_type,questions_per_match,min_questions_required,time_per_question,display_order,use_global_answer_time,artwork_id)
        VALUES(topic->>'categoryKey',topic->>'name',topic->>'description',topic->>'icon',topic->>'iconUrl',parent,(topic->>'isActive')::boolean,
          topic->>'categoryType',(topic->>'questionsPerMatch')::integer,(topic->>'minQuestionsRequired')::integer,(topic->>'timePerQuestion')::integer,(topic->>'displayOrder')::integer,coalesce((topic->>'useGlobalAnswerTime')::boolean,true),nullif(topic->>'artworkId','')::uuid);
        changed=changed+1;
      END LOOP;
      EXIT WHEN remaining=0;
      IF changed=0 THEN RAISE EXCEPTION 'Backup topic hierarchy contains missing parents or cycles'; END IF;
    END LOOP;
  END IF;

  -- Lock only the topics present in this import, in stable order, then reject a
  -- missing/archived topic before any question is written.
  PERFORM 1 FROM categories c
  WHERE c.category_key IN (
    SELECT DISTINCT r.content->>'category' FROM admin_question_import_rows r
    WHERE r.import_id=p_id AND r.error IS NULL
  ) AND (c.is_active OR coalesce((job.metadata->>'restoreBackup')::boolean,false))
  ORDER BY c.category_key FOR SHARE;
  SELECT s.category INTO missing_topic
  FROM (
    SELECT DISTINCT r.content->>'category' AS category FROM admin_question_import_rows r
    WHERE r.import_id=p_id AND r.error IS NULL
  ) s
  WHERE NOT EXISTS(
    SELECT 1 FROM categories c WHERE c.category_key=s.category
      AND (c.is_active OR coalesce((job.metadata->>'restoreBackup')::boolean,false))
  )
  ORDER BY s.category LIMIT 1;
  IF missing_topic IS NOT NULL THEN
    RAISE EXCEPTION 'A selected topic is no longer available: %',missing_topic;
  END IF;

  -- The import-wide advisory lock serializes publications. Per-content locks
  -- preserve the existing race with individual authoring requests.
  PERFORM pg_advisory_xact_lock(hashtextextended(s.category||':'||s.selection_key,104))
  FROM (
    SELECT DISTINCT r.content->>'category' AS category,question_selection_key(r.content) AS selection_key
    FROM admin_question_import_rows r
    WHERE r.import_id=p_id AND r.error IS NULL AND question_selection_key(r.content) IS NOT NULL
    ORDER BY 1,2
  ) s;

  stage_only=coalesce((job.metadata->>'stageOnly')::boolean,false);
  PERFORM set_config('app.bulk_question_import','true',true);
  WITH staged AS (
    SELECT r.row_number,r.question_id,r.content AS q,
      question_selection_key(r.content) AS selection_key,
      question_selection_valid(r.content) AS selection_valid,
      md5((jsonb_build_array(r.content->>'category',r.content->>'difficulty',r.content->>'questionText',
        r.content->'options',(r.content->>'correctIndex')::integer,r.content->>'explanation',
        r.content->>'sourceReference',r.content->>'passageText',r.content->>'questionType') ||
        CASE WHEN r.content->'image' IS NULL OR r.content->'image'='null'
          THEN '[]'::jsonb ELSE jsonb_build_array(r.content->'image') END)::text) AS base_fingerprint
    FROM admin_question_import_rows r
    WHERE r.import_id=p_id AND r.error IS NULL
  ), ranked AS (
    SELECT s.*,row_number() OVER(
      PARTITION BY q->>'category',selection_key ORDER BY row_number
    ) AS selection_rank
    FROM staged s
  ), eligible AS (
    SELECT r.*,CASE WHEN stage_only THEN md5(job.id::text||base_fingerprint)
      ELSE base_fingerprint END AS import_fingerprint
    FROM ranked r
    WHERE r.selection_rank=1
      AND NOT EXISTS(
        SELECT 1 FROM questions q
        WHERE q.category=r.q->>'category' AND q.selection_key=r.selection_key
          AND (NOT stage_only OR q.bank_import_id=job.id)
      )
      AND NOT EXISTS(
        SELECT 1 FROM questions q
        WHERE q.import_fingerprint=CASE WHEN stage_only THEN md5(job.id::text||r.base_fingerprint)
          ELSE r.base_fingerprint END
      )
  ), ordered AS (
    SELECT e.*,row_number() OVER(
      PARTITION BY import_fingerprint ORDER BY row_number
    ) AS fingerprint_rank
    FROM eligible e
  )
  INSERT INTO questions(
    id,category,difficulty,question_text,options,correct_index,explanation,source_reference,
    passage_text,question_type,image,is_active,created_by,family_key,learning_objective,
    option_order,bank_import_id,import_fingerprint,selection_key,selection_valid
  )
  SELECT o.question_id,o.q->>'category',o.q->>'difficulty',o.q->>'questionText',o.q->'options',
    (o.q->>'correctIndex')::integer,o.q->>'explanation',o.q->>'sourceReference',o.q->>'passageText',
    o.q->>'questionType',nullif(o.q->'image','null'),
    CASE WHEN stage_only THEN false ELSE coalesce((o.q->>'isActive')::boolean,true) END,
    p_actor,coalesce(o.q->>'familyKey',''),coalesce(o.q->>'learningObjective',''),
    coalesce(o.q->>'optionOrder','shuffle'),job.id,o.import_fingerprint,o.selection_key,o.selection_valid
  FROM ordered o
  WHERE o.fingerprint_rank=1
  ON CONFLICT(import_fingerprint) DO NOTHING;
  GET DIAGNOSTICS added=ROW_COUNT;
  PERFORM set_config('app.bulk_question_import','false',true);

  SELECT count(*)::integer INTO valid_rows
  FROM admin_question_import_rows WHERE import_id=p_id AND error IS NULL;
  skipped=valid_rows-added;
  UPDATE admin_question_imports
  SET status='published',revision=revision+1,imported_rows=added,skipped_rows=skipped,updated_at=now()
  WHERE id=p_id RETURNING * INTO job;
  RETURN to_jsonb(job);
END; $$;
