-- Preserve policy metadata in filtered packages and for older web clients too.
DO $migration$
DECLARE previous text; updated text;
BEGIN
 previous=pg_get_functiondef('create_question_export(uuid,uuid,jsonb)'::regprocedure);
 updated=replace(previous,'''parentId'',parent_id','''tournamentOnly'',tournament_only,''ratingPolicy'',rating_policy,''parentId'',parent_id');
 IF updated=previous THEN RAISE EXCEPTION 'Unexpected question export definition'; END IF;
 EXECUTE updated;
END $migration$;

-- Full backups store an immutable, ordered snapshot and read it in bounded pages.
CREATE TABLE admin_question_backup_rows (
 export_id uuid NOT NULL REFERENCES admin_question_exports(id) ON DELETE CASCADE,
 ordinal integer NOT NULL,content jsonb NOT NULL,PRIMARY KEY(export_id,ordinal)
);
CREATE FUNCTION question_backup_topics() RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',c.id,'categoryKey',c.category_key,'name',c.name,
   'description',c.description,'icon',c.icon,'iconUrl',c.icon_url,'parentId',c.parent_id,'categoryType',c.category_type,
   'tournamentOnly',c.tournament_only,'ratingPolicy',c.rating_policy,'isActive',c.is_active,
   'questionsPerMatch',c.questions_per_match,'useGlobalQuestionCount',c.questions_per_match IS NULL,
   'useGlobalAnswerTime',c.use_global_answer_time,'minQuestionsRequired',c.min_questions_required,
   'timePerQuestion',c.time_per_question,'displayOrder',c.display_order,'artwork',
   CASE WHEN i.id IS NOT NULL THEN jsonb_build_object('name',i.name,'dataUrl','data:image/jpeg;base64,'||replace(encode(i.jpeg,'base64'),chr(10),'')) END
 ) ORDER BY c.id),'[]'::jsonb) FROM categories c LEFT JOIN category_images i ON i.id=c.artwork_id
$$;

CREATE FUNCTION create_question_backup(p_id uuid,p_actor uuid) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE n integer;
BEGIN
 DELETE FROM admin_question_exports WHERE id IN (SELECT id FROM admin_question_exports WHERE expires_at<now() ORDER BY expires_at LIMIT 20);
 WITH header AS (
   INSERT INTO admin_question_exports(id,owner_id,contents,categories) VALUES(p_id,p_actor,'[]',question_backup_topics()) RETURNING id
 )
 INSERT INTO admin_question_backup_rows(export_id,ordinal,content)
 SELECT header.id,row_number() OVER(ORDER BY q.id),jsonb_build_object(
   'id',q.id,'category',q.category,'difficulty',q.difficulty,'questionText',q.question_text,'options',q.options,
   'correctIndex',q.correct_index,'questionType',q.question_type,'isActive',q.is_active,'selectionValid',q.selection_valid,'passageText',q.passage_text,
   'explanation',q.explanation,'sourceReference',q.source_reference,'familyKey',q.family_key,
   'learningObjective',q.learning_objective,'optionOrder',q.option_order,'publiclyExposed',x.selection_key IS NOT NULL,
   'image',CASE WHEN q.image IS NOT NULL THEN q.image||jsonb_build_object('dataUrl','data:image/jpeg;base64,'||replace(encode(i.jpeg,'base64'),chr(10),'')) END)
 FROM header CROSS JOIN questions q LEFT JOIN question_images i ON i.id=q.image_id
 LEFT JOIN public_question_exposures x ON x.selection_key=q.selection_key;
 GET DIAGNOSTICS n=ROW_COUNT;
 RETURN n;
END $$;

ALTER TABLE admin_question_imports DROP CONSTRAINT admin_question_imports_expected_rows_check,
 ADD CHECK(expected_rows BETWEEN 1 AND 250000);
ALTER TABLE admin_question_import_rows DROP CONSTRAINT admin_question_import_rows_row_number_check,
 ADD CHECK(row_number BETWEEN 1 AND 250000);

-- Restore topic settings under the same locks as question publication. The older
-- importer can then reuse these topic rows for the normal filtered-file path.
CREATE FUNCTION restore_backup_topics(topics jsonb) RETURNS void LANGUAGE plpgsql AS $$
DECLARE topic jsonb; old categories%ROWTYPE; parent uuid; pending integer; inserted integer;
BEGIN
 LOOP
   pending=0;inserted=0;
   FOR topic IN SELECT value FROM jsonb_array_elements(topics) LOOP
     IF jsonb_typeof(topic->'tournamentOnly') IS DISTINCT FROM 'boolean' OR coalesce(topic->>'ratingPolicy','') NOT IN ('learning','topic','global','inherit') THEN
       RAISE EXCEPTION 'BACKUP_REVIEW_REQUIRED';
     END IF;
     parent=NULL;
     IF topic->>'parentKey' IS NOT NULL THEN
       SELECT id INTO parent FROM categories WHERE category_key=topic->>'parentKey';
       IF NOT FOUND THEN pending=pending+1; CONTINUE; END IF;
     END IF;
     SELECT * INTO old FROM categories WHERE category_key=topic->>'categoryKey' FOR UPDATE;
     IF FOUND THEN
       IF ROW(old.tournament_only,old.rating_policy,old.parent_id,old.is_active) IS DISTINCT FROM
          ROW((topic->>'tournamentOnly')::boolean,topic->>'ratingPolicy',parent,(topic->>'isActive')::boolean) THEN
          RAISE EXCEPTION 'BACKUP_TOPIC_CONFLICT: %',old.category_key;
       END IF;
     ELSE
       INSERT INTO categories(category_key,name,description,icon,icon_url,parent_id,is_active,category_type,questions_per_match,min_questions_required,
         time_per_question,display_order,use_global_answer_time,artwork_id,tournament_only,rating_policy)
       VALUES(topic->>'categoryKey',topic->>'name',topic->>'description',topic->>'icon',topic->>'iconUrl',parent,(topic->>'isActive')::boolean,
         topic->>'categoryType',(topic->>'questionsPerMatch')::integer,(topic->>'minQuestionsRequired')::integer,(topic->>'timePerQuestion')::integer,
         (topic->>'displayOrder')::integer,coalesce((topic->>'useGlobalAnswerTime')::boolean,true),nullif(topic->>'artworkId','')::uuid,
         (topic->>'tournamentOnly')::boolean,topic->>'ratingPolicy');
       inserted=inserted+1;
     END IF;
   END LOOP;
   EXIT WHEN pending=0;
   IF inserted=0 THEN RAISE EXCEPTION 'Backup topic hierarchy contains missing parents or cycles'; END IF;
 END LOOP;
END $$;

ALTER FUNCTION commit_question_import(uuid,uuid,integer,boolean) RENAME TO commit_question_import_rows;
CREATE FUNCTION commit_question_import(p_actor uuid,p_id uuid,p_revision integer,p_partial boolean) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE job admin_question_imports%ROWTYPE; added integer; count_ids integer; result jsonb;
BEGIN
 SELECT * INTO STRICT job FROM admin_question_imports WHERE id=p_id AND owner_id=p_actor FOR UPDATE;
 IF job.status='published' THEN RETURN to_jsonb(job); END IF;
 IF NOT coalesce((job.metadata->>'restoreBackup')::boolean,false) THEN
   RETURN commit_question_import_rows(p_actor,p_id,p_revision,p_partial);
 END IF;
 IF job.status<>'ready' OR job.revision<>p_revision THEN RAISE EXCEPTION 'Import changed. Review the import again.'; END IF;
 PERFORM pg_advisory_xact_lock(87001);
 PERFORM pg_advisory_xact_lock(66001);
 PERFORM restore_backup_topics(job.metadata->'categories');
 IF job.metadata->>'packageVersion'='3' THEN
   SELECT count(DISTINCT content->>'sourceId') INTO count_ids FROM admin_question_import_rows WHERE import_id=p_id AND error IS NULL;
   IF count_ids<>job.expected_rows OR job.valid_rows<>job.expected_rows OR job.invalid_rows<>0 OR p_partial
     OR EXISTS (SELECT 1 FROM admin_question_import_rows r WHERE r.import_id=p_id
       AND (r.content->>'selectionValid')::boolean IS DISTINCT FROM question_selection_valid(r.content)) THEN
     RAISE EXCEPTION 'BACKUP_INCOMPLETE';
   END IF;
   -- A repeated restore may encounter an original ID. Refuse to merge different content under that ID.
   IF EXISTS (SELECT 1 FROM admin_question_import_rows r JOIN questions q ON q.id=(r.content->>'sourceId')::uuid
     WHERE r.import_id=p_id AND ROW(q.category,q.selection_key,q.is_active,q.difficulty,q.explanation,q.source_reference,
       coalesce(q.family_key,''),coalesce(q.learning_objective,''),q.option_order,q.question_text,q.options,q.correct_index,q.passage_text,q.question_type,q.image)
     IS DISTINCT FROM ROW(r.content->>'category',question_selection_key(r.content),(r.content->>'isActive')::boolean,r.content->>'difficulty',
       r.content->>'explanation',r.content->>'sourceReference',coalesce(r.content->>'familyKey',''),
       coalesce(r.content->>'learningObjective',''),r.content->>'optionOrder',r.content->>'questionText',r.content->'options',
       (r.content->>'correctIndex')::int,r.content->>'passageText',r.content->>'questionType',nullif(r.content->'image','null'))) THEN
     RAISE EXCEPTION 'BACKUP_QUESTION_CONFLICT';
   END IF;
   PERFORM set_config('app.restore_question_bank','true',true);
   INSERT INTO questions(id,category,difficulty,question_text,options,correct_index,explanation,source_reference,passage_text,question_type,
     image,is_active,created_by,family_key,learning_objective,option_order)
     SELECT (content->>'sourceId')::uuid,content->>'category',content->>'difficulty',content->>'questionText',content->'options',
       (content->>'correctIndex')::integer,content->>'explanation',content->>'sourceReference',content->>'passageText',
       content->>'questionType',nullif(content->'image','null'),(content->>'isActive')::boolean,p_actor,
       coalesce(content->>'familyKey',''),coalesce(content->>'learningObjective',''),coalesce(content->>'optionOrder','shuffle')
     FROM admin_question_import_rows WHERE import_id=p_id ORDER BY row_number ON CONFLICT(id) DO NOTHING;
   GET DIAGNOSTICS added=ROW_COUNT;
   PERFORM set_config('app.restore_question_bank','false',true);
   UPDATE admin_question_imports SET status='published',revision=revision+1,imported_rows=added,skipped_rows=expected_rows-added,updated_at=now()
     WHERE id=p_id RETURNING to_jsonb(admin_question_imports) INTO result;
 ELSE
   result=commit_question_import_rows(p_actor,p_id,p_revision,p_partial);
 END IF;
 -- Older exports have no exposure record. Their questions cannot be certified as fresh.
 INSERT INTO public_question_exposures(selection_key)
   SELECT DISTINCT question_selection_key(content) FROM admin_question_import_rows
   WHERE import_id=p_id AND error IS NULL AND coalesce((content->>'publiclyExposed')::boolean,true)
     AND question_selection_key(content) IS NOT NULL ON CONFLICT DO NOTHING;
 RETURN result;
END $$;
