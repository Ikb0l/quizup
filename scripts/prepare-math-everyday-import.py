"""Write guarded SQL for adding 1,000 questions without changing the existing bank."""
from pathlib import Path
import hashlib
import json
import uuid

ROOT = Path(__file__).resolve().parents[1]
PACK = ROOT / 'server/content/math-everyday-uz-20260927'
OUT = ROOT / 'logs/math-everyday-uz-20260927'
PREFIX = 'math-everyday-uz-20260927:'


def main():
    raw = (PACK / 'questions.json').read_bytes()
    digest = hashlib.sha256(raw).hexdigest()
    report = json.loads((OUT / 'verification-report.json').read_text())
    assert report['passed'] and report['packSha256'] == digest
    rows = json.loads(raw)['questions']
    assert len(rows) == 1000 and all(q['seed_source_key'].startswith(PREFIX) for q in rows)
    for q in rows:
        q['citation_data'] = {'kind': 'original_authoring', 'topic': q['editorial']['topic'],
                              'family': q['editorial']['family'], 'sourceFile': q['editorial']['authored_file'],
                              'sourceLine': q['editorial']['line'], 'calculation': q['verification'],
                              'method': 'direct_authoring_without_online_bank_or_generation_api'}
        q['quality_gate_report'] = {'internalEditorialReview': True, 'structuralValidation': 'passed',
                                    'exactArithmeticVerification': 'passed', 'packSha256': digest,
                                    'numericSkeletonMaximumRepetition': report['maxNumericSkeletonRepetition']}
    payload = json.dumps(rows, ensure_ascii=False, separators=(',', ':'))
    assert '$new_math_bank$' not in payload
    operation = str(uuid.uuid5(uuid.UUID('dff752b6-abca-4425-aa15-3681756c36e4'), 'publish:' + digest))
    sql = r'''\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='120s';
SELECT pg_advisory_xact_lock(hashtextextended('math-everyday-uz-20260927',0));
LOCK TABLE questions IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE categories IN SHARE MODE;
CREATE TEMP TABLE incoming ON COMMIT DROP AS
SELECT * FROM jsonb_to_recordset($new_math_bank$__PAYLOAD__$new_math_bank$::jsonb) AS x(
 id uuid,category text,difficulty text,question_type text,question_text text,options jsonb,
 correct_index smallint,explanation text,language text,is_active boolean,source_reference text,
 created_via text,seed_source_key text,import_fingerprint text,citation_data jsonb,quality_gate_report jsonb);
CREATE TEMP TABLE original_questions ON COMMIT DROP AS
 SELECT id,to_jsonb(q) AS content FROM questions q WHERE id NOT IN(SELECT id FROM incoming);
CREATE TEMP TABLE original_categories ON COMMIT DROP AS SELECT id,to_jsonb(c) AS content FROM categories c;
CREATE TEMP TABLE original_bank_revisions ON COMMIT DROP AS SELECT * FROM question_bank_revisions;
DO $guard$
BEGIN
 IF (SELECT count(*) FROM incoming)<>1000 OR
  (SELECT count(*) FROM incoming WHERE question_type='mcq')<>800 OR
  (SELECT count(*) FROM incoming WHERE question_type='true_false')<>200
 THEN RAISE EXCEPTION 'Expected 1000 new questions: 800 MCQ and 200 TF'; END IF;
 IF EXISTS(SELECT 1 FROM incoming WHERE category<>'matem' OR language<>'uz' OR is_active IS NOT TRUE
  OR difficulty NOT IN('easy','medium') OR question_type NOT IN('mcq','true_false')
  OR correct_index<0 OR correct_index>=jsonb_array_length(options)
  OR jsonb_array_length(options)<>(CASE WHEN question_type='mcq' THEN 4 ELSE 2 END)
  OR question_type='true_false' AND options<>'["True","False"]'::jsonb
  OR seed_source_key NOT LIKE 'math-everyday-uz-20260927:%')
 THEN RAISE EXCEPTION 'Invalid incoming content'; END IF;
 IF (SELECT count(*) FROM categories WHERE category_key='matem' AND is_active)<>1
 THEN RAISE EXCEPTION 'Active maths category missing'; END IF;
 IF (SELECT count(*) FROM questions WHERE category='matem' AND is_active AND id NOT IN(SELECT id FROM incoming))<>1000
 THEN RAISE EXCEPTION 'Existing active maths count changed; re-audit before adding'; END IF;
 IF EXISTS(SELECT 1 FROM incoming i JOIN questions q ON q.id=i.id OR q.import_fingerprint=i.import_fingerprint OR q.seed_source_key=i.seed_source_key
  JOIN categories c ON c.category_key='matem'
  WHERE (q.id,q.category,q.category_id,q.difficulty,q.question_type,q.question_text,q.options,q.correct_index,
   q.explanation,q.language,q.is_active,q.seed_source_key,q.import_fingerprint)
  IS DISTINCT FROM (i.id,i.category,c.id,i.difficulty,i.question_type,i.question_text,i.options,i.correct_index,
   i.explanation,i.language,i.is_active,i.seed_source_key,i.import_fingerprint))
 THEN RAISE EXCEPTION 'Existing import identity has different/deactivated content'; END IF;
END $guard$;
SELECT set_config('quizzy.admin_actor','00000000-0000-0000-0000-000000000000',true);
SELECT set_config('quizzy.admin_operation','__OPERATION__',true);
SELECT set_config('quizzy.admin_telegram','',true);
SELECT set_config('quizzy.admin_step','0',true);
SELECT set_config('quizzy.admin_action','original_uz_math_addition',true);
SELECT set_config('quizzy.admin_reason','User-authorized addition of 1000 directly authored, reviewed Uzbek everyday maths MCQ/TF questions; previous bank audited and preserved.',true);
CREATE TEMP TABLE inserted_ids ON COMMIT DROP AS
WITH added AS (
 INSERT INTO questions(id,category,category_id,difficulty,question_type,question_text,options,correct_index,
  explanation,language,is_active,source_reference,created_via,seed_source_key,import_fingerprint,citation_data,quality_gate_report)
 SELECT i.id,i.category,c.id,i.difficulty,i.question_type,i.question_text,i.options,i.correct_index,
  i.explanation,i.language,i.is_active,i.source_reference,i.created_via,i.seed_source_key,i.import_fingerprint,i.citation_data,i.quality_gate_report
 FROM incoming i JOIN categories c ON c.category_key='matem'
 WHERE NOT EXISTS(SELECT 1 FROM questions q WHERE q.id=i.id) RETURNING id
) SELECT * FROM added;
DO $verify$
BEGIN
 IF (SELECT count(*) FROM questions WHERE category='matem' AND is_active)<>2000
 THEN RAISE EXCEPTION 'Expected 2000 active maths questions'; END IF;
 IF (SELECT count(*) FROM questions q JOIN incoming i ON i.id=q.id WHERE q.is_active AND q.language='uz')<>1000
 THEN RAISE EXCEPTION 'New content count mismatch'; END IF;
 IF EXISTS(SELECT 1 FROM inserted_ids i LEFT JOIN question_revisions r ON r.question_id=i.id AND r.revision=1 WHERE r.question_id IS NULL)
 THEN RAISE EXCEPTION 'Revision history missing'; END IF;
 IF (SELECT count(*) FROM admin_audit_log WHERE metadata->>'operationId'='__OPERATION__'
  AND action_type='original_uz_math_addition')<(SELECT count(*) FROM inserted_ids)
 THEN RAISE EXCEPTION 'Row audit missing'; END IF;
 IF EXISTS(SELECT 1 FROM original_questions o FULL JOIN questions q ON q.id=o.id
  WHERE coalesce(q.id,o.id) NOT IN(SELECT id FROM incoming) AND o.content IS DISTINCT FROM to_jsonb(q))
 THEN RAISE EXCEPTION 'Existing question changed'; END IF;
 IF EXISTS(SELECT 1 FROM original_categories o FULL JOIN categories c ON c.id=o.id WHERE o.content IS DISTINCT FROM to_jsonb(c))
 THEN RAISE EXCEPTION 'Category settings changed'; END IF;
 IF EXISTS(SELECT 1 FROM original_bank_revisions o FULL JOIN question_bank_revisions r ON r.category=o.category
  WHERE coalesce(r.category,o.category)<>'matem' AND o.revision IS DISTINCT FROM r.revision)
 THEN RAISE EXCEPTION 'Other bank revision changed'; END IF;
 IF (SELECT r.revision-coalesce(o.revision,0) FROM question_bank_revisions r LEFT JOIN original_bank_revisions o ON o.category=r.category WHERE r.category='matem')<>(SELECT count(*) FROM inserted_ids)
 THEN RAISE EXCEPTION 'Maths cache revision mismatch'; END IF;
END $verify$;
SELECT jsonb_build_object('inserted',(SELECT count(*) FROM inserted_ids),'totalActiveMath',2000,
 'previousQuestionsPreserved',true,'categorySettingsPreserved',true,'packSha256','__DIGEST__','operationId','__OPERATION__') AS import_report;
COMMIT;
SELECT question_type,language,count(*) FROM questions WHERE category='matem' AND is_active GROUP BY 1,2 ORDER BY 1,2;
'''.replace('__PAYLOAD__', payload).replace('__DIGEST__', digest).replace('__OPERATION__', operation)
    (OUT / 'import.sql').write_text(sql)
    ids = ','.join("'" + q['id'] + "'::uuid" for q in rows)
    rollback = "\\set ON_ERROR_STOP on\nBEGIN;\nSET LOCAL lock_timeout='5s';\n" + \
        "SELECT pg_advisory_xact_lock(hashtextextended('math-everyday-uz-20260927',0));\n" + \
        "UPDATE questions SET is_active=false,updated_at=now() WHERE seed_source_key LIKE 'math-everyday-uz-20260927:%' AND is_active AND id IN(" + ids + ");\nCOMMIT;\n"
    (OUT / 'rollback-questions.sql').write_text(rollback)
    manifest = {'packSha256': digest, 'operationId': operation, 'rows': 1000,
                'importSqlSha256': hashlib.sha256(sql.encode()).hexdigest(), 'prefix': PREFIX,
                'auditActorKind': 'user_authorized_system_import'}
    (OUT / 'import-manifest.json').write_text(json.dumps(manifest, indent=2) + '\n')
    print(json.dumps(manifest))


if __name__ == '__main__':
    main()
