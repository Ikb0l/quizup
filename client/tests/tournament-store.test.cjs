const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const ts = require('typescript');
const zustand = require('zustand');
const source = fs.readFileSync(path.join(__dirname, '../src/stores/tournamentStore.ts'), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((a, b) => {
    resolve = a;
    reject = b;
  });
  return { promise, resolve, reject };
};
const flush = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve();
};
function fixture(handler) {
  const calls = [];
  const nakama = {
    rpc: (...args) => {
      calls.push(args);
      return handler(...args);
    },
  };
  const exports = {};
  vm.runInNewContext(compiled, {
    exports,
    Error,
    require(id) {
      if (id === 'zustand') return zustand;
      if (id.includes('nakama')) return { default: nakama };
      throw new Error(id);
    },
    console: { error() {} },
    setTimeout,
    clearTimeout,
  });
  return { store: exports.useTournamentStore, calls, nakama };
}
const tournament = (id, extra = {}) => ({
  id,
  name: id,
  participantCount: 2,
  registeredCount: 2,
  isRegistered: false,
  ...extra,
});
const detail = (id, extra = {}) => ({
  tournament: tournament(id),
  participants: [],
  matches: [],
  isRegistered: false,
  userParticipant: null,
  ...extra,
});

test('latest list filter wins when responses arrive out of order', async () => {
  const old = deferred(),
    fresh = deferred();
  const { store } = fixture((_, p) => (p.status === 'upcoming' ? old.promise : fresh.promise));
  const a = store.getState().fetchTournaments('upcoming');
  const b = store.getState().fetchTournaments('registration');
  fresh.resolve({ tournaments: [tournament('new')] });
  await b;
  old.resolve({ tournaments: [tournament('old')] });
  await a;
  assert.equal(store.getState().tournaments[0].id, 'new');
  assert.equal(store.getState().lastStatusFilter, 'registration');
});
test('old detail/background completion cannot replace another tournament', async () => {
  const old = deferred(),
    fresh = deferred();
  const { store, calls } = fixture((_, p) => (p.tournamentId === 'old' ? old.promise : fresh.promise));
  const a = store.getState().fetchTournamentDetails('old');
  const b = store.getState().fetchTournamentDetails('new');
  fresh.resolve(detail('new'));
  await b;
  old.resolve(detail('old'));
  await a;
  await store.getState().fetchTournamentDetails('old', true);
  assert.equal(store.getState().currentTournament.tournament.id, 'new');
  assert.equal(calls.length, 2);
});
test('membership failure preserves newly navigated detail and fresh list', async () => {
  const pending = deferred();
  const { store } = fixture(() => pending.promise);
  store.setState({ tournaments: [tournament('old')], currentTournament: detail('old') });
  const task = store.getState().registerForTournament('old');
  store.setState({ tournaments: [tournament('new')], currentTournament: detail('new') });
  pending.reject(new Error('full'));
  assert.equal(await task, false);
  assert.equal(store.getState().currentTournament.tournament.id, 'new');
  assert.equal(store.getState().tournaments[0].id, 'new');
});
test('duplicate membership requests are blocked synchronously', async () => {
  const pending = deferred();
  const { store, calls } = fixture(() => pending.promise);
  const a = store.getState().registerForTournament('one');
  assert.equal(await store.getState().registerForTournament('one'), false);
  assert.equal(await store.getState().withdrawFromTournament('one'), false);
  assert.equal(calls.length, 1);
  pending.reject(new Error('capacity'));
  await a;
});
test('background action failure retains the last known action', async () => {
  const { store } = fixture(async () => {
    throw new Error('network');
  });
  store.setState({ currentTournamentAction: { kind: 'ready_up', matchId: 'match' } });
  await store.getState().fetchCurrentTournamentAction({ background: true });
  assert.equal(store.getState().currentTournamentAction.kind, 'ready_up');
});
test('ready confirmation merges an opponent notification received during RPC', async () => {
  const pending = deferred();
  const { store } = fixture(() => pending.promise);
  store.getState().initiateReadyCheck('event', 'match', 'Rival');
  const task = store.getState().confirmReady();
  await flush();
  store.getState().handleOpponentReady('runtime', 'match');
  pending.resolve({ bothReady: false });
  assert.equal(await task, true);
  assert.equal(store.getState().readyCheck.opponentReady, true);
  assert.equal(store.getState().readyCheck.nakamaMatchId, 'runtime');
});
test('pending ready then cancel is serialized and cannot resurrect the dialog', async () => {
  const ready = deferred(),
    cancel = deferred();
  const { store, calls } = fixture((id, p) =>
    id === 'tournament_ready_check'
      ? p.ready
        ? ready.promise
        : cancel.promise
      : Promise.resolve({ action: null })
  );
  store.getState().initiateReadyCheck('event', 'match', 'Rival');
  const a = store.getState().confirmReady();
  await flush();
  const b = store.getState().cancelReadyCheck();
  await flush();
  assert.equal(calls.length, 1);
  assert.equal(store.getState().isReadyCancelling, true);
  ready.resolve({ bothReady: false });
  await a;
  await flush();
  assert.equal(calls[1][1].ready, false);
  cancel.resolve({ cancelled: true });
  assert.equal(await b, true);
  assert.equal(store.getState().readyCheck, null);
  store.getState().initiateReadyCheck('event', 'match', 'Rival', 'notification');
  store.getState().handleOpponentReady('late-runtime', 'match');
  assert.equal(store.getState().readyCheck, null);
  store.getState().initiateReadyCheck('event', 'match', 'Rival');
  assert.ok(store.getState().readyCheck);
});
test('duplicate confirm is blocked, and failed cancel keeps a retryable dialog', async () => {
  const pending = deferred();
  let attempts = 0;
  const { store, calls } = fixture((_, p) =>
    p.ready
      ? pending.promise
      : ++attempts === 1
        ? Promise.reject(new Error('offline'))
        : Promise.resolve({ cancelled: true })
  );
  store.getState().initiateReadyCheck('event', 'match', 'Rival');
  const task = store.getState().confirmReady();
  await flush();
  assert.equal(await store.getState().confirmReady(), false);
  assert.equal(calls.length, 1);
  pending.resolve({});
  await task;
  assert.equal(await store.getState().cancelReadyCheck(), false);
  assert.equal(store.getState().readyCheck.userReady, true);
  assert.equal(store.getState().isReadyCancelling, false);
  assert.equal(store.getState().actionError, 'offline');
  assert.equal(await store.getState().cancelReadyCheck(), true);
});
test('old ready result and wrong-match notifications cannot alter a new dialog', async () => {
  const pending = deferred();
  const { store } = fixture(() => pending.promise);
  store.getState().initiateReadyCheck('event', 'old', 'Rival');
  const task = store.getState().confirmReady();
  await flush();
  store.getState().initiateReadyCheck('event', 'new', 'Other');
  store.getState().handleOpponentReady('old-runtime', 'old');
  pending.resolve({ bothReady: true, nakamaMatchId: 'old-runtime' });
  await task;
  assert.equal(store.getState().readyCheck.matchId, 'new');
  assert.equal(store.getState().readyCheck.userReady, false);
  assert.equal(store.getState().readyCheck.nakamaMatchId, null);
});
test('start race recovery preserves the actual runtime id for the single join path', async () => {
  const { store } = fixture(async (id) => {
    if (id === 'tournament_ready_check') throw new Error('Match is currently being initialized');
    return { hasActiveMatch: true, matchId: 'match', nakamaMatchId: 'recovered' };
  });
  store.getState().initiateReadyCheck('event', 'match', 'Rival');
  assert.equal(await store.getState().confirmReady(), true);
  assert.equal(store.getState().readyCheck.nakamaMatchId, 'recovered');
  assert.equal(store.getState().readyCheck.opponentReady, true);
});
test('current server readiness is restored when opening a ready action', async () => {
  const { store } = fixture(async () => ({}));
  store.setState({
    currentTournamentAction: {
      kind: 'waiting_for_opponent',
      tournamentId: 'event',
      matchId: 'match',
      userReady: true,
      opponentReady: false,
    },
  });
  store.getState().initiateReadyCheck('event', 'match', 'Rival');
  assert.equal(store.getState().readyCheck.userReady, true);
  const session = store.getState().readyCheck.sessionId;
  store.getState().initiateReadyCheck('event', 'match', 'Rival');
  assert.equal(store.getState().readyCheck.sessionId, session);
});
test('readiness polling recovers runtime, paused and finished states without local timeout', async () => {
  let action = {
    kind: 'rejoin_match',
    matchId: 'match',
    tournamentId: 'event',
    nakamaMatchId: 'live',
    userReady: true,
    opponentReady: true,
  };
  const { store } = fixture(async () => ({ action }));
  store.getState().initiateReadyCheck('event', 'match', 'Rival');
  await store.getState().refreshReadyCheck();
  assert.equal(store.getState().readyCheck.nakamaMatchId, 'live');
  action = { ...action, kind: 'ready_up', nakamaMatchId: null, tournamentStatus: 'paused' };
  await store.getState().refreshReadyCheck();
  assert.equal(store.getState().readyCheck.availability, 'paused');
  action = { ...action, kind: 'view_results' };
  await store.getState().refreshReadyCheck();
  assert.equal(store.getState().readyCheck.availability, 'finished');
  assert.equal(store.getState().readyCheck.timeoutMs, undefined);
});
test('stale readiness poll cannot overwrite newer notification or cancellation', async () => {
  const pending = deferred();
  const { store } = fixture(() => pending.promise);
  store.getState().initiateReadyCheck('event', 'match', 'Rival');
  const task = store.getState().refreshReadyCheck();
  store.getState().handleOpponentReady('runtime', 'match');
  pending.resolve({
    action: { kind: 'ready_up', matchId: 'match', tournamentId: 'event', opponentReady: false },
  });
  await task;
  assert.equal(store.getState().readyCheck.nakamaMatchId, 'runtime');
});
test('reset invalidates in-flight reads and ready confirmations', async () => {
  const pending = deferred();
  const { store } = fixture(() => pending.promise);
  const list = store.getState().fetchTournaments();
  store.getState().initiateReadyCheck('event', 'match', 'Rival');
  const ready = store.getState().confirmReady();
  await flush();
  store.getState().reset();
  pending.resolve({ tournaments: [tournament('old')], bothReady: true });
  await Promise.all([list, ready]);
  assert.equal(store.getState().tournaments.length, 0);
  assert.equal(store.getState().readyCheck, null);
  assert.equal(store.getState().isReadyConfirming, false);
});
