const test = require('node:test');
const assert = require('node:assert/strict');
const { withVerifiedAdmin } = require('../helpers/verified-admin');
const {
  rpcAdminGetTournamentProgressSnapshot: snapshotRpc,
  rpcAdminRecoverTournamentProgress: recoverRpc,
} = require('../../build/features/tournament-diagnostics.js');
const { READY_CHECK_TIMEOUT_MS, DISCONNECT_GRACE_MS } = require('../../build/features/tournament-experience.js');
const { MATCH_START_INITIALIZATION_GRACE_MS } = require('../../build/main/tournament-match-start.js');

const NOW = Date.parse('2026-09-06T10:00:00.000Z');
const isoAgo = (ms) => new Date(NOW - ms).toISOString();
const eventId = '11111111-1111-4111-8111-111111111111';
const otherId = '22222222-2222-4222-8222-222222222222';
const ordinaryAdmin = { userId: 'admin', env: {} };
const superAdmin = { userId: 'super-admin', env: { ADMIN_TELEGRAM_IDS: '7' } };
const request = (id = eventId) => JSON.stringify({ tournamentId: id });

function event(id = eventId, overrides = {}) {
  return { id, name: 'Tournament', status: 'in_progress', format: 'single_elimination',
    current_round: 1, total_rounds: 2, bracket_size: 4, last_progression_at: isoAgo(1000), rewards: {},
    ...overrides };
}

function match(id = 'm1', overrides = {}) {
  return { id, tournament_id: eventId, bracket_type: 'winners', round_number: 1, match_number: 1,
    status: 'ready', best_of: 3, series_game_count: 0, series_wins_player1: 0, series_wins_player2: 0,
    player1_participant_id: `${id}-p1`, player2_participant_id: `${id}-p2`,
    player1_name: 'First player', player2_name: 'Second player',
    player1_status: 'active', player2_status: 'active', player1_is_bot: false, player2_is_bot: false,
    ready_player1: false, ready_player2: false, ready_at: isoAgo(1000), started_at: null,
    last_activity_at: isoAgo(1000), nakama_match_id: null, winner_participant_id: null,
    ...overrides };
}

function pending(id, overrides = {}) {
  return match(id, { status: 'pending', player1_participant_id: null, player2_participant_id: null,
    ready_at: null, ...overrides });
}

// SQL and runtime boundaries only. Snapshot classification and recovery use the
// real RPC, permissions, maintenance, round advancement and completion functions.
class DiagnosticsNakama {
  constructor({ events = [event()], matches = [match()], locks = [], runtime = {}, adminLevel = 'admin' } = {}) {
    withVerifiedAdmin(this, 'admin', 7);
    withVerifiedAdmin(this, 'super-admin', 7);
    this.events = events;
    this.matches = matches;
    this.locks = locks;
    this.runtime = runtime;
    this.adminLevel = adminLevel;
    this.runtimeReads = [];
    this.queries = [];
    this.mutations = [];
    this.audits = [];
    this.maintenanceIds = [];
    this.participants = [];
    this.allowWrites = false;
    this.auditError = false;
    this.failRefreshedSnapshot = false;
    this.eventSnapshotReads = 0;
    this.errors = [];
    this.logger = { info() {}, debug() {}, warn() {}, error: (value) => this.errors.push(value) };
  }

  storageRead(reads) { return reads.map((read) => ({ ...read, value: { telegramId: 7 } })); }
  matchGet(id) {
    this.runtimeReads.push(id);
    if (this.runtime[id] instanceof Error) throw this.runtime[id];
    return this.runtime[id] || null;
  }
  recordMutation(kind, params) {
    this.mutations.push({ kind, params });
    if (!this.allowWrites) throw new Error('Diagnostic view attempted mutation: ' + kind);
  }
  storageWrite(value) { this.recordMutation('storageWrite', value); }
  matchCreate(...args) { this.recordMutation('matchCreate', args); throw new Error('No runtime creation expected'); }
  matchSignal(...args) { this.recordMutation('matchSignal', args); throw new Error('No runtime reset expected'); }
  notificationSend(...args) { this.recordMutation('notificationSend', args); }

  sqlQuery(sql, params = []) {
    if (sql.includes('SELECT cancel_empty_legacy_tournament')) return [{ cancelled: false }];
    if (sql.includes('SELECT publication_version,publication_state FROM tournament_operations')) return [];
    if (sql.includes('SELECT tournament_operations_publish_snapshot(')) return [];
    if (sql.includes("to_regclass('progression_control')")) return [{ present: false }];
    if (sql.includes("grant_status = 'legacy_unknown'")) return [];

    if (sql.includes('begin_tournament_finalization')) {
      const event = this.tournament || this.events.find(e => e.id === params[0]);
      if (!event || !['in_progress', 'paused', 'completed'].includes(event.status)) return [];
      if (this.statusTransitionCount !== undefined && event.status !== 'completed') this.statusTransitionCount++;
      event.status = 'completed';
      const winner = this.participants.find(p => p.id === params[1]);
      if (winner) { winner.status = 'winner'; event.winner_id = winner.user_id; }
      this.participants.filter(p => !['winner','eliminated','forfeited','disqualified'].includes(p.status))
        .forEach(p => { p.status = 'eliminated'; });
      this.participants.slice().sort((a,b) => Number(b.status === 'winner')-Number(a.status === 'winner') ||
        (b.elimination_round ?? -Infinity)-(a.elimination_round ?? -Infinity) || b.total_score-a.total_score || a.id.localeCompare(b.id))
        .forEach((p,i) => { p.final_placement=i+1; });
      return [{ winner_id: event.winner_id }];
    }
    const query = sql.replace(/\s+/g, ' ').trim();
    if (query.startsWith('SELECT id FROM user_bans')) return [];
    this.queries.push({ query, params });
    if (!query.startsWith('SELECT')) this.recordMutation(query, params);
    if (query.startsWith('SELECT admin_level FROM admin_users'))
      return this.adminLevel ? [{ admin_level: this.adminLevel }] : [];
    if (query.startsWith('SELECT config_value FROM game_config')) return [];
    if (query.startsWith('SELECT id, name, status, format')) {
      this.eventSnapshotReads += 1;
      if (this.failRefreshedSnapshot && this.eventSnapshotReads > 1) throw new Error('Snapshot unavailable');
      return this.events.filter((row) => row.id === params[0]).map((row) => ({ ...row }));
    }
    if (query.includes('tm.id, tm.bracket_type')) {
      assert.equal(params.length, 1);
      assert.match(query, /WHERE tm\.tournament_id = \$1 ORDER BY/);
      return this.matches.filter((row) => row.tournament_id === params[0]).map((row) => ({ ...row }));
    }
    if (query.startsWith('SELECT rl.lock_key')) {
      // Assert the SQL's isolation boundary rather than accepting a broad LIKE
      // filter that would accidentally include another event or match lease.
      assert.equal(params.length, 1);
      assert.match(query, /split_part\(rl\.lock_key, ':', 2\) = \$1::text/);
      assert.match(query, /split_part\(rl\.lock_key, ':', 1\) IN/);
      assert.match(query, /tm\.tournament_id = \$1::uuid AND rl\.lock_key = 'tournament_match_start:' \|\| tm\.id::text/);
      assert.doesNotMatch(query, /\bLIKE\b/);
      const prefixList = query.match(/split_part\(rl\.lock_key, ':', 1\) IN \(([^)]+)\)/)[1];
      const eventPrefixes = [...prefixList.matchAll(/'([^']+)'/g)].map((item) => item[1]);
      const matchKeys = this.matches.filter((row) => row.tournament_id === params[0]).map((row) => `tournament_match_start:${row.id}`);
      return this.locks.filter((row) => {
        const [prefix, id] = row.lock_key.split(':');
        return (id === params[0] && eventPrefixes.includes(prefix)) || matchKeys.includes(row.lock_key);
      }).map((row) => ({ ...row, active: new Date(row.expires_at).getTime() > NOW }));
    }
    if (query.startsWith('INSERT INTO runtime_locks')) {
      if (params[0].startsWith('tournament_maintenance:')) this.maintenanceIds.push(params[0].slice('tournament_maintenance:'.length));
      if (this.locks.some((row) => row.lock_key === params[0] && new Date(row.expires_at).getTime() > NOW)) return [];
      this.locks.push({ lock_key: params[0], expires_at: new Date(NOW + 120000).toISOString() });
      return [{ owner: params[1] }];
    }
    if (query.startsWith('UPDATE runtime_locks')) return [{ lock_key: params[0] }];
    if (query.startsWith('SELECT pg_sleep')) return [];
    if (query.startsWith('SELECT EXISTS ( SELECT 1 FROM tournament_participants WHERE tournament_id=$1 AND is_bot=true'))
      return [{ has_bots: this.participants.some((row) => row.tournament_id === params[0] && row.is_bot === true) }];
    if (query.startsWith('SELECT id, status, format, bracket_size') || query.startsWith('SELECT status, total_rounds, rewards') ||
        query.startsWith('SELECT status, winner_id')) return this.events.filter((row) => row.id === params[0]).map((row) => ({ ...row }));
    if (query.startsWith('SELECT bracket_type, status, COUNT(*)')) {
      const counts = new Map();
      this.matches.filter((row) => row.tournament_id === params[0]).forEach((row) => {
        const key = `${row.bracket_type}:${row.status}`;
        const count = counts.get(key) || { bracket_type: row.bracket_type, status: row.status, count: 0 };
        count.count += 1;
        counts.set(key, count);
      });
      return [...counts.values()];
    }
    if (query.startsWith('SELECT COUNT(*) as total')) {
      const rows = this.matches.filter((row) => row.tournament_id === params[0] && row.round_number === Number(params[1]) && row.bracket_type === params[2]);
      return [{ total: rows.length, pending: rows.filter((row) => !['completed', 'bye'].includes(row.status)).length }];
    }
    if (query.startsWith('SELECT tm.match_number, tm.winner_participant_id'))
      return this.matches.filter((row) => row.tournament_id === params[0] && row.round_number === params[1] && row.bracket_type === params[2])
        .sort((a, b) => a.match_number - b.match_number).map((row) => ({ match_number: row.match_number, winner_participant_id: row.winner_participant_id }));
    if (query.startsWith('SELECT id, status, player1_participant_id'))
      return this.matches.filter((row) => row.tournament_id === params[0] && row.round_number === params[1] && row.match_number === params[2] && row.bracket_type === params[3]);
    if (query.startsWith('SELECT 1 FROM tournament_matches'))
      return this.matches.filter((row) => row.tournament_id === params[0] && ['ready', 'in_progress'].includes(row.status)).map(() => ({ exists: 1 }));
    if (query.startsWith('SELECT winner_participant_id FROM tournament_matches'))
      return this.matches.filter((row) => row.tournament_id === params[0] && row.round_number === params[1] && row.winner_participant_id)
        .map((row) => ({ winner_participant_id: row.winner_participant_id }));
    if (query.startsWith('SELECT user_id FROM tournament_participants'))
      return this.participants.filter((row) => row.id === params[0]).map((row) => ({ user_id: row.user_id }));
    if (query.startsWith('UPDATE tournaments') && query.includes("status = 'completed'")) {
      const row = this.events.find((item) => item.id === params[1]);
      if (!row || !['in_progress', 'paused'].includes(row.status)) return [];
      row.status = 'completed'; row.winner_id = params[0];
      return [{ id: row.id }];
    }
    if (query.startsWith('SELECT id, user_id, status, elimination_round, total_score'))
      return this.participants.filter((row) => row.tournament_id === params[0]).slice()
        .sort((a, b) => Number(b.status === 'winner') - Number(a.status === 'winner'));
    if (query.startsWith('SELECT id, user_id, final_placement, is_bot, bot_influenced'))
      return this.participants.filter((row) => row.tournament_id === params[0] && row.final_placement != null);
    if (query.startsWith('SELECT bot_policy FROM tournaments')) return [{ bot_policy: { enabled: false } }];
    if (query.startsWith('SELECT tm.id as match_id') || query.startsWith('SELECT tp.user_id') || query.includes('p1.is_bot = true')) return [];
    throw new Error('Unhandled diagnostic query: ' + query);
  }

  sqlExec(sql, params = []) {
    // The in-memory engine models the mutation; transaction locks are covered
    // against PostgreSQL by the operations/concurrency integration tests.
    sql = sql.replace(/^WITH ops_event_lock AS MATERIALIZED \([\s\S]*?\)\s*(?=UPDATE tournament_matches)/, '')
      .replace(/tournament_matches\.tournament_id IN\(SELECT id FROM ops_event_lock\) AND /g, '');
    if (sql.includes("finalization_completed_at")) return { rowsAffected: 1 };
    const query = sql.replace(/\s+/g, ' ').trim();
    this.recordMutation(query, params);
    if (query.startsWith('INSERT INTO admin_audit_log')) {
      if (this.auditError) throw new Error('Audit unavailable');
      this.audits.push({ action: params[2], targetId: params[4], metadata: JSON.parse(params[7]) });
    } else if (query.startsWith('DELETE FROM runtime_locks')) {
      this.locks = this.locks.filter((row) => row.lock_key !== params[0]);
    } else if (query.startsWith('UPDATE tournaments') && query.includes('current_round')) {
      const row = this.events.find((item) => item.id === params[1]);
      row.current_round = Math.max(row.current_round, params[0]);
    } else if (query.startsWith('UPDATE tournament_matches SET player1_participant_id')) {
      const row = this.matches.find((item) => item.tournament_id === params[4] && item.round_number === params[5] && item.match_number === params[6] && item.bracket_type === params[7]);
      Object.assign(row, { player1_participant_id: params[0], player2_participant_id: params[1], status: params[2], winner_participant_id: params[3],
        ready_player1: false, ready_player2: false, ready_at: params[2] === 'ready' ? new Date(NOW).toISOString() : null });
    } else if (query.startsWith('UPDATE tournament_participants')) {
      if (query.includes("status = 'winner'")) Object.assign(this.participants.find((row) => row.id === params[0]), { status: 'winner', final_placement: 1 });
      else if (query.includes('final_placement = $1')) this.participants.find((row) => row.id === params[1]).final_placement = params[0];
      else if (query.includes("status = 'eliminated'")) this.participants.filter((row) => row.tournament_id === params[0] && row.status !== 'winner').forEach((row) => { row.status = 'eliminated'; });
      else throw new Error('Unexpected participant mutation: ' + query);
    } else {
      throw new Error('Unexpected diagnostic mutation: ' + query);
    }
    return { rowsAffected: 1 };
  }
}

function read(nk, ctx = ordinaryAdmin, id = eventId) {
  return JSON.parse(snapshotRpc(ctx, nk.logger, nk, request(id)));
}
function freeze(t) { t.mock.timers.enable({ apis: ['Date'], now: NOW }); }
function competitionState(nk) { return structuredClone({ events: nk.events, matches: nk.matches, participants: nk.participants }); }

// Read-only/auth boundary.
test('ordinary admin views actual readiness, timestamps and series without any writes', (t) => {
  freeze(t);
  const nk = new DiagnosticsNakama({ matches: [match('series', { best_of: '5', series_game_count: '4', series_wins_player1: '2', series_wins_player2: '2',
    ready_player1: 't', ready_player2: 'f', player1_name: 'Oʻtkir — long display name', player2_is_bot: 'f' })] });
  const before = competitionState(nk);

  const snapshot = read(nk);

  assert.equal(snapshot.checkedAt, new Date(NOW).toISOString());
  assert.equal(snapshot.lastProgressionAt, isoAgo(1000));
  assert.equal(snapshot.readinessTimeoutMs, READY_CHECK_TIMEOUT_MS);
  assert.deepEqual({ bestOf: snapshot.matches[0].bestOf, games: snapshot.matches[0].seriesGameCount,
    wins1: snapshot.matches[0].seriesWinsPlayer1, wins2: snapshot.matches[0].seriesWinsPlayer2 }, { bestOf: 5, games: 4, wins1: 2, wins2: 2 });
  assert.deepEqual(snapshot.matches[0].player1, { id: 'series-p1', displayName: 'Oʻtkir — long display name', isBot: false, ready: true, status: 'active' });
  assert.equal(snapshot.matches[0].player2.ready, false);
  assert.equal(snapshot.matches[0].readyAt, isoAgo(1000));
  assert.equal(snapshot.matches[0].startedAt, null);
  assert.equal(snapshot.matches[0].lastActivityAt, isoAgo(1000));
  assert.equal(snapshot.matches[0].condition, 'waiting_readiness');
  assert.deepEqual(competitionState(nk), before);
  assert.deepEqual(nk.mutations, []);
  assert.deepEqual(nk.runtimeReads, []);
});

for (const [label, ctx, adminLevel, expected] of [
  ['unauthenticated', {}, 'admin', /Authentication required/],
  ['non-admin', ordinaryAdmin, null, /Admin access required/],
]) {
  test(`diagnostic view rejects ${label} without tournament reads or writes`, () => {
    const nk = new DiagnosticsNakama({ adminLevel });
    assert.throws(() => read(nk, ctx), expected);
    assert.equal(nk.queries.some(({ query }) => query.includes('FROM tournaments')), false);
    assert.deepEqual(nk.mutations, []);
  });
}

for (const [label, value, expectedState, expectedCondition] of [
  ['live', { size: 2 }, 'live', 'live'],
  ['absent', null, 'missing', 'runtime_missing'],
  ['lookup fails', new Error('runtime service unavailable'), 'unknown', 'runtime_unknown'],
]) {
  test(`runtime ${label} is classified honestly without changing the game`, (t) => {
    freeze(t);
    const nk = new DiagnosticsNakama({ matches: [match('game', { status: 'in_progress', nakama_match_id: 'runtime', started_at: isoAgo(600000), last_activity_at: isoAgo(600000) })], runtime: { runtime: value } });
    const result = read(nk).matches[0];
    assert.equal(result.runtimeState, expectedState);
    assert.equal(result.condition, expectedCondition);
    assert.deepEqual(nk.runtimeReads, ['runtime']);
    assert.deepEqual(nk.mutations, []);
  });
}

test('internal starting placeholders stay private and are never looked up as runtimes', (t) => {
  freeze(t);
  const nk = new DiagnosticsNakama({ matches: [match('starting', { status: 'in_progress', nakama_match_id: '__starting__:private-token', started_at: isoAgo(1000) }),
    match('old-start', { status: 'in_progress', nakama_match_id: '__starting__:old-token', started_at: isoAgo(MATCH_START_INITIALIZATION_GRACE_MS + 1000) }),
    match('resolved', { status: 'completed', nakama_match_id: 'stale-runtime' }),
    match('queued', { status: 'ready', nakama_match_id: 'unclaimed-runtime' })] });
  const snapshot = read(nk);
  assert.equal(snapshot.matches[0].runtimeState, 'starting');
  assert.equal(snapshot.matches[0].runtimeId, null);
  assert.equal(snapshot.matches[0].severity, 'info');
  assert.equal(snapshot.matches[1].condition, 'start_delayed');
  assert.equal(JSON.stringify(snapshot).includes('__starting__:'), false);
  assert.deepEqual(nk.runtimeReads, []);
  assert.deepEqual(nk.mutations, []);
});

test('an empty live runtime warns only after disconnect grace, while old nonempty runtime remains live', (t) => {
  freeze(t);
  const nk = new DiagnosticsNakama({ matches: [
    match('recent', { status: 'in_progress', nakama_match_id: 'empty-recent', last_activity_at: isoAgo(1000) }),
    match('old', { status: 'in_progress', nakama_match_id: 'empty-old', last_activity_at: isoAgo(DISCONNECT_GRACE_MS + 1000) }),
    match('occupied', { status: 'in_progress', nakama_match_id: 'occupied', last_activity_at: isoAgo(600000) }),
  ], runtime: { 'empty-recent': { size: 0 }, 'empty-old': { size: 0 }, occupied: { size: 2 } } });
  assert.deepEqual(read(nk).matches.map((row) => row.condition), ['live', 'runtime_empty', 'live']);
});

test('future unassigned rounds waiting for current games are expected, including a partially populated round', (t) => {
  freeze(t);
  const nk = new DiagnosticsNakama({ matches: [match('current'), pending('future', { round_number: 2 }),
    pending('one-assigned', { round_number: 2, match_number: 2, player1_participant_id: 'earlier-winner' })] });
  const snapshot = read(nk);
  assert.deepEqual(snapshot.matches.slice(1).map((row) => ({ condition: row.condition, severity: row.severity })),
    [{ condition: 'awaiting_players', severity: 'info' }, { condition: 'awaiting_players', severity: 'info' }]);
  assert.equal(snapshot.matches[1].player1, null);
});

test('paused readiness is intentional waiting even when its old deadline has elapsed', (t) => {
  freeze(t);
  const nk = new DiagnosticsNakama({ events: [event(eventId, { status: 'paused' })],
    matches: [match('waiting', { ready_at: isoAgo(READY_CHECK_TIMEOUT_MS + 10000) }), pending('future', { round_number: 2 })] });
  const snapshot = read(nk);
  assert.deepEqual(snapshot.matches.map((row) => ({ condition: row.condition, severity: row.severity })),
    [{ condition: 'paused', severity: 'info' }, { condition: 'paused', severity: 'info' }]);
  assert.equal(snapshot.recovery.allowed, false);
  assert.match(snapshot.recovery.explanation, /Resume/);
});

test('cancelled readiness with both humans unready and no readiness clock is normal waiting', (t) => {
  freeze(t);
  const nk = new DiagnosticsNakama({ matches: [match('cancelled-ready', { ready_at: null, ready_player1: false, ready_player2: false })] });
  const row = read(nk).matches[0];
  assert.equal(row.severity, 'info');
  assert.notEqual(row.condition, 'readiness_clock_missing');
});

test('overdue readiness remains a warning without forcing a no-show or creating a runtime', (t) => {
  freeze(t);
  const nk = new DiagnosticsNakama({ matches: [match('late', { ready_player1: true, ready_at: isoAgo(READY_CHECK_TIMEOUT_MS + 1000) })] });
  const row = read(nk).matches[0];
  assert.equal(row.condition, 'readiness_overdue');
  assert.equal(row.severity, 'warning');
  assert.match(row.explanation, /does not force forfeits/);
  assert.deepEqual(nk.mutations, []);
});

function bracket128(format) {
  const rows = [];
  for (let round = 1; round <= 7; round += 1) {
    for (let index = 1; index <= 128 / (2 ** round); index += 1) {
      rows.push(round === 1 ? match(`w${round}-${index}`, { round_number: round, match_number: index })
        : pending(`w${round}-${index}`, { round_number: round, match_number: index }));
    }
  }
  if (format === 'double_elimination') {
    for (let round = 1; round <= 12; round += 1) {
      for (let index = 1; index <= 32 / (2 ** Math.floor((round - 1) / 2)); index += 1)
        rows.push(pending(`l${round}-${index}`, { bracket_type: 'losers', round_number: round, match_number: index }));
    }
    rows.push(pending('grand-final', { bracket_type: 'grand_final', round_number: 8 }));
  }
  return rows;
}
for (const [format, total, pendingCount, roundCount] of [['single_elimination', 127, 63, 7], ['double_elimination', 254, 190, 20]]) {
  test(`128-player ${format} snapshot includes every bracket row and correct round counts`, (t) => {
    freeze(t);
    const nk = new DiagnosticsNakama({ events: [event(eventId, { format, bracket_size: 128, total_rounds: 7 })], matches: bracket128(format) });
    const snapshot = read(nk);
    assert.equal(snapshot.matches.length, total);
    assert.deepEqual(snapshot.summary, { ready: 64, pending: pendingCount });
    assert.equal(snapshot.rounds.length, roundCount);
    assert.deepEqual(snapshot.rounds.filter((round) => round.bracketType === 'winners').map((round) => round.totalCount), [64, 32, 16, 8, 4, 2, 1]);
    assert.equal(snapshot.rounds.reduce((sum, round) => sum + round.totalCount, 0), total);
    assert.equal(snapshot.matches.filter((row) => row.severity === 'warning').length, 0);
    assert.deepEqual(nk.mutations, []);
  });
}

test('snapshot includes only exact event and owned match-start leases, with active and expired status', (t) => {
  freeze(t);
  const active = new Date(NOW + 60000).toISOString();
  const expired = isoAgo(1000);
  const ownedKeys = [`tournament_maintenance:${eventId}`, `tournament_round_advance:${eventId}:2:winners`, 'tournament_match_start:m1'];
  const nk = new DiagnosticsNakama({ events: [event(), event(otherId)], matches: [match(), match('other-match', { tournament_id: otherId })], locks: [
    { lock_key: ownedKeys[0], expires_at: active }, { lock_key: ownedKeys[1], expires_at: expired }, { lock_key: ownedKeys[2], expires_at: active },
    { lock_key: `tournament_maintenance:${otherId}`, expires_at: active },
    { lock_key: `tournament_maintenance:${eventId}-suffix`, expires_at: active },
    { lock_key: `other_operation:${eventId}`, expires_at: active },
    { lock_key: 'tournament_match_start:other-match', expires_at: active },
    { lock_key: 'tournament_match_start:m1-suffix', expires_at: active },
  ] });
  const snapshot = read(nk);
  assert.deepEqual(snapshot.locks.map((lock) => lock.key), ownedKeys);
  assert.deepEqual(snapshot.locks.map((lock) => lock.active), [true, false, true]);
  assert.equal(snapshot.recovery.allowed, false);
  assert.match(snapshot.recovery.explanation, /lease/);
  assert.deepEqual(nk.mutations, []);
});

function stalledRound() {
  return [match('semi1', { status: 'completed', winner_participant_id: 'winner1' }),
    match('semi2', { status: 'completed', match_number: 2, winner_participant_id: 'winner2' }),
    pending('final', { round_number: 2, last_activity_at: isoAgo(60000) })];
}
for (const [age, severity] of [[1000, 'info'], [60000, 'warning']]) {
  test(`unpopulated next round after resolved prerequisites has ${severity} severity at ${age}ms`, (t) => {
    freeze(t);
    const nk = new DiagnosticsNakama({ events: [event(eventId, { last_progression_at: isoAgo(age) })],
      matches: stalledRound().map((row) => ({ ...row, last_activity_at: isoAgo(age) })) });
    const row = read(nk).matches.find((item) => item.id === 'final');
    assert.equal(row.severity, severity);
    assert.match(row.explanation, /progression|advance|populate/i);
  });
}

test('completed final in an active event is diagnosed as pending completion', (t) => {
  freeze(t);
  const nk = new DiagnosticsNakama({ events: [event(eventId, { bracket_size: 2, total_rounds: 1, last_progression_at: isoAgo(60000) })],
    matches: [match('final', { status: 'completed', winner_participant_id: 'winner1', last_activity_at: isoAgo(60000) })] });
  const row = read(nk).matches[0];
  assert.equal(row.severity, 'warning');
  assert.match(row.explanation, /complet|progression/i);
});

// Recovery must stay within the explicitly selected competition and report only
// what the existing bounded maintenance pass actually did.
for (const [label, ctx, adminLevel, expected] of [
  ['unauthenticated', {}, 'admin', /Authentication required/],
  ['non-admin', ordinaryAdmin, null, /Admin access required/],
  ['ordinary admin', ordinaryAdmin, 'admin', /Super admin access required/],
]) {
  test(`recovery rejects ${label} with no writes or maintenance`, () => {
    const nk = new DiagnosticsNakama({ adminLevel });
    assert.throws(() => recoverRpc(ctx, nk.logger, nk, request()), expected);
    assert.deepEqual(nk.mutations, []);
    assert.deepEqual(nk.maintenanceIds, []);
  });
}
for (const status of ['upcoming', 'registration', 'paused', 'completed', 'cancelled']) {
  test(`recovery rejects ${status} before any audit or competition mutation`, () => {
    const nk = new DiagnosticsNakama({ events: [event(eventId, { status })] });
    assert.throws(() => recoverRpc(superAdmin, nk.logger, nk, request()), /Resume|in progress/);
    assert.deepEqual(nk.mutations, []);
  });
}

test('recovery advances only the selected event, audits each request, and repeats without duplicating or resetting its next match', (t) => {
  freeze(t);
  const nk = new DiagnosticsNakama({ events: [event(), event(otherId)], matches: [...stalledRound(), match('other-game', { tournament_id: otherId })] });
  nk.allowWrites = true;
  const otherBefore = structuredClone({ event: nk.events[1], match: nk.matches[3] });

  const first = JSON.parse(recoverRpc(superAdmin, nk.logger, nk, request()));
  const final = nk.matches.find((row) => row.id === 'final');
  assert.equal(final.status, 'ready');
  assert.deepEqual([final.player1_participant_id, final.player2_participant_id], ['winner1', 'winner2']);
  final.ready_player1 = true;
  final.series_game_count = 2;
  final.series_wins_player1 = 1;
  final.series_wins_player2 = 1;
  const afterFirst = competitionState(nk);
  const repeated = JSON.parse(recoverRpc(superAdmin, nk.logger, nk, request()));

  assert.deepEqual(competitionState(nk), afterFirst);
  assert.deepEqual({ event: nk.events[1], match: nk.matches[3] }, otherBefore);
  assert.equal(nk.matches.filter((row) => row.tournament_id === eventId).length, 3);
  assert.deepEqual(nk.maintenanceIds, [eventId, eventId]);
  assert.deepEqual(nk.audits.map((audit) => ({ action: audit.action, targetId: audit.targetId, maxCycles: audit.metadata.maxCycles })),
    [{ action: 'recover_tournament_progress', targetId: eventId, maxCycles: 16 }, { action: 'recover_tournament_progress', targetId: eventId, maxCycles: 16 }]);
  assert.match(first.message, /requested/i);
  assert.match(repeated.message, /unchanged|no eligible work|busy/i);
  assert.equal(repeated.snapshot.matches.find((row) => row.id === 'final').seriesGameCount, 2);
  assert.deepEqual(nk.errors, []);
});

test('busy recovery leaves competition unchanged and never claims it fixed the bracket', (t) => {
  freeze(t);
  const nk = new DiagnosticsNakama({ matches: stalledRound(), locks: [{ lock_key: `tournament_maintenance:${eventId}`, expires_at: new Date(NOW + 60000).toISOString() }] });
  nk.allowWrites = true;
  const before = competitionState(nk);
  const response = JSON.parse(recoverRpc(superAdmin, nk.logger, nk, request()));
  assert.deepEqual(competitionState(nk), before);
  assert.equal(response.snapshot.recovery.allowed, false);
  assert.match(response.message, /requested/i);
  assert.match(response.message, /busy/i);
  assert.doesNotMatch(response.message, /fixed|repaired successfully/i);
  assert.equal(nk.audits.length, 1);
});

test('audit failure prevents recovery before maintenance or competition changes', () => {
  const nk = new DiagnosticsNakama({ matches: stalledRound() });
  nk.allowWrites = true;
  nk.auditError = true;
  const before = competitionState(nk);
  assert.throws(() => recoverRpc(superAdmin, nk.logger, nk, request()), /Audit unavailable/);
  assert.deepEqual(competitionState(nk), before);
  assert.deepEqual(nk.maintenanceIds, []);
});

test('snapshot failure after recovery says the request already ran rather than inviting a blind retry', (t) => {
  freeze(t);
  const nk = new DiagnosticsNakama({ matches: stalledRound() });
  nk.allowWrites = true;
  nk.failRefreshedSnapshot = true;
  assert.throws(() => recoverRpc(superAdmin, nk.logger, nk, request()), /check was requested.*Refresh before taking another action/);
  assert.equal(nk.matches.find((row) => row.id === 'final').status, 'ready');
  assert.equal(nk.audits.length, 1);
  assert.deepEqual(nk.maintenanceIds, [eventId]);
});

test('a ready human without a readiness clock is reported as uncertain instead of overdue', (t) => {
  freeze(t);
  const nk = new DiagnosticsNakama({ matches: [match('missing-clock', { ready_player1: true, ready_at: null })] });
  const row = read(nk).matches[0];
  assert.equal(row.condition, 'readiness_clock_missing');
  assert.equal(row.severity, 'warning');
  assert.match(row.explanation, /cannot be determined/);
  assert.deepEqual(nk.mutations, []);
});

test('recovery finalizes a recorded final once and refuses another request after completion', (t) => {
  freeze(t);
  const nk = new DiagnosticsNakama({ events: [event(eventId, { bracket_size: 2, total_rounds: 1 })],
    matches: [match('final', { status: 'completed', series_game_count: 3, series_wins_player1: 2,
      series_wins_player2: 1, winner_participant_id: 'p1' })] });
  nk.participants = [
    { id: 'p1', tournament_id: eventId, user_id: 'u1', status: 'active', total_score: 28, final_placement: null },
    { id: 'p2', tournament_id: eventId, user_id: 'u2', status: 'eliminated', total_score: 26, final_placement: null },
  ];
  nk.allowWrites = true;

  const response = JSON.parse(recoverRpc(superAdmin, nk.logger, nk, request()));

  assert.equal(response.snapshot.tournament.status, 'completed');
  assert.equal(nk.events[0].winner_id, 'u1');
  assert.deepEqual(nk.participants.map((row) => ({ rank: row.final_placement, score: row.total_score })),
    [{ rank: 1, score: 28 }, { rank: 2, score: 26 }]);
  const completed = competitionState(nk);
  assert.throws(() => recoverRpc(superAdmin, nk.logger, nk, request()), /in progress/);
  assert.deepEqual(competitionState(nk), completed);
  assert.equal(nk.audits.length, 1);
  assert.deepEqual(nk.maintenanceIds, [eventId]);
  assert.deepEqual(nk.errors, []);
});

test('snapshot SQL normalizes every Nakama timestamp to a UTC ISO string before JavaScript parsing', (t) => {
  freeze(t);
  const nk = new DiagnosticsNakama();
  read(nk);
  const eventSql = nk.queries.find(({ query }) => query.startsWith('SELECT id, name, status, format')).query;
  const matchSql = nk.queries.find(({ query }) => query.includes('tm.id, tm.bracket_type')).query;
  const lockSql = nk.queries.find(({ query }) => query.startsWith('SELECT rl.lock_key')).query;
  const projection = (column, alias) => new RegExp(
    `to_char\\(${column.replace('.', '\\.')} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'\\) AS ${alias}`, 'i'
  );

  assert.match(eventSql, projection('last_progression_at', 'last_progression_at'));
  assert.match(matchSql, projection('tm.ready_at', 'ready_at'));
  assert.match(matchSql, projection('tm.started_at', 'started_at'));
  assert.match(matchSql, projection('tm.completed_at', 'completed_at'));
  assert.match(matchSql, projection('tm.last_activity_at', 'last_activity_at'));
  assert.match(lockSql, projection('rl.expires_at', 'expires_at'));
});

test('an unreadable persisted timestamp fails the snapshot instead of silently erasing its deadline', () => {
  const nk = new DiagnosticsNakama({ matches: [match('bad-clock', { ready_player1: true, ready_at: 'unreadable SQL timestamp' })] });
  assert.throws(() => read(nk), /stored tournament timestamp could not be read/);
  assert.deepEqual(nk.mutations, []);
});
