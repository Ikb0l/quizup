const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const { Client, Session } = require('@heroiclabs/nakama-js');
const source = fs.readFileSync(require.resolve('../../lib/nakamaSession.ts'), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const exported = {};
vm.runInNewContext(compiled, { exports: exported, atob, TextDecoder, Uint8Array, Error });
const originalUpdate = Session.prototype.update;
exported.installNakamaSessionDecoder(Session);
const jwt = claims => 'eyJhbGciOiJIUzI1NiJ9.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.unchanged-signature';
const now = Math.floor(Date.now() / 1000);
const user = { id: 9000000001, first_name: 'Ikbol 🚀 Ўзбек 日本語', username: 'rehearsal_admin' };
const accessClaims = { exp: now + 3600, uid: 'test-user', usn: 'Ўзбек 🚀', vrs: { telegram_login: JSON.stringify(user), alphabet: '>>>???' } };
const token = jwt(accessClaims);
const refresh = jwt({ ...accessClaims, exp: now + 7200 });

test('the production regression fixture reproduces the original SDK decoding failure', () => {
  assert.match(token.split('.')[1], /[-_]/);
  assert.throws(() => originalUpdate.call({}, token, refresh));
});

test('native authentication decodes base64url and UTF-8 while preserving signed tokens', async () => {
  const client = new Client('fixture-key');
  client.apiClient.authenticateCustom = async () => ({ token, refresh_token: refresh, created: true });
  const session = await client.authenticateCustom('telegram_9000000001', true);
  assert.equal(session.token, token);
  assert.equal(session.refresh_token, refresh);
  assert.equal(session.created, true);
  assert.equal(session.username, accessClaims.usn);
  assert.equal(session.user_id, accessClaims.uid);
  assert.equal(session.vars.telegram_login, JSON.stringify(user));
  assert.equal(session.isexpired(now), false);
  assert.equal(session.isexpired(now + 3601), true);
  assert.equal(session.isrefreshexpired(now + 7201), true);
});

test('restoration and refreshed sessions use the same decoder', async () => {
  const session = Session.restore(token, refresh);
  const client = new Client('fixture-key');
  const renewed = jwt({ ...accessClaims, exp: now + 5400 });
  client.apiClient.sessionRefresh = async () => ({ token: renewed, refresh_token: refresh });
  const restored = await client.sessionRefresh(session);
  assert.equal(restored.token, renewed);
  assert.equal(restored.refresh_token, refresh);
  assert.equal(restored.username, accessClaims.usn);
  assert.equal(restored.vars.telegram_login, JSON.stringify(user));
});

test('ordinary ASCII accounts and legacy sessions without refresh tokens still work', () => {
  const plain = jwt({ exp: now + 3600, uid: 'plain', usn: 'plain' });
  const session = Session.restore(plain, '');
  assert.equal(session.token, plain);
  assert.equal(session.user_id, 'plain');
  assert.equal(session.refresh_token, '');
});

test('malformed tokens are rejected without partially replacing a valid session', () => {
  const session = Session.restore(token, refresh);
  for (const invalid of ['malformed', 'header..signature', jwt({ exp: 'not-a-number' }), jwt(null)]) {
    assert.throws(() => Session.restore(invalid, refresh));
    assert.throws(() => session.update(jwt({ ...accessClaims, exp: now + 9000 }), invalid));
    assert.equal(session.token, token);
    assert.equal(session.refresh_token, refresh);
  }
});
