/* Known-defect demonstrations, not regression expectations.
 * PASS means the named defect was reproduced. No application data is modified.
 * Run after npm --prefix server run build:
 *   node --test docs/audits/2026-09-23-tournaments/repros.cjs
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const root = path.resolve(__dirname, '../../..');
const ts = require(path.join(root, 'client/node_modules/typescript'));
const zustand = require(path.join(root, 'client/node_modules/zustand'));
const tournaments = require(path.join(root, 'server/build/features/tournaments'));
const experience = require(path.join(root, 'server/build/features/tournament-experience'));
const advance = require(path.join(root, 'server/build/main/tournament-advance'));
const bots = require(path.join(root, 'server/build/main/tournament-bots'));
const logger = { info() {}, warn() {}, error() {}, debug() {} };
function loadClient(file, handler) {
  const exports = {};
  const compiled = ts.transpileModule(fs.readFileSync(path.join(root, file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(compiled, { exports, Error, Date, setTimeout, clearTimeout,
    console: { error() {} }, require(id) {
      if (id === 'zustand') return zustand;
      if (id.includes('nakama')) return { default: { getSession: () => ({ user_id: 'user' }), rpc: handler } };
      throw Error(id);
    },
  });
  return exports;
}
const event = extra => ({ id: 'event', name: 'Audit event', status: 'registration', minMmr: 0,
  maxMmr: 10000, isEligible: true, isRegistered: false, participantCount: 8, registeredCount: 8,
  bracketSize: 8, registrationStart: new Date(Date.now() - 60000).toISOString(),
  registrationEnd: new Date(Date.now() + 60000).toISOString(), ...extra });

test('T04: waitlisted RPC success is displayed as registered and increments a full event to 9/8', async () => {
  const { useTournamentStore: store } = loadClient('client/src/stores/tournamentStore.ts', id =>
    id === 'register_for_tournament' ? Promise.resolve({ success: true, waitlisted: true, position: 1 }) : new Promise(() => {}));
  store.setState({ tournaments: [event()], currentTournament: { tournament: event(), isRegistered: false, participants: [], matches: [] } });
  assert.equal(await store.getState().registerForTournament('event'), true);
  assert.equal(store.getState().currentTournament.isRegistered, true);
  assert.equal(store.getState().tournaments[0].participantCount, 9);
  const views = loadClient('client/src/components/tournament/viewModels.ts');
  assert.equal(views.canRegisterForTournament(event(), 1000), false);
});

test('T08: background refresh keeps an event removed from the entire server list', async () => {
  const { useTournamentStore: store } = loadClient('client/src/stores/tournamentStore.ts', () => Promise.resolve({ tournaments: [], hasMore: false }));
  store.setState({ tournaments: [event()], lastStatusFilter: null, tournamentNextOffset: 1 });
  await store.getState().fetchTournaments(undefined, { background: true });
  assert.equal(store.getState().tournaments.length, 1);
  assert.equal(store.getState().tournaments[0].status, 'registration');
});

test('T03: manually assigned seed 8 is put in seed 2 slot instead of facing seed 1', () => {
  let plan;
  tournaments.generateTournamentBracket({ sqlQuery(sql, params) {
    if (sql.includes('initialize_tournament_bracket')) { plan = JSON.parse(params[2]); return [{ initialized: true }]; }
    if (sql.includes('SELECT id, user_id, mmr_at_registration, seed_number')) return [
      { id: 'p1', user_id: 'u1', seed_number: 1, mmr_at_registration: 2000 },
      { id: 'p8', user_id: 'u8', seed_number: 8, mmr_at_registration: 1000 },
    ];
    return [];
  } }, logger, 'event', 8, 'single_elimination', 'manual', { winners: [1, 1, 1] });
  const opening = plan.filter(m => m.round_number === 1 && m.bracket_type === 'winners');
  assert.equal(opening[0].player1_participant_id, 'p1');
  assert.equal(opening[0].player2_participant_id, null);
  assert.equal(opening[2].player1_participant_id, 'p8');
  assert.equal(opening[2].status, 'bye');
});

function resultStatement(extra = {}, winnerId = null) {
  let statement;
  advance.autoReportTournamentResult({ sqlQuery(sql, params) {
    if (sql.includes('WITH event_state AS MATERIALIZED')) { statement = { text: sql, values: params }; return [{ id: 'match' }]; }
    return [{ id: 'match', tournament_id: 'event', player1_participant_id: 'human', player2_participant_id: 'bot',
      player1_id: 'human-user', player2_id: null, player1_is_bot: false, player2_is_bot: true,
      player1_seed: 1, player2_seed: 2, status: 'in_progress', tournament_status: 'paused',
      best_of: 1, format: 'single_elimination', bracket_type: 'winners', round_number: 1, total_rounds: 1, ...extra }];
  } }, logger, 'match', winnerId, 0, 0, true, true);
  return statement;
}
test('T02: admin bot winner payload with default 0-0 scores awards the human', () => {
  // ReportMatchModal sends winnerId:null for a selected bot; the RPC passes no winnerSlot.
  assert.equal(resultStatement().values[0], 'human');
});

test('T09: paused ready match still produces an actionable play_match card', () => {
  const output = JSON.parse(experience.rpcGetCurrentTournamentAction({ userId: 'u1' }, logger, {
    sqlExec() {}, sqlQuery(sql) {
      if (!sql.includes('SELECT t.id as tournament_id')) return [];
      return [{ tournament_id: 'event', tournament_name: 'Paused', tournament_status: 'paused',
        participant_id: 'p1', participant_status: 'active', match_id: 'match', match_status: 'ready',
        player1_participant_id: 'p1', player2_participant_id: 'p2', player2_is_bot: true, p2_name: 'Bot' }];
    },
  }, '{}'));
  assert.equal(output.action.tournamentStatus, 'paused');
  assert.equal(output.action.kind, 'play_match');
});

test('T10: ready cancellation and repeat ready are suppressed by notification dedupe', () => {
  const saved = new Set(), sends = [];
  const nk = { storageRead: () => [], notificationSend(...args) { sends.push(args); }, sqlQuery(sql, params) {
    if (!sql.includes('INSERT INTO notifications')) return [];
    const data = JSON.parse(params[4]);
    const key = [params[0], params[1], data.tournamentId, data.matchId].join(':');
    if (saved.has(key)) return [];
    saved.add(key); return [{ id: 'notification' }];
  } };
  for (const ready of [true, false, true]) experience.createTournamentNotification(nk, logger, 'user',
    'tournament_ready_check', 'Ready', 'Readiness changed', { tournamentId: 'event', matchId: 'match', opponentReady: ready });
  assert.equal(sends.length, 1);
  assert.equal(sends[0][2].opponentReady, true);
});

test('T11: replace-missing policy cannot replace a disqualified player in a full bracket', () => {
  const output = bots.reconcileTournamentMatchBots({ sqlExec() {}, sqlQuery(sql) {
    if (sql.includes('FROM tournament_matches tm')) return [{ tournament_id: 'event', status: 'ready', bracket_size: 8,
      player1_participant_id: 'p1', player2_participant_id: 'p2', player1_user_id: 'u1', player2_user_id: 'u2',
      player1_status: 'disqualified', player2_status: 'active', player1_seed: 1, player2_seed: 2 }];
    if (sql.includes('tournament_bot_profiles')) return [{ id: 'profile', bot_key: 'bot', display_name: 'Bot' }];
    if (sql.includes('COUNT(*) as total_count')) return [{ total_count: 8 }];
    return [];
  } }, logger, 'match', bots.DEFAULT_TOURNAMENT_BOT_POLICY);
  assert.equal(output.policy.replaceMissingBeforeMatch, true);
  assert.equal(output.replacedCount, 0);
  assert.equal(output.player1ParticipantId, 'p1');
});

test('T06: reward distribution grants a podium payout to a disqualified participant', () => {
  const grants = [];
  advance.distributeTournamentRewards({ sqlQuery(sql, params) {
    if (sql.includes('SELECT id, user_id, final_placement')) return [
      { id: 'p1', user_id: 'u1', final_placement: 1, status: 'winner' },
      { id: 'p2', user_id: 'dq-user', final_placement: 2, status: 'disqualified' },
    ];
    if (sql.includes('grant_tournament_sql_reward')) { grants.push(params); return [{ granted: true }]; }
    return [];
  } }, logger, 'event', { '2nd': { coins: 50 } });
  assert.equal(grants.length, 1);
  assert.equal(grants[0][1], 'dq-user');
  assert.equal(grants[0][2], '2nd');
});

test('T13: an otherwise eligible open event becomes unjoinable with a fast device clock', () => {
  const views = loadClient('client/src/components/tournament/viewModels.ts');
  const open = event({ registeredCount: 0, participantCount: 0 });
  assert.equal(views.canRegisterForTournament(open, 1000), true);
  const original = Date.now;
  try { Date.now = () => original() + 120000; assert.equal(views.canRegisterForTournament(open, 1000), false); }
  finally { Date.now = original; }
});

test('T07: personal tournament RPC ignores pagination and always issues LIMIT 20', () => {
  const queries = [];
  const nk = { sqlQuery(sql, params) { queries.push({ sql, params }); return []; } };
  for (const offset of [0, 20]) {
    const result = JSON.parse(tournaments.rpcGetMyTournaments({ userId: 'user' }, logger, nk, JSON.stringify({ limit: 50, offset })));
    assert.equal(result.hasMore, undefined);
  }
  assert.equal(queries.length, 2);
  assert.equal(queries[0].sql, queries[1].sql);
  assert.match(queries[0].sql, /LIMIT 20/);
  assert.deepEqual(queries[0].params, ['user']);
});

test('T14: API hides persisted coin and badge rewards which payout code still honors', () => {
  const output = JSON.parse(tournaments.rpcGetMyTournaments({ userId: 'user' }, logger, {
    sqlQuery(sql) {
      return sql.includes('JOIN tournament_participants tp ON') ? [{
        id: 'event', rewards: { '1st': { coins: 2000, badge: 'champion', mmr_bonus: 100 } }, bot_policy: {},
      }] : [];
    },
  }, '{}'));
  assert.deepEqual(output.tournaments[0].rewards, { '1st': { mmr_bonus: 100 } });
});

test('T16: active match spectator admission uses stale state after tournament settings change', () => {
  const { matchJoinAttempt } = require(path.join(root, 'server/build/main/match-handlers'));
  const queries = [];
  const output = matchJoinAttempt({}, logger, { sqlQuery(sql) {
    queries.push(sql);
    // Simulates the current event policy, which the ownership query does not select or test.
    return [{ id: 'match', allow_spectators: false }];
  } }, {}, 1, {
    phase: 'playing', isTournament: true, tournamentOwnsRuntime: true, tournamentMatchId: 'match', matchId: 'runtime',
    allowSpectators: true, expectedPlayers: ['u1', 'u2'], players: {}, spectators: {},
  }, { userId: 'viewer', sessionId: 'session' }, { role: 'spectator' });
  assert.equal(output.accept, true);
  assert.equal(queries.length, 1);
  assert.doesNotMatch(queries[0], /allow_spectators/);
});

test('T17: create RPC silently replaces an explicit maximum rating of zero with 10000', t => {
  const helpers = require(path.join(root, 'server/build/features/helpers'));
  const audit = require(path.join(root, 'server/build/main/admin-mutation-audit'));
  t.mock.method(helpers, 'requireAdminForFeatures', () => {});
  t.mock.method(helpers, 'getAdminInfoForFeatures', () => ({ telegramId: 1 }));
  t.mock.method(audit, 'withAdminMutationAudit', nk => nk);
  let params;
  tournaments.rpcAdminCreateTournament({ userId: 'admin' }, logger, { sqlExec() {}, sqlQuery(sql, values) {
    if (sql.includes('INSERT INTO tournaments')) params = values;
    return [];
  } }, JSON.stringify({ name: 'Zero rating', bracketSize: 8, minMmr: 0, maxMmr: 0, questionCount: 1,
    registrationStart: '2027-01-01T10:00:00Z', registrationEnd: '2027-01-01T11:00:00Z', tournamentStart: '2027-01-01T12:00:00Z' }));
  assert.ok(params);
  assert.equal(params[5], 0);
  assert.equal(params[6], 10000);
});
