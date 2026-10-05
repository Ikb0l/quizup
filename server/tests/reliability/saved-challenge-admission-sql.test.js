const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { Client } = require('pg');
const connectionString = process.env.SAVED_CHALLENGE_SQL_TEST_DATABASE_URL;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

test('a delayed native storage CAS cannot steal an attempt committed while waiting for the row', { skip: !connectionString, timeout: 15000 }, async () => {
  const url = new URL(connectionString);
  assert.ok(['localhost', '127.0.0.1'].includes(url.hostname));
  assert.match(url.pathname, /^\/(saved_challenges|runtime_ci|capacity_[a-z_]*test)$/);
  const schema = 'saved_admission_' + randomUUID().replaceAll('-', '');
  const a = new Client({ connectionString }), b = new Client({ connectionString });
  await a.connect(); await b.connect();
  const user = randomUUID(), challenge = randomUUID(), owner = 'saved_challenge:' + challenge;
  try {
    await a.query('CREATE SCHEMA ' + schema);
    await a.query('SET search_path TO ' + schema); await b.query('SET search_path TO ' + schema);
    await a.query(`CREATE TABLE storage(collection text,key text,user_id uuid,value jsonb,version text,PRIMARY KEY(collection,key,user_id));
      CREATE TABLE saved_challenge_attempts(challenge_id uuid,user_id uuid,status text,completion_deadline_at timestamptz)`);
    await a.query(fs.readFileSync(path.resolve(__dirname, '../../migrations/114_saved_challenge_admission_guard.sql'), 'utf8'));
    await a.query(`INSERT INTO storage VALUES('player_state','game_state',$1,$2,'old-version')`, [user, JSON.stringify({ phase: 'saved_challenge', matchId: owner })]);
    await a.query('BEGIN');
    await a.query(`SELECT * FROM storage WHERE user_id=$1 FOR UPDATE`, [user]);
    await a.query(`INSERT INTO saved_challenge_attempts VALUES($1,$2,'in_progress',now()+interval '10 minutes')`, [challenge, user]);
    let settled = false;
    const update = b.query(`UPDATE storage SET value='{"phase":"matched","matchId":"live-runtime"}' WHERE user_id=$1 AND version='old-version'`, [user])
      .then(() => { settled = true; return null; }, error => { settled = true; return error; });
    await sleep(80); assert.equal(settled, false, 'native update must be waiting for the SQL admission transaction');
    await a.query('COMMIT');
    assert.match((await update)?.message || '', /Finish your saved challenge/);
    assert.equal((await a.query('SELECT value FROM storage WHERE user_id=$1', [user])).rows[0].value.matchId, owner);
    await assert.rejects(b.query('DELETE FROM storage WHERE user_id=$1', [user]), /Finish your saved challenge/);
    await a.query(`UPDATE storage SET version='renewed' WHERE user_id=$1`, [user]);
    await a.query(`UPDATE saved_challenge_attempts SET status='completed' WHERE user_id=$1`, [user]);
    await a.query('DELETE FROM storage WHERE user_id=$1', [user]);
    await a.query(`UPDATE saved_challenge_attempts SET status='in_progress' WHERE user_id=$1`, [user]);
    await assert.rejects(b.query(`INSERT INTO storage VALUES('player_state','game_state',$1,'{"phase":"searching"}','new')`, [user]), /Finish your saved challenge/);
    await a.query(`UPDATE saved_challenge_attempts SET completion_deadline_at=now()-interval '1 second' WHERE user_id=$1`, [user]);
    await b.query(`INSERT INTO storage VALUES('player_state','game_state',$1,'{"phase":"searching"}','new')`, [user]);
  } finally {
    await a.query('ROLLBACK');
    await a.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
    await a.end(); await b.end();
  }
});
