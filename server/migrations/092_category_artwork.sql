-- Immutable, reusable topic artwork, separate from the question bank.
CREATE TABLE category_images (
  id uuid PRIMARY KEY,
  content_hash text NOT NULL UNIQUE CHECK (length(content_hash)=64),
  jpeg bytea NOT NULL CHECK (octet_length(jpeg) BETWEEN 128 AND 98304),
  width integer NOT NULL CHECK (width BETWEEN 128 AND 1280),
  height integer NOT NULL CHECK (height=width),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX category_images_library_idx ON category_images(created_at DESC,id DESC);
ALTER TABLE categories ADD COLUMN artwork_id uuid REFERENCES category_images(id) ON DELETE RESTRICT;
CREATE INDEX categories_artwork_idx ON categories(artwork_id) WHERE artwork_id IS NOT NULL;

CREATE OR REPLACE FUNCTION commit_question_import(p_actor uuid,p_id uuid,p_revision integer,p_partial boolean) RETURNS jsonb LANGUAGE plpgsql AS $$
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

CREATE OR REPLACE FUNCTION create_question_export(p_id uuid,p_actor uuid,p_filters jsonb) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE content jsonb; topics jsonb;
BEGIN
  PERFORM pg_advisory_xact_lock(66001);
  IF p_filters->>'scope'='selected' AND coalesce(jsonb_array_length(p_filters->'ids'),0) NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Select 1–100 questions to export'; END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.id),'[]') INTO content FROM (
    SELECT * FROM questions q WHERE (p_filters->>'scope'='backup' OR (
      (coalesce(p_filters->>'category','')='' OR q.category=p_filters->>'category')
      AND (coalesce(p_filters->>'difficulty','')='' OR q.difficulty=p_filters->>'difficulty')
      AND (coalesce(p_filters->>'questionType','')='' OR q.question_type=p_filters->>'questionType')
      AND (coalesce(p_filters->>'search','')='' OR q.question_text ILIKE '%'||(p_filters->>'search')||'%')
      AND (coalesce((p_filters->>'showInactive')::boolean,false) OR q.is_active=coalesce((p_filters->>'isActive')::boolean,true))
    )) AND (p_filters->'ids' IS NULL OR p_filters->'ids'='null' OR q.id::text IN (SELECT jsonb_array_elements_text(p_filters->'ids')))
    ORDER BY q.id LIMIT 5001
  ) q;
  IF jsonb_array_length(content)>5000 OR octet_length(content::text)>20*1024*1024 THEN RAISE EXCEPTION 'Export smaller topic collections: each package supports 5,000 questions and 20 MB'; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'categoryKey',category_key,'name',name,'description',description,
    'icon',icon,'iconUrl',icon_url,'artworkId',artwork_id,'artwork',(SELECT jsonb_build_object('name',i.name,'dataUrl','data:image/jpeg;base64,' || replace(encode(i.jpeg,'base64'), E'\n','')) FROM category_images i WHERE i.id=categories.artwork_id),'parentId',parent_id,'categoryType',category_type,'isActive',is_active,'revision',revision,
    'questionsPerMatch',questions_per_match,'questionsPerMatchOverride',questions_per_match,'useGlobalQuestionCount',questions_per_match IS NULL,
    'useGlobalAnswerTime',use_global_answer_time,'minQuestionsRequired',min_questions_required,'timePerQuestion',time_per_question,'displayOrder',display_order) ORDER BY id),'[]') INTO topics FROM categories;
  IF octet_length(topics::text)+octet_length(content::text)>20*1024*1024 THEN RAISE EXCEPTION 'Export exceeds 20 MB including topic artwork'; END IF;
  DELETE FROM admin_question_exports WHERE id IN (SELECT id FROM admin_question_exports WHERE expires_at<now() ORDER BY expires_at LIMIT 20);
  INSERT INTO admin_question_exports(id,owner_id,contents,categories) VALUES(p_id,p_actor,content,topics);
  RETURN p_id;
END; $$;
