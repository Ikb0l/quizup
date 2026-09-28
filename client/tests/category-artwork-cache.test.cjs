const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const JPEG = 'data:image/jpeg;base64,AAAA';
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
const flush = async () => { for (let i = 0; i < 8; i++) await new Promise(resolve => setImmediate(resolve)); };
function fixture(options = {}) {
  const calls = [], decoded = [], storage = options.storage || new Map();
  const cache = {
    async match(key) { return storage.has(key) ? new Response(storage.get(key)) : undefined; },
    async put(key, response) { storage.set(key, await response.text()); },
    async delete(key) { return storage.delete(key); },
    async keys() { return [...storage.keys()]; },
  };
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(__dirname + '/../src/shared/lib/categoryArtworkCache.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, {
    exports, setTimeout, clearTimeout, Response,
    Image: class { decode() { decoded.push(this.src); return options.decode ? options.decode(this.src) : Promise.resolve(); } },
    caches: { async open() { if (options.blocked) throw Error('Storage denied'); return cache; } },
    require(id) { assert.equal(id, './nakama'); return { default: { rpc(name, args) { calls.push(args.id); return options.rpc ? options.rpc(args.id) : Promise.resolve({ dataUrl: JPEG }); } } }; },
  });
  return { ...exports, calls, decoded, storage };
}
test('deduplicates readers and publishes ready artwork only after decoding', async () => {
  const decode = deferred(), f = fixture({ decode: () => decode.promise }), source = { id: 'one' };
  const a = f.loadCategoryArtwork(source), b = f.loadCategoryArtwork(source, 'high');
  assert.equal(a, b); await flush(); assert.deepEqual(f.calls, ['one']);
  assert.equal(f.peekCategoryArtwork(source), undefined);
  decode.resolve(); assert.equal(await a, JPEG); assert.equal(f.peekCategoryArtwork(source), JPEG);
  await f.loadCategoryArtwork(source); assert.equal(f.calls.length, 1);
});
test('background warmup reserves foreground slots and queued covers can be promoted', async () => {
  const waits = new Map(), f = fixture({ rpc: id => { const d = deferred(); waits.set(id, d); return d.promise; } });
  const work = ['a', 'b', 'c', 'd'].map(id => f.loadCategoryArtwork({ id }, 'low'));
  await flush(); assert.deepEqual(f.calls, ['a', 'b']);
  work.push(f.loadCategoryArtwork({ id: 'visible' })); work.push(f.loadCategoryArtwork({ id: 'hero' }, 'high'));
  await flush(); assert.deepEqual(f.calls, ['a', 'b', 'visible', 'hero']);
  assert.equal(f.loadCategoryArtwork({ id: 'd' }, 'high'), work[3]);
  waits.get('visible').resolve({ dataUrl: JPEG }); await flush(); assert.equal(f.calls.at(-1), 'd');
  for (let i = 0; i < 3; i++) { for (const d of waits.values()) d.resolve({ dataUrl: JPEG }); await flush(); }
  await Promise.all(work); assert.equal(f.calls.filter(id => id === 'd').length, 1);
});
test('persistent uploaded covers survive a fresh module without another RPC', async () => {
  const first = fixture(); await first.loadCategoryArtwork({ id: 'one' }); await flush();
  const second = fixture({ storage: first.storage, rpc: () => { throw Error('Offline'); } });
  assert.equal(await second.loadCategoryArtwork({ id: 'one' }), JPEG);
  assert.equal(second.calls.length, 0); assert.equal(second.decoded.length, 1);
});
test('corrupt persisted bytes recover through a fresh read; storage denial is nonfatal', async () => {
  const f = fixture({ storage: new Map([['/__topic-artwork/v1/one', 'not an image']]) });
  assert.equal(await f.loadCategoryArtwork({ id: 'one' }), JPEG); assert.deepEqual(f.calls, ['one']);
  const blocked = fixture({ blocked: true }); assert.equal(await blocked.loadCategoryArtwork({ id: 'one' }), JPEG);
});
test('invalid replies and decode errors are evicted so a later mount can retry', async () => {
  let valid = false, decodes = 0;
  const f = fixture({ rpc: () => Promise.resolve({ dataUrl: valid ? JPEG : '<html>bad</html>' }), decode: () => ++decodes === 1 ? Promise.reject(Error('Bad JPEG')) : Promise.resolve() });
  await assert.rejects(f.loadCategoryArtwork({ id: 'one' }), /Invalid topic/);
  valid = true; await assert.rejects(f.loadCategoryArtwork({ id: 'one' }), /Bad JPEG/);
  assert.equal(await f.loadCategoryArtwork({ id: 'one' }), JPEG); assert.equal(f.calls.length, 3);
});
test('warmup stops at six sources; completed memory and disk entries stay bounded', async () => {
  const f = fixture(); f.warmCategoryArtwork(Array.from({ length: 100 }, (_, n) => ({ id: String(n) })));
  await flush(); assert.equal(f.calls.length, 6);
  for (let n = 6; n < 70; n++) await f.loadCategoryArtwork({ id: String(n) });
  await flush(); assert.equal(f.storage.size, 64); assert.equal(f.peekCategoryArtwork({ id: '0' }), undefined);
  assert.equal(f.peekCategoryArtwork({ id: '69' }), JPEG);
});
test('URL covers share decoded readiness without using the authenticated artwork RPC', async () => {
  const f = fixture(); const source = { url: '/art/grammar-cover.webp' };
  assert.equal(await f.loadCategoryArtwork(source), source.url); assert.equal(f.peekCategoryArtwork(source), source.url);
  assert.equal(f.calls.length, 0); assert.equal(f.storage.size, 0);
});
