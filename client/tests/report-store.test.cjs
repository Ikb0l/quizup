const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const zustand = require('zustand');
const crypto = require('node:crypto');
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
function fixture(handler, storage = new Map()) {
  const source = fs.readFileSync(__dirname + '/../src/stores/reportStore.ts', 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {}, calls = [];
  const localStorage = { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) };
  vm.runInNewContext(compiled, { exports, crypto, localStorage, require(id) {
    if (id === 'zustand') return zustand;
    if (id.includes('nakama')) return { default: { rpc(...args) { calls.push(args); return handler(...args); } } };
    throw new Error(id);
  } });
  return { store: exports.useReportStore, calls, storage };
}
const target = { kind: 'question', matchId: 'saved.match', questionId: 'original', questionNumber: 1, subject: 'Original question' };
const reasons = { reasons: [{ code: 'wrong_answer', labelEn: 'Wrong answer', labelUz: 'Xato javob' }] };
test('switching account or closing the form discards late reasons and private submission results', async () => {
  const pending = deferred();
  const { store } = fixture(() => pending.promise);
  store.getState().setOwner('first');
  const opening = store.getState().open(target);
  store.getState().setOwner('second'); pending.resolve(reasons); await opening;
  assert.equal(store.getState().target, null); assert.equal(store.getState().reasons.length, 0);
  const send = deferred();
  const second = fixture(id => id === 'get_report_reasons' ? Promise.resolve(reasons) : send.promise).store;
  second.getState().setOwner('first'); await second.getState().open(target); second.getState().edit({ reasonCode: 'wrong_answer', note: 'Private note' });
  const submitting = second.getState().submit(); second.getState().setOwner(null);
  send.resolve({ report: { id: 'private' }, duplicate: false }); await submitting;
  assert.equal(second.getState().receipt, null); assert.equal(second.getState().note, ''); assert.equal(second.getState().sending, false);
});
test('failed submission stays editable and retries use one request ID with duplicate clicks suppressed', async () => {
  const pending = deferred(); let sends = 0;
  const receipt = { report: { id: 'saved', status: 'pending', note: 'First attempt' }, duplicate: true };
  const { store, calls } = fixture(id => id === 'get_report_reasons' ? Promise.resolve(reasons)
    : ++sends === 1 ? pending.promise : Promise.resolve(receipt));
  store.getState().setOwner('owner'); await store.getState().open(target);
  store.getState().edit({ reasonCode: 'wrong_answer', note: 'First attempt' });
  const first = store.getState().submit(); await store.getState().submit();
  assert.equal(sends, 1); pending.reject(new Error('Connection interrupted')); await first;
  assert.equal(store.getState().note, 'First attempt'); assert.equal(store.getState().sendError, 'sendFailed');
  store.getState().edit({ note: 'Edited after failure' }); await store.getState().submit();
  assert.equal(calls[1][1].requestId, calls[2][1].requestId); assert.equal(calls[2][1].note, 'Edited after failure');
  assert.equal('subject' in calls[2][1], false); assert.equal(store.getState().receipt.report.note, 'First attempt');
  await store.getState().submit(); assert.equal(sends, 2);
});
test('uncertain community report retries keep the original intent across edits and reopening', async () => {
  const storage = new Map();
  const reportTarget = { kind: 'community_post', targetId: 'post', subject: 'Post' };
  const sent = [];
  const first = fixture((id, payload) => {
    if (id === 'get_report_reasons') return Promise.resolve(reasons);
    sent.push(payload);
    return Promise.reject(new Error('Response lost'));
  }, storage).store;
  first.getState().setOwner('owner'); await first.getState().open(reportTarget);
  first.getState().edit({ reasonCode: 'wrong_answer', note: 'Original note' });
  await first.getState().submit();
  first.getState().edit({ reasonCode: 'other', note: 'Changed note' });
  assert.equal(first.getState().note, 'Original note');
  first.getState().close();

  const second = fixture((id, payload) => {
    if (id === 'get_report_reasons') return Promise.resolve(reasons);
    sent.push(payload);
    return Promise.resolve({ report: { id: 'accepted' }, duplicate: true });
  }, storage).store;
  second.getState().setOwner('owner'); await second.getState().open(reportTarget);
  assert.equal(second.getState().note, 'Original note');
  await second.getState().submit();
  assert.equal(JSON.stringify(sent[1]), JSON.stringify(sent[0]));
  assert.equal(second.getState().receipt.report.id, 'accepted');
  assert.equal(storage.size, 0);
});
test('changing the target or closing its form ignores old reason loads', async () => {
  const old = deferred();
  const { store } = fixture((_, payload) => payload.kind === 'question' ? old.promise : Promise.resolve({ reasons: [{ code: 'spam' }] }));
  store.getState().setOwner('owner'); const first = store.getState().open(target);
  await store.getState().open({ kind: 'player', targetUserId: 'rival', subject: 'Rival' });
  old.resolve(reasons); await first;
  assert.equal(store.getState().reasons[0].code, 'spam'); assert.equal(store.getState().target.kind, 'player');
  const more = deferred(); const closed = fixture(() => more.promise).store;
  closed.getState().setOwner('owner'); const opening = closed.getState().open(target); closed.getState().close();
  more.resolve(reasons); await opening; assert.equal(closed.getState().target, null); assert.equal(closed.getState().reasons.length, 0);
});
test('report pages preserve rows and cursor on failure, and account/filter changes discard stale pages', async () => {
  const old = deferred(), failed = deferred(); let appends = 0;
  const page = (ids, nextCursor = null) => ({ reports: ids.map(id => ({ id })), total: 21, nextCursor });
  const { store, calls } = fixture((_, payload) => payload.status === 'resolved' ? Promise.resolve(page(['resolved']))
    : payload.cursor ? ++appends === 1 ? failed.promise : Promise.resolve(page(['first', 'last']))
    : calls.length === 1 ? old.promise : Promise.resolve(page(['first'], 'more')));
  store.getState().setOwner('owner'); const first = store.getState().fetchReports(); await store.getState().setStatusFilter('resolved');
  old.resolve(page(['old'])); await first; assert.equal(store.getState().reports[0].id, 'resolved');
  await store.getState().setStatusFilter(''); const more = store.getState().fetchReports(true); await store.getState().fetchReports(true);
  assert.equal(appends, 1); failed.reject(new Error('offline')); await more;
  assert.equal(store.getState().listError, 'more'); assert.equal(store.getState().reports[0].id, 'first');
  await store.getState().fetchReports(true); assert.equal(calls.at(-1)[1].cursor, 'more');
  assert.deepEqual(Array.from(store.getState().reports, row => row.id), ['first', 'last']);
  store.getState().setOwner(null); assert.equal(store.getState().reports.length, 0); assert.equal(store.getState().total, 0);
});
