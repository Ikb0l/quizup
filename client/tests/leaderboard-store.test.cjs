const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const zustand = require('zustand');
const compiled = ts.transpileModule(fs.readFileSync(require.resolve('../src/stores/leaderboardStore.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const query = { scope: 'global', timeframe: 'all', categoryId: null };
const data = name => ({ leaderboardId: 'global', records: [{ ownerId: 'A', username: name, score: 1000, rank: 1 }], hasMore: true, nextCursor: 'page-2' });
function fixture(handler) {
  const exports = {}, calls = []; let owner = 'A';
  vm.runInNewContext(compiled, { exports, Error, console: { error() {} }, require(id) {
    if (id === 'zustand') return zustand;
    if (id.includes('nakama')) return { default: { getSession: () => ({ user_id: owner }), rpc(...args) { calls.push(args); return handler(...args); } } };
    throw new Error(id);
  } });
  return { store: exports.useLeaderboardStore, calls, switchOwner(value) { owner = value; exports.useLeaderboardStore.getState().reset(); } };
}
test('navigation and screen mount share an already pending rankings request', async () => {
  const pending = deferred(); const { store, calls } = fixture(() => pending.promise);
  store.getState().setQuery(query); store.getState().setQuery(query);
  assert.equal(calls.length, 1);
  pending.resolve(data('confirmed')); await new Promise(setImmediate);
  assert.equal(store.getState().leaderboardsByKey['global:all:'].records[0].username, 'confirmed');
});
test('refresh preserves confirmed standings through loading and a transient error', async () => {
  const pending = deferred(); let reads = 0;
  const { store } = fixture(() => ++reads === 1 ? Promise.resolve(data('confirmed')) : pending.promise);
  await store.getState().fetchLeaderboard(query); const request = store.getState().fetchLeaderboard(query);
  assert.equal(store.getState().leaderboardsByKey['global:all:'].records[0].username, 'confirmed');
  pending.reject(new Error('offline')); await request;
  assert.equal(store.getState().leaderboardsByKey['global:all:'].records[0].username, 'confirmed');
  assert.equal(store.getState().loadingByKey['global:all:'], false);
});
test('account replacement clears every ranking scope and rejects an old response', async () => {
  const pending = deferred(); const { store, switchOwner } = fixture(() => pending.promise);
  const request = store.getState().fetchLeaderboard(query); switchOwner('B');
  pending.resolve(data('A-private-friends')); await request;
  assert.equal(Object.keys(store.getState().leaderboardsByKey).length, 0);
});
