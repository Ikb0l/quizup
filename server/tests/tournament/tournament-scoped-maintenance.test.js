const test = require('node:test');
const assert = require('node:assert/strict');
const helpers = require('../../build/features/helpers');
const qualification = require('../../build/main/tournament-qualification');
const config = require('../../build/main/config');
const advancement = require('../../build/main/tournament-advance');
const logger = { info() {}, warn() {}, error() {}, debug() {} };

test('interactive status sync scopes every event scan and leaves unrelated recovery to the worker', t => {
  const scans = [], repaired = [], qualifications = [];
  t.mock.method(qualification, 'runTournamentQualificationJobs', (_, __, id) => qualifications.push(id));
  t.mock.method(advancement, 'runTournamentMaintenanceCycle', (_, __, id) => repaired.push(id));
  const nk = {
    sqlExec(sql, params) { scans.push({ sql, params }); },
    sqlQuery(sql, params) {
      scans.push({ sql, params });
      if (sql.includes('last_progression_at')) return params.length ? [{ id: params[0] }] : Array.from({ length: 25 }, (_, i) => ({ id: 'active-' + i }));
      return [];
    },
  };
  helpers.syncTournamentStatuses(nk, logger, 'selected-event');
  assert.deepEqual(qualifications, ['selected-event']);
  assert.deepEqual(repaired, ['selected-event']);
  const scoped = scans.filter(call => !call.sql.startsWith('UPDATE tournaments SET last_progression_at'));
  assert.equal(scoped.length, 4);
  for (const call of scoped) {
    assert.match(call.sql, /AND id = \$1::uuid/);
    assert.deepEqual(call.params, ['selected-event']);
  }
  assert.match(scoped[0].sql, /registration_start <= NOW\(\) AND registration_end > NOW\(\)/);
  assert.match(scoped[1].sql, /registration_end <= NOW\(\) AND tournament_start > NOW\(\)/);
  assert.match(scoped[2].sql, /tournament_start <= NOW\(\)/);
  assert.match(scoped[2].sql, /online,startMode.*manual/);

  scans.length = repaired.length = qualifications.length = 0;
  helpers.syncTournamentStatuses(nk, logger);
  assert.deepEqual(qualifications, [undefined]);
  assert.equal(repaired.length, 25, 'cron still repairs all selected active brackets');
  for (const call of scans.slice(0, 4)) {
    assert.doesNotMatch(call.sql, /AND id = \$1::uuid/);
    assert.deepEqual(call.params, []);
  }
});

test('selected-event qualification preserves cutoff, snapshot, finalization and notice delivery', t => {
  t.mock.method(config, 'getCompetitionAdmissionsEnabled', () => true);
  const calls = [];
  const nk = { sqlQuery(sql, params) {
    calls.push({ sql, params });
    if (sql.includes('SELECT t.id,EXISTS')) {
      assert.match(sql, /AND t.id = \$1::uuid/);
      assert.match(sql, /NOW\(\)>=\(t.qualification_rules->>'cutoffAt'\)/);
      assert.match(sql, /NOW\(\)>=\(t.qualification_rules->>'checkInDeadline'\)/);
      assert.deepEqual(params, ['selected-event']);
      return [{ id: 'selected-event', captured: false, finalize: true }];
    }
    return [];
  } };
  qualification.runTournamentQualificationJobs(nk, logger, 'selected-event');
  assert.deepEqual(calls.slice(1, 3).map(call => [call.sql, call.params]), [
    ['SELECT snapshot_tournament_qualification($1)', ['selected-event']],
    ['SELECT finalize_tournament_qualification($1)', ['selected-event']],
  ]);
  assert.equal(calls[3].sql, 'SELECT deliver_tournament_qualification_notifications(100)');
});

test('registration, withdrawal and admin start sync only their requested event', t => {
  const events = require('../../build/features/tournaments');
  const audit = require('../../build/main/admin-mutation-audit');
  const scopes = [];
  t.mock.method(helpers, 'syncTournamentStatuses', (_, __, id) => scopes.push(id));
  t.mock.method(helpers, 'requireSuperAdminForFeatures', () => {});
  t.mock.method(helpers, 'getAdminInfoForFeatures', () => ({ telegramId: 1 }));
  t.mock.method(audit, 'withAdminMutationAudit', nk => nk);
  const nk = {
    uuidv4: () => 'lease',
    sqlQuery(sql, params) {
      if (sql.includes('INSERT INTO runtime_locks')) return [{ owner: params[1] }];
      return [];
    },
    sqlExec() {},
  };
  for (const rpc of [events.rpcRegisterForTournament, events.rpcWithdrawFromTournament, events.rpcAdminStartTournament]) {
    assert.throws(() => rpc({ userId: 'viewer' }, logger, nk, '{}'), /tournamentId is required/);
    const before = scopes.length;
    assert.throws(() => rpc({ userId: 'viewer' }, logger, nk, JSON.stringify({ tournamentId: 'selected-event' })), /Tournament not found/);
    assert.equal(scopes.length, before + 1);
    assert.equal(scopes.at(-1), 'selected-event');
  }
  assert.equal(scopes.length, 3, 'invalid requests never run global maintenance');
});

test('PostgreSQL scoped maintenance preserves schedule boundaries and manual championship starts',
  { skip: process.env.TOURNAMENT_SQL_TESTS !== '1' || !process.env.TOURNAMENT_TEST_DATABASE_URL }, async t => {
  const { Client } = require('pg');
  const { randomUUID } = require('node:crypto');
  const url = new URL(process.env.TOURNAMENT_TEST_DATABASE_URL);
  assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname) && /test/i.test(url.pathname), 'Only a disposable local test database is allowed');
  const client = new Client({ connectionString: url.href });
  await client.connect();
  try {
    await client.query('BEGIN');
    await client.query(`
      CREATE TEMP TABLE tournaments (id uuid PRIMARY KEY, status text, bracket_size integer DEFAULT 8,
        format text DEFAULT 'single_elimination', registration_start timestamptz, registration_end timestamptz,
        tournament_start timestamptz, last_progression_at timestamptz, updated_at timestamptz,
        eligibility_mode text DEFAULT 'open', qualification_rules jsonb, qualification_version integer DEFAULT 1) ON COMMIT DROP;
      CREATE TEMP TABLE season_championships (tournament_id uuid, config jsonb) ON COMMIT DROP;
      CREATE TEMP TABLE tournament_qualification_snapshots (tournament_id uuid, version integer, finalized_at timestamptz) ON COMMIT DROP;
    `);
    const selected = randomUUID(), unrelated = randomUUID();
    await client.query(`INSERT INTO tournaments(id,status,registration_start,registration_end,tournament_start)
      SELECT unnest($1::uuid[]),'upcoming',NOW()-interval '1 hour',NOW()+interval '1 hour',NOW()+interval '2 hours'`, [[selected, unrelated]]);
    const capture = id => {
      const calls = [];
      const nk = { sqlQuery(sql, params = []) { calls.push({ sql, params }); return []; }, sqlExec(sql, params = []) { calls.push({ sql, params }); } };
      helpers.syncTournamentStatuses(nk, logger, id);
      return calls;
    };
    const scoped = capture(selected), global = capture();
    const query = (calls, fragment) => calls.find(call => call.sql.includes(fragment));
    const run = call => client.query(call.sql, call.params);
    const status = async id => (await client.query('SELECT status FROM tournaments WHERE id=$1', [id])).rows[0].status;

    await run(query(scoped, "SET status = 'registration'"));
    assert.equal(await status(selected), 'registration');
    assert.equal(await status(unrelated), 'upcoming');
    await client.query('UPDATE tournaments SET registration_end=NOW() WHERE id=$1', [selected]);
    await run(query(scoped, "SET status = 'upcoming'"));
    assert.equal(await status(selected), 'upcoming', 'registration closes exactly at the published boundary');
    await client.query('UPDATE tournaments SET tournament_start=NOW() WHERE id=$1', [selected]);
    assert.deepEqual((await run(query(scoped, 'SELECT id, bracket_size, format'))).rows.map(row => row.id), [selected]);
    await client.query(`INSERT INTO season_championships VALUES($1,'{"online":{"startMode":"manual"}}')`, [selected]);
    assert.equal((await run(query(scoped, 'SELECT id, bracket_size, format'))).rowCount, 0, 'the synchronizer never auto-starts a manual championship');

    await client.query(`UPDATE tournaments SET eligibility_mode='top_n', qualification_rules=jsonb_build_object(
      'cutoffAt', NOW(), 'checkInDeadline', NOW())`);
    assert.deepEqual((await run(query(scoped, 'SELECT t.id,EXISTS'))).rows, [{ id: selected, captured: false, finalize: true }]);
    assert.equal((await run(query(global, 'SELECT t.id,EXISTS'))).rowCount, 2, 'cron still sees unrelated qualifications');

    // Twenty older captured draws still accepting check-ins cannot consume
    // the worker's batch ahead of a newer actionable cutoff.
    await client.query(`WITH pending AS (
      INSERT INTO tournaments(id,status,eligibility_mode,qualification_rules)
        SELECT gen_random_uuid(),'registration','top_n',
          jsonb_build_object('cutoffAt',NOW()-interval '1 hour','checkInDeadline',NOW()+interval '1 hour')
        FROM generate_series(1,20) RETURNING id
    ) INSERT INTO tournament_qualification_snapshots(tournament_id,version) SELECT id,1 FROM pending`);
    assert.deepEqual(new Set((await run(query(global,'SELECT t.id,EXISTS'))).rows.map(row=>row.id)),new Set([selected,unrelated]));

    await client.query(`INSERT INTO tournaments(id,status) SELECT gen_random_uuid(),'in_progress' FROM generate_series(1,40)`);
    assert.equal((await run(query(scoped, 'SELECT id\n       FROM tournaments'))).rowCount, 0);
    assert.equal((await run(query(global, 'SELECT id\n       FROM tournaments'))).rowCount, 25, 'worker still repairs its bounded batch');
    t.diagnostic('Interactive request selected 0 unrelated recovery brackets; global worker selected its existing batch of 25.');
  } finally {
    await client.query('ROLLBACK');
    await client.end();
  }
});
