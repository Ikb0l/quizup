const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const zustand = require('zustand');
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
function fixture(handler) {
  const source = fs.readFileSync(require.resolve('../src/stores/matchHistoryStore.ts'), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {}, calls = [];
  vm.runInNewContext(compiled, { exports, require(id) {
    if (id === 'zustand') return zustand;
    if (id.includes('nakama')) return { default: { rpc(...args) { calls.push(args); return handler(...args); } } };
    throw new Error(id);
  } });
  return { store: exports.useMatchHistoryStore, calls };
}
const match = (matchId) => ({ matchId, category: 'tenses', mode: 'ranked', result: 'win', reviewAvailable: true });
const page = (ids, nextCursor = null) => ({ matches: ids.map(match), total: 42, nextCursor });
test('changing account clears history and discards its pending response', async () => {
  const pending = deferred();
  const { store } = fixture(() => pending.promise);
  store.getState().setOwner('first');
  const task = store.getState().fetchMatches();
  store.getState().setOwner('second');
  pending.resolve(page(['private-first']));
  await task;
  assert.equal(store.getState().ownerId, 'second');
  assert.equal(store.getState().matches.length, 0);
  assert.equal(store.getState().total, 0);
});
test('a newer filter wins over a slow previous page and sends all filters to the server', async () => {
  const old = deferred(), latest = deferred();
  const { store, calls } = fixture((_, args) => args.mode === 'practice' ? latest.promise : old.promise);
  store.getState().setOwner('owner');
  const first = store.getState().fetchMatches();
  const second = store.getState().setFilters({ mode: 'practice', result: 'completed', category: 'tenses' });
  latest.resolve(page(['practice'])); await second;
  old.resolve(page(['ranked'])); await first;
  assert.deepEqual(Array.from(store.getState().matches, row => row.matchId), ['practice']);
  assert.equal(calls.at(-1)[1].result, 'completed');
  assert.equal(calls.at(-1)[1].category, 'tenses');
});
test('paging rejects duplicate clicks, keeps rows on failure and retries the same cursor', async () => {
  const pending = deferred(); let attempts = 0;
  const { store, calls } = fixture((_, args) => !args.cursor ? Promise.resolve(page(['one'], 'next'))
    : ++attempts === 1 ? pending.promise : Promise.resolve(page(['one', 'two'])));
  store.getState().setOwner('owner'); await store.getState().fetchMatches();
  const more = store.getState().fetchMatches(true); await store.getState().fetchMatches(true);
  assert.equal(calls.length, 2);
  pending.reject(new Error('offline')); await more;
  assert.equal(store.getState().matches.length, 1); assert.equal(store.getState().error, 'more');
  await store.getState().retry();
  assert.equal(calls.at(-1)[1].cursor, 'next');
  assert.deepEqual(Array.from(store.getState().matches, row => row.matchId), ['one', 'two']);
});
const review = (matchId, numbers, nextOffset = null) => ({ matchId, summary: match(matchId), reviewAvailable: true,
  questions: numbers.map(questionNumber => ({ questionNumber, questionText: 'Original question ' + questionNumber })), total: 64, nextOffset });
test('closing a review or changing account discards its late private answers', async () => {
  for (const action of ['closeReview', 'setOwner']) {
    const pending = deferred(); const { store } = fixture(() => pending.promise);
    store.getState().setOwner('owner'); const request = store.getState().openReview(match('private'));
    store.getState()[action](null); pending.resolve(review('private', [1])); await request;
    assert.equal(store.getState().selected, null); assert.equal(store.getState().questions.length, 0);
  }
});
test('selecting a different match never shows the previous match answers', async () => {
  const first = deferred(), second = deferred();
  const { store } = fixture((_, args) => args.matchId === 'one' ? first.promise : second.promise);
  store.getState().setOwner('owner'); const a = store.getState().openReview(match('one'));
  const b = store.getState().openReview(match('two')); second.resolve(review('two', [2])); await b;
  first.resolve(review('one', [1])); await a;
  assert.equal(store.getState().selected.matchId, 'two'); assert.equal(store.getState().questions[0].questionNumber, 2);
});
test('review paging and retry retain loaded questions without duplicate requests or rows', async () => {
  const pending = deferred(); let attempts = 0;
  const { store, calls } = fixture((_, args) => !args.offset ? Promise.resolve(review('one', [1, 2], 2))
    : ++attempts === 1 ? pending.promise : Promise.resolve(review('one', [2, 3])));
  store.getState().setOwner('owner'); await store.getState().openReview(match('one'));
  const more = store.getState().fetchReview(true); await store.getState().fetchReview(true);
  assert.equal(calls.length, 2); pending.reject(new Error('offline')); await more;
  assert.equal(store.getState().reviewError, 'more'); assert.equal(store.getState().questions.length, 2);
  await store.getState().fetchReview(store.getState().reviewError === 'more');
  assert.equal(calls.at(-1)[1].offset, 2);
  assert.deepEqual(Array.from(store.getState().questions, row => row.questionNumber), [1, 2, 3]);
});
test('legacy summaries stay available without requesting nonexistent original questions', async () => {
  const { store, calls } = fixture(() => { throw new Error('must not fetch'); });
  store.getState().setOwner('owner'); await store.getState().openReview({ ...match('legacy'), reviewAvailable: false });
  assert.equal(store.getState().selected.matchId, 'legacy'); assert.equal(calls.length, 0); assert.equal(store.getState().reviewError, null);
});
test('incorrect filtering requests the whole archive and discards the previous answer page', async () => {
  const old = deferred();
  const { store, calls } = fixture((_, args) => args.incorrectOnly ? Promise.resolve({ ...review('one', [32, 44]), total: 2, revealedTotal: 64 }) : old.promise);
  store.getState().setOwner('owner'); const first = store.getState().openReview(match('one'));
  await store.getState().setIncorrectOnly(true); old.resolve(review('one', [1, 2])); await first;
  assert.equal(calls.at(-1)[1].incorrectOnly, true); assert.equal(calls.at(-1)[1].offset, 0);
  assert.equal(store.getState().reviewTotal, 2); assert.equal(store.getState().reviewRevealedTotal, 64);
  assert.deepEqual(Array.from(store.getState().questions, item => item.questionNumber), [32, 44]);
  store.getState().closeReview(); assert.equal(store.getState().incorrectOnly, false);
});

test('a notification opens the exact match from its canonical summary without fabricated scores',async()=>{
 const pending=deferred();const {store,calls}=fixture(()=>pending.promise);store.getState().setOwner('owner');
 const task=store.getState().openReviewById('target');
 assert.equal(store.getState().selected,null);assert.equal(store.getState().openingMatchId,'target');
 pending.resolve(review('target',[1]));await task;
 assert.equal(calls[0][0],'get_match_review');assert.equal(calls[0][1].matchId,'target');
 assert.equal(store.getState().selected.matchId,'target');assert.equal(store.getState().openingMatchId,null);
});
test('deep-link review failures retry and close or account changes discard late responses',async()=>{
 for(const action of ['closeReview','setOwner']){
  const pending=deferred();const {store}=fixture(()=>pending.promise);store.getState().setOwner('owner');
  const task=store.getState().openReviewById('target');store.getState()[action](null);
  pending.resolve(review('target',[1]));await task;
  assert.equal(store.getState().selected,null);assert.equal(store.getState().openingMatchId,null);
 }
 let fail=true;const {store}=fixture(()=>fail?Promise.reject(new Error('offline')):Promise.resolve(review('target',[1])));
 store.getState().setOwner('owner');await store.getState().openReviewById('target');
 assert.equal(store.getState().reviewError,'initial');assert.equal(store.getState().selected,null);
 fail=false;await store.getState().fetchReview();assert.equal(store.getState().selected.matchId,'target');
});

test('tournament-only topics keep their display names and clear them on account change', async () => {
  const { store } = fixture(() => ({ ...page(['final']), categories: ['event_only'],
    categoryNames: [{ key: 'event_only', name: 'Quick sums' }] }));
  store.getState().setOwner('first');
  await store.getState().fetchMatches();
  assert.equal(store.getState().categoryNames.get('event_only'), 'Quick sums');
  store.getState().setOwner('second');
  assert.equal(store.getState().categoryNames.size, 0);
});
