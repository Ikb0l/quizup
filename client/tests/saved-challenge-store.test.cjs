const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const zustand = require('zustand');
const { randomUUID } = require('node:crypto');
const compiled = ts.transpileModule(fs.readFileSync(require.resolve('../src/stores/savedChallengeStore.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
function fixture(handler, storage = new Map()) {
  const exports = {}, calls = [];
  const localStorage = { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) };
  vm.runInNewContext(compiled, { exports, localStorage, crypto: { randomUUID }, Date, Map, Set, Number,
    require(id) { if (id === 'zustand') return zustand; if (id.includes('/nakama')) return { default: { rpc(name, payload) { calls.push({ name, payload }); return handler(name, payload); } } }; throw new Error(id); },
  });
  return { store: exports.useSavedChallengeStore, calls, storage };
}
const row = (id = 'challenge', overrides = {}) => ({ id, status: 'pending', categoryId: 'topic', topicName: 'Topic', questionCount: 3,
  creator: { id: 'owner', displayName: 'Owner' }, recipient: { id: 'friend', displayName: 'Friend' }, myRole: 'creator',
  myAttempt: { status: 'in_progress', phase: 'answering', questionNumber: 1, score: 0, correct: 0, answered: 0, question: { text: 'Private current question', answerDeadlineMs: 5500 }, reveal: null }, opponentAttempt: { status: 'not_started' }, result: null, ...overrides });
const detail = challenge => ({ success: true, challenge, serverTimeMs: Date.now() });
const page = (challenges, more = null, extra = {}) => ({ success: true, challenges, nextCursor: more, serverTimeMs: Date.now(), ...extra });
test('account switches discard in-flight detail, list, mutation and private pending answers', async () => {
  for (const kind of ['get', 'list', 'answer', 'create']) {
    const pending = deferred(); const { store } = fixture(() => pending.promise);
    store.getState().setOwner('first');
    const request = kind === 'get' ? store.getState().fetchDetail('challenge') : kind === 'list' ? store.getState().fetchList()
      : kind === 'answer' ? store.getState().answer('challenge', 1, 0) : store.getState().createChallenge('friend', 'topic');
    store.getState().setOwner('second');
    pending.resolve(kind === 'list' ? page([row()]) : detail(row())); await request;
    assert.equal(store.getState().ownerId, 'second'); assert.equal(store.getState().challenges.length, 0);
    assert.equal(Object.keys(store.getState().details).length, 0); assert.equal(Object.keys(store.getState().pendingAnswers).length, 0); assert.equal(store.getState().busy, null);
  }
});
test('blocking invalidates cached invitations and those from a list already on the wire', async () => {
  const invites = [{challengeId:'one',fromUserId:'blocked'},{challengeId:'two',fromUserId:'friend'}];
  const slow = deferred();
  const {store}=fixture(()=>slow.promise);
  store.getState().setOwner('owner');
  store.setState({liveInvites:invites});
  const loading=store.getState().fetchList();
  store.getState().discardLiveInvites(new Set(['blocked']));
  assert.deepEqual(Array.from(store.getState().liveInvites,row=>row.challengeId),['two']);
  slow.resolve({...page([]),liveInvites:invites});await loading;
  assert.deepEqual(Array.from(store.getState().liveInvites,row=>row.challengeId),['two']);
});
test('live invitations are replaced on refresh and cannot leak across accounts', async () => {
  let liveInvites = [{challengeId:'incoming', fromUserId:'friend', expiresAt:Date.now()+30000}];
  const {store}=fixture(async (_, payload) => {
    assert.equal(payload.includeLive, true);
    return {...page([]), liveInvites};
  });
  store.getState().setOwner('owner');
  await store.getState().fetchList();
  assert.equal(store.getState().liveInvites.length,1);
  liveInvites=[];await store.getState().fetchList();
  assert.equal(store.getState().liveInvites.length,0);
  liveInvites=[{challengeId:'new'}];await store.getState().fetchList();
  store.getState().setOwner('second');
  assert.equal(store.getState().liveInvites.length,0);
});
test('lost creation response keeps the same request ID across retries and a reload', async () => {
  const shared = new Map();
  const first = fixture(() => Promise.reject(new Error('response lost')), shared);
  first.store.getState().setOwner('owner'); await first.store.getState().createChallenge('friend', 'topic');
  const requestId = first.calls[0].payload.requestId;
  const second = fixture(() => Promise.resolve(detail(row('created', { status: 'draft' }))), shared);
  second.store.getState().setOwner('owner'); await second.store.getState().createChallenge('friend', 'topic');
  assert.equal(second.calls[0].payload.requestId, requestId); assert.match(requestId, /^[a-f0-9-]{36}$/);
  assert.equal(second.store.getState().challenges.length, 1); assert.equal(shared.size, 0);
});
test('an uncertain answer keeps its first choice, suppresses duplicates and clears after canonical recovery', async () => {
  const first = deferred(); let answerCalls = 0;
  const reveal = row(); Object.assign(reveal.myAttempt, { phase: 'reveal', score: 140, reveal: { correctIndex: 0 } });
  const { store, calls, storage } = fixture((_, payload) => payload.operation === 'answer' ? ++answerCalls === 1 ? first.promise : Promise.resolve(detail(reveal)) : Promise.resolve(detail(reveal)));
  store.getState().setOwner('owner');
  const answering = store.getState().answer('challenge', 1, 0);
  await store.getState().answer('challenge', 1, 2); assert.equal(answerCalls, 1);
  first.reject(new Error('connection lost')); await answering;
  assert.equal(store.getState().pendingAnswers.challenge.answerIndex, 0); assert.equal(store.getState().error, 'network');
  await store.getState().retryAnswer('challenge');
  assert.equal(calls[1].payload.answerIndex, 0); assert.equal(store.getState().details.challenge.myAttempt.score, 140);
  assert.equal(Object.keys(store.getState().pendingAnswers).length, 0); assert.equal(storage.size, 0);
});
test('refresh uses the persisted deadline and list summaries cannot erase the private question or review', async () => {
  const full = row(), summary = row(); summary.myAttempt = { ...summary.myAttempt, question: null };
  const { store } = fixture((_, payload) => Promise.resolve(payload.operation === 'list' ? page([summary]) : detail(full)));
  store.getState().setOwner('owner'); await store.getState().fetchDetail('challenge');
  const deadline = store.getState().details.challenge.myAttempt.question.answerDeadlineMs;
  await store.getState().fetchList(); await store.getState().fetchDetail('challenge');
  assert.equal(store.getState().details.challenge.myAttempt.question.answerDeadlineMs, deadline);
  assert.equal(store.getState().details.challenge.myAttempt.question.text, 'Private current question');
  assert.equal(store.getState().details.challenge.myAttempt.status, 'in_progress');
});
test('open invitations are pinned even if the completed history fills the entire page', async () => {
  const old = row('old-incoming', { myRole: 'recipient' }); old.myAttempt.status = 'not_started';
  const finished = Array.from({ length: 30 }, (_, i) => row('done-' + i, { status: 'completed' }));
  const { store } = fixture(() => Promise.resolve(page(finished, 'cursor', { openChallenges: [old], counts: { yourTurn: 1, waiting: 0, completed: 40 }, activeChallengeId: null })));
  store.getState().setOwner('owner'); await store.getState().fetchList();
  assert.equal(store.getState().challenges[0].id, 'old-incoming'); assert.equal(store.getState().challenges.length, 31);
  assert.equal(store.getState().counts.completed, 40);
});
test('failed pagination preserves rows and cursor, then retry deduplicates rows', async () => {
  let fail = true;
  const { store, calls } = fixture((_, payload) => !payload.cursor ? Promise.resolve(page([row('first')], 'more'))
    : fail ? (fail = false, Promise.reject(new Error('offline'))) : Promise.resolve(page([row('first'), row('last')])));
  store.getState().setOwner('owner'); await store.getState().fetchList(); await store.getState().fetchList({ append: true });
  assert.equal(store.getState().nextCursor, 'more'); assert.equal(store.getState().challenges.length, 1);
  await store.getState().fetchList({ append: true }); assert.equal(calls[2].payload.cursor, 'more');
  assert.deepEqual(Array.from(store.getState().challenges, item => item.id), ['first', 'last']);
});
test('a stale head refresh cannot overwrite a newer accepted answer', async () => {
  const slow = deferred(); const full = row(), reveal = row(); reveal.myAttempt.phase = 'reveal'; reveal.myAttempt.score = 140;
  const { store } = fixture((_, payload) => payload.operation === 'list' ? slow.promise : Promise.resolve(detail(payload.operation === 'answer' ? reveal : full)));
  store.getState().setOwner('owner'); await store.getState().fetchDetail('challenge');
  const refreshing = store.getState().fetchList(); await store.getState().answer('challenge', 1, 0);
  slow.resolve(page([full])); await refreshing;
  assert.equal(store.getState().details.challenge.myAttempt.score, 140); assert.equal(store.getState().challenges[0].myAttempt.score, 140);
});
test('saved attempts use their own RPC without consulting live matchmaking', async () => {
  const { store, calls } = fixture((name) => { assert.equal(name, 'saved_challenges'); return Promise.resolve(detail(row())); });
  store.getState().setOwner('owner');
  await store.getState().act('start', 'challenge');
  assert.equal(store.getState().details.challenge.myAttempt.status, 'in_progress');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].payload.operation, 'start');
});
test('an expired attempt clears an uncertain answer without exposing private data to another account', async () => {
  const { store, storage } = fixture((_, payload) => payload.operation === 'answer'
    ? Promise.reject(new Error('response lost')) : Promise.resolve(detail(row('challenge', {
      status: 'expired', myAttempt: { status: 'abandoned', phase: 'ended', questionNumber: 1, review: [] },
    }))));
  store.getState().setOwner('owner');
  await store.getState().answer('challenge', 1, 0);
  assert.equal(store.getState().pendingAnswers.challenge.answerIndex, 0);
  await store.getState().fetchDetail('challenge');
  assert.equal(store.getState().details.challenge.status, 'expired');
  assert.equal(Object.keys(store.getState().pendingAnswers).length, 0);
  assert.equal(storage.size, 0);
  store.getState().setOwner('another');
  assert.equal(Object.keys(store.getState().details).length, 0);
});

test('duplicate next calls adopt an already advanced canonical question without blocking play', async () => {
  const advanced = row(); advanced.myAttempt.questionNumber = 2;
  const { store } = fixture(() => Promise.resolve({ ...detail(advanced), success: false, error: { code: 'question_mismatch', retryable: false } }));
  store.getState().setOwner('owner');
  const result = await store.getState().act('next', 'challenge', { questionNumber: 1 });
  assert.equal(result.myAttempt.questionNumber, 2); assert.equal(store.getState().error, null);
  assert.equal(store.getState().details.challenge.myAttempt.questionNumber, 2);
});
test('question mismatches that have not advanced remain errors', async () => {
  const { store } = fixture(() => Promise.resolve({ ...detail(row()), success: false, error: { code: 'question_mismatch', retryable: false } }));
  store.getState().setOwner('owner');
  assert.equal(await store.getState().act('next', 'challenge', { questionNumber: 1 }), null);
  assert.equal(store.getState().error, 'question_mismatch');
});

test('uncertain answers are independent per challenge and preserve each first choice across reloads', async () => {
  const storage = new Map();
  storage.set('saved-challenges:owner:answer', JSON.stringify({ challengeId: 'old', questionNumber: 1, answerIndex: 0 }));
  const first = fixture(() => Promise.reject(new Error('lost reply')), storage);
  first.store.getState().setOwner('owner');
  await first.store.getState().answer('new', 1, 1);
  await first.store.getState().answer('old', 1, 2);
  assert.equal(first.calls.length, 1, 'another challenge sends; the old first choice is not replaced');
  const second = fixture((_, payload) => Promise.resolve(detail(row(payload.challengeId, {
    myAttempt: { status: 'in_progress', phase: 'reveal', questionNumber: 1 },
  }))), storage);
  second.store.getState().setOwner('owner');
  await second.store.getState().retryAnswer('old');
  await second.store.getState().retryAnswer('new');
  assert.deepEqual(second.calls.map(call => [call.payload.challengeId, call.payload.answerIndex]), [['old', 0], ['new', 1]]);
  assert.equal(storage.size, 0);
});

test('a terminal list summary clears only its matching uncertain answer', async () => {
  const { store, storage } = fixture((_, payload) => payload.operation === 'list'
    ? Promise.resolve(page([row('old', { status: 'expired' })])) : Promise.reject(new Error('lost reply')));
  store.getState().setOwner('owner');
  await store.getState().answer('old', 1, 0);
  await store.getState().answer('new', 1, 1);
  await store.getState().fetchList();
  assert.equal(store.getState().pendingAnswers.old, undefined);
  assert.equal(store.getState().pendingAnswers.new.answerIndex, 1);
  assert.deepEqual(Object.keys(JSON.parse(storage.get('saved-challenges:owner:answer'))), ['new']);
});
