const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const zustand = require('zustand');
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const player = (userId, canViewDetails = true) => ({ userId, displayName: userId, avatarUrl: '', mmr: 1000, canViewDetails });
function fixture(handler) {
  const progression = zustand.create(() => ({ ownerId: 'viewer', publicRevision: 1 }));
  const exports = {}, calls = [];
  const source = ts.transpileModule(fs.readFileSync(require.resolve('../src/stores/playerProfileStore.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(source, { exports, Date, require(id) {
    if (id === 'zustand') return zustand;
    if (id.includes('progressionStore')) return { useProgressionStore: progression };
    if (id.includes('nakama')) return { default: { rpc(...args) { calls.push(args); return handler(...args); } } };
    throw new Error(id);
  } });
  return { store: exports.usePlayerProfileStore, progression, calls };
}
test('selected-player intent and navigation share pending and fresh requests', async () => {
  const gate = deferred(); const { store, calls } = fixture(() => gate.promise);
  const intent = store.getState().fetch('friend'), navigation = store.getState().fetch('friend');
  assert.equal(intent, navigation); assert.equal(calls.length, 1);
  gate.resolve(player('friend', false)); await navigation;
  await store.getState().fetch('friend'); assert.equal(calls.length, 1);
  assert.equal(store.getState().player.displayName, 'friend');
});
test('identity becomes available while permitted details are still pending', async () => {
  const details = deferred(); const { store } = fixture(id => id === 'get_player_profile' ? player('friend') : details.promise);
  const request = store.getState().fetch('friend'); await request;
  assert.equal(store.getState().player.userId, 'friend'); assert.equal(store.getState().details, null);
  details.resolve({ userId: 'friend', privateStats: true }); await request;
  assert.equal(store.getState().details.privateStats, true);
});
for (const change of [{ ownerId: 'next-viewer' }, { publicRevision: 2 }, { ownerId: null }]) test('viewer/privacy invalidation drops prepared data and ignores late details: ' + JSON.stringify(change), async () => {
  const details = deferred(); const { store, progression } = fixture(id => id === 'get_player_profile' ? player('friend') : details.promise);
  const request = store.getState().fetch('friend'); await Promise.resolve();
  progression.setState(change); assert.equal(store.getState().player, null);
  details.resolve({ userId: 'friend', privateStats: true }); await request;
  assert.equal(store.getState().details, null); assert.equal(store.getState().ownerId, null);
});
test('switching targets cannot publish a slower prior response', async () => {
  const slow = deferred(); const { store } = fixture((_id, { userId }) => userId === 'a' ? slow.promise : player('b', false));
  const a = store.getState().fetch('a'); await store.getState().fetch('b');
  slow.resolve(player('a')); await a;
  assert.equal(store.getState().player.userId, 'b'); assert.equal(store.getState().details, null);
});
test('refresh and stale intent revalidate access; private profiles never request details', async () => {
  const { store, calls } = fixture(() => player('friend', false));
  await store.getState().fetch('friend');
  await store.getState().fetch('friend', true);
  store.setState({ fetchedAt: Date.now() - 10001 }); await store.getState().fetch('friend');
  assert.equal(calls.length, 3); assert.ok(calls.every(([id]) => id === 'get_player_profile'));
});
