const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const zustand = require('zustand');
const compiled = ts.transpileModule(fs.readFileSync(require.resolve('../src/stores/profileStore.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const profile = (userId = 'A', displayName = 'First') => ({ userId, displayName, matchHistory: [], matchHistoryTotal: 5 });
function fixture(handler) {
  const exports = {}; let owner = 'A';
  vm.runInNewContext(compiled, { exports, Error, console: { error() {}, warn() {} }, require(id) {
    if (id === 'zustand') return zustand;
    if (id.includes('nakama')) return { default: { getSession: () => ({ user_id: owner }), rpc: handler } };
    throw new Error(id);
  } });
  return { store: exports.useProfileStore, switchOwner(value) { owner = value; exports.useProfileStore.getState().clearProfile(); } };
}
test('revisiting a loaded profile retains content during refresh and failure', async () => {
  const pending = deferred(); let reads = 0;
  const { store } = fixture(() => ++reads === 1 ? Promise.resolve(profile()) : pending.promise);
  await store.getState().fetchProfile(); const request = store.getState().fetchProfile();
  assert.equal(store.getState().profile.displayName, 'First');
  pending.reject(new Error('offline')); await request;
  assert.equal(store.getState().profile.displayName, 'First');
  assert.equal(store.getState().isLoading, false); assert.equal(store.getState().error, 'offline');
});
test('latest profile response wins and account changes discard retained data and pending responses', async () => {
  const old = deferred(), latest = deferred(); let reads = 0;
  const { store, switchOwner } = fixture(() => ++reads === 1 ? old.promise : latest.promise);
  const first = store.getState().fetchProfile(), second = store.getState().fetchProfile();
  latest.resolve(profile('A', 'Latest')); await second;
  old.resolve(profile('A', 'Stale')); await first;
  assert.equal(store.getState().profile.displayName, 'Latest');
  switchOwner('B'); assert.equal(store.getState().profile, null);
  const request = store.getState().fetchProfile('A'); switchOwner(null); await request;
  assert.equal(store.getState().profile, null);
});
test('switching targets clears the old identity immediately and rejects a mismatched response', async () => {
  const pending = deferred(); let reads = 0;
  const { store } = fixture(() => ++reads === 1 ? Promise.resolve(profile()) : pending.promise);
  await store.getState().fetchProfile(); const request = store.getState().fetchProfile('B');
  assert.equal(store.getState().profile, null);
  pending.resolve(profile('A')); await request;
  assert.equal(store.getState().profile, null); assert.ok(store.getState().error);
});
test('an old history page cannot append after leaving and returning to the same profile', async () => {
  const pending = deferred();
  const { store } = fixture((rpc, args) => rpc === 'get_match_history' ? pending.promise : Promise.resolve(profile(args.userId || 'A')));
  await store.getState().fetchProfile(); const old = store.getState().fetchMatchHistory('A');
  await store.getState().fetchProfile('B'); await store.getState().fetchProfile('A');
  pending.resolve({ matches: [{ matchId: 'old-page' }], total: 1 }); await old;
  assert.equal(store.getState().profile.userId, 'A');
  assert.equal(store.getState().profile.matchHistory.length, 0);
});
