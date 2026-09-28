"""Package individually authored geography questions and prepare a guarded import."""
from pathlib import Path
import base64
import collections
import csv
import hashlib
import json
import uuid

ROOT = Path(__file__).resolve().parents[1]
PACK = ROOT / 'server/content/geography-images-uz-20260927'
OUT = ROOT / 'logs/geography-images-uz-20260927'
NS = uuid.UUID('dff752b6-abca-4425-aa15-3681756c36e4')
PREFIX = 'geography-images-uz-20260927:'

def digest(raw): return hashlib.sha256(raw).hexdigest()

def main():
    sources = ['flags-a-authored.json', 'flags-b-authored.json', 'flags-c-authored.json', 'visual-questions-authored.json']
    authored = []
    hashes = {}
    for name in sources:
        raw = (PACK/name).read_bytes()
        hashes[name] = digest(raw)
        authored.extend(dict(q, authored_file=name) for q in json.loads(raw))
    authored.sort(key=lambda q: q['number'])
    assert [q['number'] for q in authored] == list(range(1,255))
    catalog = dict(line.split('|')[:2] for line in (PACK/'countries.txt').read_text().splitlines())
    assert len(catalog) == 194 and 'IL' not in catalog
    manifests = json.loads((PACK/'image-manifest.json').read_text())
    assets = {m['key']:m for m in manifests}
    assert len(assets) == 254
    source_manifest = json.loads((PACK/'sources/source-manifest.json').read_text())
    rows = []
    for q in authored:
        assert q['iso'] in catalog and q['kind'] in ['flag','outline','map','location_tf']
        options = q['options']
        assert len(options) == (2 if q['question_type']=='true_false' else 4)
        assert len(set(options)) == len(options) and 0 <= q['correct_index'] < len(options)
        assert q['question_type'] in ['mcq','true_false'] and q['difficulty'] in ['easy','medium']
        assert q['question_text'].strip() and q['explanation'].strip() and 1 <= len(q['alt']) <= 300
        assert 'Isroil' not in json.dumps(q,ensure_ascii=False)
        if q['question_type']=='mcq':
            assert options[q['correct_index']] == catalog[q['iso']]
            assert all(o in catalog.values() for o in options)
        else: assert options == ['True','False']
        key = q.get('visual_key') or 'flag-'+q['iso']
        asset = assets[key]
        raw = (PACK/'images'/asset['filename']).read_bytes()
        data_url = 'data:image/jpeg;base64,'+base64.b64encode(raw).decode()
        assert digest(raw)==asset['jpegSha256'] and digest(data_url.encode())==asset['content_hash']
        assert asset['width']==1280 and asset['height']==854 and 128 <= len(raw) <= 98304
        assert asset['jpegQuality'] >= 82
        if q['kind']=='flag':
            source = source_manifest['flagOverrides'].get(q['iso'],{}).get('source') or f'https://github.com/hampusborgos/country-flags/blob/main/svg/{q["iso"].lower()}.svg'
        else: source = 'https://www.naturalearthdata.com/downloads/50m-cultural-vectors/50m-admin-0-countries-2/'
        seed = PREFIX+q['kind']+':'+q['iso']
        core = dict(category='geografiya',language='uz',question_type=q['question_type'],question_text=q['question_text'],options=options,correct_index=q['correct_index'],image_hash=asset['content_hash'])
        fingerprint = digest(json.dumps(core,ensure_ascii=False,sort_keys=True,separators=(',',':')).encode())
        row = dict(id=str(uuid.uuid5(NS,seed)),category='geografiya',language='uz',difficulty=q['difficulty'],question_type=q['question_type'],question_text=q['question_text'],options=options,correct_index=q['correct_index'],explanation=q['explanation'],is_active=True,created_via='import',seed_source_key=seed,import_fingerprint=fingerprint,source_reference='Original Uzbek question; factual artwork: '+source,image=dict(id=asset['id'],width=asset['width'],height=asset['height'],alt=q['alt'],essential=True),citation_data=dict(kind='original_authoring',countryISO=q['iso'],visualKind=q['kind'],authoredFile=q['authored_file'],authoredNumber=q['number'],authoredFileSha256=hashes[q['authored_file']],artworkSource=source,artworkJpegSha256=asset['jpegSha256'],questionBankOrGenerationApiUsed=False),quality_gate_report=dict(individualTextReview=True,individualVisualReview=True,structuralValidation='passed',nativeVectorSource=True,width=1280,height=854,jpegBytes=len(raw),jpegQuality=asset['jpegQuality']),editorial=dict(number=q['number'],kind=q['kind'],iso=q['iso'],visual_key=key))
        rows.append(row)
    assert collections.Counter(q['editorial']['kind'] for q in rows)==dict(flag=194,outline=25,map=25,location_tf=10)
    assert collections.Counter(q['question_type'] for q in rows)==dict(mcq=244,true_false=10)
    assert len(set(q['id'] for q in rows))==len(set(q['import_fingerprint'] for q in rows))==254
    document = dict(category=dict(category_key='geografiya',name='Geografiya',description='Davlatlar, bayroqlar va xaritalar.'),questions=rows)
    (PACK/'questions.json').write_text(json.dumps(document,ensure_ascii=False,indent=2)+'\n')
    pack_hash = digest((PACK/'questions.json').read_bytes())
    with (PACK/'questions-review.csv').open('w',encoding='utf-8-sig',newline='') as f:
        w=csv.writer(f);w.writerow(['number','kind','ISO','question','A','B','C','D','answer','explanation','image','alt'])
        for q in rows:w.writerow([q['editorial']['number'],q['editorial']['kind'],q['editorial']['iso'],q['question_text'],*(q['options']+['']*(4-len(q['options']))),q['options'][q['correct_index']],q['explanation'],q['editorial']['visual_key']+'.jpg',q['image']['alt']])
    operation = str(uuid.uuid5(NS,'publish-geography:'+pack_hash))
    category_id = str(uuid.uuid5(NS,'category:geografiya'))
    images = [dict(m,encoded=base64.b64encode((PACK/'images'/m['filename']).read_bytes()).decode()) for m in manifests]
    payload = json.dumps(rows,ensure_ascii=False,separators=(',',':'))
    image_payload = json.dumps(images,ensure_ascii=False,separators=(',',':'))
    before=json.loads((OUT/'before.json').read_text())
    sql=r'''\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='120s';
SELECT pg_advisory_xact_lock(hashtextextended('geography-images-uz-20260927',0));
LOCK TABLE questions,categories,question_images IN SHARE ROW EXCLUSIVE MODE;
CREATE TEMP TABLE incoming ON COMMIT DROP AS SELECT * FROM jsonb_to_recordset($geo_questions$__QUESTIONS__$geo_questions$::jsonb)
 AS x(id uuid,category text,language text,difficulty text,question_type text,question_text text,options jsonb,correct_index smallint,explanation text,is_active boolean,created_via text,seed_source_key text,import_fingerprint text,source_reference text,image jsonb,citation_data jsonb,quality_gate_report jsonb);
CREATE UNIQUE INDEX ON incoming(id);
CREATE UNIQUE INDEX ON incoming(seed_source_key);
CREATE UNIQUE INDEX ON incoming(import_fingerprint);
CREATE TEMP TABLE artwork ON COMMIT DROP AS SELECT * FROM jsonb_to_recordset($geo_images$__IMAGES__$geo_images$::jsonb)
 AS x(id uuid,content_hash text,width int,height int,bytes int,encoded text);
CREATE TEMP TABLE old_questions ON COMMIT DROP AS SELECT id,md5((to_jsonb(q)-ARRAY['times_shown','times_correct','average_answer_time_ms'])::text) AS content_hash,md5((to_jsonb(q)-ARRAY['times_shown','times_correct','average_answer_time_ms','progression_item_id'])::text) AS stable_hash FROM questions q WHERE id NOT IN(SELECT id FROM incoming);
CREATE TEMP TABLE old_categories ON COMMIT DROP AS SELECT id,to_jsonb(c) AS content FROM categories c WHERE category_key<>'geografiya';
CREATE TEMP TABLE old_images ON COMMIT DROP AS SELECT id,to_jsonb(a) AS content FROM question_images a;
CREATE TEMP TABLE old_revisions ON COMMIT DROP AS SELECT * FROM question_bank_revisions;
CREATE TEMP TABLE old_config ON COMMIT DROP AS SELECT md5(coalesce(jsonb_agg(to_jsonb(g) ORDER BY to_jsonb(g)::text)::text,'')) AS hash FROM game_config g;
DO $guard$
BEGIN
 IF (SELECT count(*) FROM incoming)<>254 OR (SELECT count(*) FROM incoming WHERE question_type='mcq')<>244 OR (SELECT count(*) FROM incoming WHERE question_type='true_false')<>10 OR (SELECT count(*) FROM artwork)<>254
 THEN RAISE EXCEPTION 'Unexpected geography bank counts'; END IF;
 IF EXISTS(SELECT 1 FROM incoming WHERE category<>'geografiya' OR language<>'uz' OR NOT is_active OR difficulty NOT IN('easy','medium') OR question_type NOT IN('mcq','true_false') OR correct_index<0 OR correct_index>=jsonb_array_length(options) OR jsonb_array_length(options)<>(CASE WHEN question_type='mcq' THEN 4 ELSE 2 END) OR question_type='true_false' AND options<>'["True","False"]'::jsonb OR seed_source_key NOT LIKE 'geography-images-uz-20260927:%' OR image->>'essential'<>'true')
 THEN RAISE EXCEPTION 'Invalid incoming content'; END IF;
 IF (SELECT count(*) FROM old_categories)<>69 OR (SELECT count(*) FROM old_questions)<>37516 OR (SELECT md5(string_agg(id::text||':'||stable_hash||E'\n','' ORDER BY id)) FROM old_questions)<>'__OLD_HASH__'
 THEN RAISE EXCEPTION 'Existing bank changed since backup'; END IF;
 IF EXISTS(SELECT 1 FROM categories WHERE category_key='geografiya' AND (name<>'Geografiya' OR parent_id IS NOT NULL OR category_type<>'normal' OR min_questions_required<>10 OR questions_per_match IS NOT NULL OR use_global_answer_time IS NOT TRUE OR time_per_question<>15))
 THEN RAISE EXCEPTION 'Geografiya already exists with different settings'; END IF;
 IF EXISTS(SELECT 1 FROM questions WHERE category='geografiya' AND id NOT IN(SELECT id FROM incoming))
 THEN RAISE EXCEPTION 'Unexpected existing geography content'; END IF;
 IF EXISTS(SELECT 1 FROM incoming i JOIN questions q ON q.id=i.id OR q.seed_source_key=i.seed_source_key OR q.import_fingerprint=i.import_fingerprint WHERE (q.id,q.category,q.language,q.difficulty,q.question_type,q.question_text,q.options,q.correct_index,q.explanation,q.is_active,q.created_via,q.seed_source_key,q.import_fingerprint,q.source_reference,q.image,q.citation_data,q.quality_gate_report) IS DISTINCT FROM (i.id,i.category,i.language,i.difficulty,i.question_type,i.question_text,i.options,i.correct_index,i.explanation,i.is_active,i.created_via,i.seed_source_key,i.import_fingerprint,i.source_reference,i.image,i.citation_data,i.quality_gate_report))
 THEN RAISE EXCEPTION 'Incoming identities collide with different content'; END IF;
END $guard$;
SELECT set_config('quizzy.admin_actor','00000000-0000-0000-0000-000000000000',true);
SELECT set_config('quizzy.admin_operation','__OP__',true);
SELECT set_config('quizzy.admin_telegram','',true);
SELECT set_config('quizzy.admin_step','0',true);
SELECT set_config('quizzy.admin_action','geography_image_import',true);
SELECT set_config('quizzy.admin_reason','User explicitly authorized creation of Geografiya with original reviewed Uzbek image questions, all selected countries excluding IL, and high-quality factual artwork.',true);
INSERT INTO categories(id,category_key,name,description,icon,parent_id,category_type,is_active,min_questions_required,questions_per_match,time_per_question,display_order,use_global_answer_time)
 SELECT '__CAT_ID__'::uuid,'geografiya','Geografiya','Davlatlar, bayroqlar va xaritalar.','🌍',NULL,'normal',false,10,NULL,15,41,true
 WHERE NOT EXISTS(SELECT 1 FROM categories WHERE category_key='geografiya');
INSERT INTO question_images(id,content_hash,jpeg,width,height,created_by)
 SELECT DISTINCT id,content_hash,decode(encoded,'base64'),width,height,'00000000-0000-0000-0000-000000000000'::uuid FROM artwork ON CONFLICT(content_hash) DO NOTHING;
DO $image_guard$ BEGIN
 IF EXISTS(SELECT 1 FROM artwork a LEFT JOIN question_images i ON i.id=a.id WHERE i.id IS NULL OR i.content_hash<>a.content_hash OR i.jpeg IS DISTINCT FROM decode(a.encoded,'base64') OR i.width<>a.width OR i.height<>a.height)
 THEN RAISE EXCEPTION 'Artwork identity or bytes mismatch'; END IF;
END $image_guard$;
CREATE TEMP TABLE added_ids ON COMMIT DROP AS WITH added AS (
 INSERT INTO questions(id,category,category_id,language,difficulty,question_type,question_text,options,correct_index,explanation,is_active,created_via,seed_source_key,import_fingerprint,source_reference,image,citation_data,quality_gate_report)
 SELECT i.id,i.category,c.id,i.language,i.difficulty,i.question_type,i.question_text,i.options,i.correct_index,i.explanation,i.is_active,i.created_via,i.seed_source_key,i.import_fingerprint,i.source_reference,i.image,i.citation_data,i.quality_gate_report FROM incoming i JOIN categories c ON c.category_key=i.category WHERE NOT EXISTS(SELECT 1 FROM questions q WHERE q.id=i.id) RETURNING id
) SELECT * FROM added;
UPDATE categories SET is_active=true,updated_at=now() WHERE category_key='geografiya' AND is_active IS DISTINCT FROM true;
DO $verify$ BEGIN
 IF (SELECT count(*) FROM questions WHERE category='geografiya' AND is_active)<>254 OR (SELECT count(*) FROM questions q JOIN incoming i USING(id))<>254
 THEN RAISE EXCEPTION 'Published question count mismatch'; END IF;
 IF EXISTS(SELECT 1 FROM incoming i JOIN questions q USING(id) JOIN categories c ON c.category_key=i.category WHERE q.category_id<>c.id OR q.image IS DISTINCT FROM i.image OR q.question_text<>i.question_text OR q.options IS DISTINCT FROM i.options OR q.correct_index<>i.correct_index OR q.explanation<>i.explanation)
 THEN RAISE EXCEPTION 'Published content mismatch'; END IF;
 IF EXISTS(SELECT 1 FROM old_questions o FULL JOIN questions q USING(id) WHERE coalesce(o.id,q.id) NOT IN(SELECT id FROM incoming) AND o.content_hash IS DISTINCT FROM md5((to_jsonb(q)-ARRAY['times_shown','times_correct','average_answer_time_ms'])::text))
 THEN RAISE EXCEPTION 'Previous questions changed'; END IF;
 IF EXISTS(SELECT 1 FROM old_categories o FULL JOIN categories c USING(id) WHERE coalesce(c.category_key,o.content->>'category_key')<>'geografiya' AND o.content IS DISTINCT FROM to_jsonb(c))
 THEN RAISE EXCEPTION 'Previous category settings changed'; END IF;
 IF EXISTS(SELECT 1 FROM old_images o LEFT JOIN question_images a USING(id) WHERE o.content IS DISTINCT FROM to_jsonb(a))
 THEN RAISE EXCEPTION 'Previous images changed'; END IF;
 IF (SELECT hash FROM old_config) IS DISTINCT FROM (SELECT md5(coalesce(jsonb_agg(to_jsonb(g) ORDER BY to_jsonb(g)::text)::text,'')) FROM game_config g)
 THEN RAISE EXCEPTION 'Game config changed'; END IF;
 IF EXISTS(SELECT 1 FROM old_revisions o FULL JOIN question_bank_revisions b USING(category) WHERE coalesce(o.category,b.category)<>'geografiya' AND o.revision IS DISTINCT FROM b.revision)
 THEN RAISE EXCEPTION 'Other bank revision changed'; END IF;
 IF (SELECT b.revision-coalesce(o.revision,0) FROM question_bank_revisions b LEFT JOIN old_revisions o USING(category) WHERE b.category='geografiya')<>(SELECT count(*) FROM added_ids)
 THEN RAISE EXCEPTION 'Geography cache revision mismatch'; END IF;
 IF EXISTS(SELECT 1 FROM added_ids a LEFT JOIN question_revisions r ON r.question_id=a.id AND r.revision=1 WHERE r.question_id IS NULL)
 THEN RAISE EXCEPTION 'Question revision history missing'; END IF;
 IF (SELECT count(*) FROM admin_audit_log WHERE action_type='geography_image_import' AND metadata->>'operationId'='__OP__')<(SELECT count(*) FROM added_ids)
 THEN RAISE EXCEPTION 'Import row audit missing'; END IF;
END $verify$;
SELECT jsonb_build_object('passed',true,'inserted',(SELECT count(*) FROM added_ids),'total',254,'imageReferences',254,'previousQuestionsPreserved',true,'previousCategorySettingsPreserved',true,'packSha256','__HASH__','operationId','__OP__');
COMMIT;
'''.replace('__QUESTIONS__',payload).replace('__IMAGES__',image_payload).replace('__OLD_HASH__',before['rowHashDigest']).replace('__OP__',operation).replace('__CAT_ID__',category_id).replace('__HASH__',pack_hash)
    (OUT/'publish.sql').write_text(sql)
    (OUT/'dry-run.sql').write_text(sql[:-len('COMMIT;\n')]+'ROLLBACK;\n')
    rollback="BEGIN;\nSET LOCAL lock_timeout='5s';\nUPDATE questions SET is_active=false,updated_at=now() WHERE seed_source_key LIKE 'geography-images-uz-20260927:%' AND category='geografiya' AND is_active;\nUPDATE categories SET is_active=false,updated_at=now() WHERE category_key='geografiya';\nCOMMIT;\n"
    (OUT/'rollback.sql').write_text(rollback)
    manifest=dict(packSha256=pack_hash,operationId=operation,questions=254,flags=194,outlines=25,maps=25,locationTrueFalse=10,mcq=244,trueFalse=10,sqlSha256=digest(sql.encode()),imageManifestSha256=digest((PACK/'image-manifest.json').read_bytes()),authoredFileHashes=hashes,minJpegQuality=min(m['jpegQuality'] for m in manifests),totalJpegBytes=sum(m['bytes'] for m in manifests),prefix=PREFIX)
    (OUT/'publication-manifest.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps(manifest))

if __name__=='__main__': main()
