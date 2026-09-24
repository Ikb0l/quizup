const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const source = fs.readFileSync(require.resolve('../src/shared/lib/questionImageCache.ts'), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;

function fixture(decode) {
  const exports = {}; let requests = 0;
  const nakama = { rpc: async () => { requests++; return { dataUrl: 'data:image/jpeg;base64,AAAA' }; } };
  class MockImage { decode() { return decode(); } }
  vm.runInNewContext(compiled, { exports, Image: MockImage, window: { setTimeout, clearTimeout },
    require(id) { if (id === './nakama') return { nakama }; throw new Error(id); } });
  return { cache: exports, requests: () => requests };
}

test('decoded image is shared by preflight and rendering, while eviction retries', async () => {
  const { cache, requests } = fixture(async () => {});
  const imageId = 'one';
  assert.equal(await cache.preloadQuestionImage(imageId), 'data:image/jpeg;base64,AAAA');
  assert.equal(await cache.preloadQuestionImage(imageId), 'data:image/jpeg;base64,AAAA');
  assert.equal(requests(), 1);
  cache.evictQuestionImage(imageId);
  await cache.preloadQuestionImage(imageId);
  assert.equal(requests(), 2);
});

test('decode failure evicts the failed asset so retry makes a fresh request', async () => {
  let fail = true;
  const { cache, requests } = fixture(async () => { if (fail) throw new Error('decode failed'); });
  await assert.rejects(cache.preloadQuestionImage('one'), /decode failed/);
  fail = false;
  await cache.preloadQuestionImage('one');
  assert.equal(requests(), 2);
});
