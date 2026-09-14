const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const api = import('../../scripts/beta-metrics.mjs');
const ids = Array.from({ length: 5 }, () => randomUUID());
const cohort = { label: 'Synthetic metrics regression', kind: 'rehearsal', userIds: ids.slice(0, 4) };
const now = Date.parse('2026-09-22T00:00:00Z');
const period = async asOf => (await api).reportPeriod('2026-09-13', asOf || '2026-09-21T00:00:00Z', now);

function snapshot() {
  return {
    coverage: { existing_accounts: 3, all_participant_snapshots: 8, legacy_snapshots_excluded: 1 },
    activity: [
      ...['2026-09-13', '2026-09-14', '2026-09-15', '2026-09-16'].map(day => ({ user_id: ids[0], day })),
      ...['2026-09-13', '2026-09-16', '2026-09-20'].map(day => ({ user_id: ids[1], day })),
    ],
    matches: [
      { match_id: 'two-perspectives', modes: ['ranked'], reasons: ['completed'], participant_snapshots: 2 },
      { match_id: 'bot-practice', modes: ['bot'], reasons: ['completed'], participant_snapshots: 1, includes_bot: true },
      { match_id: 'disconnected', modes: ['tournament'], reasons: ['forfeit'], participant_snapshots: 1 },
      { match_id: 'unknown', modes: ['ranked'], reasons: [null], participant_snapshots: 1 },
      { match_id: 'conflicting', modes: ['ranked'], reasons: ['completed', 'surrender'], participant_snapshots: 2 },
    ],
  };
}

test('explicit cohort validation rejects empty, duplicate, oversized and malformed rosters', async () => {
  const { parseCohort } = await api;
  assert.deepEqual(parseCohort(cohort), cohort);
  for (const userIds of [[], ['not-an-account'], [ids[0], ids[0].toUpperCase()], Array(501).fill(ids[0])]) {
    assert.throws(() => parseCohort({ ...cohort, userIds }));
  }
  assert.throws(() => parseCohort({ ...cohort, kind: 'production' }));
  assert.throws(() => parseCohort({ ...cohort, label: '' }));
});

test('period rejects impossible dates, non-UTC, future and unbounded intervals', async () => {
  const { reportPeriod } = await api;
  for (const [since, asOf] of [
    ['2026-02-30', '2026-03-02T00:00:00Z'], ['2026-09-13', '2026-09-13'],
    ['2026-09-13', '2026-09-13T02:00:00+05:00'], ['2026-09-13', '2026-09-23T00:00:00Z'],
    ['2026-01-01', '2026-09-20T00:00:00Z'], ['2026-09-13', '2026-09-13T00:00:00Z'],
  ]) assert.throws(() => reportPeriod(since, asOf, now));
  assert.equal((await period()).endExclusive, '2026-09-21T00:00:00.000Z');
});

test('archives count matches once, keep unknown outcomes and never imply a start denominator', async () => {
  const { buildBetaReport } = await api;
  const report = buildBetaReport(cohort, await period(), snapshot());
  assert.equal(report.outcomes.distinctArchivedMatches, 5);
  assert.equal(report.coverage.measuredParticipantSnapshots, 7);
  assert.deepEqual(report.outcomes.completedReasonShareOfArchives, { numerator: 2, denominator: 5, percent: 40 });
  assert.equal(report.coverage.unknownOrInconsistentReasonMatches, 2);
  assert.equal(report.outcomes.botOpponentMatches, 1);
  assert.equal(report.outcomes.byMode.find(row => row.mode === 'tournament').forfeitOrAllDisconnectedMatches, 1);
  assert.equal(report.unavailableFromArchives.allStartedMatchCompletionRate, null);
  assert.equal(report.unavailableFromArchives.reconnectSuccessRate, null);
  assert.equal(report.cohort.missingAccounts, 1);
  assert.equal(report.activity.rosterPlayersWithoutArchivedPlay, 2);
  const output = JSON.stringify(report);
  for (const id of [...ids, ...snapshot().matches.map(row => row.match_id)]) assert.ok(!output.includes(JSON.stringify(id)));
});

test('UTC returning play uses exact target days and excludes right-censored players', async () => {
  const { buildBetaReport } = await api;
  const full = buildBetaReport(cohort, await period(), snapshot());
  assert.deepEqual(full.returningPlay.day1, { numerator: 1, denominator: 2, percent: 50, notYetEligible: 0 });
  assert.deepEqual(full.returningPlay.day7, { numerator: 1, denominator: 2, percent: 50, notYetEligible: 0 });
  const partial = buildBetaReport(cohort, await period('2026-09-20T12:00:00Z'), snapshot());
  assert.deepEqual(partial.returningPlay.day7, { numerator: 0, denominator: 0, percent: null, notYetEligible: 2 });
  assert.equal(partial.activity.playersOnMultipleUtcDays, 2);
});

test('empty evidence keeps unknown rates null instead of reporting failure or success', async () => {
  const { buildBetaReport } = await api;
  const report = buildBetaReport(cohort, await period(), {
    coverage: { existing_accounts: 4, all_participant_snapshots: 0, legacy_snapshots_excluded: 0 }, activity: [], matches: [],
  });
  assert.equal(report.returningPlay.day1.percent, null);
  assert.equal(report.returningPlay.day7.percent, null);
  assert.equal(report.outcomes.completedReasonShareOfArchives.percent, null);
  assert.equal(report.activity.rosterPlayersWithoutArchivedPlay, 4);
});

test('CLI help documents explicit database/cohort selection without connecting', () => {
  const output = execFileSync(process.execPath, [require.resolve('../../scripts/beta-metrics.mjs'), '--help'], { encoding: 'utf8' });
  assert.match(output, /BETA_DATABASE_URL/);
  assert.match(output, /read-only transaction/);
});

test('real PostgreSQL report isolates cohort, excludes legacy, honors UTC boundaries and runs read-only',
  { skip: process.env.BETA_METRICS_SQL_TESTS !== '1' }, async () => {
    const { Client } = require('pg');
    const { readBetaSnapshot, buildBetaReport } = await api;
    const target = process.env.BETA_DATABASE_URL;
    const host = target ? new URL(target).hostname : process.env.PGHOST;
    assert.ok(['127.0.0.1', 'localhost', '[::1]', '::1'].includes(host), 'SQL fixture test requires an explicit loopback database');
    assert.ok(target || (process.env.PGDATABASE && process.env.PGUSER), 'SQL fixture test requires an explicit database/user');
    const client = new Client({ ...(target ? { connectionString: target } : {}), connectionTimeoutMillis: 10000 });
    const schema = 'beta_metrics_test_' + randomUUID().replaceAll('-', '');
    await client.connect();
    try {
      await client.query('CREATE SCHEMA ' + schema);
      await client.query('SET search_path TO ' + schema);
      await client.query("SET TIME ZONE 'Asia/Tashkent'");
      await client.query('CREATE TABLE users (id uuid PRIMARY KEY)');
      await client.query(`CREATE TABLE player_match_archive (user_id uuid REFERENCES users(id), match_id text,
        completed_at_ms bigint, mode text, summary jsonb, review jsonb, PRIMARY KEY(user_id, match_id))`);
      await client.query('INSERT INTO users SELECT UNNEST($1::uuid[])', [[...ids.slice(0, 3), ids[4]]]);
      const add = (user, match, when, mode, reason, review = {}, bot = false) => client.query(
        'INSERT INTO player_match_archive VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb)',
        [user, match, Date.parse(when), mode, JSON.stringify({ reason, isBotMatch: bot }), review === null ? null : JSON.stringify(review)]);
      await add(ids[0], 'two-perspectives', '2026-09-13T00:00:00Z', 'ranked', 'completed');
      await add(ids[1], 'two-perspectives', '2026-09-13T00:00:00Z', 'ranked', 'completed');
      await add(ids[0], 'bot-practice', '2026-09-14T23:59:59Z', 'bot', 'completed', {}, true);
      await add(ids[2], 'legacy-only', '2026-09-14T23:59:59Z', 'ranked', undefined, null);
      await add(ids[1], 'disconnected', '2026-09-20T10:00:00Z', 'tournament', 'forfeit');
      await add(ids[0], 'unknown', '2026-09-15T00:00:00Z', 'ranked', undefined);
      await add(ids[0], 'conflicting', '2026-09-16T00:00:00Z', 'ranked', 'completed');
      await add(ids[1], 'conflicting', '2026-09-16T00:00:00Z', 'ranked', 'surrender');
      await add(ids[4], 'outsider', '2026-09-14T00:00:00Z', 'ranked', 'completed');
      await add(ids[0], 'before-window', '2026-09-12T23:59:59Z', 'ranked', 'completed');
      await add(ids[0], 'end-boundary', '2026-09-21T00:00:00Z', 'ranked', 'completed');
      let checkedReadOnly = false;
      const connection = { async query(sql, values) {
        if (sql.startsWith('SELECT')) {
          const readOnly = await client.query('SHOW transaction_read_only');
          assert.equal(readOnly.rows[0].transaction_read_only, 'on');
          const isolation = await client.query('SHOW transaction_isolation');
          assert.equal(isolation.rows[0].transaction_isolation, 'repeatable read');
          checkedReadOnly = true;
        }
        return client.query(sql, values);
      } };
      const range = await period();
      const actual = buildBetaReport(cohort, range, await readBetaSnapshot(connection, cohort, range));
      assert.deepEqual(actual, buildBetaReport(cohort, range, snapshot()));
      assert.equal(checkedReadOnly, true);
      assert.equal((await client.query('SELECT COUNT(*)::int AS count FROM player_match_archive')).rows[0].count, 11);
    } finally {
      await client.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
      await client.end();
    }
  });
