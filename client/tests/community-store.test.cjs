const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const zustand = require('zustand');
const crypto = require('node:crypto');
const deferred = () => { let resolve, reject; const promise = new Promise((a,b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
function moduleFixture(file, extra = {}) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(__dirname + '/../src/' + file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { exports, crypto, ...extra });
  return exports;
}
function fixture(handler) {
  const calls = [];
  const module = moduleFixture('stores/communityStore.ts', { require(id) { if (id === 'zustand') return zustand; if (id.includes('nakama')) return { default: { rpc(name, payload) { calls.push({ name, payload }); return handler(name, payload); } } }; throw new Error(id); } });
  module.useCommunityStore.getState().setOwner('owner');
  return { ...module, store: module.useCommunityStore, calls };
}
const request = { view: 'feed', scope: 'following', limit: 20 };
const page = (ids, nextCursor = null) => ({ items: ids.map(id => ({ id })), pinned: [], snapshot: 'snapshot', nextCursor });
test('account changes and same-account sign-in cannot receive old reads or completed writes', async () => {
  const read = deferred(), write = deferred();
  const { store } = fixture(name => name === 'community_read' ? read.promise : write.promise);
  const loading = store.getState().read(request);
  const saving = store.getState().write({ operation: 'post_create', requestId: 'first' });
  store.getState().setOwner(null); store.getState().setOwner('owner');
  read.resolve(page(['private'])); write.resolve({ success: true, id: 'private' });
  await loading; await assert.rejects(saving, /COMMUNITY_ACCOUNT_CHANGED/);
  assert.equal(Object.keys(store.getState().entries).length, 0);
  assert.equal(Object.keys(store.getState().pending).length, 0);
});
test('invalidating blocks clears visible content and rejects an in-flight read even after a newer read starts', async () => {
  const old = deferred(); let count = 0;
  const { store, communityKey } = fixture(() => ++count === 2 ? old.promise : Promise.resolve(page(count === 1 ? ['blocked'] : ['safe'])));
  await store.getState().read(request); const loading = store.getState().read(request, false, true);
  store.getState().invalidate(true); assert.equal(Object.keys(store.getState().entries).length, 0);
  await store.getState().read(request); old.resolve(page(['blocked'])); await loading;
  assert.equal(store.getState().entries[communityKey(request)].data.items[0].id, 'safe');
});
test('pagination deduplicates overlapping IDs and failed pages retain cursor for retry', async () => {
  let fail = true;
  const { store, communityKey } = fixture((_, payload) => payload.cursor ? fail ? Promise.reject(new Error('offline')) : Promise.resolve(page(['a', 'b'])) : Promise.resolve(page(['a'], 'next')));
  await store.getState().read(request); await store.getState().read(request, true);
  assert.equal(store.getState().entries[communityKey(request)].data.nextCursor, 'next');
  fail = false; await store.getState().read(request, true);
  assert.equal(store.getState().entries[communityKey(request)].data.items.map(x => x.id).join(','), 'a,b');
});
test('desired-state reaction writes suppress duplicates without invalidating the feed on success', async () => {
  const pending = deferred();
  const { store, calls, communityKey } = fixture(name => name === 'community_write' ? pending.promise : Promise.resolve(page(['a'])));
  await store.getState().read(request);
  const payload = { operation: 'reaction', targetId: 'a', targetType: 'post', reaction: 'helpful', requestId: 'retry-stable' };
  const save = store.getState().write(payload); await assert.rejects(store.getState().write(payload), /BUSY/);
  pending.resolve({ success: true }); await save;
  assert.equal(calls.filter(c => c.name === 'community_write').length, 1);
  assert.equal(store.getState().entries[communityKey(request)].stale, false);
  assert.equal(store.getState().entries[communityKey(request)].data.items[0].myReaction, 'helpful');
});
test('unavailable responses revoke cached content; wrapped errors preserve rate-limit seconds', async () => {
  let fail = false;
  const { store, communityKey, communityError } = fixture(() => fail ? Promise.reject(new Error('rpc failed: COMMUNITY_UNAVAILABLE')) : Promise.resolve(page(['private'])));
  await store.getState().read(request); fail = true; await store.getState().read(request, false, true);
  assert.equal(store.getState().entries[communityKey(request)].data, undefined);
  assert.equal(communityError(new Error('rpc: COMMUNITY_RATE_LIMIT:57')), 'COMMUNITY_RATE_LIMIT:57');
});
test('drafts survive retries with stable IDs, isolate accounts/destinations and retain stale revision', () => {
  const storage = new Map();
  const module = moduleFixture('lib/community-drafts.ts', { localStorage: { getItem: key => storage.get(key), setItem: (key,value) => storage.set(key,value), removeItem: key => storage.delete(key) } });
  const draft = module.prepareCommunityDraft({ title: 'Hello', body: 'Draft text', topicId: 'science', language: 'en', revision: 2, requestId: 'initial' });
  module.saveCommunityDraft('alice', 'edit:post', draft);
  const restored = module.readCommunityDraft('alice', 'edit:post');
  assert.equal(module.prepareCommunityDraft(restored).requestId, draft.requestId);
  assert.equal(restored.revision, 2);
  assert.equal(module.readCommunityDraft('bob', 'edit:post'), null);
  assert.equal(module.readCommunityDraft('alice', 'new:post'), null);
  assert.notEqual(module.prepareCommunityDraft({ ...restored, body: 'Changed' }).requestId, draft.requestId);
  // Typing updates local storage before a new submission gets its own ID.
  for (const edit of [{ body: 'Unsaved replacement' }, { title: 'Hello ' }, { images: [{ id: 'photo', alt: 'new' }] }]) {
    module.saveCommunityDraft('alice', 'edit:post', { ...restored, ...edit });
    assert.equal(module.clearCommunityDraftIfUnchanged('alice', 'edit:post', draft), false);
  }
  const replacement = module.prepareCommunityDraft({ ...restored, body: 'Replacement text' });
  module.saveCommunityDraft('alice', 'edit:post', replacement);
  assert.equal(module.clearCommunityDraftIfUnchanged('alice', 'edit:post', draft), false);
  assert.equal(module.readCommunityDraft('alice', 'edit:post').body, 'Replacement text');
  assert.equal(module.clearCommunityDraftIfUnchanged('alice', 'edit:post', replacement), true);
  assert.equal(module.readCommunityDraft('alice', 'edit:post'), null);
});
test('community navigation replaces feed modes, keeps return history and encodes only internal anchors', () => {
  const calls = [];
  const window = { location: { hash: '#/community' }, history: { state: { discoveryNavigation: true, screenScroll: { feed: 900 } }, pushState(...args) { calls.push(['push', ...args]); }, replaceState(...args) { calls.push(['replace', ...args]); } }, dispatchEvent() {} };
  const module = moduleFixture('lib/community-navigation.ts', { window, Event: class Event {} });
  module.openCommunity('discover', true); module.openCommunity(module.communityPostPath('post', 'reply'));
  assert.equal(calls[0][0], 'replace'); assert.equal(calls[0][1].screenScroll.feed, 900);
  assert.equal(calls[1][0], 'push'); assert.equal(calls[1][3], '#/activity/posts/post?comment=reply');
  assert.equal(calls[1][1].discoveryNavigation, true); assert.equal(calls[1][1].parentTab, 'activity');
});

test('direct feed switches keep their safe fallback and legacy post edits keep their origin', () => {
  const calls = [];
  const window = { location: { hash: '#/community/posts/post' }, history: { state: null, pushState(...args) { calls.push(args); }, replaceState(...args) { calls.push(args); } }, dispatchEvent() {} };
  const module = moduleFixture('lib/community-navigation.ts', { window, Event: class Event {} });
  module.openCommunity('discover', true);
  assert.equal(calls[0][0].discoveryNavigation, undefined);
  assert.equal(calls[0][0].parentTab, 'activity');
  module.openCommunity('posts/post/edit');
  assert.equal(calls[1][0].communityEditOrigin, 'post');
  assert.equal(calls[1][0].discoveryNavigation, true);
});

test('refresh preserves the already-read page depth while deduplicating fresh results', async () => {
  const { store, communityKey, calls } = fixture((_, payload) => payload.cursor ? Promise.resolve(page(['c', 'd'])) : Promise.resolve(page(['a', 'b'], 'next')));
  const query = { ...request, limit: 2 };
  await store.getState().read(query); await store.getState().read(query, true);
  assert.equal(store.getState().entries[communityKey(query)].data.items.length, 4);
  store.getState().invalidate(); await store.getState().read(query);
  assert.equal(store.getState().entries[communityKey(query)].data.items.length, 4);
  assert.equal(calls.length, 4);
});

test('comment cursor requests omit null consistently and preserve pinned posts across feed pages', async () => {
  const { store, communityKey, calls } = fixture((_, payload) => Promise.resolve(payload.cursor ? page(['b']) : { ...page(['a'], 'next'), pinned: [{ id: 'pin' }] }));
  const comments = { view: 'comments', postId: 'p', rootId: null };
  await store.getState().read(comments); await store.getState().read(comments, true);
  assert.equal('rootId' in calls[0].payload, false); assert.equal('rootId' in calls[1].payload, false);
  await store.getState().read(request); await store.getState().read(request, true);
  assert.equal(store.getState().entries[communityKey(request)].data.pinned[0].id, 'pin');
});

test('uncertain mutation retries preserve the exact receipt across other actions and account scopes', () => {
  const { createCommunityWriteRetry } = moduleFixture('lib/community-write-retry.ts');
  const retry = createCommunityWriteRetry();
  const deletion = { operation: 'post_delete', targetId: 'post', expectedRevision: 3 };
  const first = retry.prepare('alice', deletion);
  retry.prepare('alice', { operation: 'bookmark', targetId: 'other', value: true });
  assert.equal(retry.prepare('alice', { expectedRevision: 3, targetId: 'post', operation: 'post_delete' }).requestId, first.requestId);
  assert.notEqual(retry.prepare('bob', deletion).requestId, first.requestId);
  assert.notEqual(retry.prepare('alice', { ...deletion, expectedRevision: 4 }).requestId, first.requestId);
  retry.complete('alice', first);
  assert.notEqual(retry.prepare('alice', deletion).requestId, first.requestId, 'a later confirmed action gets a new receipt');
});
test('preference retries snapshot submitted fields and do not confuse changed choices with response-loss replay', () => {
  const { createCommunityWriteRetry } = moduleFixture('lib/community-write-retry.ts');
  const retry = createCommunityWriteRetry();
  const intent = { operation: 'preferences', expectedRevision: 2, publicTopicIds: ['science'], notifications: { replies: true, comments: true, moderation: false } };
  const saved = retry.prepare('alice', intent);
  intent.publicTopicIds.push('history');
  assert.equal(saved.publicTopicIds.length, 1, 'pending payload stays immutable when UI choices change');
  assert.notEqual(retry.prepare('alice', intent).requestId, saved.requestId);
  assert.equal(retry.prepare('alice', { ...intent, publicTopicIds: ['science'], notifications: { moderation: false, comments: true, replies: true } }).requestId, saved.requestId);
});

test('photo drafts persist bounded references only and retry identity includes photo descriptions and order', () => {
  const values = new Map();
  const localStorage = { getItem: key => values.get(key) || null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
  const { saveCommunityDraft, readCommunityDraft, prepareCommunityDraft } = moduleFixture('lib/community-drafts.ts', { localStorage });
  const draft = { title: '', body: '', topicId: 'topic', language: 'en', requestId: 'initial', images: [{ id: 'photo-1', width: 640, height: 480, alt: 'A diagram', dataUrl: 'data:image/jpeg;base64,secret' }, { id: 'photo-2', width: 480, height: 640, alt: '' }], raw: 'secret' };
  const prepared = prepareCommunityDraft(draft);
  assert.equal(prepareCommunityDraft(prepared).requestId, prepared.requestId);
  assert.notEqual(prepareCommunityDraft({ ...prepared, images: [...prepared.images].reverse() }).requestId, prepared.requestId);
  assert.notEqual(prepareCommunityDraft({ ...prepared, images: [{ ...prepared.images[0], alt: 'Updated description' }] }).requestId, prepared.requestId);
  assert.equal(saveCommunityDraft('owner', 'new', prepared), true);
  assert.equal([...values.values()][0].includes('secret'), false);
  assert.equal(readCommunityDraft('owner', 'new').images[0].alt, 'A diagram');
  assert.equal(readCommunityDraft('other', 'new'), null);
});

const fullPost = (id = 'a') => ({ id, myReaction: null, reactionCounts: { like: 3, helpful: 2, celebrate: 0 }, bookmarked: false });
const reactionIntent = { operation: 'reaction', targetId: 'a', targetType: 'post', reaction: 'like', requestId: 'like-receipt' };
test('optimistic reactions reconcile canonical counts across feed, pins and detail while preserving unrelated entries', async () => {
  const pending = deferred();
  const { store, communityKey, calls } = fixture((name, payload) => name === 'community_write' ? pending.promise : Promise.resolve(payload.view === 'post' ? { post: fullPost() } : payload.view === 'config' ? { enabled: true } : { ...page([]), items: [fullPost(), fullPost('b')], pinned: [fullPost()] }));
  const detail = { view: 'post', postId: 'a' }, config = { view: 'config' };
  for (const query of [request, detail, config]) await store.getState().read(query);
  const oldConfig = store.getState().entries[communityKey(config)], other = store.getState().entries[communityKey(request)].data.items[1], version = store.getState().version;
  const saving = store.getState().write(reactionIntent);
  assert.equal(store.getState().entries[communityKey(request)].data.items[0].reactionCounts.like, 4);
  assert.equal(store.getState().entries[communityKey(detail)].data.post.myReaction, 'like');
  pending.resolve({ success: true, interaction: { myReaction: 'like', reactionCounts: { like: 8, helpful: 2, celebrate: 1 } } }); await saving;
  assert.equal(store.getState().entries[communityKey(request)].data.pinned[0].reactionCounts.like, 8);
  assert.equal(store.getState().entries[communityKey(detail)].data.post.reactionCounts.like, 8);
  assert.equal(store.getState().entries[communityKey(config)], oldConfig);
  assert.equal(store.getState().entries[communityKey(request)].data.items[1], other);
  assert.equal(store.getState().version, version);
  assert.equal(calls.filter(call => call.name === 'community_read').length, 3);
});
test('failed reaction rolls back only its fields while a concurrent bookmark stays saved', async () => {
  const pending = deferred();
  const { store, communityKey } = fixture((name, payload) => name === 'community_read' ? Promise.resolve({ ...page([]), items: [fullPost()] }) : payload.operation === 'reaction' ? pending.promise : Promise.resolve({ success: true }));
  await store.getState().read(request);
  const saving = store.getState().write(reactionIntent);
  await store.getState().write({ operation: 'bookmark', targetId: 'a', value: true, requestId: 'save' });
  pending.reject(new Error('offline')); await assert.rejects(saving, /offline/);
  const post = store.getState().entries[communityKey(request)].data.items[0];
  assert.equal(post.bookmarked, true); assert.equal(post.myReaction, null); assert.equal(post.reactionCounts.like, 3);
});
test('a slow refresh or pagination cannot overwrite a reaction confirmed after its request began', async () => {
  for (const append of [false, true]) {
    const pending = deferred(); let count = 0;
    const { store, communityKey } = fixture(name => name === 'community_write' ? Promise.resolve({ success: true, interaction: { myReaction: 'like', reactionCounts: { like: 9, helpful: 2, celebrate: 0 } } }) : ++count === 1 ? Promise.resolve({ ...page([], 'next'), items: [fullPost()] }) : pending.promise);
    await store.getState().read(request);
    const reading = store.getState().read(request, append, !append);
    await store.getState().write(reactionIntent);
    pending.resolve({ ...page([]), items: [fullPost(), fullPost('b')] }); await reading;
    const data = store.getState().entries[communityKey(request)].data;
    assert.equal(data.items.length, 2); assert.equal(data.items[0].myReaction, 'like'); assert.equal(data.items[0].reactionCounts.like, 9);
  }
});
test('a refresh finishing during a pending reaction preserves its feedback and failure rolls back afterwards', async () => {
  const pending = deferred();
  const { store, communityKey } = fixture(name => name === 'community_write' ? pending.promise : Promise.resolve({ ...page([]), items: [fullPost()] }));
  await store.getState().read(request);
  const saving = store.getState().write(reactionIntent);
  await store.getState().read(request, false, true);
  assert.equal(store.getState().entries[communityKey(request)].data.items[0].myReaction, 'like');
  pending.reject(new Error('offline')); await assert.rejects(saving);
  assert.equal(store.getState().entries[communityKey(request)].data.items[0].myReaction, null);
});
test('unbookmark removes only the confirmed saved row; a failed remove keeps it and other feeds keep the post', async () => {
  for (const fail of [false, true]) {
    const pending = deferred(), saved = { ...request, scope: 'saved' };
    const { store, communityKey } = fixture(name => name === 'community_write' ? pending.promise : Promise.resolve({ ...page([]), items: [{ ...fullPost(), bookmarked: true }] }));
    await store.getState().read(request); await store.getState().read(saved);
    const saving = store.getState().write({ operation: 'bookmark', targetId: 'a', value: false, requestId: 'unsave' });
    assert.equal(store.getState().entries[communityKey(saved)].data.items.length, 1);
    if (fail) { pending.reject(new Error('offline')); await assert.rejects(saving); } else { pending.resolve({ success: true }); await saving; }
    assert.equal(store.getState().entries[communityKey(saved)].data.items.length, fail ? 1 : 0);
    assert.equal(store.getState().entries[communityKey(request)].data.items.length, 1);
  }
});
test('comment reactions update reply anchors without changing the containing post', async () => {
  const { store, communityKey } = fixture(name => name === 'community_write' ? Promise.resolve({ success: true }) : Promise.resolve({ ...page([]), items: [fullPost()], anchorRoot: fullPost('root') }));
  const comments = { view: 'comments', postId: 'post' };
  await store.getState().read(comments); await store.getState().read(request);
  const before = store.getState().entries[communityKey(request)];
  await store.getState().write({ ...reactionIntent, targetType: 'comment', targetId: 'root' });
  assert.equal(store.getState().entries[communityKey(comments)].data.anchorRoot.myReaction, 'like');
  assert.equal(store.getState().entries[communityKey(request)], before);
});

test('leaving a thread retires pending reads and the next visit drops deleted posts from cached feeds', async () => {
  const delayed = deferred();
  let deleted = false;
  const { store, communityKey } = fixture(async (_, payload) => {
    if (payload.view === 'feed') return page(['p', 'keep']);
    if (payload.view === 'comments') return delayed.promise;
    if (deleted) throw new Error('COMMUNITY_UNAVAILABLE');
    return { post: { id: 'p' } };
  });
  const saved = { ...request, scope: 'saved' };
  const detail = { view: 'post', postId: 'p' }, comments = { view: 'comments', postId: 'p' };
  const current = key => store.getState().entries[communityKey(key)];
  await store.getState().read(saved);
  await store.getState().read(detail);
  const pending = store.getState().read(comments);
  store.getState().releaseThread('p');
  delayed.resolve(page(['old']));
  await pending;
  assert.equal(current(comments), undefined);
  assert.equal(current(detail), undefined);
  deleted = true;
  await store.getState().read(detail);
  assert.equal(current(detail).error, 'COMMUNITY_UNAVAILABLE');
  assert.deepEqual(Array.from(current(saved).data.items, item => item.id), ['keep']);
});

test('a late feed page cannot restore a post that just became unavailable', async () => {
  const delayed = deferred();
  const { store, communityKey } = fixture(async (_, payload) => {
    if (payload.view === 'post') throw new Error('COMMUNITY_UNAVAILABLE');
    return payload.cursor ? delayed.promise : page(['p', 'q'], 'next');
  });
  await store.getState().read(request);
  const more = store.getState().read(request, true);
  await store.getState().read({ view: 'post', postId: 'p' });
  delayed.resolve(page(['r']));
  await more;
  const feed = store.getState().entries[communityKey(request)];
  assert.deepEqual(Array.from(feed.data.items, item => item.id), ['q']);
  assert.equal(feed.stale, true);
  assert.equal(feed.loading, false);
});
