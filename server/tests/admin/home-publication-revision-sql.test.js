const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { Client } = require('pg');

test('Home revisions reject stale full drafts and AI rejected outcomes remain durable under races',
  { skip: process.env.CONTENT_SQL_TESTS !== '1' }, async t => {
  const db = new Client(); await db.connect();
  const peer = new Client(); await peer.connect();
  const schema = 'home_revision_' + randomUUID().replaceAll('-', '');
  await db.query('CREATE SCHEMA ' + schema);
  t.after(async () => { await peer.end(); await db.query('DROP SCHEMA ' + schema + ' CASCADE'); await db.end(); });
  await db.query('SET search_path TO ' + schema + ',public');
  await peer.query('SET search_path TO ' + schema + ',public');
  await db.query(`
    CREATE TABLE categories(id uuid PRIMARY KEY,category_key text UNIQUE,parent_id uuid REFERENCES categories(id));
    CREATE TABLE rank_tiers(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),min_mmr integer NOT NULL,max_mmr integer NOT NULL,is_active boolean);
    CREATE TABLE questions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),category text NOT NULL,difficulty text,question_text text,options jsonb,correct_index integer,explanation text,source_reference text,question_type text,passage_text text,image jsonb,family_key text,learning_objective text,option_order text,is_active boolean DEFAULT true,created_by uuid,updated_at timestamptz);
    CREATE TABLE tournaments(id uuid PRIMARY KEY);
    CREATE TABLE home_banners(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),title varchar(255),body text,image_url text,action_url text,action_type text,action_data jsonb,start_date timestamptz,end_date timestamptz,display_order int,is_active boolean,created_by uuid,updated_at timestamptz);
    CREATE TABLE home_sections(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),section_key text UNIQUE,is_visible boolean,display_order int,updated_at timestamptz);
    CREATE TABLE featured_items(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),item_type text,item_id uuid,display_order int,is_active boolean,created_by uuid);
    CREATE TABLE admin_audit_log(admin_id uuid,action_type text,target_type text,target_id text,new_value jsonb);

    CREATE TABLE ai_generation_jobs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),requested_by uuid,
      trigger_type text,status text,category_key text,source_pack_id uuid,profile_id uuid,
      question_target_count int,auto_publish boolean,strict_mode boolean,allowed_question_types jsonb,
      schedule_interval_minutes int,next_run_at timestamptz);
  `);
  for (const migration of ['066_admin_content_reliability.sql','095_ai_generation_requests.sql','173_home_publication_revision.sql']) {
    await db.query(fs.readFileSync(path.join(__dirname, '../../migrations', migration), 'utf8'));
  }
  const actor = randomUUID(), other = randomUUID();
  const revision = async () => Number((await db.query('SELECT revision FROM home_control_revision')).rows[0].revision);
  const publish = (connection, who, operation, version, body) => connection.query(
    'SELECT publish_home_draft($1::uuid,$2,$3::bigint,$4::jsonb) AS revision', [who,operation,version,JSON.stringify(body)]);
  const initial = await revision();
  const body = { banners: [{ title:'New announcement', actionType:'url', isActive:true }], featuredItems:[], sections:[] };
  const first = await publish(db,other,'other-admin',initial,body);
  const published = Number(first.rows[0].revision);
  assert.ok(published > initial);
  await assert.rejects(publish(db,actor,'stale-draft',initial,{ ...body,banners:[] }), /HOME_REVISION_CONFLICT/);
  assert.equal((await db.query('SELECT title FROM home_banners')).rows[0].title,'New announcement');
  assert.equal((await publish(db,other,'other-admin',initial,body)).rows[0].revision,first.rows[0].revision);
  await assert.rejects(publish(db,other,'other-admin',initial,{ ...body,banners:[] }), /HOME_OPERATION_CONFLICT/);
  const snapshot = (await db.query('SELECT id,title,action_type AS "actionType",is_active AS "isActive" FROM home_banners')).rows;
  const next = { ...body, banners:snapshot };
  await db.query("UPDATE home_banners SET title='Legacy writer update'");
  assert.ok(await revision() > published);
  await assert.rejects(publish(db,actor,'legacy-stale',published,next), /HOME_REVISION_CONFLICT/);
  const current = await revision();
  await assert.rejects(publish(db,actor,'invalid',current,{ ...body,featuredItems:[{itemType:'category',itemId:actor}] }), /no longer exists/);
  assert.equal(await revision(),current,'failed publication rolls back revision and content');
  assert.equal((await db.query('SELECT title FROM home_banners')).rows[0].title,'Legacy writer update');
  await assert.rejects(db.query('SELECT publish_home_draft($1::uuid,$2,$3::jsonb)',[actor,'old-client',JSON.stringify(body)]),/HOME_REVISION_REQUIRED/);
  const race = await Promise.allSettled([
    publish(db,actor,'racing-a',current,{ ...next,banners:[{...snapshot[0],title:'A'}] }),
    publish(peer,other,'racing-b',current,{ ...next,banners:[{...snapshot[0],title:'B'}] }),
  ]);
  assert.equal(race.filter(result => result.status === 'fulfilled').length,1);
  assert.match(race.find(result => result.status === 'rejected').reason.message,/HOME_REVISION_CONFLICT/);
  const stable = await revision();
  const identical = await Promise.all([
    publish(db,actor,'same-operation',stable,next), publish(peer,actor,'same-operation',stable,next),
  ]);
  assert.equal(identical[0].rows[0].revision,identical[1].rows[0].revision);

  const intent = {categoryKey:'math',count:1};
  const plan = {intent,jobs:[{triggerType:'manual',status:'pending',categoryKey:'math',count:1,
    autoPublish:false,strictMode:true,allowedTypes:['mcq']}]};
  const reject = (connection,operation) => connection.query('SELECT reject_ai_generation_request($1::uuid,$2,$3::jsonb,$4) AS result',
    [actor,operation,JSON.stringify(intent),'Valid categoryKey is required']);
  const create = (connection,operation) => connection.query('SELECT create_ai_generation_plan($1::uuid,$2,$3::jsonb) AS result',
    [actor,operation,JSON.stringify(plan)]);
  assert.equal((await reject(db,'rejected')).rows[0].result.rejected,true);
  await assert.rejects(create(db,'rejected'),/AI_GENERATION_REJECTED/);
  assert.equal((await db.query('SELECT count(*)::int AS count FROM ai_generation_jobs')).rows[0].count,0);
  await create(db,'committed');
  assert.equal((await reject(db,'committed')).rows[0].result.rejected,false);
  assert.equal((await create(db,'committed')).rows[0].result.replayed,true);
  // Hold the rejection transaction open while an old generation retry arrives.
  await db.query('BEGIN'); await reject(db,'reject-wins');
  const delayed = assert.rejects(create(peer,'reject-wins'),/AI_GENERATION_REJECTED/);
  await db.query('COMMIT'); await delayed;
  await db.query('BEGIN'); await create(db,'create-wins');
  const delayedReject = reject(peer,'create-wins');
  await db.query('COMMIT');
  assert.equal((await delayedReject).rows[0].result.rejected,false);
  assert.equal((await db.query('SELECT count(*)::int AS count FROM ai_generation_jobs')).rows[0].count,2);
});
