const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { Client } = require('pg');

test('UTC activity, match backfill and retention use real PostgreSQL',
  { skip: !process.env.ANALYTICS_TEST_DATABASE_URL }, async t => {
    const db = new Client({ connectionString: process.env.ANALYTICS_TEST_DATABASE_URL });
    await db.connect();
    const schema = 'analytics_test_' + randomUUID().replaceAll('-', '');
    t.after(async () => { await db.query('DROP SCHEMA ' + schema + ' CASCADE'); await db.end(); });
    await db.query('CREATE SCHEMA ' + schema);
    await db.query('SET search_path TO ' + schema + ',public');
    await db.query(`CREATE TABLE users(id uuid PRIMARY KEY,create_time timestamptz NOT NULL);
      CREATE TABLE match_history(id uuid PRIMARY KEY,player1_id uuid NOT NULL,player2_id uuid NOT NULL,
        winner_id uuid,completed_at timestamptz NOT NULL);
      CREATE TABLE user_activity_daily(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid NOT NULL,
        activity_date date NOT NULL,session_count integer DEFAULT 1,total_session_seconds integer DEFAULT 0,
        first_session_at timestamptz,last_session_at timestamptz,matches_played integer DEFAULT 0,
        matches_won integer DEFAULT 0,UNIQUE(user_id,activity_date));
      CREATE TABLE retention_cohorts(cohort_date date PRIMARY KEY,cohort_size integer DEFAULT 0,
        day_1_retained integer DEFAULT 0,day_3_retained integer DEFAULT 0,day_7_retained integer DEFAULT 0,
        day_14_retained integer DEFAULT 0,day_30_retained integer DEFAULT 0,day_60_retained integer DEFAULT 0,
        day_90_retained integer DEFAULT 0);`);
    const alice = randomUUID(), bob = randomUUID(), older = randomUUID();
    const today = new Date().toISOString().slice(0, 10);
    await db.query('INSERT INTO users VALUES ($1,$4),($2,$4),($3,$5)',
      [alice, bob, older, today + 'T01:00:00Z', '2020-01-01T01:00:00Z']);
    const oldMatch = randomUUID();
    await db.query('INSERT INTO match_history VALUES ($1,$2,$3,$2,$4)',
      [oldMatch, alice, older, today + 'T02:00:00Z']);
    await db.query(readFileSync(require.resolve('../../migrations/094_analytics_ingestion.sql'), 'utf8'));
    await db.query(readFileSync(require.resolve('../../migrations/101_match_activity_singleton_contention.sql'), 'utf8'));
    let rows = (await db.query('SELECT user_id,matches_played,matches_won,session_count FROM user_activity_daily')).rows;
    assert.equal(rows.length, 2);
    assert.deepEqual(rows.find(r => r.user_id === alice).matches_played, 1);
    assert.equal(rows.find(r => r.user_id === alice).session_count, 0);
    await db.query('SELECT record_user_activity_ping($1,$2)', [alice, today + 'T03:00:00Z']);
    await db.query('SELECT record_user_activity_ping($1,$2)', [alice, today + 'T03:00:30Z']);
    await db.query('SELECT record_user_activity_ping($1,$2)', [alice, today + 'T03:00:30Z']);
    await db.query('SELECT record_user_activity_ping($1,$2)', [alice, today + 'T03:31:00Z']);
    rows = (await db.query('SELECT session_count,total_session_seconds,matches_played FROM user_activity_daily WHERE user_id=$1', [alice])).rows;
    assert.deepEqual(rows.map(r => [r.session_count, r.total_session_seconds, r.matches_played]), [[2,30,1]]);
    const newMatch = randomUUID();
    await db.query('INSERT INTO match_history VALUES ($1,$2,$3,$3,$4)',
      [newMatch, alice, bob, today + 'T04:00:00Z']);
    rows = (await db.query('SELECT user_id,matches_played,matches_won FROM user_activity_daily WHERE user_id IN ($1,$2) ORDER BY user_id', [alice,bob])).rows;
    assert.equal(rows.find(r => r.user_id === alice).matches_played, 2);
    assert.equal(rows.find(r => r.user_id === bob).matches_won, 1);

    // Two unrelated completions can commit independently while one transaction
    // remains open; a per-match update of the singleton pipeline row blocks this.
    const pair = Array.from({ length: 4 }, () => randomUUID());
    for (const id of pair) await db.query('INSERT INTO users VALUES ($1,$2)', [id, today + 'T01:00:00Z']);
    const peer = new Client({ connectionString: process.env.ANALYTICS_TEST_DATABASE_URL });
    await peer.connect();
    try {
      await peer.query('SET search_path TO ' + schema + ',public');
      await peer.query('SET statement_timeout = 3000');
      await db.query('BEGIN');
      try {
        await db.query('INSERT INTO match_history VALUES ($1,$2,$3,$2,$4)',
          [randomUUID(), pair[0], pair[1], today + 'T05:00:00Z']);
        await peer.query('INSERT INTO match_history VALUES ($1,$2,$3,$3,$4)',
          [randomUUID(), pair[2], pair[3], today + 'T06:00:00Z']);
        await db.query('COMMIT');
      } catch (error) {
        await db.query('ROLLBACK');
        throw error;
      }
    } finally {
      await peer.end();
    }
    rows = (await db.query('SELECT user_id,matches_played,matches_won FROM user_activity_daily WHERE user_id=ANY($1::uuid[])', [pair])).rows;
    assert.equal(rows.length, 4);
    assert.ok(rows.every(row => row.matches_played === 1));
    assert.equal(rows.find(row => row.user_id === pair[0]).matches_won, 1);
    assert.equal(rows.find(row => row.user_id === pair[3]).matches_won, 1);

    await db.query('SELECT refresh_retention_cohorts()');
    rows = (await db.query('SELECT cohort_size,day_1_retained FROM retention_cohorts WHERE cohort_date=$1', [today])).rows;
    assert.deepEqual(rows.map(r => [r.cohort_size,r.day_1_retained]), [[6,0]]);
    const state = (await db.query(`SELECT last_activity_at,last_retention_at,
      GREATEST(last_match_at,(SELECT completed_at FROM match_history ORDER BY completed_at DESC LIMIT 1)) AS last_match_at
      FROM analytics_pipeline_state`)).rows[0];
    assert.ok(state.last_activity_at && state.last_match_at && state.last_retention_at);
    assert.equal(state.last_match_at.toISOString(), today + 'T06:00:00.000Z');
  });
