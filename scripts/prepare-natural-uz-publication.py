"""Package recorded individual edits and write guarded SQL; never author question text."""
from pathlib import Path
import collections
import hashlib
import json
import uuid

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'logs/math-editorial-uz-20260927'
FIELDS = ('question_text','options','correct_index','explanation')
STABLE = ('id','category','difficulty','question_type','language','is_active','created_via','seed_source_key','import_fingerprint')
IGNORED = list(FIELDS)+['revision','updated_at','times_shown','times_correct','average_answer_time_ms']
snapshot = json.loads((OUT / 'content-before.json').read_text())
math_report=json.loads((ROOT/'server/content/math-editorial-uz-20260927/review-report.json').read_text())
assert math_report['status']=='complete' and math_report['individually_read']==2000
live = {q['id']:q for q in snapshot['questions']}
all_rows, changes, counts = [], [], {}
for subject, category, expected in [('math','matem',2000),('biology','biologiya',1000),('physics','fizika',1000),('chemistry','kimyo',1000)]:
    folder = ROOT / 'server/content' / f'{subject}-editorial-uz-20260927'
    before = json.loads((folder / 'before.json').read_text())['questions']
    raw = (folder / 'reviewed.json').read_bytes()
    if subject=='math':assert hashlib.sha256(raw).hexdigest()==math_report['reviewed_sha256']
    after = json.loads(raw)['questions']
    patches = json.loads((folder / 'patches.json').read_text())
    assert len(before)==len(after)==expected
    indexed = {p['id']:p for p in patches}
    found = 0
    for old, new in zip(before,after):
        assert old['category']==new['category']==category
        assert {k:v for k,v in old.items() if k not in FIELDS} == {k:v for k,v in new.items() if k not in FIELDS}
        assert all(live[old['id']][k] == old[k] for k in STABLE), old['id']
        a,b = ({k:q[k] for k in FIELDS} for q in (old,new))
        assert {k:live[old['id']][k] for k in FIELDS} == a, ('Live source differs',old['id'])
        assert new['correct_index']==old['correct_index']
        assert len(new['options'])==(4 if new['question_type']=='mcq' else 2)
        assert len(set(new['options']))==len(new['options'])
        assert 0<=new['correct_index']<len(new['options'])
        if new['question_type']=='true_false':assert new['options']==['True','False']
        protected = {k:v for k,v in live[old['id']].items() if k not in IGNORED}
        all_rows.append(dict(id=old['id'],category=category,before_content=a,after_content=b,protected=protected))
        if a!=b:
            p=indexed[old['id']]
            assert p['before']==a and p['after']==b and p['manualReview'] is True and p['reason'].strip()
            changes.append(dict(p,category=category));found+=1
    assert found==len(patches)
    counts[category]=dict(reviewed=expected,changed=found,kept=expected-found,reviewedSha256=hashlib.sha256(raw).hexdigest())
assert len(all_rows)==len({q['id'] for q in all_rows})==5000
payload=json.dumps(all_rows,ensure_ascii=False,separators=(',',':'))
digest=hashlib.sha256(payload.encode()).hexdigest()
operation=str(uuid.uuid5(uuid.UUID('dff752b6-abca-4425-aa15-3681756c36e4'),'natural-uz:'+digest))
assert '$editorial_payload$' not in payload

def make_sql(rows, action, op):
    packed=json.dumps(rows,ensure_ascii=False,separators=(',',':'))
    ignored_sql="ARRAY["+','.join("'"+k+"'" for k in IGNORED)+"]::text[]"
    content="jsonb_build_object('question_text',q.question_text,'options',q.options,'correct_index',q.correct_index,'explanation',q.explanation)"
    return r'''\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='120s';
SELECT pg_advisory_xact_lock(hashtextextended('natural-uz-editorial-20260927',0));
LOCK TABLE questions IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE categories IN SHARE MODE;
LOCK TABLE game_config IN SHARE MODE;
CREATE TEMP TABLE incoming ON COMMIT DROP AS
SELECT * FROM jsonb_to_recordset($editorial_payload$__PAYLOAD__$editorial_payload$::jsonb)
 AS x(id uuid,category text,before_content jsonb,after_content jsonb,protected jsonb);
CREATE UNIQUE INDEX ON incoming(id);
CREATE TEMP VIEW live_content AS SELECT q.id,q.category,__CONTENT__ AS content,
 to_jsonb(q)-__IGNORED__ AS protected FROM questions q;
DO $guard$
BEGIN
 IF (SELECT count(*) FROM incoming)<>5000 THEN RAISE EXCEPTION 'Expected all 5000 reviewed questions'; END IF;
 IF EXISTS(SELECT 1 FROM incoming i LEFT JOIN live_content q ON q.id=i.id WHERE q.id IS NULL
 OR q.category<>i.category OR q.protected IS DISTINCT FROM i.protected
 OR (q.content IS DISTINCT FROM i.before_content AND q.content IS DISTINCT FROM i.after_content))
 THEN RAISE EXCEPTION 'Live question changed since snapshot; editorial update aborted'; END IF;
 IF (SELECT count(*) FROM questions WHERE is_active AND category='matem')<>2000
 OR (SELECT count(*) FROM questions WHERE is_active AND category='biologiya')<>1000
 OR (SELECT count(*) FROM questions WHERE is_active AND category='fizika')<>1000
 OR (SELECT count(*) FROM questions WHERE is_active AND category='kimyo')<>1000
 THEN RAISE EXCEPTION 'Active bank counts changed'; END IF;
END $guard$;
CREATE TEMP TABLE pending ON COMMIT DROP AS
 SELECT q.id,q.category,q.revision,to_jsonb(q) AS content FROM questions q JOIN incoming i ON i.id=q.id
 WHERE __CONTENT__ IS DISTINCT FROM i.after_content;
CREATE TEMP TABLE unchanged_questions ON COMMIT DROP AS
 SELECT q.id,to_jsonb(q) AS content FROM questions q WHERE q.id NOT IN(SELECT id FROM pending);
CREATE TEMP TABLE original_categories ON COMMIT DROP AS SELECT id,to_jsonb(c) AS content FROM categories c;
CREATE TEMP TABLE original_config ON COMMIT DROP AS
 SELECT md5(coalesce(jsonb_agg(to_jsonb(g) ORDER BY to_jsonb(g)::text)::text,'')) AS hash FROM game_config g;
CREATE TEMP TABLE original_revisions ON COMMIT DROP AS SELECT * FROM question_bank_revisions;
SELECT set_config('quizzy.admin_actor','00000000-0000-0000-0000-000000000000',true);
SELECT set_config('quizzy.admin_operation','__OPERATION__',true);
SELECT set_config('quizzy.admin_telegram','',true);
SELECT set_config('quizzy.admin_step','0',true);
SELECT set_config('quizzy.admin_action','__ACTION__',true);
SELECT set_config('quizzy.admin_reason','User-authorized individual Uzbek editorial review: every prompt, option, answer and explanation read; literal manual revisions only.',true);
UPDATE questions q SET question_text=i.after_content->>'question_text',options=i.after_content->'options',
 correct_index=(i.after_content->>'correct_index')::smallint,explanation=i.after_content->>'explanation',updated_at=now()
 FROM incoming i JOIN pending p ON p.id=i.id WHERE q.id=i.id;
DO $verify$
BEGIN
 IF EXISTS(SELECT 1 FROM incoming i JOIN live_content q ON q.id=i.id
 WHERE q.content IS DISTINCT FROM i.after_content OR q.protected IS DISTINCT FROM i.protected)
 THEN RAISE EXCEPTION 'Published content or protected metadata mismatch'; END IF;
 IF EXISTS(SELECT 1 FROM unchanged_questions o FULL JOIN questions q ON q.id=o.id
 WHERE coalesce(q.id,o.id) NOT IN(SELECT id FROM pending) AND o.content IS DISTINCT FROM to_jsonb(q))
 THEN RAISE EXCEPTION 'Unrelated or retained question changed'; END IF;
 IF EXISTS(SELECT 1 FROM pending p JOIN questions q ON q.id=p.id
 WHERE q.revision<>p.revision+1 OR (to_jsonb(q)-ARRAY['question_text','options','correct_index','explanation','updated_at','revision'])
 IS DISTINCT FROM (p.content-ARRAY['question_text','options','correct_index','explanation','updated_at','revision']))
 THEN RAISE EXCEPTION 'Stats, identity, provenance or other question metadata changed'; END IF;
 IF EXISTS(SELECT 1 FROM pending p JOIN questions q ON q.id=p.id
 LEFT JOIN question_revisions r ON r.question_id=q.id AND r.revision=q.revision
 WHERE r.question_id IS NULL OR r.content IS DISTINCT FROM to_jsonb(q))
 THEN RAISE EXCEPTION 'Question revision not retained'; END IF;
 IF EXISTS(SELECT 1 FROM pending p WHERE NOT EXISTS(SELECT 1 FROM admin_audit_log a
 WHERE a.target_id=p.id::text AND a.metadata->>'operationId'='__OPERATION__' AND a.action_type='__ACTION__'))
 THEN RAISE EXCEPTION 'Editorial row audit missing'; END IF;
 IF EXISTS(SELECT 1 FROM original_categories o FULL JOIN categories c ON c.id=o.id
 WHERE o.content IS DISTINCT FROM to_jsonb(c)) THEN RAISE EXCEPTION 'Category settings changed'; END IF;
 IF (SELECT hash FROM original_config) IS DISTINCT FROM
 (SELECT md5(coalesce(jsonb_agg(to_jsonb(g) ORDER BY to_jsonb(g)::text)::text,'')) FROM game_config g)
 THEN RAISE EXCEPTION 'Game configuration changed'; END IF;
 IF EXISTS(SELECT 1 FROM original_revisions o FULL JOIN question_bank_revisions r ON o.category=r.category
 WHERE coalesce(r.revision,0)-coalesce(o.revision,0)<>
 (SELECT count(*) FROM pending p WHERE p.category=coalesce(r.category,o.category)))
 THEN RAISE EXCEPTION 'Question cache revision delta mismatch'; END IF;
END $verify$;
SELECT jsonb_build_object('passed',true,'updated',(SELECT count(*) FROM pending),
 'updatedByCategory',(SELECT jsonb_object_agg(category,n) FROM (SELECT category,count(*) n FROM pending GROUP BY category)s),
 'allReviewedRowsMatched',5000,'protectedMetadataPreserved',true,'otherQuestionsPreserved',true,
 'revisionHistoryRetained',true,'auditRecorded',true,'settingsPreserved',true,'operationId','__OPERATION__') AS publication_report;
COMMIT;
'''.replace('__PAYLOAD__',packed).replace('__IGNORED__',ignored_sql).replace('__CONTENT__',content).replace('__OPERATION__',op).replace('__ACTION__',action)

sql=make_sql(all_rows,'natural_uz_editorial_review',operation)
(OUT / 'publish.sql').write_text(sql)
(OUT / 'dry-run.sql').write_text(sql[:-len('COMMIT;\n')]+'ROLLBACK;\n')
reverse=[dict(q,before_content=q['after_content'],after_content=q['before_content']) for q in all_rows]
(OUT / 'rollback.sql').write_text(make_sql(reverse,'natural_uz_editorial_rollback',str(uuid.uuid5(uuid.UUID(operation),'rollback'))))
(OUT / 'all-reviewed.json').write_text(json.dumps({'questions':[q for subject in ['math','biology','physics','chemistry'] for q in json.loads((ROOT/'server/content'/f'{subject}-editorial-uz-20260927/reviewed.json').read_text())['questions']]},ensure_ascii=False,indent=2)+'\n')
(OUT / 'all-patches.json').write_text(json.dumps(changes,ensure_ascii=False,indent=2)+'\n')
manifest=dict(totalReviewed=5000,totalChanged=len(changes),subjects=counts,payloadSha256=digest,
 operationId=operation,sqlSha256=hashlib.sha256(sql.encode()).hexdigest(),linguisticReview='individual agent reading; scripts only record and validate structure')
(OUT / 'publication-manifest.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2)+'\n')
print(json.dumps(manifest,ensure_ascii=False))
