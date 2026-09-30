-- Keep publication, staged-bank deduplication, ownership and receipts atomic.
-- Hash each incoming question once instead of once per scanned bank row.
CREATE OR REPLACE FUNCTION commit_question_import(p_actor uuid,p_id uuid,p_revision integer,p_partial boolean) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE job admin_question_imports%ROWTYPE; entry admin_question_import_rows%ROWTYPE; q jsonb; inserted integer; added integer=0; skipped integer=0; fingerprint text; selection_hash text; topic jsonb; remaining integer; changed integer; parent uuid;
BEGIN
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
  FOR entry IN SELECT * FROM admin_question_import_rows WHERE import_id=p_id AND error IS NULL ORDER BY row_number LOOP
    q=entry.content;
    PERFORM 1 FROM categories WHERE category_key=q->>'category' AND (is_active OR coalesce((job.metadata->>'restoreBackup')::boolean,false)) FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'A selected topic is no longer available: %',q->>'category'; END IF;
    fingerprint=md5((jsonb_build_array(q->>'category',q->>'difficulty',q->>'questionText',q->'options',(q->>'correctIndex')::integer,
      q->>'explanation',q->>'sourceReference',q->>'passageText',q->>'questionType') ||
      CASE WHEN q->'image' IS NULL OR q->'image'='null' THEN '[]'::jsonb ELSE jsonb_build_array(q->'image') END)::text);
    -- Compute once: generic plans can otherwise evaluate this expensive hash
    -- for every existing row, especially while a new topic is being filled.
    selection_hash=question_selection_key(q);
    IF EXISTS(SELECT 1 FROM questions WHERE category=q->>'category' AND selection_key=selection_hash
      AND (NOT coalesce((job.metadata->>'stageOnly')::boolean,false) OR bank_import_id=job.id)) THEN
      skipped=skipped+1; CONTINUE;
    END IF;
    INSERT INTO questions(id,category,difficulty,question_text,options,correct_index,explanation,source_reference,passage_text,question_type,image,is_active,created_by,family_key,learning_objective,option_order,bank_import_id,import_fingerprint)
    VALUES(entry.question_id,q->>'category',q->>'difficulty',q->>'questionText',q->'options',(q->>'correctIndex')::integer,q->>'explanation',q->>'sourceReference',q->>'passageText',q->>'questionType',nullif(q->'image','null'),CASE WHEN coalesce((job.metadata->>'stageOnly')::boolean,false) THEN false ELSE coalesce((q->>'isActive')::boolean,true) END,p_actor,
      coalesce(q->>'familyKey',''),coalesce(q->>'learningObjective',''),coalesce(q->>'optionOrder','shuffle'),job.id,
      CASE WHEN coalesce((job.metadata->>'stageOnly')::boolean,false) THEN md5(job.id::text||fingerprint) ELSE fingerprint END)
    ON CONFLICT(import_fingerprint) DO NOTHING;
    GET DIAGNOSTICS inserted=ROW_COUNT; added=added+inserted; skipped=skipped+(1-inserted);
  END LOOP;
  UPDATE admin_question_imports SET status='published',revision=revision+1,imported_rows=added,skipped_rows=skipped,updated_at=now() WHERE id=p_id RETURNING * INTO job;
  RETURN to_jsonb(job);
END; $$;
