const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { Client } = require('pg');
const connectionString = process.env.SAVED_CHALLENGE_SQL_TEST_DATABASE_URL;

test('upgrade removes saved admission mirrors without changing attempts or live owners', { skip: !connectionString, timeout: 15000 }, async () => {
  const url = new URL(connectionString);
  assert.ok(['localhost', '127.0.0.1'].includes(url.hostname));
  assert.match(url.pathname, /^\/(saved_challenges|runtime_ci|capacity_[a-z_]*test)$/);
  const schema = 'saved_admission_' + randomUUID().replaceAll('-', '');
  const db = new Client({ connectionString }); await db.connect();
  const user = randomUUID(), liveUser = randomUUID(), challenge = randomUUID();
  try {
    await db.query('CREATE SCHEMA ' + schema);
    await db.query('SET search_path TO ' + schema);
    await db.query(`CREATE TABLE storage(collection text,key text,user_id uuid,value jsonb,version text,PRIMARY KEY(collection,key,user_id));
      CREATE TABLE saved_challenge_attempts(challenge_id uuid,user_id uuid,status text,completion_deadline_at timestamptz)`);
    await db.query(fs.readFileSync(path.resolve(__dirname, '../../migrations/114_saved_challenge_admission_guard.sql'), 'utf8'));
    await db.query(`INSERT INTO storage VALUES('player_state','game_state',$1,$2,'legacy'),('player_state','game_state',$3,'{"phase":"matched","matchId":"live-runtime"}','live')`,
      [user, JSON.stringify({ phase: 'saved_challenge', matchId: 'saved_challenge:' + challenge }), liveUser]);
    await db.query(`INSERT INTO saved_challenge_attempts VALUES($1,$2,'in_progress',now()+interval '10 minutes')`, [challenge, user]);
    const before = (await db.query('SELECT * FROM saved_challenge_attempts')).rows;
    // The complete replacement function is exercised by saved-challenges.test.js.
    const upgrade = fs.readFileSync(path.resolve(__dirname, '../../migrations/117_saved_challenges_independent_play.sql'), 'utf8').split('CREATE OR REPLACE FUNCTION mutate_saved_challenge')[0];
    await db.query(upgrade);
    assert.deepEqual((await db.query('SELECT * FROM saved_challenge_attempts')).rows, before);
    assert.equal((await db.query('SELECT value FROM storage WHERE user_id=$1', [liveUser])).rows[0].value.matchId, 'live-runtime');
    assert.equal((await db.query('SELECT * FROM storage WHERE user_id=$1', [user])).rows.length, 0);
    await db.query(`INSERT INTO storage VALUES('player_state','game_state',$1,'{"phase":"searching"}','new')`, [user]);
    await db.query(`UPDATE storage SET value='{"phase":"matched","matchId":"new-live"}' WHERE user_id=$1`, [user]);
    await db.query('DELETE FROM storage WHERE user_id=$1', [user]);
    assert.deepEqual((await db.query('SELECT * FROM saved_challenge_attempts')).rows, before);
  } finally {
    await db.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
    await db.end();
  }
});
