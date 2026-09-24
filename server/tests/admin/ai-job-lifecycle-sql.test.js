const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { Client } = require('pg');

test('leased AI claims and revisioned schedule controls recover safely on PostgreSQL',
  { skip: !process.env.AI_LIFECYCLE_TEST_DATABASE_URL }, async t => {
    const db = new Client({ connectionString: process.env.AI_LIFECYCLE_TEST_DATABASE_URL });
    await db.connect();
    const schema = 'ai_lifecycle_' + randomUUID().replaceAll('-', '');
    t.after(async () => { await db.query('DROP SCHEMA ' + schema + ' CASCADE'); await db.end(); });
    await db.query('CREATE SCHEMA ' + schema);
    await db.query('SET search_path TO ' + schema + ',public');
    await db.query(`CREATE TABLE ai_generation_jobs(
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),trigger_type text NOT NULL,status text NOT NULL,
      schedule_interval_minutes integer,next_run_at timestamptz,last_run_at timestamptz,
      started_at timestamptz,finished_at timestamptz,stats jsonb NOT NULL DEFAULT '{}',
      error_summary text NOT NULL DEFAULT '',created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT ai_generation_jobs_status_check CHECK(status IN ('scheduled','pending','running','completed','failed','cancelled')));
      CREATE TABLE admin_audit_log(admin_id uuid NOT NULL,admin_telegram_id bigint,action_type text NOT NULL,
        target_type text,target_id text,old_value jsonb,new_value jsonb,metadata jsonb);`);
    await db.query(readFileSync(require.resolve('../../migrations/096_ai_job_lifecycle.sql'), 'utf8'));
    const actor = randomUUID();
    const makeSchedule = async () => (await db.query("INSERT INTO ai_generation_jobs(trigger_type,status,schedule_interval_minutes,next_run_at) VALUES('scheduled','scheduled',60,now()-interval '1 minute') RETURNING id")).rows[0].id;
    const [first, second, third] = await Promise.all([makeSchedule(), makeSchedule(), makeSchedule()]);
    const token = randomUUID();
    const claim = async (id, value = randomUUID()) => (await db.query('SELECT claim_ai_generation_job($1,$2) AS claimed', [id,value])).rows[0].claimed;
    assert.equal(await claim(first, token), true);
    assert.equal(await claim(first), false);
    assert.equal((await db.query('SELECT renew_ai_generation_claim($1,$2) AS renewed', [first,token])).rows[0].renewed, true);
    const control = async (id, revision, action, operation = randomUUID(), ack = false) =>
      (await db.query('SELECT control_ai_schedule($1,$2,$3,$4,$5,$6,$7) AS result',
        [actor,42,id,revision,action,operation,ack])).rows[0].result;
    const paused = await control(second,0,'pause');
    assert.equal(paused.scheduleState,'paused');
    assert.equal(paused.revision,1);
    assert.equal(await claim(second), false);
    assert.equal((await db.query('SELECT schedule_state FROM ai_generation_jobs WHERE id=$1', [first])).rows[0].schedule_state,'active');
    const resumed = await control(second,1,'resume');
    assert.equal(resumed.scheduleState,'active');
    assert.equal(resumed.status,'scheduled');
    const cancelOperation = randomUUID();
    const cancelled = await control(first,0,'cancel',cancelOperation);
    assert.equal(cancelled.scheduleState,'cancelled');
    assert.equal(cancelled.status,'running');
    assert.deepEqual(await control(first,0,'cancel',cancelOperation),cancelled);
    await assert.rejects(control(first,0,'pause'), /AI_SCHEDULE_CONFLICT/);
    await db.query("UPDATE ai_generation_jobs SET lease_expires_at=now()-interval '1 minute' WHERE id=$1",[first]);
    assert.equal((await db.query('SELECT reconcile_ai_generation_jobs() AS n')).rows[0].n,1);
    const recovered = (await db.query('SELECT status,schedule_state,claim_token FROM ai_generation_jobs WHERE id=$1',[first])).rows[0];
    assert.deepEqual(recovered,{ status:'review_required',schedule_state:'cancelled',claim_token:null });
    assert.equal((await db.query('SELECT renew_ai_generation_claim($1,$2) AS renewed',[first,token])).rows[0].renewed,false);
    assert.equal(await claim(third),true);
    await db.query("UPDATE ai_generation_jobs SET lease_expires_at=now()-interval '1 minute' WHERE id=$1",[third]);
    assert.equal((await db.query('SELECT reconcile_ai_generation_jobs() AS n')).rows[0].n,1);
    await assert.rejects(control(third,1,'resume'), /explicit review acknowledgement/);
    const reviewed = await control(third,1,'resume',randomUUID(),true);
    assert.equal(reviewed.scheduleState,'active');
    assert.equal(reviewed.status,'scheduled');
    assert.equal((await db.query('SELECT count(*)::int AS n FROM admin_audit_log')).rows[0].n,4);
  });
