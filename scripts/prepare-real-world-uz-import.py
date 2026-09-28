"""Prepare a guarded, transactional, idempotent import and scoped rollback.

This script writes reviewable SQL files; it never opens a database connection.
"""
from pathlib import Path
import hashlib,json,uuid

ROOT=Path(__file__).resolve().parents[1]
PACK=ROOT/'server/content/real-world-uz-20260926'
OUT=ROOT/'logs/real-world-uz-20260926'
PREFIX='real-world-uz-20260926:'

def main():
    raw=(PACK/'questions.json').read_bytes()
    report=json.loads((OUT/'verification-report.json').read_text())
    digest=hashlib.sha256(raw).hexdigest()
    assert report['passed'] and report['packSha256']==digest
    rows=json.loads(raw)['questions'];assert len(rows)==4000
    proofs={(c,p['question_text']) for c,f in [('matem','math-proofs.json'),('fizika','physics-proofs.json'),('kimyo','chemistry-proofs.json')] for p in json.loads((PACK/f).read_text())}
    for q in rows:
        assert q['seed_source_key'].startswith(PREFIX)
        q['quality_gate_report']={'internalEditorialReview':True,'structuralValidation':'passed',
            'exactArithmeticVerification':'passed' if (q['category'],q['question_text']) in proofs else 'not_applicable',
            'verificationPackSha256':digest,'reviewBatch':'real-world-uz-20260926'}
        q['citation_data']={'kind':'original_authoring','method':'direct_authoring_without_online_question_bank_or_generation_api',
            'topic':q['editorial']['topic'],'sourceFile':q['editorial']['authored_file'],'sourceLine':q['editorial']['line']}
    payload=json.dumps(rows,ensure_ascii=False,separators=(',',':'))
    assert '$bank_input$' not in payload
    operation=str(uuid.uuid5(uuid.UUID('dff752b6-abca-4425-aa15-3681756c36e4'),'publish:'+digest))
    sql=r'''\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='120s';
SELECT pg_advisory_xact_lock(hashtextextended('real-world-uz-20260926',0));
LOCK TABLE questions IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE categories IN SHARE MODE;
CREATE TEMP TABLE incoming ON COMMIT DROP AS
SELECT * FROM jsonb_to_recordset($bank_input$__PAYLOAD__$bank_input$::jsonb) AS x(
 id uuid,category text,difficulty text,question_type text,question_text text,
 options jsonb,correct_index smallint,explanation text,language text,is_active boolean,
 source_reference text,created_via text,seed_source_key text,import_fingerprint text,
 citation_data jsonb,quality_gate_report jsonb,editorial jsonb);
CREATE TEMP TABLE original_questions ON COMMIT DROP AS
SELECT id,to_jsonb(q) AS content FROM questions q WHERE id NOT IN (SELECT id FROM incoming);
CREATE TEMP TABLE original_categories ON COMMIT DROP AS SELECT id,to_jsonb(c) AS content FROM categories c;
CREATE TEMP TABLE original_bank_revisions ON COMMIT DROP AS SELECT * FROM question_bank_revisions;
DO $guards$
BEGIN
 IF (SELECT count(*) FROM incoming)<>4000 OR EXISTS (
  SELECT category FROM incoming GROUP BY category HAVING count(*)<>1000
 ) OR (SELECT count(DISTINCT category) FROM incoming)<>4 THEN RAISE EXCEPTION 'Expected four complete 1000-question categories'; END IF;
 IF EXISTS(SELECT 1 FROM incoming WHERE category NOT IN ('biologiya','fizika','kimyo','matem')
  OR language<>'uz' OR is_active IS NOT TRUE OR question_type NOT IN ('mcq','true_false')
  OR difficulty NOT IN ('easy','medium') OR correct_index<0 OR correct_index>=jsonb_array_length(options)
  OR jsonb_array_length(options)<>(CASE WHEN question_type='mcq' THEN 4 ELSE 2 END)
  OR question_type='true_false' AND options<>'["True","False"]'::jsonb
  OR seed_source_key NOT LIKE 'real-world-uz-20260926:%'
 ) THEN RAISE EXCEPTION 'Invalid incoming question'; END IF;
 IF (SELECT count(*) FROM categories WHERE category_key IN ('biologiya','fizika','kimyo','matem') AND is_active)<>4
 THEN RAISE EXCEPTION 'Target categories missing or inactive'; END IF;
 IF EXISTS(SELECT 1 FROM questions q WHERE q.category IN ('biologiya','fizika','kimyo','matem')
  AND q.is_active AND q.id NOT IN (SELECT id FROM incoming)) THEN RAISE EXCEPTION 'Unexpected existing active target content'; END IF;
 IF EXISTS(SELECT 1 FROM incoming i JOIN questions q ON q.id=i.id OR q.import_fingerprint=i.import_fingerprint OR q.seed_source_key=i.seed_source_key
  JOIN categories c ON c.category_key=i.category
  WHERE (q.id,q.category,q.category_id,q.difficulty,q.question_type,q.question_text,q.options,q.correct_index,
   q.explanation,q.language,q.is_active,q.seed_source_key,q.import_fingerprint)
  IS DISTINCT FROM (i.id,i.category,c.id,i.difficulty,i.question_type,i.question_text,i.options,i.correct_index,
   i.explanation,i.language,i.is_active,i.seed_source_key,i.import_fingerprint))
 THEN RAISE EXCEPTION 'Import identity already exists with different or deactivated content'; END IF;
END $guards$;
-- No active admin identity exists on this installation. The nil UUID identifies
-- a system import, not an impersonated human administrator; the reason records
-- the user's authorization. The normal row audit and history triggers remain on.
SELECT set_config('quizzy.admin_actor','00000000-0000-0000-0000-000000000000',true);
SELECT set_config('quizzy.admin_operation','__OPERATION__',true);
SELECT set_config('quizzy.admin_telegram','',true);
SELECT set_config('quizzy.admin_step','0',true);
SELECT set_config('quizzy.admin_action','original_uz_question_import',true);
SELECT set_config('quizzy.admin_reason','User-authorized system import of directly authored and internally reviewed Uzbek MCQ/TF questions; no online bank or generation API.',true);
CREATE TEMP TABLE inserted_ids ON COMMIT DROP AS
WITH added AS (
 INSERT INTO questions(id,category,category_id,difficulty,question_type,question_text,options,correct_index,
  explanation,language,is_active,source_reference,created_via,seed_source_key,import_fingerprint,citation_data,quality_gate_report)
 SELECT i.id,i.category,c.id,i.difficulty,i.question_type,i.question_text,i.options,i.correct_index,
  i.explanation,i.language,i.is_active,i.source_reference,i.created_via,i.seed_source_key,i.import_fingerprint,i.citation_data,i.quality_gate_report
 FROM incoming i JOIN categories c ON c.category_key=i.category
 WHERE NOT EXISTS(SELECT 1 FROM questions q WHERE q.id=i.id)
 RETURNING id,category
) SELECT * FROM added;
DO $verify$
BEGIN
 IF (SELECT count(*) FROM questions q JOIN incoming i ON i.id=q.id WHERE q.is_active AND q.language='uz')<>4000
 THEN RAISE EXCEPTION 'Post-import count mismatch'; END IF;
 IF EXISTS(SELECT q.category FROM questions q WHERE q.is_active AND q.category IN ('biologiya','fizika','kimyo','matem')
  GROUP BY q.category HAVING count(*)<>1000) THEN RAISE EXCEPTION 'Active category count mismatch'; END IF;
 IF EXISTS(SELECT 1 FROM questions q JOIN incoming i ON i.id=q.id JOIN categories c ON c.category_key=q.category
  WHERE q.category_id<>c.id OR q.options<>i.options OR q.correct_index<>i.correct_index OR q.question_type<>i.question_type)
 THEN RAISE EXCEPTION 'Content or category mapping mismatch'; END IF;
 IF EXISTS(SELECT 1 FROM inserted_ids i LEFT JOIN question_revisions r ON r.question_id=i.id AND r.revision=1
  WHERE r.question_id IS NULL) THEN RAISE EXCEPTION 'Revision history missing'; END IF;
 IF (SELECT count(*) FROM admin_audit_log WHERE metadata->>'operationId'='__OPERATION__'
  AND action_type='original_uz_question_import')<(SELECT count(*) FROM inserted_ids)
 THEN RAISE EXCEPTION 'Authoritative row audit missing'; END IF;
 IF EXISTS(SELECT 1 FROM original_questions o FULL JOIN questions q ON q.id=o.id
  WHERE coalesce(q.id,o.id) NOT IN(SELECT id FROM incoming) AND o.content IS DISTINCT FROM to_jsonb(q))
 THEN RAISE EXCEPTION 'Unrelated question content changed'; END IF;
 IF EXISTS(SELECT 1 FROM original_categories o FULL JOIN categories c ON c.id=o.id WHERE o.content IS DISTINCT FROM to_jsonb(c))
 THEN RAISE EXCEPTION 'Category settings changed'; END IF;
 IF EXISTS(SELECT 1 FROM original_bank_revisions o FULL JOIN question_bank_revisions r ON r.category=o.category
  WHERE coalesce(r.category,o.category) NOT IN('biologiya','fizika','kimyo','matem') AND o.revision IS DISTINCT FROM r.revision)
 THEN RAISE EXCEPTION 'Other category cache revision changed'; END IF;
 IF EXISTS(SELECT 1 FROM (SELECT DISTINCT category FROM incoming) i
  JOIN question_bank_revisions r ON r.category=i.category
  LEFT JOIN original_bank_revisions o ON o.category=i.category
  WHERE r.revision<>coalesce(o.revision,0)+(SELECT count(*) FROM inserted_ids x WHERE x.category=i.category))
 THEN RAISE EXCEPTION 'Target cache revision mismatch'; END IF;
END $verify$;
SELECT jsonb_build_object('inserted',(SELECT count(*) FROM inserted_ids),'packTotal',4000,
 'operationId','__OPERATION__','unrelatedQuestionsPreserved',true,'categorySettingsPreserved',true,
 'sourcePackSha256','__DIGEST__') AS import_report;
COMMIT;
SELECT category,question_type,language,count(*) FROM questions
WHERE seed_source_key LIKE 'real-world-uz-20260926:%' AND is_active GROUP BY 1,2,3 ORDER BY 1,2;
'''.replace('__PAYLOAD__',payload).replace('__OPERATION__',operation).replace('__DIGEST__',digest)
    (OUT/'import.sql').write_text(sql,encoding='utf-8')
    ids=','.join("'"+q['id']+"'::uuid" for q in rows)
    rollback=f'''\\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout='5s';
SELECT pg_advisory_xact_lock(hashtextextended('real-world-uz-20260926',0));
UPDATE questions SET is_active=false,updated_at=now()
WHERE seed_source_key LIKE 'real-world-uz-20260926:%' AND id IN ({ids}) AND is_active;
COMMIT;
'''
    (OUT/'rollback-questions.sql').write_text(rollback,encoding='utf-8')
    manifest={'packSha256':digest,'operationId':operation,'rows':len(rows),
        'importSqlSha256':hashlib.sha256(sql.encode()).hexdigest(),
        'auditActorKind':'user_authorized_system_import','auditActorId':'00000000-0000-0000-0000-000000000000'}
    (OUT/'import-manifest.json').write_text(json.dumps(manifest,indent=2)+'\n')
    print(json.dumps(manifest))

if __name__=='__main__':main()
