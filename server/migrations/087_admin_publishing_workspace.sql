CREATE TABLE admin_question_drafts (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL,
  question_id uuid REFERENCES questions(id) ON DELETE RESTRICT,
  base_revision integer NOT NULL DEFAULT 1 CHECK(base_revision>0),
  revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
  content jsonb NOT NULL CHECK(jsonb_typeof(content)='object'),
  published_revision integer,
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX admin_question_drafts_owner ON admin_question_drafts(owner_id,updated_at DESC);

CREATE TABLE admin_question_imports (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL,
  name text NOT NULL CHECK(length(name) BETWEEN 1 AND 180),
  source_hash text NOT NULL,
  status text NOT NULL DEFAULT 'uploading' CHECK(status IN ('uploading','ready','published','cancelled')),
  expected_rows integer NOT NULL CHECK(expected_rows BETWEEN 1 AND 5000),
  received_rows integer NOT NULL DEFAULT 0,
  valid_rows integer NOT NULL DEFAULT 0,
  invalid_rows integer NOT NULL DEFAULT 0,
  imported_rows integer NOT NULL DEFAULT 0,
  skipped_rows integer NOT NULL DEFAULT 0,
  revision integer NOT NULL DEFAULT 1,
  metadata jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX admin_question_imports_owner ON admin_question_imports(owner_id,created_at DESC);
CREATE TABLE admin_question_import_rows (
  import_id uuid NOT NULL REFERENCES admin_question_imports(id) ON DELETE CASCADE,
  row_number integer NOT NULL CHECK(row_number BETWEEN 1 AND 5000),
  question_id uuid NOT NULL DEFAULT gen_random_uuid(),
  content jsonb,
  error text,
  PRIMARY KEY(import_id,row_number),
  CHECK ((content IS NULL) <> (error IS NULL))
);

-- Checkpoints are atomic and retries may only repeat the same rows.
CREATE FUNCTION append_question_import_rows(p_actor uuid,p_id uuid,p_rows jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE job admin_question_imports%ROWTYPE; item jsonb; previous admin_question_import_rows%ROWTYPE; n integer;
BEGIN
  SELECT * INTO job FROM admin_question_imports WHERE id=p_id AND owner_id=p_actor FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Import not found'; END IF;
  IF job.status NOT IN ('uploading','ready') THEN RAISE EXCEPTION 'Import no longer accepts rows'; END IF;
  IF jsonb_typeof(p_rows)<>'array' OR jsonb_array_length(p_rows) NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION 'Upload 1–50 rows per request'; END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(p_rows) LOOP
    n=(item->>'row')::integer;
    IF n NOT BETWEEN 1 AND job.expected_rows THEN RAISE EXCEPTION 'Invalid source row number'; END IF;
    SELECT * INTO previous FROM admin_question_import_rows WHERE import_id=p_id AND row_number=n;
    IF FOUND THEN
      IF previous.content IS DISTINCT FROM nullif(item->'content','null') OR previous.error IS DISTINCT FROM item->>'error' THEN
        RAISE EXCEPTION 'This row was already uploaded with different content';
      END IF;
    ELSE
      INSERT INTO admin_question_import_rows(import_id,row_number,content,error)
      VALUES(p_id,n,nullif(item->'content','null'),item->>'error');
    END IF;
  END LOOP;
  UPDATE admin_question_imports SET
    received_rows=(SELECT count(*) FROM admin_question_import_rows WHERE import_id=p_id),
    valid_rows=(SELECT count(*) FROM admin_question_import_rows WHERE import_id=p_id AND error IS NULL),
    invalid_rows=(SELECT count(*) FROM admin_question_import_rows WHERE import_id=p_id AND error IS NOT NULL),
    revision=revision+1,updated_at=now() WHERE id=p_id RETURNING * INTO job;
  IF job.received_rows=job.expected_rows THEN
    UPDATE admin_question_imports SET status='ready' WHERE id=p_id RETURNING * INTO job;
  END IF;
  RETURN to_jsonb(job);
END; $$;

-- Called through execute_admin_mutation, so publication and row audit commit
-- together on one connection. No partially published import can be observed.
CREATE FUNCTION commit_question_import(p_actor uuid,p_id uuid,p_revision integer,p_partial boolean) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE job admin_question_imports%ROWTYPE; entry admin_question_import_rows%ROWTYPE; q jsonb; inserted integer; added integer=0; skipped integer=0; fingerprint text; topic jsonb; remaining integer; changed integer; parent uuid;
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
        INSERT INTO categories(category_key,name,description,icon,icon_url,parent_id,is_active,category_type,questions_per_match,min_questions_required,time_per_question,display_order)
        VALUES(topic->>'categoryKey',topic->>'name',topic->>'description',topic->>'icon',topic->>'iconUrl',parent,(topic->>'isActive')::boolean,
          topic->>'categoryType',(topic->>'questionsPerMatch')::integer,(topic->>'minQuestionsRequired')::integer,(topic->>'timePerQuestion')::integer,(topic->>'displayOrder')::integer);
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
    -- Include manually authored records in duplicate detection as well.
    IF EXISTS(SELECT 1 FROM questions WHERE category=q->>'category' AND question_text=q->>'questionText'
      AND difficulty=q->>'difficulty' AND question_type=q->>'questionType' AND options=q->'options'
      AND correct_index=(q->>'correctIndex')::integer AND coalesce(explanation,'')=q->>'explanation'
      AND coalesce(source_reference,'')=q->>'sourceReference' AND coalesce(passage_text,'')=q->>'passageText'
      AND image IS NOT DISTINCT FROM nullif(q->'image','null')) THEN skipped=skipped+1; CONTINUE; END IF;
    INSERT INTO questions(id,category,difficulty,question_text,options,correct_index,explanation,source_reference,passage_text,question_type,image,is_active,created_by,import_fingerprint)
    VALUES(entry.question_id,q->>'category',q->>'difficulty',q->>'questionText',q->'options',(q->>'correctIndex')::integer,q->>'explanation',q->>'sourceReference',q->>'passageText',q->>'questionType',nullif(q->'image','null'),coalesce((q->>'isActive')::boolean,true),p_actor,fingerprint)
    ON CONFLICT(import_fingerprint) DO NOTHING;
    GET DIAGNOSTICS inserted=ROW_COUNT; added=added+inserted; skipped=skipped+(1-inserted);
  END LOOP;
  UPDATE admin_question_imports SET status='published',revision=revision+1,imported_rows=added,skipped_rows=skipped,updated_at=now() WHERE id=p_id RETURNING * INTO job;
  RETURN to_jsonb(job);
END; $$;

CREATE FUNCTION publish_question_draft(p_actor uuid,p_id uuid,p_revision integer,p_content jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE draft admin_question_drafts%ROWTYPE; target questions%ROWTYPE; q jsonb=p_content;
BEGIN
  SELECT * INTO draft FROM admin_question_drafts WHERE id=p_id AND owner_id=p_actor FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Draft not found'; END IF;
  IF draft.revision<>p_revision THEN RAISE EXCEPTION 'Draft changed in another editor. Reload before publishing'; END IF;
  IF draft.published_revision IS NOT NULL THEN RETURN to_jsonb(draft); END IF;
  PERFORM 1 FROM categories WHERE category_key=q->>'category' AND is_active FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Selected topic is no longer available'; END IF;
  IF draft.question_id IS NOT NULL THEN
    UPDATE questions SET category=q->>'category',difficulty=q->>'difficulty',question_text=q->>'questionText',options=q->'options',correct_index=(q->>'correctIndex')::integer,
      explanation=q->>'explanation',source_reference=q->>'sourceReference',passage_text=q->>'passageText',question_type=q->>'questionType',image=nullif(q->'image','null'),
      is_active=coalesce((q->>'isActive')::boolean,true),updated_by=p_actor,updated_at=now()
    WHERE id=draft.question_id AND revision=draft.base_revision RETURNING * INTO target;
    IF NOT FOUND THEN RAISE EXCEPTION 'EDIT_CONFLICT: Published content changed. Your draft is safe; compare it with the latest revision'; END IF;
  ELSE
    INSERT INTO questions(category,difficulty,question_text,options,correct_index,explanation,source_reference,passage_text,question_type,image,is_active,created_by)
    VALUES(q->>'category',q->>'difficulty',q->>'questionText',q->'options',(q->>'correctIndex')::integer,q->>'explanation',q->>'sourceReference',q->>'passageText',q->>'questionType',nullif(q->'image','null'),coalesce((q->>'isActive')::boolean,true),p_actor)
    RETURNING * INTO target;
  END IF;
  UPDATE admin_question_drafts SET question_id=target.id,base_revision=target.revision,published_revision=target.revision,updated_at=now() WHERE id=p_id RETURNING * INTO draft;
  RETURN to_jsonb(draft);
END; $$;
