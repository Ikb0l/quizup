-- Additive selection metadata; retain every existing row and frozen event.
ALTER TABLE questions ADD COLUMN family_key text NOT NULL DEFAULT '' CHECK(length(family_key)<=120);
ALTER TABLE questions ADD COLUMN learning_objective text NOT NULL DEFAULT '' CHECK(length(learning_objective)<=300);
ALTER TABLE questions ADD COLUMN option_order text NOT NULL DEFAULT 'shuffle' CHECK(option_order IN ('shuffle','fixed'));
ALTER TABLE questions ADD COLUMN selection_key text;
ALTER TABLE questions ADD COLUMN selection_valid boolean NOT NULL DEFAULT false;
ALTER TABLE questions ADD COLUMN bank_import_id uuid REFERENCES admin_question_imports(id);

CREATE FUNCTION question_selection_text(value text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT btrim(regexp_replace(coalesce(value,''),'\s+',' ','g'))
$$;
CREATE FUNCTION question_selection_key(q jsonb) RETURNS text LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE AS $$
DECLARE opts jsonb; answer text; fixed boolean; idx integer;
BEGIN
  IF jsonb_typeof(q->'options') IS DISTINCT FROM 'array' THEN RETURN NULL; END IF;
  fixed=coalesce(q->>'optionOrder',q->>'option_order','shuffle')='fixed';
  idx=coalesce(q->>'correctIndex',q->>'correct_index')::integer;
  answer=question_selection_text(q->'options'->>idx);
  SELECT jsonb_agg(question_selection_text(value) ORDER BY CASE WHEN fixed THEN ordinal::text ELSE question_selection_text(value) END COLLATE "C")
    INTO opts FROM jsonb_array_elements_text(q->'options') WITH ORDINALITY t(value,ordinal);
  RETURN encode(digest(jsonb_build_array(question_selection_text(coalesce(q->>'questionText',q->>'question_text')),
    question_selection_text(coalesce(q->>'passageText',q->>'passage_text')),
    coalesce(q->>'questionType',q->>'question_type','mcq'),coalesce(q->'image'->>'id',''),
    question_selection_text(q->'image'->>'alt'),opts,answer,fixed)::text,'sha256'),'hex');
EXCEPTION WHEN others THEN RETURN NULL;
END; $$;

CREATE FUNCTION question_selection_valid(q jsonb) RETURNS boolean LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE AS $$
DECLARE opts jsonb=q->'options'; n integer; idx integer;
BEGIN
  IF question_selection_text(coalesce(q->>'questionText',q->>'question_text'))='' OR jsonb_typeof(opts) IS DISTINCT FROM 'array' THEN RETURN false; END IF;
  n=jsonb_array_length(opts); idx=coalesce(q->>'correctIndex',q->>'correct_index')::integer;
  IF n NOT BETWEEN 2 AND 6 OR idx IS NULL OR idx<0 OR idx>=n THEN RETURN false; END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(opts) v WHERE jsonb_typeof(v)<>'string' OR question_selection_text(v#>>'{}')='') THEN RETURN false; END IF;
  RETURN (SELECT count(DISTINCT question_selection_text(value))=n FROM jsonb_array_elements_text(opts));
EXCEPTION WHEN others THEN RETURN false;
END; $$;

UPDATE questions q SET selection_key=question_selection_key(to_jsonb(q)),selection_valid=question_selection_valid(to_jsonb(q));
CREATE INDEX questions_selection_catalogue ON questions(category,selection_key,id) INCLUDE(difficulty,revision,family_key)
  WHERE is_active AND selection_valid;

CREATE FUNCTION prepare_question_selection() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='UPDATE' AND ROW(NEW.question_text,NEW.options,NEW.correct_index,NEW.passage_text,NEW.question_type,NEW.image,NEW.option_order)
    IS NOT DISTINCT FROM ROW(OLD.question_text,OLD.options,OLD.correct_index,OLD.passage_text,OLD.question_type,OLD.image,OLD.option_order) THEN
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
CREATE TRIGGER a_question_selection BEFORE INSERT OR UPDATE ON questions FOR EACH ROW EXECUTE FUNCTION prepare_question_selection();

CREATE TABLE question_selection_events (
  match_id text PRIMARY KEY,
  category text NOT NULL,
  mode text NOT NULL,
  policy jsonb NOT NULL,
  diagnostics jsonb NOT NULL,
  question_keys text[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX question_selection_events_topic_time ON question_selection_events(category,created_at DESC);
CREATE INDEX question_selection_events_time ON question_selection_events(created_at DESC);
CREATE TABLE question_revision_analytics (
  question_id uuid NOT NULL,
  revision integer NOT NULL,
  mode text NOT NULL,
  shown bigint NOT NULL DEFAULT 0,
  correct bigint NOT NULL DEFAULT 0,
  answered bigint NOT NULL DEFAULT 0,
  answer_time_ms bigint NOT NULL DEFAULT 0,
  PRIMARY KEY(question_id,revision,mode)
);
CREATE TABLE question_revision_analytics_receipts(match_id text PRIMARY KEY);
CREATE TABLE question_bank_activations (
  import_id uuid PRIMARY KEY REFERENCES admin_question_imports(id),
  actor_id uuid NOT NULL,
  previous_ids uuid[] NOT NULL,
  previous_revisions jsonb NOT NULL DEFAULT '{}',
  activated_ids uuid[] NOT NULL,
  activated_revisions jsonb NOT NULL DEFAULT '{}',
  categories text[] NOT NULL,
  restored boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO game_config(config_key,config_value) VALUES('question_selection',
  '{"version":2,"historyGames":10,"maxHistoryQuestions":1000,"difficultyWeights":[2,3,2],"shortage":"fresh_first","historyFailure":"allow"}'::jsonb)
  ON CONFLICT(config_key) DO NOTHING;

-- Immutable images remain under their existing reward identities. A new image
-- must participate in new reward fingerprints; historical credited item IDs are
-- deliberately not rewritten by this migration.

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
    IF EXISTS(SELECT 1 FROM questions WHERE category=q->>'category' AND selection_key=question_selection_key(q)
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

CREATE OR REPLACE FUNCTION publish_question_draft(p_actor uuid,p_id uuid,p_revision integer,p_content jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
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
      family_key=coalesce(q->>'familyKey',''),learning_objective=coalesce(q->>'learningObjective',''),option_order=coalesce(q->>'optionOrder','shuffle'),
      is_active=coalesce((q->>'isActive')::boolean,true),updated_by=p_actor,updated_at=now()
    WHERE id=draft.question_id AND revision=draft.base_revision RETURNING * INTO target;
    IF NOT FOUND THEN RAISE EXCEPTION 'EDIT_CONFLICT: Published content changed. Your draft is safe; compare it with the latest revision'; END IF;
  ELSE
    INSERT INTO questions(category,difficulty,question_text,options,correct_index,explanation,source_reference,passage_text,question_type,image,is_active,created_by,family_key,learning_objective,option_order)
    VALUES(q->>'category',q->>'difficulty',q->>'questionText',q->'options',(q->>'correctIndex')::integer,q->>'explanation',q->>'sourceReference',q->>'passageText',q->>'questionType',nullif(q->'image','null'),coalesce((q->>'isActive')::boolean,true),p_actor,coalesce(q->>'familyKey',''),coalesce(q->>'learningObjective',''),coalesce(q->>'optionOrder','shuffle'))
    RETURNING * INTO target;
  END IF;
  UPDATE admin_question_drafts SET question_id=target.id,base_revision=target.revision,published_revision=target.revision,updated_at=now() WHERE id=p_id RETURNING * INTO draft;
  RETURN to_jsonb(draft);
END; $$;

CREATE OR REPLACE FUNCTION tournament_eligible_questions(p_category text,p_pool uuid[])
RETURNS SETOF questions LANGUAGE sql STABLE AS $$
  WITH RECURSIVE topics AS (
    SELECT id,category_key FROM categories WHERE is_active AND (p_category IS NULL OR category_key=p_category)
    UNION SELECT c.id,c.category_key FROM categories c JOIN topics p ON c.parent_id=p.id WHERE c.is_active
  ) SELECT DISTINCT ON(q.category,q.selection_key) q.* FROM questions q JOIN topics c ON c.category_key=q.category
  WHERE q.is_active AND q.selection_valid AND (p_pool IS NULL OR q.id=ANY(p_pool))
  ORDER BY q.category,q.selection_key,q.id
$$;

CREATE FUNCTION activate_question_import(p_actor uuid,p_id uuid,p_expected jsonb,p_restore boolean DEFAULT false)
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
