const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const ts = require('typescript');
const zustand = require('zustand');
const compiled = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/stores/championshipStore.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
function deferred() { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; }
function fixture(handler) {
  const calls = [], exports = {};
  vm.runInNewContext(compiled, { exports, Date, Number, Map, Error, String, crypto: { randomUUID: () => 'operation-uuid' }, require: id => id === 'zustand' ? zustand : id.includes('nakama') ? { default: { rpc: (...args) => { calls.push(args); return handler(...args); } } } : (() => { throw new Error(id); })() });
  const store = exports.useChampionshipStore; store.getState().bind('owner-A', 'season-A'); return { store, calls };
}
const overview = (extra = {}) => ({ schemaVersion: 1, seasonId: 'season-A', serverNowMs: 1000, revision: 1, own: { userId: 'owner-A', invitation: 'invited', revision: 7 }, capabilities: { accept: true, decline: true }, ...extra });
const page = (revision = 1, rows = [{ userId: 'A', place: 1 }]) => ({ schemaVersion: 1, seasonId: 'season-A', championshipId: 'event-A', revision, results: rows, nextCursor: 'next', serverNowMs: 1000 });
test('championship reads are owner and route scoped, and logout removes private invitations immediately', async () => {
  const pending = deferred(); const { store } = fixture(() => pending.promise);
  const request = store.getState().fetch(); store.getState().bind(null, null);
  assert.equal(store.getState().overview, null); assert.equal(store.getState().loading, false);
  store.getState().bind('owner-B', 'season-B'); pending.resolve(overview()); await request;
  assert.equal(store.getState().overview, null); assert.equal(store.getState().pendingOperation, null);
});
test('refresh preserves loaded status on error and the most recent read wins', async () => {
  const stale = deferred(); let count = 0;
  const { store } = fixture(() => ++count === 1 ? Promise.resolve(overview()) : count === 2 ? stale.promise : count === 3 ? Promise.resolve(overview({ revision: 3 })) : Promise.reject(new Error('offline')));
  await store.getState().fetch(); const old = store.getState().fetch(); await store.getState().fetch(); stale.resolve(overview({ revision: 2 })); await old;
  assert.equal(store.getState().overview.revision, 3); await store.getState().fetch(); assert.equal(store.getState().error, true); assert.equal(store.getState().overview.revision, 3);
});
test('accept double clicks send one operation with the candidate revision and no target user field', async () => {
  const pending = deferred(); const { store, calls } = fixture(rpc => rpc.startsWith('respond') ? pending.promise : Promise.resolve(overview()));
  await store.getState().fetch(); const write = store.getState().respond('accept'); await store.getState().respond('accept');
  const writes = calls.filter(([rpc]) => rpc.startsWith('respond')); assert.equal(writes.length, 1); assert.deepEqual(JSON.parse(JSON.stringify(writes[0][1])), { seasonId: 'season-A', operationId: 'operation-uuid', expectedRevision: 7, response: 'accept' });
  pending.resolve(overview({ own: { userId: 'owner-A', invitation: 'accepted', revision: 8 }, capabilities: { accept: false, decline: true } })); await write;
  assert.equal(store.getState().responding, null); assert.equal(store.getState().pendingOperation, null);
});
test('ambiguous response retries reuse the exact operation and block a conflicting choice', async () => {
  let attempt = 0; const { store, calls } = fixture(rpc => rpc.startsWith('respond') ? ++attempt === 1 ? Promise.reject(new Error('timeout')) : Promise.resolve(overview()) : Promise.resolve(overview()));
  await store.getState().fetch(); await store.getState().respond('accept'); assert.equal(store.getState().responseError, true);
  await store.getState().respond('decline'); assert.equal(attempt, 1);
  await store.getState().respond('accept'); const writes = calls.filter(([rpc]) => rpc.startsWith('respond'));
  assert.deepEqual(writes[0][1], writes[1][1]); assert.equal(store.getState().pendingOperation, null);
});
test('definitive revision conflicts clear a rejected operation and refresh authoritative capabilities', async () => {
  let reads = 0; const { store } = fixture(rpc => rpc.startsWith('respond') ? Promise.reject(new Error('CHAMPIONSHIP_REVISION_CONFLICT')) : Promise.resolve(overview({ revision: ++reads })));
  await store.getState().fetch(); await store.getState().respond('accept'); await new Promise(resolve => setImmediate(resolve));
  assert.equal(store.getState().pendingOperation, null); assert.equal(store.getState().responseChanged, true); assert.equal(store.getState().responseError, false); assert.equal(store.getState().overview.revision, 2);
});
test('a late response cannot restore an invitation after logout or switching historical season', async () => {
  const pending = deferred(); const { store } = fixture(rpc => rpc.startsWith('respond') ? pending.promise : Promise.resolve(overview()));
  await store.getState().fetch(); const write = store.getState().respond('accept'); store.getState().bind('owner-A', 'season-B'); pending.resolve(overview()); await write;
  assert.equal(store.getState().overview, null); assert.equal(store.getState().responding, null); assert.equal(store.getState().responseError, false);
});
test('a read that began before a successful response cannot overwrite the committed status', async () => {
  const stale = deferred(); let reads = 0;
  const { store } = fixture(rpc => rpc.startsWith('respond') ? Promise.resolve(overview({ revision: 3 })) : ++reads === 1 ? Promise.resolve(overview()) : reads === 2 ? stale.promise : Promise.resolve(overview({ revision: 3 })));
  await store.getState().fetch(); const read = store.getState().fetch(); await store.getState().respond('accept'); stale.resolve(overview({ revision: 2 })); await read; await new Promise(resolve => setImmediate(resolve));
  assert.equal(store.getState().overview.revision, 3);
});
test('published result pagination deduplicates and never combines different event revisions', async () => {
  let reads = 0; const { store } = fixture(() => Promise.resolve(++reads === 1 ? page() : reads === 2 ? page(1, [{ userId: 'A', place: 1 }, { userId: 'B', place: 2 }]) : page(2, [{ userId: 'C', place: 3 }])));
  await store.getState().fetchResults(); await store.getState().fetchResults(true);
  assert.deepEqual(Array.from(store.getState().results.results, row => row.userId), ['A', 'B']);
  await store.getState().fetchResults(true); assert.equal(store.getState().resultsChanged, true); assert.deepEqual(Array.from(store.getState().results.results, row => row.userId), ['A', 'B']);
  await store.getState().fetchResults(); assert.equal(store.getState().resultsChanged, false); assert.equal(store.getState().results.revision, 2);
});

test('permanent honor history ignores an old account reply and clears on logout', async () => {
  const pending = deferred(), exports = {};
  vm.runInNewContext(compiled, { exports, Date, Number, Map, Error, String, crypto: { randomUUID: () => 'operation' }, require: id => id === 'zustand' ? zustand : { default: { rpc: () => pending.promise } } });
  const store = exports.useChampionshipHonorsStore; store.getState().setOwner('owner-A'); const read = store.getState().fetch(); store.getState().setOwner('owner-B');
  pending.resolve({ schemaVersion: 1, honors: [{ championshipId: 'old', kind: 'champion' }], nextCursor: null, serverNowMs: 1000 }); await read;
  assert.equal(store.getState().page, null); assert.equal(store.getState().loading, false);
  store.setState({ page: { honors: [{ kind: 'champion' }] } }); store.getState().setOwner(null); assert.equal(store.getState().page, null);
});
test('honor history deduplicates only identical event and kind, preserving medals across seasons', async () => {
  let reads = 0, exports = {};
  vm.runInNewContext(compiled, { exports, Date, Number, Map, Error, String, crypto: { randomUUID: () => 'operation' }, require: id => id === 'zustand' ? zustand : { default: { rpc: async () => ({ schemaVersion: 1, honors: ++reads === 1 ? [{ championshipId: 'one', kind: 'champion' }] : [{ championshipId: 'one', kind: 'champion' }, { championshipId: 'one', kind: 'finalist' }, { championshipId: 'two', kind: 'champion' }], nextCursor: reads === 1 ? 'next' : null, serverNowMs: 1000 }) } } });
  const store = exports.useChampionshipHonorsStore; store.getState().setOwner('owner-A'); await store.getState().fetch(); await store.getState().fetch(true);
  assert.equal(store.getState().page.honors.length, 3); assert.equal(store.getState().page.nextCursor, null);
});

test('a rejected stale results cursor requires a refresh instead of retrying the obsolete page', async () => {
  let reads = 0;
  const { store, calls } = fixture(() => ++reads === 1 ? Promise.resolve(page()) : reads === 2 ? Promise.reject(new Error('CHAMPIONSHIP_CURSOR_STALE')) : Promise.resolve(page(2, [{ userId: 'B', place: 1 }])));
  await store.getState().fetchResults(); await store.getState().fetchResults(true);
  assert.equal(store.getState().resultsChanged, true); assert.equal(store.getState().resultsError, false);
  assert.equal(store.getState().results.results[0].userId, 'A');
  await store.getState().fetchResults(true); assert.equal(calls.length, 2);
  await store.getState().fetchResults(); assert.equal(store.getState().resultsChanged, false); assert.equal(store.getState().results.revision, 2);
});

test('polling an expanded championship preserves the list until a new revision is explicitly loaded', async () => {
  let revision = 1;
  const { store } = fixture((_, { cursor }) => page(revision, [{ userId: cursor ? 'B' : 'A' }]));
  const { fetchResults } = store.getState();
  await fetchResults(); await fetchResults(true); await fetchResults(false, true);
  assert.equal(store.getState().results.results.length, 2);
  revision++; await fetchResults(false, true);
  assert.equal(store.getState().resultsChanged, true);
  assert.equal(store.getState().results.revision, 1);
  await fetchResults();
  assert.equal(store.getState().results.revision, 2);
});
