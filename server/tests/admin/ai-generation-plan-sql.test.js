const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { Client } = require('pg');

test('AI generation plan commits every batch, replays and rejects conflicting intent',
  { skip: !process.env.AI_PLAN_TEST_DATABASE_URL }, async t => {
    const db = new Client({ connectionString: process.env.AI_PLAN_TEST_DATABASE_URL });
    await db.connect();
    const schema = 'ai_plan_' + randomUUID().replaceAll('-', '');
    t.after(async () => { await db.query('DROP SCHEMA ' + schema + ' CASCADE'); await db.end(); });
    await db.query('CREATE SCHEMA ' + schema);
    await db.query('SET search_path TO ' + schema + ',public');
    await db.query(`CREATE TABLE categories(category_key text PRIMARY KEY);
      INSERT INTO categories VALUES('grammar');
      CREATE TABLE ai_source_packs(id uuid PRIMARY KEY);
      CREATE TABLE ai_provider_profiles(id uuid PRIMARY KEY);
      CREATE TABLE ai_generation_jobs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),requested_by uuid NOT NULL,
        trigger_type text NOT NULL,status text NOT NULL,category_key text NOT NULL REFERENCES categories(category_key),
        source_pack_id uuid,profile_id uuid,question_target_count integer NOT NULL,
        auto_publish boolean NOT NULL,strict_mode boolean NOT NULL,allowed_question_types jsonb NOT NULL,
        schedule_interval_minutes integer,next_run_at timestamptz);`);
    await db.query(readFileSync(require.resolve('../../migrations/095_ai_generation_requests.sql'), 'utf8'));
    const actor = randomUUID();
    const job = (categoryKey, count = 3, scheduled = false) => ({ triggerType: scheduled ? 'scheduled' : 'manual',
      status: scheduled ? 'scheduled' : 'pending', categoryKey, sourcePackId: null, profileId: null,
      count, autoPublish: false, strictMode: true, allowedTypes: ['mcq'], intervalMinutes: scheduled ? 60 : null });
    const create = async (operation, plan) => (await db.query(
      'SELECT create_ai_generation_plan($1::uuid,$2,$3::jsonb) AS result', [actor, operation, JSON.stringify(plan)]
    )).rows[0].result;
    const bad = { intent: { categoryKey: 'grammar', count: 5 }, runNow: false, jobs: [job('grammar'), job('missing')] };
    await assert.rejects(create('batch', bad), /foreign key/);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM ai_generation_jobs')).rows[0].n, 0);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM ai_generation_requests')).rows[0].n, 0);
    const plan = { intent: { categoryKey: 'grammar', count: 5 }, runNow: false, jobs: [job('grammar'), job('grammar', 2)] };
    const first = await create('batch', plan);
    assert.equal(first.jobIds.length, 2);
    assert.equal(first.replayed, false);
    assert.deepEqual((await create('batch', plan)).jobIds, first.jobIds);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM ai_generation_jobs')).rows[0].n, 2);
    assert.deepEqual((await create('batch', { ...plan, jobs: [job('grammar', 5)] })).jobIds, first.jobIds);
    await assert.rejects(create('batch', { ...plan, intent: { categoryKey: 'grammar', count: 1 } }), /CONFLICT/);
    const schedulePlan = { intent: { categoryKey: 'grammar', scheduled: true, count: 4 }, runNow: false, jobs: [job('grammar', 4, true)] };
    const schedule = await create('schedule', schedulePlan);
    assert.deepEqual((await create('schedule', schedulePlan)).jobIds, schedule.jobIds);
    assert.equal((await db.query("SELECT count(*)::int AS n FROM ai_generation_jobs WHERE status='scheduled'")).rows[0].n, 1);
  });
