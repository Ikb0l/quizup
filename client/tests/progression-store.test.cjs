const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const zustand = require('zustand');
const crypto = require('node:crypto').webcrypto;
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const progress = xp => ({ xp, level: xp >= 100 ? 2 : 1, levelStartXp: xp >= 100 ? 100 : 0, nextLevelXp: xp >= 100 ? 225 : 100, xpIntoLevel: xp >= 100 ? xp - 100 : xp, xpRemaining: xp >= 100 ? 225 - xp : 100 - xp, maxLevel: 100 });
const snapshot = (revision = 1, xp = 112, epochId = 'epoch') => ({ schemaVersion: 1, enabled: true, status: 'ready', epochId, revision, startedAt: '2026-09-14T00:00:00Z', overall: progress(xp), selections: { titleId: null, frameId: null, coverId: null, showcaseIds: [] }, preferences: { showPublicProgression: true, topicProgressVisibility: 'friends', achievementCollectionVisibility: 'friends', celebrationsEnabled: true, achievementNotifications: true }, counters: {}, pendingCount: 0, unseenCount: 0, daily: { earned: xp, cap: 3000, secondaryEarned: 0, secondaryCap: 1000, bonusGranted: true, resetsAt: '2026-09-15T00:00:00Z' }, nextMilestone: null, featured: [] });
const catalogue = { schemaVersion: 1, version: 'identity-v1', hash: 'checked', enabled: true, achievements: [] };
const receipt = (revision = 1) => ({ schemaVersion: 1, sourceId: 'source', matchId: 'match', status: 'applied', revision, catalogueVersion: 'identity-v1', rulesVersion: 'xp-v1', overall: { xpBefore: 0, xpAfter: 112, delta: 112, levelBefore: 1, levelAfter: 2 }, components: [], topics: [], unlocks: [], limitations: [] });
function fixture(handler) {
  const source = fs.readFileSync(require.resolve('../src/stores/progressionStore.ts'), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {}, calls = [];
  vm.runInNewContext(compiled, { exports, crypto, require(id) { if (id === 'zustand') return zustand; if (id.includes('nakama')) return { default: { rpc(...args) { calls.push(args); return handler(...args); } } }; throw new Error(id); } });
  const store = exports.useProgressionStore; store.getState().setOwner('owner'); return { store, calls };
}
test('logout discards late owner snapshot and catalogue without leaking private XP to the next account', async () => {
  const pending = deferred(); const { store } = fixture(id => id === 'get_progression_catalog' ? catalogue : pending.promise);
  const task = store.getState().refresh(); store.getState().setOwner('other'); pending.resolve(snapshot()); await task;
  assert.equal(store.getState().snapshot, null); assert.equal(store.getState().catalogue, null); assert.equal(store.getState().ownerId, 'other');
});
test('concurrent refreshes coalesce and a stale response never decreases the saved revision or XP', async () => {
  const pending = deferred(); const { store, calls } = fixture(id => id === 'get_progression_catalog' ? catalogue : pending.promise);
  const a = store.getState().refresh(), b = store.getState().refresh();
  store.setState({ snapshot: snapshot(3, 160) }); pending.resolve(snapshot(1, 112)); await Promise.all([a, b]);
  assert.equal(calls.filter(call => call[0] === 'get_my_progression').length, 1); assert.equal(store.getState().snapshot.overall.xp, 160);
});
test('an offline refresh retains the confirmed balance and exposes an error', async () => {
  const { store } = fixture(() => Promise.reject(new Error('offline'))); store.setState({ snapshot: snapshot(), catalogue }); await store.getState().refresh();
  assert.equal(store.getState().snapshot.overall.xp, 112); assert.equal(store.getState().error, true); assert.equal(store.getState().loading, false);
});
test('historic receipt totals never replace the newer owner balance', async () => {
  const { store, calls } = fixture(() => receipt(1)); store.setState({ snapshot: snapshot(5, 180), catalogue });
  await store.getState().receipt({ matchId: 'match' }); assert.equal(store.getState().snapshot.overall.xp, 180); assert.equal(calls.length, 1);
  assert.equal(store.getState().receipts['match:match'].overall.delta, 112);
});
for (const revision of [5, 6]) test(`a new catalogue receipt refreshes definitions after the owner snapshot has reached revision ${revision}`, async () => {
  const reward = { id: 'engraved_bronze', kind: 'frame' };
  const updated = { ...catalogue, version: 'identity-v2', rewards: [reward] };
  const { store, calls } = fixture(id => id === 'get_progression_receipt'
    ? { ...receipt(5), catalogueVersion: updated.version, unlocks: [{ kind: reward.kind, id: reward.id }] }
    : id === 'get_progression_catalog' ? updated : snapshot(5, 160));
  store.setState({ snapshot: snapshot(revision, 180), catalogue });
  await store.getState().receipt({ matchId: 'match' });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(calls.filter(call => call[0] === 'get_progression_catalog').length, 1);
  assert.equal(store.getState().catalogue.version, updated.version);
  assert.equal(store.getState().catalogue.rewards[0].id, reward.id);
  assert.equal(store.getState().snapshot.revision, revision);
  if (revision > 5) assert.equal(store.getState().snapshot.overall.xp, 180);
});
test('a catalogue change discovered during a snapshot refresh queues fresh definitions', async () => {
  const pending = deferred(); let reads = 0;
  const updated = { ...catalogue, version: 'identity-v2' };
  const { store, calls } = fixture(id => id === 'get_progression_receipt'
    ? { ...receipt(5), catalogueVersion: updated.version }
    : id === 'get_progression_catalog' ? updated : ++reads === 1 ? pending.promise : snapshot(6, 180));
  store.setState({ snapshot: snapshot(5, 160), catalogue });
  const refresh = store.getState().refresh();
  await store.getState().receipt({ matchId: 'match' });
  pending.resolve(snapshot(6, 180)); await refresh;
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(calls.filter(call => call[0] === 'get_progression_catalog').length, 1);
  assert.equal(store.getState().catalogue.version, updated.version);
  assert.equal(store.getState().snapshot.overall.xp, 180);
});
test('late receipt response loses to the newer request and account switching clears private receipts', async () => {
  const a = deferred(), b = deferred(); let count = 0; const { store } = fixture(() => ++count === 1 ? a.promise : b.promise);
  store.setState({ snapshot: snapshot(10, 180), catalogue }); const one = store.getState().receipt({ sourceId: 'source' }), two = store.getState().receipt({ sourceId: 'source' });
  b.resolve(receipt(2)); await two; a.resolve(receipt(1)); await one; assert.equal(store.getState().receipts['source:source'].revision, 2);
  store.getState().setOwner(null); assert.equal(Object.keys(store.getState().receipts).length, 0);
});
test('pending receipt has no guessed amount; malformed applied receipt is a transport error', async () => {
  let status = 'pending'; const { store } = fixture(() => ({ schemaVersion: 1, sourceId: 'source', status, revision: 0 })); store.setState({ snapshot: snapshot() });
  const pending = await store.getState().receipt({ sourceId: 'source' }); assert.equal(pending.status, 'pending'); assert.equal(pending.overall, undefined);
  status = 'applied'; const malformed = await store.getState().receipt({ sourceId: 'source' }); assert.equal(malformed, null); assert.equal(store.getState().receiptErrors['source:source'], true);
});
test('collection paging deduplicates rows, bounds requests and retains existing rows on error', async () => {
  let fail = true; const { store, calls } = fixture((id, args) => !args.cursor ? { items: [{ id: 'one' }], nextCursor: 'cursor' } : fail ? Promise.reject(new Error('offline')) : { items: [{ id: 'one' }, { id: 'two' }], nextCursor: null });
  await store.getState().loadCollection('achievements'); await store.getState().loadCollection('achievements', true);
  assert.equal(store.getState().achievements.length, 1); assert.equal(store.getState().collectionErrors.achievements, true); fail = false;
  await store.getState().loadCollection('achievements', true); assert.deepEqual(Array.from(store.getState().achievements, row => row.id), ['one', 'two']); assert.equal(calls[0][1].limit, 30);
});
test('a topic lookup requests stable identities beyond the first topic page and merges without erasing earlier tracks', async () => {
  const { store, calls } = fixture(() => ({ items: [{ topicId: 'later', name: 'Later' }], nextCursor: null })); store.setState({ topics: [{ topicId: 'earlier', name: 'Earlier' }] });
  await store.getState().loadTopicIds(['later', 'later']); assert.equal(calls[0][1].topicIds.length, 1); assert.deepEqual(Array.from(store.getState().topics, row => row.topicId), ['earlier', 'later']);
});
test('relationship invalidation clears cached public data and rejects an in-flight response using old permissions', async () => {
  const pending = deferred(); const { store } = fixture(() => pending.promise);
  store.setState({ publicPlayers: { 'player:identity': { userId: 'player', visible: true } } }); const task = store.getState().publicPlayer('player', 'achievements');
  store.getState().invalidatePublic(); pending.resolve({ userId: 'player', visible: true, achievements: [{ id: 'private' }] }); await task;
  assert.equal(Object.keys(store.getState().publicPlayers).length, 0);
});
test('concurrent public identity readers share one request while other sections remain independent', async () => {
  const pending = deferred(); const { store, calls } = fixture(() => pending.promise);
  const first = store.getState().publicPlayer('player'), second = store.getState().publicPlayer('player');
  const achievements = store.getState().publicPlayer('player', 'achievements');
  assert.equal(first, second); assert.equal(calls.length, 2);
  pending.resolve({ userId: 'player', visible: true, revision: 1 }); await Promise.all([first, second, achievements]);
  assert.equal(store.getState().publicPlayers['player:identity'].revision, 1);
  assert.equal(store.getState().publicPlayers['player:achievements'].revision, 1);
});
test('permission invalidation and account changes cannot reuse a pending public request', async () => {
  const old = deferred(), changed = deferred(), account = deferred(); let reads = 0;
  const { store, calls } = fixture(() => [old, changed, account][reads++].promise);
  const a = store.getState().publicPlayer('player'); store.getState().invalidatePublic();
  const b = store.getState().publicPlayer('player'); store.getState().setOwner('other');
  const c = store.getState().publicPlayer('player'); assert.equal(calls.length, 3);
  account.resolve({ userId: 'player', visible: false, revision: 3 }); await c;
  changed.resolve({ userId: 'player', visible: true, revision: 2 }); old.resolve({ userId: 'player', visible: true, revision: 1 }); await Promise.all([a,b]);
  assert.equal(store.getState().publicPlayers['player:identity'].visible, false);
  assert.equal(store.getState().publicPlayers['player:identity'].revision, 3);
});
test('a failed shared public request releases its slot for an explicit retry', async () => {
  let fail = true; const { store, calls } = fixture(() => fail ? Promise.reject(new Error('offline')) : { userId: 'player', visible: true, revision: 1 });
  await Promise.all([store.getState().publicPlayer('player'), store.getState().publicPlayer('player')]);
  assert.equal(calls.length, 1); assert.equal(store.getState().publicErrors['player:identity'], true);
  fail = false; await store.getState().publicPlayer('player');
  assert.equal(calls.length, 2); assert.equal(store.getState().publicErrors['player:identity'], false);
});
test('public identity mismatch is unavailable and cached private data is removed', async () => {
  const { store } = fixture(() => ({ userId: 'wrong', visible: true })); store.setState({ publicPlayers: { 'player:identity': { userId: 'player', visible: true } } });
  await store.getState().publicPlayer('player'); assert.equal(store.getState().publicPlayers['player:identity'], undefined); assert.equal(store.getState().publicErrors['player:identity'], true);
});
test('equipment save sends one atomic selection with expected revision and preserves it on stale conflict', async () => {
  const { store, calls } = fixture(id => id === 'update_progression_profile' ? Promise.reject(new Error('STALE_REVISION')) : id === 'get_my_progression' ? snapshot(5, 140) : catalogue);
  store.setState({ snapshot: snapshot(2, 112), catalogue }); const selections = { titleId: 'curious_mind', frameId: null, coverId: null, showcaseIds: ['first_completion_1'] };
  const saved = await store.getState().save({ selections }, 2); assert.equal(saved, false); assert.equal(store.getState().saveError, 'stale'); assert.equal(store.getState().snapshot.revision, 5);
  const call = calls.find(call => call[0] === 'update_progression_profile'); assert.equal(call[1].expectedRevision, 2); assert.equal(call[1].selections.showcaseIds[0], 'first_completion_1'); assert.match(call[1].requestId, /^[0-9a-f-]{36}$/);
});
test('retry after an uncertain save reuses the idempotency key for the unchanged mutation', async () => {
  const { store, calls } = fixture(() => Promise.reject(new Error('offline'))); store.setState({ snapshot: snapshot(), catalogue });
  const changes = { preferences: { celebrationsEnabled: false } }; await store.getState().save(changes); await store.getState().save(changes);
  assert.equal(calls[0][1].requestId, calls[1][1].requestId); assert.equal(store.getState().snapshot.preferences.celebrationsEnabled, true);
});
test('account change during profile mutation cannot equip another account or leave saving stuck', async () => {
  const pending = deferred(); const { store } = fixture(() => pending.promise); store.setState({ snapshot: snapshot(), catalogue });
  const task = store.getState().save({ preferences: { celebrationsEnabled: false } }); store.getState().setOwner('other'); pending.resolve(snapshot(2)); await task;
  assert.equal(store.getState().snapshot, null); assert.equal(store.getState().saving, false);
});
test('epoch transition clears old collections and acknowledgements never grant XP', async () => {
  const { store } = fixture(id => id === 'get_my_progression' ? snapshot(1, 0, 'new-epoch') : id === 'get_progression_catalog' ? catalogue : { success: true });
  store.setState({ snapshot: snapshot(15, 180), achievements: [{ id: 'old-earned' }], receipts: { old: receipt() }, catalogue }); await store.getState().refresh();
  assert.equal(store.getState().snapshot.epochId, 'new-epoch'); assert.equal(store.getState().snapshot.overall.xp, 0); assert.equal(store.getState().achievements.length, 0); assert.equal(Object.keys(store.getState().receipts).length, 0);
  await store.getState().acknowledge(['source']); assert.equal(store.getState().snapshot.overall.xp, 0);
});
test('an award arriving during a collection fetch invalidates that response and queues one fresh read', async () => {
  const old = deferred(); let reads = 0;
  const { store } = fixture(id => id === 'list_my_achievements' ? ++reads === 1 ? old.promise : { items: [{ id: 'earned-now', earned: true }], nextCursor: null } : id === 'get_my_progression' ? snapshot(2, 150) : catalogue);
  store.setState({ snapshot: snapshot(1, 112), catalogue }); const pending = store.getState().loadCollection('achievements');
  await store.getState().refresh(); old.resolve({ items: [{ id: 'stale-locked', earned: false }], nextCursor: null }); await pending; await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(reads, 2); assert.equal(store.getState().achievements[0].id, 'earned-now'); assert.equal(store.getState().collectionLoading.achievements, false);
});
test('changing receipt filters rejects an old page and preserves the new exact mode/topic request', async () => {
  const old = deferred(); const { store, calls } = fixture((id, args) => args.mode === 'practice' ? { items: [{ ...receipt(), sourceId: 'filtered' }], nextCursor: null } : old.promise);
  store.setState({ snapshot: snapshot(), catalogue }); const first = store.getState().loadCollection('history'); await store.getState().setHistoryFilters({ mode: 'practice', topicId: 'topic-uuid' });
  old.resolve({ items: [{ ...receipt(), sourceId: 'old' }], nextCursor: null }); await first;
  assert.equal(store.getState().history[0].sourceId, 'filtered'); assert.equal(calls.at(-1)[1].topicId, 'topic-uuid'); assert.equal(store.getState().historyFilters.mode, 'practice');
});
test('older public projection revisions cannot undo a newer saved visible identity', async () => {
  const { store } = fixture(() => ({ userId: 'player', visible: true, revision: 1, title: null })); store.setState({ publicPlayers: { 'player:identity': { userId: 'player', visible: true, revision: 3, title: { id: 'earned' } } } });
  await store.getState().publicPlayer('player'); assert.equal(store.getState().publicPlayers['player:identity'].title.id, 'earned');
});

test('an older batched topic response cannot undo a newer correction with a lower XP balance', async () => {
  const { store } = fixture(() => ({ items: [{ topicId: 'topic', revision: 3, progress: progress(180) }], nextCursor: null }));
  store.setState({ topics: [{ topicId: 'topic', revision: 4, progress: progress(120) }] });
  await store.getState().loadTopicIds(['topic']); assert.equal(store.getState().topics[0].progress.xp, 120); assert.equal(store.getState().topics[0].revision, 4);
});

test('opening a previously loaded collection rechecks access before displaying saved achievements', async () => {
  const pending = deferred();
  const { store } = fixture(() => pending.promise);
  const visible = { userId: 'player', visible: true, revision: 5, canViewTopics: true, canViewAchievements: true };
  store.setState({ publicPlayers: { 'player:identity': visible, 'player:topics': { ...visible, topics: [{}] },
    'player:achievements': { ...visible, achievements: [{ id: 'prior' }] } } });
  const update = store.getState().publicPlayer('player', 'achievements', true);
  assert.equal(store.getState().publicPlayers['player:achievements'], undefined);
  pending.resolve({ userId: 'player', revision: 6, visible: false, canViewAchievements: false, canViewTopics: false });
  await update;
  assert.equal(store.getState().publicPlayers['player:identity'].visible, false);
  assert.equal(store.getState().publicPlayers['player:topics'], undefined);
  assert.equal(store.getState().publicPlayers['player:achievements'], undefined);
});

test('an older public preview cannot replace a new private permission check', async () => {
  const earlier = deferred(), fresh = deferred();
  let count = 0;
  const { store } = fixture(() => ++count === 1 ? earlier.promise : fresh.promise);
  const visible = { userId: 'player', visible: true, revision: 7, canViewAchievements: true };
  store.setState({ publicPlayers: { 'player:identity': visible } });
  const preview = store.getState().publicPlayer('player', 'achievements');
  const open = store.getState().publicPlayer('player', 'achievements', true);
  assert.equal(count, 2);
  fresh.resolve({ ...visible, revision: 8, canViewAchievements: false });
  await open;
  earlier.resolve({ ...visible, achievements: [{ id: 'private' }] });
  await preview;
  assert.equal(store.getState().publicPlayers['player:identity'].canViewAchievements, false);
  assert.equal(store.getState().publicPlayers['player:achievements'], undefined);
});
