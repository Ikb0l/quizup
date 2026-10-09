// Domain fixture SQL mocks are isolated from the separately tested atomic audit adapter.
require('node:test').mock.method(require('../../build/main/admin-mutation-audit.js'), 'withAdminMutationAudit', nk => nk);
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { Client } = require('pg');
const admin = require('../../build/main/admin.js');
const { rpcAdminUpdateRankTier } = require('../../build/main/rank-tiers.js');
const { categoryForQuestion, loadSeedQuestions, importIeltsQuestions } = require('../../scripts/seed-ielts.js');

const row = {question_text:'Question?',options:['One','Two'],correct_index:0,question_type:'mcq',source_reference:'Source',metadata:{passage_num:1}};
test('IELTS parses every row before writes, classifies mixed files, and rolls back failed imports', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),'ielts-test-')); t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  fs.writeFileSync(path.join(directory,'ielts-pack.json'),JSON.stringify([row,{...row,question_type:'true_false_not_given',metadata:{variant:'yes_no_not_given'}}]));
  const records=loadSeedQuestions(directory);
  assert.deepEqual(records.map(q=>q.category),['ielts_mcq','ielts_ynng']);
  assert.equal(categoryForQuestion({...row,question_type:'true_false_not_given'}),'ielts_tfng');
  fs.writeFileSync(path.join(directory,'ielts-broken.json'),'[');
  assert.throws(()=>loadSeedQuestions(directory));
  const calls=[];
  await assert.rejects(importIeltsQuestions({async query(sql){calls.push(sql);if(sql.startsWith('SELECT category_key'))return{rows:[{category_key:'ielts_mcq'},{category_key:'ielts_ynng'}]};if(sql.startsWith('INSERT INTO questions'))throw new Error('write failed');return{rows:[]}}},records),/write failed/);
  assert.equal(calls[0],'BEGIN');assert.equal(calls.at(-1),'ROLLBACK');assert.equal(calls.includes('COMMIT'),false);
  assert.equal(calls.some(sql=>sql.startsWith('DELETE')),false);
});

test('reactivating an overlapping inactive rank tier checks overlap before writing', t => {
  t.mock.method(admin,'requireAdminCapability',()=>({telegramId:42}));
  let writes=0;
  const nk={sqlQuery(sql){if(sql.includes('SELECT *'))return[{id:'tier',min_mmr:100,max_mmr:200,is_active:false}];if(sql.includes('is_active = true'))return[{name:'Existing'}];return[]},sqlExec(){writes++}};
  assert.throws(()=>rpcAdminUpdateRankTier({userId:'admin'},{error(){}},nk,JSON.stringify({tierId:'tier',updates:{isActive:true}})),/overlaps/);
  assert.equal(writes,0);
});

// Opt-in PostgreSQL contract test. All objects live in a unique disposable schema.
// Example: CONTENT_SQL_TESTS=1 PGHOST=/tmp PGPORT=55439 PGUSER=ikbol PGDATABASE=postgres node --test tests/admin/content-reliability.test.js
const enabled=process.env.CONTENT_SQL_TESTS==='1';
test('PostgreSQL enforces atomic Home publishing, content receipts, hierarchy and rank invariants', {skip:!enabled},async t=>{
  const client=new Client();await client.connect();
  const schema='content_reliability_'+process.pid;
  await client.query('CREATE SCHEMA '+schema);
  t.after(async()=>{await client.query('DROP SCHEMA '+schema+' CASCADE');await client.end()});
  await client.query('SET search_path TO '+schema+',public');
  await client.query(`
    CREATE TABLE categories(id uuid PRIMARY KEY,category_key text UNIQUE,parent_id uuid REFERENCES categories(id));
    CREATE TABLE rank_tiers(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),min_mmr integer NOT NULL,max_mmr integer NOT NULL,is_active boolean);
    CREATE TABLE questions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),category text NOT NULL,difficulty text,question_text text,options jsonb,correct_index integer,explanation text,source_reference text,question_type text,passage_text text,image jsonb,family_key text,learning_objective text,option_order text,is_active boolean DEFAULT true,created_by uuid,updated_at timestamptz);
    CREATE TABLE tournaments(id uuid PRIMARY KEY);
    CREATE TABLE home_banners(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),title varchar(255),body text,image_url text,action_url text,action_type text,action_data jsonb,start_date timestamptz,end_date timestamptz,display_order int,is_active boolean,created_by uuid,updated_at timestamptz);
    CREATE TABLE home_sections(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),section_key text UNIQUE,is_visible boolean,display_order int,updated_at timestamptz);
    CREATE TABLE featured_items(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),item_type text,item_id uuid,display_order int,is_active boolean,created_by uuid);
    CREATE TABLE admin_audit_log(admin_id uuid,action_type text,target_type text,target_id text,new_value jsonb);
  `);
  await client.query(fs.readFileSync(path.join(__dirname,'../../migrations/066_admin_content_reliability.sql'),'utf8'));
  const actor='00000000-0000-4000-8000-000000000001',a='00000000-0000-4000-8000-000000000002',b='00000000-0000-4000-8000-000000000003';
  await client.query("INSERT INTO categories(id,category_key)VALUES($1,'science'),($2,'reading')",[a,b]);
  await client.query("INSERT INTO home_sections(section_key,is_visible,display_order)VALUES('banners',true,1)");
  const payload={banners:[{id:null,title:'First',actionType:'url',isActive:true}],featuredItems:[{itemType:'category',itemId:a,displayOrder:1}],sections:[{sectionKey:'banners',isVisible:true,displayOrder:1}]};
  const publish=(id,body)=>client.query('SELECT publish_home_draft($1,$2,$3)',[actor,id,JSON.stringify(body)]);
  await publish('one',payload);await publish('one',payload);
  assert.equal((await client.query('SELECT count(*) FROM home_banners')).rows[0].count,'1');
  assert.equal((await client.query('SELECT count(*) FROM admin_audit_log')).rows[0].count,'1');
  await assert.rejects(publish('one',{...payload,banners:[]}),/reused/);
  await assert.rejects(publish('failed',{...payload,featuredItems:[{itemType:'category',itemId:actor}]}),/no longer exists/);
  assert.equal((await client.query('SELECT count(*) FROM home_banners')).rows[0].count,'1','failed publish rolls back banner insert/deletion');
  assert.equal((await client.query('SELECT count(*) FROM featured_items')).rows[0].count,'1');
  await assert.rejects(client.query('SELECT replace_home_featured_items($1,$2)',[actor,JSON.stringify([{itemType:'invalid',itemId:a}])]),/Invalid/);
  assert.equal((await client.query('SELECT count(*) FROM featured_items')).rows[0].count,'1');
  await client.query('UPDATE categories SET parent_id=$1 WHERE id=$2',[a,b]);
  await assert.rejects(client.query('UPDATE categories SET parent_id=$1 WHERE id=$2',[b,a]),/cycle/);
  await assert.rejects(client.query('UPDATE categories SET parent_id=id WHERE id=$1',[a]),/cycle/);
  const peer=new Client();await peer.connect();t.after(()=>peer.end());
  await peer.query('SET search_path TO '+schema+',public');
  const c='00000000-0000-4000-8000-000000000004',d='00000000-0000-4000-8000-000000000005';
  await client.query("INSERT INTO categories(id,category_key)VALUES($1,'c'),($2,'d')",[c,d]);
  await client.query('BEGIN');await client.query('UPDATE categories SET parent_id=$1 WHERE id=$2',[d,c]);
  const competingCycle=peer.query('UPDATE categories SET parent_id=$1 WHERE id=$2',[c,d]);
  const rejectedCycle=assert.rejects(competingCycle,/cycle/);
  await client.query('COMMIT');await rejectedCycle;
  await client.query('INSERT INTO rank_tiers(min_mmr,max_mmr,is_active)VALUES(0,100,true),(50,150,false)');
  await assert.rejects(client.query('UPDATE rank_tiers SET is_active=true WHERE NOT is_active'),/exclusion/);
  await assert.rejects(client.query('INSERT INTO rank_tiers(min_mmr,max_mmr,is_active)VALUES(10,5,false)'),/check constraint/);
  // Execute the real import statement twice; retry recognizes already committed rows.
  const source=fs.readFileSync(path.join(__dirname,'../../src/main/admin.ts'),'utf8');
  const importSql=source.slice(source.indexOf('export function rpcAdminBulkImportQuestions')).match(/`(INSERT INTO questions[\s\S]*?ON CONFLICT \(import_fingerprint\) DO NOTHING)`/)[1];
  const params=[actor,'science','easy','Prompt',JSON.stringify(['A','B']),0,'Explanation','Source','','mcq',actor,null,null,null,'shuffle'];
  assert.equal((await client.query(importSql,params)).rowCount,1);
  assert.equal((await client.query(importSql,params)).rowCount,0);
  const revision=Number((await client.query("SELECT revision FROM question_bank_revisions WHERE category='science'")).rows[0].revision);
  await client.query("UPDATE questions SET category='reading' WHERE id=$1",[actor]);
  assert.ok(Number((await client.query("SELECT revision FROM question_bank_revisions WHERE category='science'")).rows[0].revision)>revision);
  assert.equal(Number((await client.query("SELECT revision FROM question_bank_revisions WHERE category='reading'")).rows[0].revision),1);
  // Seed adoption retains a legacy question ID and respects each row's variant.
  await client.query("INSERT INTO categories(id,category_key)VALUES(gen_random_uuid(),'ielts_ynng')");
  await client.query("INSERT INTO questions(id,category,question_text,question_type,source_reference,passage_text)VALUES($1,'ielts_tfng','Legacy?','true_false_not_given','Seed','')",[b]);
  await importIeltsQuestions(client,[{...row,question_text:'Legacy?',question_type:'true_false_not_given',source_reference:'Seed',category:'ielts_ynng',sourceKey:'ielts:test'}]);
  const adopted=(await client.query("SELECT id,category FROM questions WHERE seed_source_key='ielts:test'")).rows[0];
  assert.equal(adopted.id,b);assert.equal(adopted.category,'ielts_ynng');
});
