const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const compiled = ts.transpileModule(fs.readFileSync(require.resolve('../src/lib/auth-entry.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
function fixture() {
  const exports = {}, window = { location: { hash: '', search: '' }, dispatchEvent() {} }, scripts = [], timers = new Map(), storage = new Map();
  const document = {
    querySelector: () => scripts.find(script => !script.removed),
    createElement: () => ({ dataset: {}, remove() { this.removed = true; } }),
    body: { appendChild: script => scripts.push(script) },
    head: { appendChild: script => scripts.push(script) },
  };
  vm.runInNewContext(compiled, { exports, window, document, Error, Event, sessionStorage: { getItem: key => storage.get(key) }, setTimeout: callback => { const id = timers.size + 1; timers.set(id, callback); return id; }, clearTimeout: id => timers.delete(id) });
  return { ...exports, window, scripts, timers, storage };
}
test('concurrent Telegram loads share one script and a failed load can retry', async () => {
  const f = fixture();
  const first = f.loadTelegramLoginScript(), same = f.loadTelegramLoginScript();
  assert.equal(first, same);
  assert.equal(f.scripts.length, 1);
  f.scripts[0].onerror();
  await assert.rejects(first, /unavailable/);
  assert.equal(f.scripts[0].removed, true);
  const retry = f.loadTelegramLoginScript();
  f.window.Telegram = { Login: { auth() {} } };
  f.scripts[1].onload();
  await retry;
  assert.equal(f.timers.size, 0);
});
test('an unresponsive Telegram script times out and does not poison the next attempt', async () => {
  const f = fixture(), pending = f.loadTelegramLoginScript();
  [...f.timers.values()][0]();
  await assert.rejects(pending, /unavailable/);
  const retry = f.loadTelegramLoginScript();
  assert.equal(f.scripts.length, 2);
  f.scripts[1].onload(); // A load event without the API is also a failure.
  await assert.rejects(retry, /unavailable/);
});
test('known server failures are localized; unexpected internal messages stay private', () => {
  const f = fixture();
  assert.equal(f.authErrorKey('Invalid nickname or password'), 'auth.errors.credentials');
  assert.equal(f.authErrorKey('Referral code has expired'), 'auth.errors.referralExpired');
  assert.equal(f.authErrorKey('SQL error: private schema details'), 'auth.errors.requestFailed');
});

test('ordinary web startup makes no Mini App SDK request', async () => {
  const f = fixture();
  f.window.location.hash = '#/people';
  await f.loadTelegramMiniAppScript();
  assert.equal(f.scripts.length, 0);
});
test('Mini App launch waits for one shared SDK request before signed data can be used', async () => {
  const f = fixture();
  f.window.location.hash = '#tgWebAppData=fixture&tgWebAppPlatform=ios';
  const first = f.loadTelegramMiniAppScript(), same = f.loadTelegramMiniAppScript();
  assert.equal(first, same);
  assert.equal(f.scripts.length, 1);
  assert.equal(f.scripts[0].async, true);
  f.window.Telegram = { WebApp: { initData: 'fixture' } };
  f.scripts[0].onload();
  await first;
  assert.equal(f.timers.size, 0);
});
test('Mini App reload recognizes cached launch data after navigating; timeout offers a fresh retry', async () => {
  const f = fixture();
  f.window.location.hash = '#/people';
  f.storage.set('__telegram__initParams', JSON.stringify({ tgWebAppData: 'fixture', tgWebAppPlatform: 'android' }));
  const pending = f.loadTelegramMiniAppScript();
  [...f.timers.values()][0]();
  await assert.rejects(pending, /timeout/);
  assert.equal(f.scripts[0].removed, true);
  const retry = f.loadTelegramMiniAppScript();
  f.window.Telegram = { WebApp: { initData: 'fixture' } };
  f.scripts[1].onload();
  await retry;
  assert.equal(f.timers.size, 0);
});
