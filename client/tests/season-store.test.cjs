const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const ts = require('typescript');
const zustand = require('zustand');
const compiled = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/stores/seasonStore.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
function deferred() { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; }
function fixture(handler) {
  const calls = [], exports = {};
  vm.runInNewContext(compiled, { exports, Date, Number, Map, Error, require: id => id === 'zustand' ? zustand : id.includes('nakama') ? { default: { rpc: (...args) => { calls.push(args); return handler(...args); } } } : (() => { throw new Error(id); })() });
  const store = exports.useSeasonStore; store.getState().setOwner('owner-A'); return { store, calls, seasonOverviewPlace: exports.seasonOverviewPlace };
}
const overview = (id = 'season-A', extra = {}) => ({ schemaVersion: 1, available: true, seasonId: id, season: id ? { id, state: 'active' } : null, serverNowMs: 1000, ownStanding: null, rules: null, ...extra });
const row = (userId, rating = 1000) => ({ userId, rating, place: 1, revision: 1, displayName: userId, qualified: true });
const board = (snapshotId = 'snapshot-1', rows = [row('A')], extra = {}) => ({ schemaVersion: 1, seasonId: 'season-A', snapshotId, evidenceRevision: 1, rows, nextCursor: 'page-2', refreshRequired: false, createdAtMs: 1000, total: 3, ...extra });

test('ordinary refresh keeps loaded progress and latest request wins over a stale reply', async () => {
  const old = deferred(), fresh = deferred(); let reads = 0;
  const { store } = fixture(() => ++reads === 1 ? Promise.resolve(overview()) : reads === 2 ? old.promise : fresh.promise);
  await store.getState().fetchOverview(); const a = store.getState().fetchOverview();
  assert.equal(store.getState().overview.season.id, 'season-A'); assert.equal(store.getState().loading, true);
  const b = store.getState().fetchOverview(); fresh.resolve(overview('season-B')); await b; old.resolve(overview('old')); await a;
  assert.equal(store.getState().overview.season.id, 'season-B');
});
test('logout and account changes remove every private cache and discard in-flight responses', async () => {
  const pending = deferred(); const { store } = fixture(() => pending.promise);
  store.setState({ history: [{ seasonId: 'private' }], rewards: { rewards: [{ instanceId: 'private-item' }] } });
  const request = store.getState().fetchOverview(); store.getState().setOwner(null);
  assert.equal(store.getState().overview, null); assert.equal(store.getState().history.length, 0); assert.equal(store.getState().rewards, null);
  store.getState().setOwner('owner-B'); pending.resolve(overview('owner-A-private')); await request;
  assert.equal(store.getState().overview, null); assert.equal(store.getState().loading, false);
});
test('switching explicit season ignores old reads and retains the requested historical identity', async () => {
  const old = deferred(); const { store } = fixture((_, payload) => payload.seasonId === 'history-B' ? Promise.resolve(overview('history-B')) : old.promise);
  const a = store.getState().fetchOverview(); store.getState().openSeason('history-B'); await store.getState().fetchOverview();
  old.resolve(overview('season-A')); await a; assert.equal(store.getState().overview.season.id, 'history-B');
});
test('failed refresh preserves prior progress while first-load failure remains distinct from no season', async () => {
  let fail = true; const { store } = fixture(() => fail ? Promise.reject(new Error('offline')) : Promise.resolve(overview(null)));
  await store.getState().fetchOverview(); assert.equal(store.getState().error, true); assert.equal(store.getState().overview, null);
  fail = false; await store.getState().fetchOverview(); assert.equal(store.getState().error, false); assert.equal(store.getState().overview.available, true);
  fail = true; await store.getState().fetchOverview(); assert.equal(store.getState().error, true); assert.equal(store.getState().overview.available, true);
});
test('board paging deduplicates within one snapshot and refuses a different or expired snapshot', async () => {
  let page = 0; const { store } = fixture((rpc) => rpc === 'get_season_overview_v2' ? Promise.resolve(overview()) : Promise.resolve(++page === 1 ? board() : page === 2 ? board('snapshot-1', [row('A'), row('B')]) : board('snapshot-2', [row('C')])));
  await store.getState().fetchOverview(); await store.getState().fetchBoard(); await store.getState().fetchBoard(true);
  assert.deepEqual(Array.from(store.getState().boards.top.page.rows, item => item.userId), ['A', 'B']);
  await store.getState().fetchBoard(true); assert.equal(store.getState().boards.top.refreshRequired, true);
  assert.deepEqual(Array.from(store.getState().boards.top.page.rows, item => item.userId), ['A', 'B']);
});
test('a response from a previous standings view cannot replace the selected view or leave it spinning', async () => {
  const old = deferred(); const { store } = fixture((rpc, payload) => rpc === 'get_season_overview_v2' ? Promise.resolve(overview()) : payload.view === 'top' ? old.promise : Promise.resolve(board('nearby', [row('owner-A')])));
  await store.getState().fetchOverview(); const a = store.getState().fetchBoard(); store.getState().setBoardView('nearby'); await store.getState().fetchBoard();
  old.resolve(board()); await a; assert.equal(store.getState().boards.top.page, null); assert.equal(store.getState().boards.top.loading, false); assert.equal(store.getState().boards.nearby.page.snapshotId, 'nearby');
});
test('pagination refresh-required keeps useful rows and refresh replaces the whole snapshot', async () => {
  let reads = 0; const { store } = fixture(rpc => rpc === 'get_season_overview_v2' ? Promise.resolve(overview()) : Promise.resolve(++reads === 1 ? board() : reads === 2 ? board('snapshot-1', [], { refreshRequired: true }) : board('snapshot-new', [row('new')])));
  await store.getState().fetchOverview(); await store.getState().fetchBoard(); await store.getState().fetchBoard(true);
  assert.equal(store.getState().boards.top.page.rows[0].userId, 'A'); assert.equal(store.getState().boards.top.refreshRequired, true);
  await store.getState().fetchBoard(); assert.equal(store.getState().boards.top.page.rows[0].userId, 'new'); assert.equal(store.getState().boards.top.refreshRequired, false);
});
test('rollover clears old board and rewards while pending old inventory replies cannot cross seasons', async () => {
  const pending = deferred(); let reads = 0; const { store } = fixture(rpc => rpc === 'get_season_overview_v2' ? Promise.resolve(overview(++reads === 1 ? 'season-A' : 'season-B')) : pending.promise);
  await store.getState().fetchOverview(); store.setState({ boards: { ...store.getState().boards, top: { page: board(), loading: false, error: false, refreshRequired: false } } });
  const old = store.getState().fetchRewards(); await store.getState().fetchOverview(); pending.resolve({ schemaVersion: 1, seasonId: 'season-A', rewards: [{ instanceId: 'old' }] }); await old;
  assert.equal(store.getState().rewards, null); assert.equal(store.getState().boards.top.page, null);
});
test('history updates replace a corrected outcome without duplicating the season', async () => {
  let reads = 0; const { store } = fixture(() => Promise.resolve({ schemaVersion: 1, serverNowMs: 1000, results: [{ seasonId: 'history', revision: ++reads }], nextCursor: reads === 1 ? 'next' : null }));
  await store.getState().fetchHistory(); await store.getState().fetchHistory(true);
  assert.equal(store.getState().history.length, 1); assert.equal(store.getState().history[0].revision, 2);
});

test('a corrected final revision never appends into a previously loaded final board', async () => {
  let reads = 0; const { store } = fixture(rpc => rpc === 'get_season_overview_v2' ? Promise.resolve(overview()) : Promise.resolve(++reads === 1 ? board('final-snapshot', [row('old')], { final: true, evidenceRevision: 1 }) : board('final-snapshot', [row('corrected')], { final: true, evidenceRevision: 2 })));
  await store.getState().fetchOverview(); await store.getState().fetchBoard(); await store.getState().fetchBoard(true);
  assert.equal(store.getState().boards.top.refreshRequired, true);
  assert.deepEqual(Array.from(store.getState().boards.top.page.rows, item => item.userId), ['old']);
});

test('rollover discards late failures and clears errors belonging to the previous season', async () => {
  const stale = [deferred(), deferred(), deferred()]; let reads = 0;
  const { store } = fixture(rpc => rpc === 'get_season_overview_v2' ? Promise.resolve(overview(++reads === 1 ? 'season-A' : 'season-B')) : stale[{ get_season_rules_v2: 0, list_season_rewards_v2: 1, get_season_outcome_v2: 2 }[rpc]].promise);
  await store.getState().fetchOverview();
  store.setState({ rulesError: true, rewardsError: true, outcomeError: true });
  const pending = [store.getState().fetchRules(), store.getState().fetchRewards(), store.getState().fetchOutcome()];
  await store.getState().fetchOverview();
  stale.forEach(request => request.reject(new Error('old season request timed out'))); await Promise.all(pending);
  assert.equal(store.getState().rulesError, false); assert.equal(store.getState().rewardsError, false); assert.equal(store.getState().outcomeError, false);
});

test('a corrected outcome invalidates cached standings and rewards and rejects reads from the old revision', async () => {
  const stale = [deferred(), deferred(), deferred()]; let reads = 0;
  const { store } = fixture(rpc => rpc === 'get_season_overview_v2' ? Promise.resolve(overview('season-A', { season: { id: 'season-A', state: 'finalized', outcomeRevision: ++reads }, state: 'finalized' })) : stale[{ list_season_standings_v2: 0, list_season_rewards_v2: 1, get_season_outcome_v2: 2 }[rpc]].promise);
  await store.getState().fetchOverview();
  store.setState({ outcome: { seasonId: 'season-A', revision: 1 }, rewards: { seasonId: 'season-A', rewards: [{ state: 'granted', instanceId: 'revoked-by-correction' }] }, boards: { ...store.getState().boards, top: { page: board(), loading: false, error: false, refreshRequired: false } } });
  const pending = [store.getState().fetchBoard(), store.getState().fetchRewards(), store.getState().fetchOutcome()];
  await store.getState().fetchOverview();
  assert.equal(store.getState().outcome, null); assert.equal(store.getState().rewards, null); assert.equal(store.getState().boards.top.page, null);
  stale[0].resolve(board()); stale[1].resolve({ schemaVersion: 1, seasonId: 'season-A', rewards: [{ state: 'granted', instanceId: 'revoked-by-correction' }] }); stale[2].resolve({ seasonId: 'season-A', revision: 1 }); await Promise.all(pending);
  assert.equal(store.getState().outcome, null); assert.equal(store.getState().rewards, null); assert.equal(store.getState().boards.top.page, null);
  assert.equal(store.getState().outcomeLoading, false); assert.equal(store.getState().rewardsLoading, false);
});

test('Home summaries and the current season screen share response ordering during rollover', async () => {
  const olderHome = deferred(); let calls = 0;
  const first = fixture(() => ++calls === 1 ? olderHome.promise : Promise.resolve(overview('season-B'))).store;
  const oldHome = first.getState().fetchCurrentSummary(); await first.getState().fetchOverview(); olderHome.resolve(overview('season-A')); await oldHome;
  assert.equal(first.getState().currentOverview.season.id, 'season-B');
  const olderScreen = deferred(); calls = 0;
  const second = fixture(() => ++calls === 1 ? olderScreen.promise : Promise.resolve(overview('season-B'))).store;
  const oldScreen = second.getState().fetchOverview(); await second.getState().fetchCurrentSummary(); olderScreen.resolve(overview('season-A')); await oldScreen;
  assert.equal(second.getState().currentOverview.season.id, 'season-B');
});

test('a new board snapshot can change place without changing the player revision', () => {
  const { seasonOverviewPlace } = fixture();
  const cached = board('old', [], { ownStanding: row('A') });
  const current = overview('season-A', { boardSnapshotId: 'new', ownStanding: { ...row('A'), place: 2 } });
  assert.equal(seasonOverviewPlace(current, cached), 2);
  assert.equal(seasonOverviewPlace({ ...current, placePending: true }, cached), null);
});

test('automatic standings refresh preserves expanded rows and signals a changed snapshot', async () => {
  let snapshot = 'one';
  const { store } = fixture((rpc, { cursor }) => rpc === 'get_season_overview_v2' ? overview() :
    board(snapshot, [row(cursor ? 'B' : 'A')], { nextCursor: cursor ? 'third' : 'second' }));
  const { fetchOverview, fetchBoard } = store.getState();
  await fetchOverview(); await fetchBoard(); await fetchBoard(true); await fetchBoard(false, true);
  assert.equal(store.getState().boards.top.page.rows.length, 2);
  assert.equal(store.getState().boards.top.page.nextCursor, 'third');
  snapshot = 'two'; await fetchBoard(false, true);
  assert.equal(store.getState().boards.top.refreshRequired, true);
  assert.equal(store.getState().boards.top.page.snapshotId, 'one');
  await fetchBoard();
  assert.equal(store.getState().boards.top.page.snapshotId, 'two');
});

test('history refresh covers the loaded range and a failed second page leaves the old list intact', async () => {
  let revision = 1, fail = false;
  const { store } = fixture((_, { cursor }) => {
    if (fail && cursor) throw Error('offline');
    return { schemaVersion: 1, results: [{ seasonId: cursor || 'A', revision }], nextCursor: cursor ? 'C' : 'B' };
  });
  const { fetchHistory } = store.getState();
  await fetchHistory(); await fetchHistory(true);
  revision++; await fetchHistory(false, true);
  assert.equal(store.getState().history[1].revision, 2);
  assert.equal(store.getState().historyCursor, 'C');
  revision++; fail = true; await fetchHistory(false, true);
  assert.equal(store.getState().historyError, true);
  assert.equal(store.getState().history[0].revision, 2);
});
