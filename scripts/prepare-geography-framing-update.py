"""Prepare a guarded, audited artwork-only update, retaining previous assets."""
from pathlib import Path
import base64,copy,hashlib,json,uuid
ROOT=Path(__file__).resolve().parents[1]
PACK=ROOT/'server/content/geography-images-uz-20260927'
NEW=PACK/'framing-v2'
LOG=ROOT/'logs/geography-framing-20260927'
sha=lambda data:hashlib.sha256(data).hexdigest()
original=json.loads((LOG/'questions-before.json').read_text())
images=json.loads((NEW/'image-manifest.json').read_text())
assets={m['key']:m for m in images}
before=json.loads((LOG/'before.json').read_text())
stored={q['id']:q for q in before['geography']}
assert len(assets)==len(stored)==254
alt_overrides={
 'location_tf-BR':'Janubiy Amerikadagi hududning yaqinlashtirilgan xaritasi; burchakda uning dunyo xaritasidagi o‘rni ko‘rsatilgan.',
 'location_tf-AU':'Katta quruqlik va uning janubidagi orol yaqinlashtirib ko‘rsatilgan; burchakda dunyo xaritasi bor.',
 'location_tf-EG':'Afrikaning shimoli-sharqidagi hudud yaqinlashtirib ko‘rsatilgan; burchakda uning dunyo xaritasidagi o‘rni bor.',
 'location_tf-CN':'Osiyoning sharqidagi yirik hudud yaqinlashtirib ko‘rsatilgan; burchakda dunyo xaritasi bor.',
 'location_tf-CA':'Shimoliy Amerikadagi katta quruqlik va shimoliy orollar; burchakda ularning dunyo xaritasidagi o‘rni bor.',
 'location_tf-IN':'Osiyoning janubiga cho‘zilgan yarimorol yaqinlashtirib ko‘rsatilgan; burchakda dunyo xaritasi bor.',
 'location_tf-AR':'Janubiy Amerikaning janubi-sharqidagi cho‘zinchoq hudud; burchakda uning dunyo xaritasidagi o‘rni bor.',
 'location_tf-ZA':'Afrikaning eng janubidagi hudud yaqinlashtirib ko‘rsatilgan; burchakda dunyo xaritasi bor.',
 'location_tf-MG':'Afrikaning sharqidagi katta orol yaqinlashtirib ko‘rsatilgan; burchakda uning dunyo xaritasidagi o‘rni bor.',
 'location_tf-US':'Shimoliy Amerikaning o‘rtasidagi hudud yaqinlashtirib ko‘rsatilgan; burchakdagi dunyo xaritasida Alyaska ham ajratilgan.',
}
(NEW/'alt-overrides.json').write_text(json.dumps(alt_overrides,ensure_ascii=False,indent=2)+'\n')
rows=[]; updates=[]; artwork=[]
changed_fields=['image','citation_data','quality_gate_report','import_fingerprint']
for old in original['questions']:
 key=old['editorial']['visual_key'];m=assets[key];actual=stored[old['id']]
 for field in ['question_text','options','correct_index','explanation',*changed_fields]:assert old[field]==actual[field],(old['id'],field)
 raw=(NEW/'images'/m['filename']).read_bytes()
 encoded=base64.b64encode(raw).decode()
 assert sha(raw)==m['jpegSha256'] and sha(('data:image/jpeg;base64,'+encoded).encode())==m['content_hash']
 assert 32<=m['width']<=1280 and 32<=m['height']<=1280 and m['bytes']==len(raw)<=98304 and m['jpegQuality']>=84
 q=copy.deepcopy(old)
 q['image'].update(id=m['id'],width=m['width'],height=m['height'],alt=alt_overrides.get(key,old['image']['alt']))
 q['citation_data'].update(artworkJpegSha256=m['jpegSha256'],artworkFramingVersion=2)
 if key in alt_overrides:q['citation_data']['artworkAltOverrideFile']='framing-v2/alt-overrides.json'
 q['quality_gate_report'].update(width=m['width'],height=m['height'],jpegBytes=m['bytes'],jpegQuality=m['jpegQuality'],artworkFramingVersion=2)
 core=dict(category=q['category'],language=q['language'],question_type=q['question_type'],question_text=q['question_text'],options=q['options'],correct_index=q['correct_index'],image_hash=m['content_hash'])
 q['import_fingerprint']=sha(json.dumps(core,ensure_ascii=False,sort_keys=True,separators=(',',':')).encode())
 assert q['image']['id']!=old['image']['id']
 rows.append(q)
 updates.append(dict(id=q['id'],old_image=old['image'],image=q['image'],old_citation_data=old['citation_data'],citation_data=q['citation_data'],old_quality_gate_report=old['quality_gate_report'],quality_gate_report=q['quality_gate_report'],old_import_fingerprint=old['import_fingerprint'],import_fingerprint=q['import_fingerprint']))
 artwork.append(dict(id=m['id'],content_hash=m['content_hash'],width=m['width'],height=m['height'],encoded=encoded))
document=dict(category=original['category'],questions=rows)
(NEW/'questions.json').write_text(json.dumps(document,ensure_ascii=False,indent=2)+'\n')
op=str(uuid.uuid5(uuid.UUID('dff752b6-abca-4425-aa15-3681756c36e4'),'geography-framing-v2:'+sha((NEW/'questions.json').read_bytes())))
payload=json.dumps(updates,ensure_ascii=False,separators=(',',':'))
image_payload=json.dumps(artwork,separators=(',',':'))
sql=r'''\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='120s';
SELECT pg_advisory_xact_lock(hashtextextended('geography-artwork-framing-v2',0));
LOCK TABLE questions,question_images IN SHARE ROW EXCLUSIVE MODE;
CREATE TEMP TABLE incoming ON COMMIT DROP AS SELECT * FROM jsonb_to_recordset($rows$__ROWS__$rows$::jsonb) AS x(id uuid,old_image jsonb,image jsonb,old_citation_data jsonb,citation_data jsonb,old_quality_gate_report jsonb,quality_gate_report jsonb,old_import_fingerprint text,import_fingerprint text);
CREATE UNIQUE INDEX ON incoming(id);
CREATE TEMP TABLE artwork ON COMMIT DROP AS SELECT * FROM jsonb_to_recordset($images$__IMAGES__$images$::jsonb) AS x(id uuid,content_hash text,width int,height int,encoded text);
CREATE TEMP TABLE old_questions ON COMMIT DROP AS SELECT q.id,q.revision,md5((to_jsonb(q)-ARRAY['image','image_id','citation_data','quality_gate_report','import_fingerprint','revision','updated_at','times_shown','times_correct','average_answer_time_ms','progression_item_id'])::text) AS stable FROM questions q;
CREATE TEMP TABLE old_images ON COMMIT DROP AS SELECT id,content_hash,width,height,md5(jpeg) AS bytes_hash FROM question_images;
CREATE TEMP TABLE old_revisions ON COMMIT DROP AS SELECT * FROM question_bank_revisions;
CREATE TEMP TABLE old_settings ON COMMIT DROP AS SELECT (SELECT md5(jsonb_agg(to_jsonb(c) ORDER BY id)::text) FROM categories c) AS categories,(SELECT md5(coalesce(jsonb_agg(to_jsonb(g) ORDER BY to_jsonb(g)::text)::text,'')) FROM game_config g) AS config;
DO $guard$ BEGIN
 IF (SELECT count(*) FROM incoming)<>254 OR (SELECT count(*) FROM artwork)<>254 OR (SELECT count(*) FROM questions WHERE category='geografiya')<>254 THEN RAISE EXCEPTION 'Geography count changed'; END IF;
 IF EXISTS(SELECT 1 FROM incoming i LEFT JOIN questions q USING(id) WHERE q.id IS NULL OR q.category<>'geografiya' OR NOT q.is_active OR (q.image IS DISTINCT FROM i.old_image AND q.image IS DISTINCT FROM i.image)) THEN RAISE EXCEPTION 'Unexpected existing question or asset'; END IF;
 IF EXISTS(SELECT 1 FROM incoming i JOIN questions q USING(id) WHERE q.image=i.old_image AND (q.citation_data IS DISTINCT FROM i.old_citation_data OR q.quality_gate_report IS DISTINCT FROM i.old_quality_gate_report OR q.import_fingerprint IS DISTINCT FROM i.old_import_fingerprint)) THEN RAISE EXCEPTION 'Editorial metadata changed'; END IF;
 IF (SELECT count(*) FROM questions)<>37770 THEN RAISE EXCEPTION 'Question count changed'; END IF;
END $guard$;
SELECT set_config('quizzy.admin_actor','00000000-0000-0000-0000-000000000000',true);
SELECT set_config('quizzy.admin_operation','__OP__',true);
SELECT set_config('quizzy.admin_telegram','',true);
SELECT set_config('quizzy.admin_step','0',true);
SELECT set_config('quizzy.admin_action','geography_artwork_framing_update',true);
SELECT set_config('quizzy.admin_reason','User requested removal of artificial borders, larger country highlights, and readable QuizUp image framing; reviewed factual vectors and natural flag proportions retained.',true);
INSERT INTO question_images(id,content_hash,jpeg,width,height,created_by)
 SELECT id,content_hash,decode(encoded,'base64'),width,height,'00000000-0000-0000-0000-000000000000'::uuid FROM artwork ON CONFLICT(content_hash) DO NOTHING;
DO $assets$ BEGIN
 IF EXISTS(SELECT 1 FROM artwork a LEFT JOIN question_images b ON b.id=a.id WHERE b.id IS NULL OR b.content_hash<>a.content_hash OR b.width<>a.width OR b.height<>a.height OR b.jpeg IS DISTINCT FROM decode(a.encoded,'base64')) THEN RAISE EXCEPTION 'Asset collision or mismatch'; END IF;
END $assets$;
CREATE TEMP TABLE changed ON COMMIT DROP AS WITH updated AS (
 UPDATE questions q SET image=i.image,citation_data=i.citation_data,quality_gate_report=i.quality_gate_report,import_fingerprint=i.import_fingerprint,updated_at=now() FROM incoming i WHERE q.id=i.id AND q.image IS DISTINCT FROM i.image RETURNING q.id
) SELECT * FROM updated;
DO $verify$ BEGIN
 IF EXISTS(SELECT 1 FROM incoming i JOIN questions q USING(id) WHERE q.image IS DISTINCT FROM i.image OR q.citation_data IS DISTINCT FROM i.citation_data OR q.quality_gate_report IS DISTINCT FROM i.quality_gate_report OR q.import_fingerprint IS DISTINCT FROM i.import_fingerprint) THEN RAISE EXCEPTION 'Image metadata mismatch'; END IF;
 IF EXISTS(SELECT 1 FROM old_questions old FULL JOIN questions q USING(id) WHERE old.stable IS DISTINCT FROM md5((to_jsonb(q)-ARRAY['image','image_id','citation_data','quality_gate_report','import_fingerprint','revision','updated_at','times_shown','times_correct','average_answer_time_ms','progression_item_id'])::text)) THEN RAISE EXCEPTION 'Question wording, answers or other content changed'; END IF;
 IF EXISTS(SELECT 1 FROM old_questions o JOIN questions q USING(id) WHERE q.revision<>o.revision+(CASE WHEN q.id IN(SELECT id FROM changed) THEN 1 ELSE 0 END)) THEN RAISE EXCEPTION 'Unexpected question revision'; END IF;
 IF EXISTS(SELECT 1 FROM old_images a LEFT JOIN question_images b USING(id) WHERE b.id IS NULL OR (a.content_hash,a.width,a.height,a.bytes_hash) IS DISTINCT FROM (b.content_hash,b.width,b.height,md5(b.jpeg))) THEN RAISE EXCEPTION 'Previous immutable asset changed'; END IF;
 IF (SELECT categories FROM old_settings) IS DISTINCT FROM (SELECT md5(jsonb_agg(to_jsonb(c) ORDER BY id)::text) FROM categories c) OR (SELECT config FROM old_settings) IS DISTINCT FROM (SELECT md5(coalesce(jsonb_agg(to_jsonb(g) ORDER BY to_jsonb(g)::text)::text,'')) FROM game_config g) THEN RAISE EXCEPTION 'Category or gameplay settings changed'; END IF;
 IF EXISTS(SELECT 1 FROM old_revisions o FULL JOIN question_bank_revisions b USING(category) WHERE b.revision IS DISTINCT FROM o.revision+(CASE WHEN b.category='geografiya' THEN (SELECT count(*) FROM changed) ELSE 0 END)) THEN RAISE EXCEPTION 'Bank cache revision mismatch'; END IF;
 IF EXISTS(SELECT 1 FROM changed c JOIN questions q USING(id) LEFT JOIN question_revisions r ON r.question_id=q.id AND r.revision=q.revision WHERE r.question_id IS NULL) THEN RAISE EXCEPTION 'Revision archive missing'; END IF;
 IF (SELECT count(*) FROM admin_audit_log WHERE action_type='geography_artwork_framing_update' AND metadata->>'operationId'='__OP__')<(SELECT count(*) FROM changed) THEN RAISE EXCEPTION 'Audit missing'; END IF;
END $verify$;
SELECT jsonb_build_object('passed',true,'updated',(SELECT count(*) FROM changed),'reviewedImages',254,'questionWordingAndAnswersPreserved',true,'oldImagesPreserved',true,'categoryAndSettingsPreserved',true,'operationId','__OP__');
COMMIT;
'''.replace('__ROWS__',payload).replace('__IMAGES__',image_payload).replace('__OP__',op)
(LOG/'publish.sql').write_text(sql)
(LOG/'dry-run.sql').write_text(sql[:-len('COMMIT;\n')]+'ROLLBACK;\n')
# Restoring references creates a normal new revision, retaining both image sets.
rollback="BEGIN;\nSET LOCAL lock_timeout='5s';\nSELECT set_config('quizzy.admin_action','geography_artwork_framing_rollback',true);\n"
for i in updates:
 def literal(value):return "'"+json.dumps(value,ensure_ascii=False).replace("'","''")+"'::jsonb"
 rollback+=f"UPDATE questions SET image={literal(i['old_image'])},citation_data={literal(i['old_citation_data'])},quality_gate_report={literal(i['old_quality_gate_report'])},import_fingerprint='{i['old_import_fingerprint']}',updated_at=now() WHERE id='{i['id']}' AND image={literal(i['image'])};\n"
(LOG/'rollback.sql').write_text(rollback+'COMMIT;\n')
report=dict(operationId=op,images=254,questionPackSha256=sha((NEW/'questions.json').read_bytes()),manifestSha256=sha((NEW/'image-manifest.json').read_bytes()),sqlSha256=sha(sql.encode()),minJpegQuality=min(m['jpegQuality'] for m in images),totalBytes=sum(m['bytes'] for m in images),flagBordersRemoved=194,mapAndOutlineImagesRedrawn=60)
(LOG/'publication-manifest.json').write_text(json.dumps(report,indent=2)+'\n')
print(json.dumps(report))
