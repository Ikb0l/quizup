const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const zustand = require('zustand');
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const summary = (userId, following = false) => ({ userId, following, followsYou: false, followerCount: following ? 1 : 0, followingCount: 0 });
function fixture(handler) {
  const path = __dirname + '/../src/stores/playerFollowStore.ts';
  assert.ok(fs.existsSync(path), 'persistent player follow store must exist');
  const compiled = ts.transpileModule(fs.readFileSync(path, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {}, calls = [];
  vm.runInNewContext(compiled, { exports, require(id) {
    if (id === 'zustand') return zustand;
    if (id.includes('nakama')) return { default: { rpc(...args) { calls.push(args); return handler(...args); } } };
    throw new Error(id);
  } });
  return { store: exports.usePlayerFollowStore, calls };
}

test('account changes discard late counts and relationship writes, including signing back into the same account', async () => {
  const read = deferred(), write = deferred();
  const { store } = fixture((name) => name === 'set_player_follow' ? write.promise : read.promise);
  store.getState().setOwner('first');
  const loading = store.getState().fetchSummary('rival');
  store.getState().setOwner('second'); read.resolve(summary('rival', true)); await loading;
  assert.equal(Object.keys(store.getState().summaries).length, 0);
  store.getState().setOwner('first'); await store.getState().fetchSummary('rival');
  const saving = store.getState().setFollowing('rival', false);
  store.getState().setOwner(null); store.getState().setOwner('first');
  write.resolve({ userId: 'rival', following: false }); await saving;
  assert.equal(Object.keys(store.getState().relations).length, 0);
  assert.equal(store.getState().pendingUserId, null);
});

test('duplicate follow clicks are suppressed, failed requests retry the same intent and old reads cannot undo a saved follow', async () => {
  const old = deferred(), failed = deferred(); let reads = 0, saves = 0;
  const { store, calls } = fixture((name, payload) => name === 'set_player_follow'
    ? ++saves === 1 ? failed.promise : Promise.resolve({ userId: 'rival', following: true })
    : payload.userId === 'owner' ? Promise.resolve({ ...summary('owner'), followingCount: 1 })
    : ++reads === 2 ? old.promise : Promise.resolve(summary('rival', reads > 2)));
  store.getState().setOwner('owner'); await store.getState().fetchSummary('rival');
  const oldRead = store.getState().fetchSummary('rival', true);
  const saving = store.getState().setFollowing('rival', true); await store.getState().setFollowing('rival', true);
  assert.equal(saves, 1); failed.reject(new Error('response lost')); await saving;
  assert.equal(store.getState().relations.rival.following, false);
  assert.equal(store.getState().saveErrors.rival.following, true);
  await store.getState().setFollowing('rival', store.getState().saveErrors.rival.following);
  old.resolve(summary('rival', false)); await oldRead;
  assert.equal(store.getState().relations.rival.following, true);
  assert.equal(store.getState().summaries.owner.followingCount, 1);
  assert.equal(store.getState().summaries.rival.followerCount, 1);
  assert.equal(store.getState().saveErrors.rival, undefined);
  assert.deepEqual(calls.filter(call => call[0] === 'set_player_follow').map(call => call[1].following), [true, true]);
});

const player = (userId, following = true) => ({ userId, username: userId, displayName: userId, avatarUrl: '', following, followsYou: false });
const page = (userId, direction, ids, nextCursor = null) => ({ userId, direction, players: ids.map(id => player(id)), total: 41, nextCursor });
test('list paging preserves the cursor on failure, deduplicates rows and discards old list/closed/account results', async () => {
  const old = deferred(), failed = deferred(); let appends = 0;
  const { store, calls } = fixture((_, payload) => payload.direction === 'followers' ? old.promise
    : payload.cursor ? ++appends === 1 ? failed.promise : Promise.resolve(page('owner', 'following', ['first', 'last']))
    : Promise.resolve(page('owner', 'following', ['first'], 'next')));
  store.getState().setOwner('owner');
  const opening = store.getState().openList('owner', 'followers'); await store.getState().openList('owner', 'following');
  old.resolve(page('owner', 'followers', ['stale'])); await opening;
  assert.equal(store.getState().players[0].userId, 'first');
  const more = store.getState().fetchList(true); await store.getState().fetchList(true); assert.equal(appends, 1);
  failed.reject(new Error('offline')); await more;
  assert.equal(store.getState().listError, 'more'); assert.equal(store.getState().players.length, 1);
  await store.getState().fetchList(true); assert.equal(calls.at(-1)[1].cursor, 'next');
  assert.deepEqual(Array.from(store.getState().players, p => p.userId), ['first', 'last']);
  const late = deferred(); const second = fixture(() => late.promise).store;
  second.getState().setOwner('owner'); const pending = second.getState().openList('owner', 'following'); second.getState().closeList();
  late.resolve(page('owner', 'following', ['private'])); await pending;
  assert.equal(second.getState().listUserId, null); assert.equal(second.getState().players.length, 0);
  store.getState().setOwner(null); assert.equal(store.getState().players.length, 0); assert.equal(Object.keys(store.getState().relations).length, 0);
});

test('a page started during an unfollow cannot restore that relationship after the write commits', async () => {
  const write = deferred(), oldPage = deferred();
  const { store } = fixture((name, payload) => name === 'set_player_follow' ? write.promise
    : name === 'get_player_follows' ? Promise.resolve({ ...summary(payload.userId), followingCount: payload.userId === 'owner' ? 1 : 0 })
    : payload.cursor ? oldPage.promise : Promise.resolve(page('owner', 'following', ['rival'], 'next')));
  store.getState().setOwner('owner'); await store.getState().openList('owner', 'following');
  const saving = store.getState().setFollowing('rival', false); const loading = store.getState().fetchList(true);
  write.resolve({ userId: 'rival', following: false }); await saving;
  oldPage.resolve(page('owner', 'following', ['rival', 'other'])); await loading;
  assert.equal(store.getState().relations.rival.following, false);
  assert.deepEqual(Array.from(store.getState().players, p => p.userId), ['other']);
  assert.equal(store.getState().total, 1);
});

test('a successful block clears the relationship and discards an earlier follow response and list page', async () => {
  const write = deferred(), oldPage = deferred();
  const { store } = fixture((name, payload) => name === 'set_player_follow' ? write.promise
    : name === 'get_player_follows' ? Promise.resolve(summary(payload.userId))
    : payload.cursor ? oldPage.promise : Promise.resolve(page('owner', 'followers', ['rival'], 'next')));
  store.getState().setOwner('owner'); await store.getState().openList('owner', 'followers');
  const loading = store.getState().fetchList(true); const saving = store.getState().setFollowing('rival', true);
  await store.getState().invalidatePlayer('rival');
  write.resolve({ userId: 'rival', following: true }); oldPage.resolve(page('owner', 'followers', ['rival']));
  await Promise.all([saving, loading]);
  assert.equal(store.getState().relations.rival.unavailable, true);
  assert.equal(store.getState().relations.rival.following, false);
  assert.equal(store.getState().players.length, 0);
  assert.equal(store.getState().pendingUserId, null);
});
