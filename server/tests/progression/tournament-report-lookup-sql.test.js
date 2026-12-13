const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Client } = require('pg');
const { PROGRESSION_TOURNAMENT_REPORT_QUERY } = require('../../build/main/progression/recovery.js');

const oldQuery = `SELECT DISTINCT ON (tm.id) tm.id,s.match_id,
  s.user_id::text AS user_id,s.facts->>'opponentId' AS opponent_id,
  (s.facts->'tournamentReport')::text AS report FROM progression_sources s
  JOIN tournament_matches tm ON tm.id::text=s.facts->>'tournamentMatchId'
  JOIN tournaments t ON t.id=tm.tournament_id
  WHERE s.source_kind='match_completed' AND s.facts->'tournamentReport' IS NOT NULL
    AND jsonb_typeof(s.facts->'tournamentReport')='object'
    AND s.captured_at<=NOW()-INTERVAL '30 seconds'
    AND tm.status NOT IN ('completed','bye') AND t.status IN ('in_progress','paused')
    AND (s.facts#>>'{tournamentReport,ordinal}')::integer=tm.series_game_count+1
  ORDER BY tm.id,s.sequence LIMIT 5`;

test('indexed durable report lookup preserves source ordering and eligibility on PostgreSQL',
  { skip: process.env.CAPACITY_SQL_TESTS !== '1' }, async () => {
    const url = process.env.CAPACITY_TEST_DATABASE_URL;
    assert.ok(url, 'A marked disposable capacity database is required');
    const target = new URL(url);
    assert.ok(['127.0.0.1', 'localhost'].includes(target.hostname));
    assert.equal(target.port, '55439');
    const db = new Client({ connectionString: url, statement_timeout: 10000 });
    await db.connect();
    try {
      assert.equal((await db.query(`SELECT 1 FROM local_capacity_guard
        WHERE stack_id='beneficial-knowledge-capacity-2026-09-23'`)).rowCount, 1);
      await db.query('BEGIN');
      await db.query(`CREATE TEMP TABLE tournaments(id uuid PRIMARY KEY,status text);
        CREATE TEMP TABLE tournament_matches(id uuid PRIMARY KEY,tournament_id uuid,status text,series_game_count integer,nakama_match_id text);
        CREATE TEMP TABLE progression_sources(user_id uuid,sequence bigint,source_kind text,
          match_id text,facts jsonb,captured_at timestamptz);`);
      await db.query('SET LOCAL search_path TO pg_temp,public');
      await db.query(`CREATE INDEX ON progression_sources ((facts->>'tournamentMatchId'))
        WHERE source_kind='match_completed' AND facts->'tournamentReport' IS NOT NULL`);

      const active = randomUUID(), paused = randomUUID(), cancelled = randomUUID();
      const accepted = randomUUID(), pausedMatch = randomUUID(), completedMatch = randomUUID();
      const cancelledMatch = randomUUID(), wrongOrdinal = randomUUID();
      for (const [id, status] of [[active, 'in_progress'], [paused, 'paused'], [cancelled, 'cancelled']])
        await db.query('INSERT INTO tournaments VALUES($1,$2)', [id, status]);
      for (const [id, eventId, status, count] of [
        [accepted, active, 'in_progress', 1], [pausedMatch, paused, 'in_progress', 0],
        [completedMatch, active, 'completed', 0], [cancelledMatch, cancelled, 'ready', 0],
        [wrongOrdinal, active, 'ready', 2],
      ]) await db.query('INSERT INTO tournament_matches VALUES($1,$2,$3,$4,$5)', [id, eventId, status, count,
        id === accepted ? 'oldest-eligible' : id === pausedMatch ? 'paused-event' : 'unrelated']);

      async function source(matchId, sequence, ageSeconds, ordinal, runtime, kind = 'match_completed') {
        const facts = { tournamentMatchId: matchId, opponentId: randomUUID(), reason: 'completed',
          tournamentReport: { ordinal, winnerId: randomUUID(), runtimeId: runtime } };
        await db.query(`INSERT INTO progression_sources VALUES($1,$2,$3,$4,$5::jsonb,
          NOW()-($6::int*INTERVAL '1 second'))`,
        [randomUUID(), sequence, kind, runtime, JSON.stringify(facts), ageSeconds]);
      }
      await source(accepted, 0, 40, 3, 'wrong-ordinal');
      await source(accepted, 1, 29, 2, 'too-young');
      await source(accepted, 2, 31, 2, 'oldest-eligible');
      await source(accepted, 3, 40, 2, 'later-eligible');
      await source(accepted, 0, 40, 2, 'wrong-kind', 'tournament_completed');
      await source(pausedMatch, 1, 40, 1, 'paused-event');
      await source(completedMatch, 1, 40, 1, 'terminal-bracket');
      await source(cancelledMatch, 1, 40, 1, 'cancelled-event');
      await source(wrongOrdinal, 1, 40, 2, 'future-ordinal');

      const oldRows = (await db.query(oldQuery)).rows;
      const newRows = (await db.query(PROGRESSION_TOURNAMENT_REPORT_QUERY)).rows;
      assert.deepEqual(newRows, oldRows);
      assert.deepEqual(newRows.map(row => row.match_id).sort(), ['oldest-eligible', 'paused-event']);
      await db.query("UPDATE tournament_matches SET nakama_match_id='later-eligible' WHERE id=$1",[accepted]);
      assert.equal((await db.query(PROGRESSION_TOURNAMENT_REPORT_QUERY)).rows.find(row=>row.id===accepted).match_id,'later-eligible');
      await db.query("UPDATE progression_sources SET facts=jsonb_set(facts,'{reason}','\"terminated\"') WHERE match_id='later-eligible'");
      assert.deepEqual((await db.query(PROGRESSION_TOURNAMENT_REPORT_QUERY)).rows.map(row=>row.match_id),['paused-event']);
    } finally {
      await db.query('ROLLBACK').catch(() => {});
      await db.end();
    }
  });
