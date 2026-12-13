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
  let owner = 'A';
  const nakama = {
    getSession: () => ({ user_id: owner }),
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
  return { store: exports.useTournamentStore, calls, nakama, setOwner: next => { owner = next; } };
}
const tournament = (id, extra = {}) => ({
  id,
  name: id,
  participantCount: 2,
  registeredCount: 2,
  bracketSize: 8,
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

test('a failed tournament load preserves the cause for translation and clears it after retry', async () => {
  let offline = true;
  const { store } = fixture(async () => {
    if (offline) throw new Error('Failed to fetch');
    return detail('A');
  });
  await store.getState().fetchTournaments();
  assert.equal(store.getState().error, 'Failed to fetch');
  await store.getState().fetchTournamentDetails('A');
  assert.equal(store.getState().error, 'Failed to fetch');
  assert.equal(store.getState().isLoading, false);
  offline = false;
  await store.getState().fetchTournamentDetails('A');
  assert.equal(store.getState().error, null);
  assert.equal(store.getState().currentTournament.tournament.id, 'A');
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
test('an old account tournament response cannot populate a new owner and a failed action refresh clears the card', async () => {
  const old = deferred();
  const { store, setOwner } = fixture(id => {
    if (id === 'get_my_tournaments') return old.promise;
    return Promise.reject(new Error('Refresh failed'));
  });
  const pending = store.getState().fetchMyTournaments();
  setOwner('B');
  store.getState().reset();
  store.setState({ currentTournamentAction: { kind: 'ready_up', label: 'Old action' } });
  await store.getState().fetchCurrentTournamentAction();
  old.resolve({ tournaments: [tournament('A-only')] });
  await pending;
  assert.equal(store.getState().myTournaments.length, 0);
  assert.equal(store.getState().currentTournamentAction, null);
  assert.match(store.getState().actionError, /Refresh failed/);
});
test('tournament browse reaches the second page and discards a stale page after changing filters', async () => {
  const oldPage = deferred();
  const { store, calls } = fixture((id, args) => {
    if (id !== 'get_tournaments') return Promise.resolve({});
    if (args.status === 'upcoming' && args.offset === 50) return oldPage.promise;
    if (args.status === 'registration') return Promise.resolve({ tournaments: [tournament('registration')], hasMore: false });
    return Promise.resolve({ tournaments: Array.from({ length: 50 }, (_, i) => tournament('event-' + i)), hasMore: true });
  });
  await store.getState().fetchTournaments('upcoming');
  assert.equal(store.getState().hasMoreTournaments, true);
  const loading = store.getState().loadMoreTournaments();
  await store.getState().fetchTournaments('registration');
  oldPage.resolve({ tournaments: [tournament('old-page')], hasMore: false });
  await loading;
  assert.equal(store.getState().tournaments.map(item => item.id).join(','), 'registration');
  assert.equal(store.getState().hasMoreTournaments, false);
  assert.equal(calls.filter(([id]) => id === 'get_tournaments')[1][1].offset, 50);
});
test('tournament browse deduplicates page overlap while advancing its server offset', async () => {
  const { store } = fixture((id, args) => Promise.resolve(args.offset === 0
    ? { tournaments: Array.from({ length: 50 }, (_, i) => tournament('event-' + i)), hasMore: true }
    : { tournaments: [tournament('event-49'), tournament('event-50')], hasMore: false }));
  await store.getState().fetchTournaments('upcoming');
  await store.getState().loadMoreTournaments();
  assert.equal(store.getState().tournaments.length, 51);
  assert.equal(store.getState().tournamentNextOffset, 52);
  assert.equal(store.getState().hasMoreTournaments, false);
});
test('background refresh replaces deleted cards and refreshes all loaded pages', async () => {
  let version = 0;
  const { store, calls } = fixture((id, args) => {
    if (id !== 'get_tournaments') return Promise.resolve({});
    if (version === 0) return Promise.resolve(args.offset === 0
      ? { tournaments: Array.from({ length: 50 }, (_, i) => tournament('event-' + i)), hasMore: true }
      : { tournaments: [tournament('later', { status: 'upcoming' })], hasMore: false });
    return Promise.resolve({
      tournaments: [tournament('event-1', { status: 'in_progress' }), tournament('later', { status: 'paused' })],
      hasMore: false,
    });
  });
  await store.getState().fetchTournaments();
  await store.getState().loadMoreTournaments();
  version = 1;
  await store.getState().fetchTournaments(undefined, { background: true });
  assert.equal(store.getState().tournaments.map(item => item.id).join(','), 'event-1,later');
  assert.equal(store.getState().tournaments[1].status, 'paused');
  assert.equal(store.getState().tournamentNextOffset, 2);
  assert.equal(store.getState().hasMoreTournaments, false);
  assert.equal(calls.filter(([id]) => id === 'get_tournaments').at(-1)[1].limit, 51);
});
test('waitlist join keeps seats unchanged, withdraws from queue, and refresh can show promotion', async () => {
  const pending = deferred();
  const { store, calls } = fixture((id) => {
    if (id === 'register_for_tournament') return Promise.resolve({ success: true, waitlisted: true, position: 2 });
    if (id === 'withdraw_from_waitlist') return Promise.resolve({ success: true, withdrawn: true });
    if (id === 'get_my_tournaments' || id === 'get_tournaments' || id === 'get_current_tournament_action' || id === 'get_tournament_details') return pending.promise;
    return Promise.resolve({});
  });
  store.setState({ tournaments: [tournament('full', { participantCount: 8, registeredCount: 8 })], currentTournament: detail('full', { tournament: tournament('full', { participantCount: 8, registeredCount: 8 }) }) });
  assert.equal(await store.getState().registerForTournament('full'), 'waitlisted');
  assert.equal(store.getState().tournaments[0].waitlistPosition, 2);
  assert.equal(store.getState().tournaments[0].participantCount, 8);
  assert.equal(store.getState().currentTournament.isRegistered, false);
  assert.equal(store.getState().myTournaments[0].participantStatus, 'waiting');
  assert.equal(await store.getState().withdrawFromTournament('full'), true, store.getState().actionError);
  assert.equal(store.getState().tournaments[0].waitlistPosition, null);
  assert.equal(store.getState().tournaments[0].participantCount, 8);
  assert.ok(calls.some(([id]) => id === 'withdraw_from_waitlist'));
  pending.resolve({ tournaments: [tournament('full', { isRegistered: true, waitlistPosition: null, participantStatus: 'registered' })], hasMore: false, action: null });
  await flush();
  await store.getState().fetchMyTournaments();
  assert.equal(store.getState().myTournaments[0].isRegistered, true);
});
test('a registered last-slot response never shows more players than the bracket allows', async () => {
  const pending = deferred();
  const { store } = fixture((id) => id === 'register_for_tournament'
    ? Promise.resolve({ success: true }) : pending.promise);
  store.setState({ tournaments: [tournament('race', { participantCount: 8, registeredCount: 8 })] });
  assert.equal(await store.getState().registerForTournament('race'), 'registered');
  assert.equal(store.getState().tournaments[0].participantCount, 8);
  assert.equal(store.getState().tournaments[0].registeredCount, 8);
  assert.equal(store.getState().tournaments[0].isRegistered, true);
});
test('results use a separate paginated list and background refresh preserves its loaded range', async () => {
  const { store, calls } = fixture((id, args) => {
    if (id !== 'get_my_tournaments') return Promise.resolve({});
    if (args.filter === 'active') return Promise.resolve({ tournaments: [tournament('active')], hasMore: false });
    const total = Array.from({ length: 25 }, (_, i) => tournament('result-' + i));
    const page = total.slice(args.offset, args.offset + args.limit);
    return Promise.resolve({ tournaments: page, hasMore: args.offset + page.length < total.length });
  });
  await store.getState().fetchMyTournaments();
  await store.getState().fetchMyResults();
  assert.equal(store.getState().myTournaments.length, 1);
  assert.equal(store.getState().myResults.length, 20);
  assert.equal(store.getState().hasMoreMyResults, true);
  await store.getState().loadMoreMyResults();
  assert.equal(store.getState().myResults.length, 25);
  assert.equal(new Set(store.getState().myResults.map(item => item.id)).size, 25);
  await store.getState().fetchMyResults({ background: true });
  assert.equal(store.getState().myResults.length, 25);
  assert.ok(calls.some(([id, args]) => id === 'get_my_tournaments' && args.filter === 'results' && args.offset === 20));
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
test('a missing start response recovers the active tournament runtime instead of reporting it unavailable', async () => {
  const { store, calls } = fixture((id) => {
    if (id === 'start_tournament_match') return Promise.resolve({ matchId: '' });
    if (id === 'check_active_tournament_match') {
      return Promise.resolve({ hasActiveMatch: true, matchId: 'match', nakamaMatchId: 'runtime' });
    }
    return Promise.resolve({});
  });
  store.setState({ currentTournament: detail('event') });
  assert.equal(await store.getState().startTournamentMatch('event', 'match'), 'runtime');
  assert.equal(store.getState().currentTournament.matches[0], undefined);
  assert.equal(store.getState().isActionLoading, false);
  assert.ok(calls.some(([id]) => id === 'check_active_tournament_match'));
});
test('a start that never yields a runtime throws a recoverable message', async () => {
  const { store } = fixture((id) => {
    if (id === 'start_tournament_match') return Promise.resolve({ matchId: '' });
    return Promise.resolve({ hasActiveMatch: false });
  });
  await assert.rejects(
    store.getState().startTournamentMatch('event', 'match'),
    /did not start yet/
  );
  assert.equal(store.getState().isActionLoading, false);
  assert.match(store.getState().actionError, /did not start yet/);
});
test('background action failure clears an unverified next action', async () => {
  const { store } = fixture(async () => {
    throw new Error('network');
  });
  store.setState({ currentTournamentAction: { kind: 'ready_up', matchId: 'match' } });
  await store.getState().fetchCurrentTournamentAction({ background: true });
  assert.equal(store.getState().currentTournamentAction, null);
  assert.match(store.getState().actionError, /network/);
});
test('confirmation keeps the opponent readiness hint but only joins an acknowledged runtime', async () => {
  const pending = deferred();
  const {store}=fixture(()=>pending.promise);
  store.getState().initiateReadyCheck('event','match','Rival');
  const ready=store.getState().confirmReady();
  await flush();
  store.getState().handleOpponentReady('previous-game','match');
  pending.resolve({bothReady:false});
  await ready;
  assert.equal(store.getState().readyCheck.opponentReady,true);
  assert.equal(store.getState().readyCheck.nakamaMatchId,null);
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
test('a delayed series notification and cached action cannot reopen a finished game', async () => {
  const first=deferred(), latest=deferred();
  let reads=0;
  const {store}=fixture(()=>++reads===1 ? first.promise : latest.promise);
  store.setState({currentTournamentAction:{kind:'rejoin_match',tournamentId:'event',matchId:'match',nakamaMatchId:'old'}});
  store.getState().initiateReadyCheck('event','match','Rival');
  assert.equal(store.getState().readyCheck.nakamaMatchId,null);
  const task=store.getState().refreshReadyCheck();
  store.getState().handleOpponentReady('old','match');
  first.resolve({action:{kind:'rejoin_match',tournamentId:'event',matchId:'match',nakamaMatchId:'old'}});
  await task;
  assert.equal(store.getState().readyCheck.nakamaMatchId,null);
  latest.resolve({action:{kind:'rejoin_match',tournamentId:'event',matchId:'match',nakamaMatchId:'new'}});
  await flush();
  assert.equal(store.getState().readyCheck.nakamaMatchId,'new');
});
test('a queued direct start follows the same pairing until its runtime is announced', async()=>{
 const poll=deferred();
 const {store}=fixture(id=>id==='start_tournament_match'?Promise.resolve({queued:true,matchId:null}):poll.promise);
 assert.equal(await store.getState().startTournamentMatch('event','match'),null);
 assert.equal(store.getState().readyCheck.matchId,'match');
 assert.equal(store.getState().readyCheck.userReady,true);
 poll.resolve({action:{kind:'rejoin_match',tournamentId:'event',matchId:'match',nakamaMatchId:'queued-game'}});
 await flush();assert.equal(store.getState().readyCheck.nakamaMatchId,'queued-game');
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

for(const otherEvent of [false,true])test(`tiebreak ready state cannot confirm or misreport a completed round (other event: ${otherEvent})`,async()=>{
  const {store,calls}=fixture(async rpc=>rpc==='get_current_tournament_action'
    ? {action:otherEvent?{kind:'registered',tournamentId:'other'}:{kind:'waiting_tiebreak',tournamentId:'event',matchId:'match',tournamentStatus:'in_progress'}}
    : {tournament:{status:'in_progress'},matches:[{id:'match',status:'tiebreak_pending'}],userParticipant:{status:'active'}});
  store.getState().initiateReadyCheck('event','match','Opponent');
  await store.getState().refreshReadyCheck();
  assert.equal(store.getState().readyCheck.availability,'tiebreak_pending');
  assert.equal(store.getState().readyCheck.nakamaMatchId,null);
  const before=calls.length;await store.getState().confirmReady();assert.equal(calls.length,before);
});

test('withdrawing closes Top N check-in immediately while the membership refresh is pending', async () => {
  const pending = deferred();
  const { store } = fixture(id => id === 'withdraw_from_tournament' ? Promise.resolve({ success: true }) : pending.promise);
  const event = tournament('top', { eligibilityMode: 'top_n', qualification: { status: 'reserve', checkedInAt: '2026-01-01' } });
  store.setState({ tournaments: [event], currentTournament: detail('top', { tournament: event }) });
  assert.equal(await store.getState().withdrawFromTournament('top'), true);
  assert.equal(store.getState().tournaments[0].qualification.status, 'declined');
  assert.equal(store.getState().currentTournament.tournament.qualification.checkedInAt, '2026-01-01');
});
