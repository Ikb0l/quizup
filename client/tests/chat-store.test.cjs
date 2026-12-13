const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const crypto = require('node:crypto');
const zustand = require('zustand');
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
function fixture(handler, saved = new Map(), local = new Map()) {
  const path = __dirname + '/../src/stores/chatStore.ts';
  const calls = [], modules = new Map();
  const storage = map => ({ getItem: k => map.get(k) || null, setItem: (k, v) => map.set(k, v), removeItem: k => map.delete(k) });
  const load = file => {
    if (modules.has(file)) return modules.get(file);
    assert.ok(fs.existsSync(file), 'chat module must exist: ' + file);
    const exports = {}; modules.set(file, exports);
    vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
      { exports, crypto, Intl, sessionStorage: storage(saved), localStorage: storage(local),
        require(id) { if (id === 'zustand') return zustand; if (id.includes('nakama')) return { default: { rpc(...args) { calls.push(args); return handler(...args); } } };
          if (id.endsWith('.json')) return { default: JSON.parse(fs.readFileSync(require('node:path').resolve(require('node:path').dirname(file), id), 'utf8')) };
          if (id.startsWith('.')) return load(require('node:path').resolve(require('node:path').dirname(file), id + '.ts'));
          throw new Error(id); } });
    return exports;
  };
  return { store: load(path).useChatStore, calls, saved, local };
}
const peer = '11111111-1111-1111-1111-111111111111';
const conversation = { id: 'conversation', peerId: peer, peer: { userId: peer, displayName: 'Friend' }, permission: 'allowed', lastSequence: 0, readSequence: 0, unreadCount: 0 };
const page = (messages = [], more = null) => ({ conversation: { ...conversation, lastSequence: messages.at(-1)?.sequence || 0 }, messages, nextBefore: more, nextAfter: null });
const message = (sequence, requestId = 'request-' + sequence) => ({ id: 'message-' + sequence, sequence, conversationId: 'conversation', requestId, sender: { userId: peer }, body: 'Message ' + sequence, createdAt: '2026-09-08T12:00:00Z' });

test('edits and deletions update off-page quotes without adding old rows or reviving stale text', async () => {
  const original = { ...message(1), version: 1 };
  const reply = { ...message(18), replyTo: original };
  const edited = { ...original, body: 'Updated', version: 2 };
  const deleted = { ...edited, version: 3, body: '', deletedAt: '2026-09-08T12:01:00Z' };
  const changes = [edited, deleted, { ...reply, changeRevision: 21 }];
  const { store } = fixture(async (id, payload) => {
    if (id === 'get_direct_chat_context') return { available: true,
      conversation: { ...conversation, lastSequence: 18, lastRevision: 18 },
      messages: [reply], range: { start: 3, end: 18 }, nextBefore: 3, nextAfter: null };
    return { messages: [changes.shift()], nextChange: null, nextAfter: null,
      conversation: { ...conversation, lastSequence: 18, lastRevision: payload.changesAfter + 1 } };
  });
  store.getState().setOwner('owner'); await store.getState().open(peer);
  await store.getState().sync();
  assert.equal(store.getState().messages[0].replyTo.body, 'Updated');
  for (let i = 0; i < 2; i++) {
    await store.getState().sync();
    assert.deepEqual(Array.from(store.getState().messages, m => m.sequence), [18]);
    assert.equal(store.getState().messages[0].replyTo.body, '');
    assert.equal(store.getState().messages[0].replyTo.deletedAt, deleted.deletedAt);
  }
});

for (const direction of ['older', 'newer']) test('a delayed ' + direction + ' history page cannot restore an off-page deletion', async () => {
  const older = direction === 'older';
  const original = { ...message(older ? 1 : 18), version: 1 };
  const deleted = { ...original, version: 2, body: '', deletedAt: '2026-09-08T12:01:00Z' };
  const visible = older ? { ...message(18), replyTo: { ...original } } : message(1);
  const initial = { ...conversation, lastSequence: 18, lastRevision: 18 };
  const current = { ...initial, lastRevision: 19 };
  const pending = deferred();
  const cursors = [];
  const { store } = fixture(async (id, payload) => {
    if (id === 'get_direct_chat_context') return { conversation: initial, messages: [visible],
      range: { start: older ? 3 : 1, end: older ? 18 : 15 }, nextBefore: older ? 3 : null, nextAfter: older ? null : 15 };
    if (payload.changesAfter != null) return { conversation: current, messages: payload.changesAfter === 18 ? [deleted] : [], nextChange: null };
    cursors.push(payload.before ?? payload.after);
    if (cursors.length === 1) return pending.promise;
    return { conversation: current, messages: [deleted], nextBefore: null, nextAfter: null };
  });
  store.getState().setOwner('owner'); await store.getState().open(peer);
  const loading = older ? store.getState().loadOlder() : store.getState().loadNewer();
  await store.getState().sync();
  const exposed = [];
  const unsubscribe = store.subscribe(state => {
    if (state.messages.some(row => row.body === original.body || row.replyTo?.body === original.body)) exposed.push(true);
  });
  pending.resolve({ conversation: initial, messages: [original], nextBefore: null, nextAfter: null });
  await loading; await store.getState().sync(); unsubscribe();
  assert.deepEqual(exposed, []);
  assert.deepEqual(cursors, older ? [3,3] : [15,15]);
  assert.equal(store.getState().messages.find(row => row.id === original.id)?.deletedAt, deleted.deletedAt);
  assert.equal(store.getState().syncedRevision, 19);
});

test('context navigation preserves unread gaps, pages forward and keeps unrelated catch-up messages outside old history', async () => {
  const current = { ...conversation, lastSequence: 100, lastRevision: 100, readSequence: 10 };
  const { store, calls } = fixture((id, payload) => {
    if (id === 'get_direct_chat_context') return Promise.resolve({ available: true, conversation: current,
      messages: [message(60), message(61)], targetId: 'message-60', firstUnreadSequence: 11, readBase: 10,
      range: { start: 60, end: 61 }, nextBefore: 60, nextAfter: 61 });
    if (id === 'read_direct_chat') return Promise.resolve({ sequence: payload.sequence });
    if (id === 'list_direct_chats') return Promise.resolve({ conversations: [], unreadCount: 90, nextCursor: null });
    if (payload.after === 61) return Promise.resolve({ conversation: { ...current, lastSequence: 101, lastRevision: 102 },
      messages: [message(62), message(63)], nextAfter: 63 });
    return Promise.resolve({ conversation: { ...current, lastSequence: 101, lastRevision: 102 }, messages: [
      { ...message(60), body: 'Edited while away', version: 2 }, message(101)], nextChange: null, nextAfter: null });
  });
  store.getState().setOwner('owner'); await store.getState().open(peer);
  await store.getState().markRead(61, 60);
  assert.equal(calls.filter(([id]) => id === 'read_direct_chat').length, 0, 'unfetched messages 11–59 stay unread');
  await store.getState().sync();
  assert.deepEqual(Array.from(store.getState().messages, m => m.sequence), [60, 61]);
  assert.equal(store.getState().messages[0].body, 'Edited while away');
  assert.equal(store.getState().conversation.lastSequence, 101);
  await store.getState().loadNewer();
  assert.deepEqual(Array.from(store.getState().messages, m => m.sequence), [60, 61, 62, 63]);
  assert.equal(store.getState().historyRange.end, 63);
});

test('automatic read advances only from the first unread range through messages actually visible', async () => {
  const { store, calls } = fixture((id, payload) => id === 'get_direct_chat_context' ? Promise.resolve({ available: true,
    conversation: { ...conversation, lastSequence: 90, readSequence: 5, lastRevision: 90 }, messages: [message(40), message(41), message(42)],
    targetId: 'message-40', firstUnreadSequence: 40, readBase: 39, range: { start: 40, end: 42 }, nextBefore: 40, nextAfter: 42 })
    : id === 'read_direct_chat' ? Promise.resolve({ sequence: payload.sequence })
    : Promise.resolve({ conversations: [], unreadCount: 50, nextCursor: null }));
  store.getState().setOwner('owner'); await store.getState().open(peer);
  await store.getState().markRead(42, 42);
  assert.equal(calls.filter(([id]) => id === 'read_direct_chat').length, 0, 'cannot skip unread rows above the viewport');
  await store.getState().markRead(41, 40);
  assert.equal(calls.find(([id]) => id === 'read_direct_chat')[1].sequence, 41);
  await store.getState().markRead(42, 42);
  assert.equal(store.getState().conversation.readSequence, 42);
});

test('personal removal hides a quote, rejects an older history response and removes an omitted inbox row', async () => {
  const oldPage = deferred(), original = message(1), reply = { ...message(2), replyTo: original };
  let hidden = false;
  const current = () => ({ ...conversation, stateVersion: hidden ? 1 : 0, clearedThrough: 0, draftEpoch: 0, lastSequence: 2, lastRevision: hidden ? 3 : 2 });
  const { store } = fixture((id, payload) => {
    if (id === 'manage_direct_chat') { hidden = true; return Promise.resolve({ conversation: current(), duplicate: false }); }
    if (id === 'list_direct_chats') return Promise.resolve({ conversations: [], unreadCount: 0, nextCursor: null });
    if (payload.before) return oldPage.promise;
    return Promise.resolve({ ...page(hidden ? [{ ...reply, replyTo: { id: original.id, unavailable: true } }] : [original, reply], 1),
      conversation: current(), removedIds: hidden ? [original.id] : [] });
  });
  store.getState().setOwner('owner'); await store.getState().open(peer);
  const older = store.getState().loadOlder();
  store.setState({ conversations: [current()] });
  store.getState().prepareManagement(current(), 'hide_message', original.id);
  assert.equal(await store.getState().confirmManagement(), true);
  assert.equal(store.getState().messages.some(m => m.id === original.id), false);
  assert.equal(store.getState().messages.find(m => m.id === reply.id).replyTo.unavailable, true);
  oldPage.resolve({ ...page([original]), conversation: { ...current(), stateVersion: 0 } }); await older;
  assert.equal(store.getState().messages.some(m => m.id === original.id), false);
  await store.getState().refreshInbox(); assert.equal(store.getState().conversations.length, 0);
});

test('a lost clear response retries the same boundary and identity after a later message arrives', async () => {
  let cleared = false, newer = false, attempts = 0;
  const requests = [];
  const current = () => ({ ...conversation, stateVersion: cleared ? 1 : 0, clearedThrough: cleared ? 1 : 0, draftEpoch: 0,
    lastSequence: newer ? 2 : 1, lastRevision: newer ? 3 : cleared ? 2 : 1 });
  const { store } = fixture((id, payload) => {
    if (id === 'manage_direct_chat') {
      requests.push(payload); cleared = true;
      return ++attempts === 1 ? Promise.reject(new Error('Response lost')) : Promise.resolve({ conversation: current(), duplicate: true });
    }
    if (id === 'list_direct_chats') return Promise.resolve({ conversations: [current()], unreadCount: 0, nextCursor: null });
    return Promise.resolve({ ...page(newer ? [message(2)] : cleared ? [] : [message(1)]), conversation: current() });
  });
  store.getState().setOwner('owner'); await store.getState().open(peer);
  store.getState().setDraft('Keep my draft');
  store.getState().prepareManagement(current(), 'clear');
  assert.equal(await store.getState().confirmManagement(), false);
  newer = true; await store.getState().sync();
  assert.equal(await store.getState().confirmManagement(), true);
  assert.equal(requests.length, 2); assert.deepEqual(requests[0], requests[1]);
  assert.equal(requests[1].through, 1); assert.equal(requests[1].version, 0);
  assert.equal(store.getState().drafts[peer], 'Keep my draft');
  assert.ok(!store.getState().messages.some(m => m.sequence === 1));
  await store.getState().sync(); assert.ok(store.getState().messages.some(m => m.sequence === 2));
});

test('inbox views discard stale pages and an uncertain preference retries its original request', async () => {
  const old = deferred(), requests = []; let calls = 0;
  const archived = { ...conversation, stateVersion: 1, archived: true, unreadReminder: true, unreadCount: 0 };
  const { store } = fixture((id, payload) => {
    if (id === 'manage_direct_chat') {
      requests.push(payload);
      return ++calls === 1 ? Promise.reject(new Error('Response lost')) : Promise.resolve({ conversation: archived });
    }
    if ((id === 'get_direct_chat' || id === 'get_direct_chat_context')) return Promise.resolve({ ...page(), conversation: archived });
    if (payload.view === 'all' && !calls) return old.promise;
    return Promise.resolve({ conversations: payload.view === 'archived' ? [archived] : [], unreadCount: 0, archivedCount: 1, nextCursor: null });
  });
  store.getState().setOwner('owner'); const first = store.getState().refreshInbox();
  await store.getState().setInboxView('archived');
  old.resolve({ conversations: [conversation], unreadCount: 4, nextCursor: null }); await first;
  assert.equal(store.getState().inboxView, 'archived'); assert.equal(store.getState().unreadCount, 0);
  assert.equal(store.getState().conversations[0].archived, true);
  assert.equal(await store.getState().setPreference(archived, 'mute', 'forever'), false);
  assert.equal(await store.getState().retryPreference(), true);
  assert.deepEqual(requests[0], requests[1]);
  store.getState().setOwner('different'); assert.equal(store.getState().preference, null);
});

test('a delayed preference response cannot remove a newer archived row from the selected view', async () => {
  const pending = deferred(), refresh = deferred();
  const newer = { ...conversation, stateVersion: 2, archived: true };
  const { store } = fixture(id => id === 'manage_direct_chat' ? pending.promise : refresh.promise);
  store.getState().setOwner('owner');
  const changing = store.getState().setPreference(conversation, 'pin', true);
  store.setState({ inboxView: 'archived', conversations: [newer], memberStates: { [peer]: newer } });
  pending.resolve({ conversation: { ...conversation, stateVersion: 1, archived: false, pinnedAt: '2026-09-08' } });
  await changing;
  assert.equal(store.getState().conversations.length, 1);
  assert.equal(store.getState().conversations[0].stateVersion, 2);
  refresh.resolve({ conversations: [newer], unreadCount: 0, nextCursor: null });
});

test('account changes discard late private history, drafts and receipts', async () => {
  const pending = deferred(); const { store } = fixture(() => pending.promise);
  store.getState().setOwner('first'); const opening = store.getState().open(peer);
  store.getState().setDraft('Private draft'); store.getState().setOwner('second');
  pending.resolve(page([message(1)])); await opening;
  assert.equal(store.getState().messages.length, 0); assert.equal(store.getState().peerId, null);
  assert.equal(Object.keys(store.getState().drafts).length, 0);
});
test('lost-response retries keep the original body and ID, suppress double sends and recover after reload', async () => {
  const pending = deferred(); let sends = 0;
  const first = fixture(id => (id === 'get_direct_chat' || id === 'get_direct_chat_context') ? Promise.resolve(page()) : ++sends === 1 ? pending.promise : Promise.resolve({}));
  first.store.getState().setOwner('owner'); await first.store.getState().open(peer);
  first.store.getState().setDraft('Hello'); const sending = first.store.getState().send(); await first.store.getState().send();
  assert.equal(sends, 1); pending.reject(new Error('Response lost')); await sending;
  const outbox = first.store.getState().outbox[0]; assert.equal(outbox.status, 'failed');
  const second = fixture((id, payload) => (id === 'get_direct_chat' || id === 'get_direct_chat_context') ? Promise.resolve(page())
    : id === 'send_direct_message' ? Promise.resolve({ message: { ...message(1, payload.requestId), sender: { userId: 'owner' }, body: payload.body }, duplicate: true })
    : Promise.resolve({ conversations: [], unreadCount: 0, nextCursor: null }), first.saved);
  second.store.getState().setOwner('owner'); await second.store.getState().open(peer);
  second.store.getState().setDraft('Another draft'); await second.store.getState().retry(outbox.requestId);
  const retry = second.calls.find(([id]) => id === 'send_direct_message')[1];
  assert.equal(retry.requestId, outbox.requestId); assert.equal(retry.body, 'Hello');
  assert.equal(second.store.getState().outbox.length, 0); assert.equal(second.store.getState().messages.length, 1);
  assert.equal(second.store.getState().drafts[peer], 'Another draft');
});
test('earlier-message failures preserve the cursor, suppress duplicate clicks and discard late pages for another friend', async () => {
  const pending = deferred(); let older = 0;
  const { store, calls } = fixture((_id, payload) => payload.before ? ++older === 1 ? pending.promise : Promise.resolve(page([message(1), message(2)], null))
    : Promise.resolve(page([message(3), message(4)], 3)));
  store.getState().setOwner('owner'); await store.getState().open(peer);
  const loading = store.getState().loadOlder(); await store.getState().loadOlder(); assert.equal(older, 1);
  pending.reject(new Error('Offline')); await loading;
  assert.equal(store.getState().nextBefore, 3); assert.equal(store.getState().messages.length, 2);
  await store.getState().loadOlder(); assert.equal(store.getState().messages.length, 4);
  assert.equal(calls[1][1].before, calls[2][1].before);
  const old = deferred(); const second = fixture(() => old.promise).store;
  second.getState().setOwner('owner'); const opening = second.getState().open(peer); second.getState().close();
  old.resolve(page([message(1)])); await opening; assert.equal(second.getState().messages.length, 0);
});
test('catch-up pages every missing message after the saved cursor and only acknowledges fetched sequences', async () => {
  const read = deferred();
  const { store, calls } = fixture((id, payload) => id === 'read_direct_chat' ? read.promise
    : id === 'list_direct_chats' ? Promise.resolve({ conversations: [], unreadCount: 2, nextCursor: null })
    : payload.after === 2 ? Promise.resolve({ ...page([message(3), message(4)]), nextAfter: 4, conversation: { ...conversation, lastSequence: 6 } })
    : payload.after === 4 ? Promise.resolve(page([message(5), message(6)])) : Promise.resolve(page([message(1), message(2)])));
  store.getState().setOwner('owner'); await store.getState().open(peer);
  // A send receipt may appear ahead of the complete catch-up history.
  store.setState({ messages: [...store.getState().messages, message(6)] });
  await store.getState().sync();
  assert.deepEqual(Array.from(store.getState().messages, m => m.sequence), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(calls.filter(([id, p]) => (id === 'get_direct_chat' || id === 'get_direct_chat_context') && p.after != null).map(([, p]) => p.after), [2, 4]);
  const marking = store.getState().markRead(100); await store.getState().markRead(100);
  assert.equal(calls.filter(([id]) => id === 'read_direct_chat').length, 1);
  assert.equal(calls.find(([id]) => id === 'read_direct_chat')[1].sequence, 6);
  store.getState().close(); read.resolve({ sequence: 6 }); await marking;
  assert.equal(store.getState().conversation, null);
});
test('catch-up includes a new message when forward pagination reaches the tail first', async () => {
  const lateChange = deferred();
  const current = { ...conversation, lastSequence: 40, lastRevision: 40 };
  const { store } = fixture((id, payload) => {
    if (id === 'get_direct_chat_context') return Promise.resolve({ available: true, conversation: current,
      messages: Array.from({ length: 30 }, (_, i) => message(i + 1)), range: { start: 1, end: 30 },
      nextBefore: null, nextAfter: 30 });
    if (payload.after === 30) return Promise.resolve({ conversation: current,
      messages: Array.from({ length: 10 }, (_, i) => message(i + 31)), nextAfter: null });
    if (payload.changesAfter === 40) return lateChange.promise;
    throw new Error('Unexpected request');
  });
  store.getState().setOwner('owner'); await store.getState().open(peer);
  const syncing = store.getState().sync();
  await store.getState().loadNewer();
  lateChange.resolve({ conversation: { ...current, lastSequence: 41, lastRevision: 41 },
    messages: [message(41)], nextChange: null, nextAfter: null });
  await syncing;
  assert.deepEqual(Array.from(store.getState().messages, item => item.sequence),
    Array.from({ length: 41 }, (_, i) => i + 1));
  assert.equal(store.getState().syncedRevision, 41);
});
test('a refresh signal during the initial request catches up and a late send cannot cross accounts', async () => {
  const initial = deferred(); const sent = deferred(); let gets = 0;
  const { store } = fixture(id => (id === 'get_direct_chat' || id === 'get_direct_chat_context') ? ++gets === 1 ? initial.promise : Promise.resolve(page([message(2)]))
    : id === 'send_direct_message' ? sent.promise : Promise.resolve({ conversations: [], unreadCount: 0, nextCursor: null }));
  store.getState().setOwner('owner'); const opening = store.getState().open(peer); await store.getState().sync();
  initial.resolve(page([message(1)])); await opening; await Promise.resolve();
  assert.equal(gets, 2); assert.equal(store.getState().messages.length, 2);
  store.getState().setDraft('Private send'); const sending = store.getState().send();
  store.getState().setOwner('another'); sent.resolve({ message: message(3), duplicate: false }); await sending;
  assert.equal(store.getState().outbox.length, 0); assert.equal(store.getState().messages.length, 0);
});
test('successful catch-up allows a visible conversation to retry a read acknowledgement that failed offline', async () => {
  let reads = 0;
  const { store } = fixture((id, payload) => id === 'read_direct_chat' ? ++reads === 1 ? Promise.reject(new Error('Offline')) : Promise.resolve({ sequence: payload.sequence })
    : id === 'list_direct_chats' ? Promise.resolve({ conversations: [], unreadCount: 0, nextCursor: null })
    : Promise.resolve(page(payload.after != null ? [message(2)] : [message(1)])));
  store.getState().setOwner('owner'); await store.getState().open(peer);
  await store.getState().markRead(1); assert.equal(store.getState().readError, true);
  await store.getState().sync(); assert.equal(store.getState().readError, false);
  await store.getState().markRead(2); assert.equal(store.getState().conversation.readSequence, 2);
});

test('changed-message catch-up updates old text and reply previews without a late older page resurrecting it', async () => {
  const older = deferred();
  const original = { ...message(1), version: 1 };
  const reply = { ...message(2), version: 1, replyTo: { ...original } };
  const { store, calls } = fixture((_id, payload) => payload.before ? older.promise : payload.changesAfter != null
    ? Promise.resolve({ ...page([{ ...original, version: 2, deletedAt: '2026-09-08T12:01:00Z', body: '' }]),
      conversation: { ...conversation, lastSequence: 2, lastRevision: 3 }, nextChange: null })
    : Promise.resolve({ ...page([original, reply], 1), conversation: { ...conversation, lastSequence: 2, lastRevision: 2 } }));
  store.getState().setOwner('owner'); await store.getState().open(peer);
  const loading = store.getState().loadOlder(); await store.getState().sync();
  assert.equal(calls.find(([, payload]) => payload.changesAfter != null)?.[1].changesAfter, 2);
  older.resolve(page([original])); await loading;
  assert.equal(store.getState().messages[0].body, '');
  assert.equal(store.getState().messages[1].replyTo.body, '');
  assert.equal(store.getState().syncedRevision, 3);
});

test('an uncertain edit retries its original identity and version while late acknowledgements cannot cross accounts', async () => {
  const original = { ...message(1), sender: { userId: 'owner' }, version: 1 };
  const pending = deferred(); let attempts = 0;
  const { store, calls } = fixture((id, payload) => id === 'mutate_direct_message'
    ? ++attempts === 1 ? Promise.reject(new Error('Response lost')) : pending.promise
    : id === 'list_direct_chats' ? Promise.resolve({ conversations: [], unreadCount: 0, nextCursor: null })
    : Promise.resolve(page([original])));
  store.getState().setOwner('owner'); await store.getState().open(peer);
  assert.equal(await store.getState().changeMessage(original, 'edit', 'Corrected'), false);
  const changing = store.getState().changeMessage(original, 'edit', 'Corrected');
  await store.getState().changeMessage(original, 'edit', 'Corrected');
  const requests = calls.filter(([id]) => id === 'mutate_direct_message');
  assert.equal(requests.length, 2); assert.equal(requests[0][1].requestId, requests[1][1].requestId);
  assert.equal(requests[1][1].version, 1);
  store.getState().setOwner('another'); pending.resolve({ message: { ...original, version: 2, body: 'Corrected' } }); await changing;
  assert.equal(store.getState().messages.length, 0); assert.equal(store.getState().mutation, null);
});
test('conversation search discards a late response for the previous query', async () => {
  const old = deferred();
  const { store } = fixture((_id, payload) => payload.query === 'old' ? old.promise
    : Promise.resolve({ conversations: [{ ...conversation, peerId: 'new', peer: { displayName: 'New friend' } }], unreadCount: 0, nextCursor: null }));
  store.getState().setOwner('owner'); const searching = store.getState().setInboxQuery('old');
  await store.getState().setInboxQuery('new');
  old.resolve({ conversations: [conversation], unreadCount: 0, nextCursor: null }); await searching;
  assert.equal(store.getState().conversations.length, 1); assert.equal(store.getState().conversations[0].peerId, 'new');
});


test('drafts survive browser reopening, revalidate saved replies and clear on sign-out or remote deletion', async () => {
  let deleted = false, hidden = false;
  const handler = (id, payload) => {
    const current = { ...conversation, lastSequence: 1, stateVersion: deleted ? 2 : hidden ? 1 : 0, draftEpoch: deleted ? 1 : 0 };
    if (id === 'list_direct_chats') return Promise.resolve({ conversations: [current], unreadCount: 0, nextCursor: null });
    if (id === 'get_direct_chat_context') return Promise.resolve({ ...page(hidden ? [] : [message(1)]), conversation: current,
      available: !payload.messageId || !hidden, targetId: hidden ? null : message(1).id, range: { start: 1, end: 1 } });
    return Promise.resolve({ ...page(hidden ? [] : [message(1)]), conversation: current, removedIds: hidden ? [message(1).id] : [] });
  };
  const first = fixture(handler); first.store.getState().setOwner('owner'); await first.store.getState().open(peer);
  first.store.getState().setDraft('Keep this after reopening'); first.store.getState().setReply(message(1).id);
  const saved = [...first.local.values()].join(''); assert.ok(saved.includes('Keep this after reopening')); assert.ok(!saved.includes('Message 1'), 'no copied reply body');
  first.store.getState().setOwner(null, true);
  hidden = true;
  const second = fixture(handler, new Map(), first.local); second.store.getState().setOwner('owner'); await second.store.getState().open(peer);
  assert.equal(second.store.getState().drafts[peer], 'Keep this after reopening');
  assert.equal(second.store.getState().replyTarget, null); assert.equal(second.store.getState().replyUnavailable, true);
  await second.store.getState().send(); assert.equal(second.calls.some(([id]) => id === 'send_direct_message'), false);
  second.store.getState().setReply(null); deleted = true; await second.store.getState().sync();
  assert.equal(second.store.getState().drafts[peer], undefined);
  assert.ok(![...second.local.values()].join('').includes('Keep this after reopening'));
  second.store.getState().setDraft('A fresh draft after deletion');
  const third = fixture(handler, new Map(), first.local); third.store.getState().setOwner('owner'); await third.store.getState().open(peer);
  assert.equal(third.store.getState().drafts[peer], 'A fresh draft after deletion', 'current-epoch draft survives its first server response');
  third.store.getState().setOwner(null); assert.equal(first.local.size, 0);
});

test('local drafts remain bounded and corruption or denied storage leaves typing usable with a warning', async () => {
  const handler = () => Promise.resolve({ conversations: [], unreadCount: 0, nextCursor: null });
  const first = fixture(handler); first.store.getState().setOwner('owner');
  for (let i = 0; i < 60; i++) { first.store.setState({ peerId: crypto.randomUUID() }); first.store.getState().setDraft('Draft ' + i); }
  const restored = fixture(handler, new Map(), first.local); restored.store.getState().setOwner('owner');
  assert.equal(Object.keys(restored.store.getState().drafts).length, 50);
  const corrupt = new Map([['bk-chat-drafts:v1:owner', '{broken']]);
  const second = fixture(handler, new Map(), corrupt); second.store.getState().setOwner('owner'); second.store.setState({ peerId: peer });
  assert.equal(second.store.getState().draftStorageFailed, true); second.store.getState().setDraft('Still typing');
  assert.equal(second.store.getState().drafts[peer], 'Still typing'); assert.equal(second.store.getState().draftStorageFailed, true);
  const denied = new Map(); denied.set = () => { throw new Error('Storage denied'); };
  const third = fixture(handler, new Map(), denied); third.store.getState().setOwner('owner'); third.store.setState({ peerId: peer });
  third.store.getState().setDraft('In memory'); assert.equal(third.store.getState().drafts[peer], 'In memory'); assert.equal(third.store.getState().draftStorageFailed, true);
});

test('reaction retries preserve their desired state and version, and a late history page cannot erase newer reactions', async () => {
  const oldPage = deferred(); let attempts = 0;
  const original = { ...message(1), version: 1, changeRevision: 1, myReactionVersion: 0, reactions: [] };
  const reacted = { ...original, changeRevision: 2, myReactionVersion: 1, reactions: [{ userId: 'owner', displayName: 'Me', emoji: '👍🏽', version: 1 }] };
  const { store, calls } = fixture((id, payload) => id === 'set_direct_message_reaction' ? ++attempts === 1 ? Promise.reject(new Error('Lost response'))
    : Promise.resolve({ message: reacted, conversation: { ...conversation, lastSequence: 1, lastRevision: 2 }, duplicate: true })
    : id === 'list_direct_chats' ? Promise.resolve({ conversations: [], unreadCount: 0, nextCursor: null })
    : payload.before ? oldPage.promise : Promise.resolve({ ...page([attempts ? reacted : original], 1), conversation: { ...conversation, lastSequence: 1, lastRevision: attempts ? 2 : 1 } }));
  store.getState().setOwner('owner'); await store.getState().open(peer);
  const loading = store.getState().loadOlder();
  assert.equal(await store.getState().changeReaction(original.id, '👍🏽'), false);
  await Promise.resolve();
  assert.equal(await store.getState().retryReaction(), true);
  const requests = calls.filter(([id]) => id === 'set_direct_message_reaction');
  assert.deepEqual(requests[0][1], requests[1][1]); assert.equal(requests[1][1].version, 0);
  oldPage.resolve(page([original])); await loading;
  assert.equal(store.getState().messages[0].myReactionVersion, 1); assert.equal(store.getState().messages[0].reactions[0].emoji, '👍🏽');
  assert.equal(store.getState().messages[0].version, 1);
  assert.equal(store.getState().conversation.lastRevision, 2, 'late history cannot roll back the conversation snapshot');
});

test('sticker outbox preserves typed identity and reply across reload while retaining the ordinary draft', async () => {
  const initial = fixture(id => id === 'send_direct_message' ? Promise.reject(new Error('Lost response')) : Promise.resolve(page([message(1)])));
  initial.store.getState().setOwner('owner'); await initial.store.getState().open(peer);
  initial.store.getState().setDraft('Ordinary unfinished text'); initial.store.getState().setReply(message(1).id);
  assert.equal(await initial.store.getState().sendSticker('fluent-books', 1), true);
  assert.equal(initial.store.getState().drafts[peer], 'Ordinary unfinished text'); assert.equal(initial.store.getState().replyId, null);
  const pending = initial.store.getState().outbox[0];
  assert.equal(pending.body, ''); assert.equal(pending.kind, 'sticker'); assert.equal(pending.replyToId, message(1).id);
  const restored = fixture((id, payload) => id === 'send_direct_message' ? Promise.resolve({ message: { ...message(2, payload.requestId),
    body: '', kind: 'sticker', sender: { userId: 'owner' } }, duplicate: true })
    : id === 'list_direct_chats' ? Promise.resolve({ conversations: [], unreadCount: 0, nextCursor: null }) : Promise.resolve(page([message(1)])), initial.saved, initial.local);
  restored.store.getState().setOwner('owner'); await restored.store.getState().open(peer); await restored.store.getState().retry(pending.requestId);
  assert.equal(JSON.stringify(restored.calls.find(([id]) => id === 'send_direct_message')[1]), JSON.stringify(initial.calls.find(([id]) => id === 'send_direct_message')[1]));
  assert.equal(restored.store.getState().drafts[peer], 'Ordinary unfinished text'); assert.equal(restored.store.getState().outbox.length, 0);
  assert.equal(await restored.store.getState().sendSticker('https://outside.example/a.png', 1), false);
});

test('reading anchors keep their latest offset without notifying subscribers for the identical position', async () => {
  const { store } = fixture(() => Promise.resolve(page([message(1), message(2)])));
  store.getState().setOwner('owner'); await store.getState().open(peer);
  let updates = 0;
  const unsubscribe = store.subscribe(() => updates++);
  store.getState().rememberAnchor({ id: 'message-1', sequence: 1, offset: -12 });
  store.getState().rememberAnchor({ id: 'message-1', sequence: 1, offset: -12 });
  assert.equal(updates, 1);
  store.getState().rememberAnchor({ id: 'message-1', sequence: 1, offset: -24 });
  assert.equal(updates, 2);
  assert.equal(store.getState().readingAnchors[peer].offset, -24);
  store.getState().setOwner('different-owner');
  assert.equal(store.getState().readingAnchors[peer], undefined);
  unsubscribe();
});
