const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { Pool } = require('pg');
const { generateTournamentBracket } = require('../../build/features/tournaments.js');

// Opt-in PostgreSQL integration. Every table/function lives in an owned schema;
// the application's tables and users are never written.
test('PostgreSQL atomic start: concurrent starts, rollback, retries and pooled connection health',
  { skip: process.env.TOURNAMENT_SQL_TESTS !== '1' }, async (t) => {
  let connection;
  if(process.env.TOURNAMENT_TEST_DATABASE_URL) connection={connectionString:process.env.TOURNAMENT_TEST_DATABASE_URL};
  else if(process.env.ADMIN_WORKSPACE_DATABASE_URL) connection={connectionString:process.env.ADMIN_WORKSPACE_DATABASE_URL};
  else {
    const [container] = JSON.parse(execFileSync('docker', ['inspect', 'beneficial-knowledge-wsl-postgres'], { encoding: 'utf8' }));
    const env=Object.fromEntries(container.Config.Env.map(v=>[v.slice(0,v.indexOf('=')),v.slice(v.indexOf('=')+1)]));
    connection={host:'127.0.0.1',port:5433,database:env.POSTGRES_DB,user:env.POSTGRES_USER,password:env.POSTGRES_PASSWORD};
  }
  const schema = 'tournament_atomic_qa_' + randomUUID().replaceAll('-', '');
  const pool=new Pool({...connection,max:4,application_name:schema,options:'-c search_path='+schema+',public'});
  try {
    await pool.query('CREATE SCHEMA ' + schema);
    await pool.query(`
      CREATE TABLE tournaments (id uuid PRIMARY KEY, status text, bracket_size int,
        current_round int DEFAULT 0, last_progression_at timestamptz, updated_at timestamptz DEFAULT now());
      CREATE TABLE tournament_participants (id uuid PRIMARY KEY, tournament_id uuid REFERENCES tournaments,
        seed_number int, status text NOT NULL DEFAULT 'registered');
      CREATE TABLE tournament_matches (id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        tournament_id uuid REFERENCES tournaments, round_number int, match_number int, bracket_type text,
        player1_participant_id uuid REFERENCES tournament_participants,
        player2_participant_id uuid REFERENCES tournament_participants,
        winner_participant_id uuid REFERENCES tournament_participants, status text,
        completed_at timestamptz, best_of int CHECK (best_of IN (1,3,5,7,9)),
        ready_player1 bool, ready_player2 bool, ready_at timestamptz,
        UNIQUE(tournament_id, bracket_type, round_number, match_number));
    `);
    await pool.query(readFileSync(require.resolve('../../migrations/049_atomic_tournament_start.sql'), 'utf8'));
    async function fixture(size = 32) {
      const id = randomUUID();
      const players = Array.from({ length: size }, (_, i) => ({ id: randomUUID(), seed_number: null, mmr_at_registration: 2000 - i }));
      await pool.query("INSERT INTO tournaments(id,status,bracket_size) VALUES($1,'registration',$2)", [id, size]);
      await pool.query('INSERT INTO tournament_participants(id,tournament_id) SELECT unnest($1::uuid[]),$2', [players.map(p => p.id), id]);
      let params;
      const nk = { sqlQuery(sql, values) {
        if (sql.includes('SELECT id, user_id, mmr_at_registration')) return players;
        if (sql.includes('initialize_tournament_bracket')) { params = values; return [{ initialized: true }]; }
        if (sql.includes('config_value FROM game_config')) return [];
        if (sql.includes('AS bot_policy FROM tournaments')) return [{bot_policy:{enabled:false}}];
        throw new Error('Unexpected query: ' + sql);
      }, sqlExec() { throw new Error('Bracket planning must not make incremental writes'); } };
      generateTournamentBracket(nk, { info() {}, warn() {}, error() {}, debug() {} }, id, size, 'double_elimination', 'random_opening_round',
        { default: 3, opening: 3, winners: [3], losers: [3], grand_final: 5 });
      assert.ok(params);
      return { id, params, size };
    }
    const start = f => pool.query('SELECT initialize_tournament_bracket($1::uuid,$2::jsonb,$3::jsonb) AS initialized', f.params.slice(0,3));
    const state = async f => (await pool.query(`SELECT status,
      (SELECT count(*)::int FROM tournament_matches WHERE tournament_id=$1) AS matches,
      (SELECT count(*)::int FROM tournament_participants WHERE tournament_id=$1 AND status='active') AS active
      FROM tournaments WHERE id=$1`, [f.id])).rows[0];

    await t.test('a failure after participant updates rolls everything back and permits a correct retry', async () => {
      const f = await fixture(); const valid = f.params[2];
      const invalid = JSON.parse(valid); invalid[0].best_of = 0; f.params[2] = JSON.stringify(invalid);
      await assert.rejects(start(f), /check constraint/);
      assert.deepEqual(await state(f), { status: 'registration', matches: 0, active: 0 });
      assert.equal((await pool.query('SELECT 1 AS healthy')).rows[0].healthy, 1);
      f.params[2] = valid; await start(f);
      assert.deepEqual(await state(f), { status: 'in_progress', matches: 62, active: 32 });
    });
    await t.test('two connections starting the same event commit only one bracket', async () => {
      const f = await fixture(); const results = await Promise.all([start(f), start(f)]);
      assert.deepEqual(results.map(r => r.rows[0].initialized).sort(), [false, true]);
      assert.deepEqual(await state(f), { status: 'in_progress', matches: 62, active: 32 });
    });
    await t.test('128 entrants create 254 rows and repeat starts preserve the bracket', async () => {
      const f = await fixture(128); await start(f);
      assert.deepEqual(await state(f), { status: 'in_progress', matches: 254, active: 128 });
      assert.equal((await start(f)).rows[0].initialized, false);
      assert.deepEqual(await state(f), { status: 'in_progress', matches: 254, active: 128 });
    });
    await t.test('a stale roster cannot partially activate participants', async () => {
      const f = await fixture(); const seeds = JSON.parse(f.params[1]); seeds[0].id = randomUUID();
      f.params[1] = JSON.stringify(seeds);
      await assert.rejects(start(f), /entrants changed/);
      assert.deepEqual(await state(f), { status: 'registration', matches: 0, active: 0 });
    });
    await t.test('paused events are protected', async () => {
      const f = await fixture(); await pool.query("UPDATE tournaments SET status='paused' WHERE id=$1", [f.id]);
      await assert.rejects(start(f), /cannot start from status paused/);
      assert.deepEqual(await state(f), { status: 'paused', matches: 0, active: 0 });
    });
    assert.equal((await pool.query("SELECT count(*)::int AS count FROM pg_stat_activity WHERE datname=current_database() AND state LIKE 'idle in transaction%' AND application_name=$1",[schema])).rows[0].count, 0);
  } finally {
    await pool.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
    await pool.end();
  }
});
