const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash, createHmac } = require('node:crypto');
const { beforeAuthenticateCustom, afterAuthenticateCustom, verifyBridgeCredential } = require('../../build/main/auth-telegram');
const { beforeNativeIdentityMutation, beforeNativeStorageMutation } = require('../../build/main/auth-identity');
const { requireAdmin } = require('../../build/main/admin');
const config = require('../../build/main/config');
const logger = { info() {}, warn() {}, error() {}, debug() {} };
const secret = 'synthetic-bridge-secret-at-least-32-characters';
const botToken = 'synthetic-bot-token';
function bridgeToken(id, overrides = {}) {
  const issuedAt = Math.floor(Date.now() / 1000);
  const claims = { version: 1, userId: id, displayName: 'Host identity', issuedAt, expiresAt: issuedAt + 120, ...overrides };
  claims.signature = createHmac('sha256', secret).update('bk-bridge-v1\n' + JSON.stringify([claims.userId, claims.displayName, claims.issuedAt, claims.expiresAt])).digest('hex');
  return JSON.stringify(claims);
}
function signedMiniApp() {
  const fields = { auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify({ id: 42, first_name: 'Verified user' }) };
  const key = createHmac('sha256', 'WebAppData').update(botToken).digest();
  const hash = createHmac('sha256', key).update(Object.keys(fields).sort().map(k => k + '=' + fields[k]).join('\n')).digest('hex');
  return new URLSearchParams({ ...fields, hash }).toString();
}
function fixture({ bootstrap = true } = {}) {
  const env = { ALLOW_INSECURE_TELEGRAM_AUTH: 'false', ADMIN_LOGIN_TOKEN: 'actual-admin-credential', ADMIN_TELEGRAM_IDS: bootstrap ? '42' : '', BRIDGE_AUTH_SECRET: secret, WEB_AUTH_PEPPER: 'pepper' };
  const records = new Map(); const identities = new Map(); let version = 0;
  const key = r => [r.collection, r.userId, r.key].join(':');
  const nk = {
    storageRead: reads => reads.map(r => records.get(key(r))).filter(Boolean),
    storageWrite(writes) { for (const w of writes) { const old = records.get(key(w)); if (w.version === '*' && old) throw Error('CAS conflict'); if (w.version && w.version !== '*' && old?.version !== w.version) throw Error('CAS conflict'); records.set(key(w), { ...w, version: String(++version) }); } return []; },
    sha256Hash: value => createHash('sha256').update(value).digest('hex'),
    sqlExec(sql, params) { if (sql.includes('INSERT INTO verified_auth_identities')) identities.set(params[0], { provider: params[1], custom_id: params[2], telegram_id: params[3] }); }, accountUpdateId() {},
    sqlQuery(sql, params) {
      if (sql.includes('FROM verified_auth_identities')) return identities.has(params[0]) ? [identities.get(params[0])] : [];
      if (sql.includes('FROM admin_users')) return [{ admin_level: 'super_admin' }];
      if (sql.includes('FROM user_bans')) return [];
      if (sql.includes('FROM web_credentials')) return [{ user_id: 'user', session_token_hash: nk.sha256Hash('web-secret|pepper'), session_token_expires_at: new Date(Date.now() + 60000).toISOString() }];
      if (sql.includes('FROM telegram_login_tokens')) return [{ telegram_id: 42, token_hash: nk.sha256Hash('telegram-secret|pepper'), expires_at: new Date(Date.now() + 60000).toISOString(), first_name: 'Verified widget user' }];
      throw Error('Unexpected SQL: ' + sql);
    },
  };
  const ctx = { env, userId: 'user' };
  const authenticate = (id, vars, created = true) => {
    const request = beforeAuthenticateCustom(ctx, logger, nk, { account: { id, vars }, create: created });
    afterAuthenticateCustom(ctx, logger, nk, { userId: 'user', created }, request);
    return request;
  };
  return { nk, ctx, records, identities, authenticate };
}
const spoof = { adminLogin: 'token', adminTelegramId: '42', admin_telegram_id: '42', telegram_login: JSON.stringify({ id: 42 }), telegramLogin: JSON.stringify({ id: 42 }) };
test('unsigned bridge IDs cannot authenticate even when insecure Telegram mode is enabled', () => {
  const f = fixture();
  for (const insecure of ['false', 'true']) {
    f.ctx.env.ALLOW_INSECURE_TELEGRAM_AUTH = insecure;
    assert.throws(() => f.authenticate('quizzy_known-account', spoof), /bridge credential/);
    assert.equal(f.records.size, 0);
  }
  delete f.ctx.env.BRIDGE_AUTH_SECRET;
  assert.throws(() => f.authenticate('quizzy_known-account', { bridgeToken: bridgeToken('quizzy_known-account') }), /unavailable/);
});
test('signed bridge identity is bound to the account, fields and a short validity window', () => {
  const f = fixture(), id = 'quizzy_known-account';
  assert.equal(verifyBridgeCredential(f.ctx, id, bridgeToken(id)), 'Host identity');
  assert.throws(() => verifyBridgeCredential(f.ctx, 'quizzy_other', bridgeToken(id)), /credential/);
  const altered = JSON.parse(bridgeToken(id)); altered.displayName = 'Altered';
  assert.throws(() => verifyBridgeCredential(f.ctx, id, JSON.stringify(altered)), /credential/);
  const now = Math.floor(Date.now() / 1000);
  for (const changes of [{ expiresAt: now - 1 }, { issuedAt: now + 60 }, { expiresAt: now + 1000 }, { version: 2 }]) {
    assert.throws(() => verifyBridgeCredential(f.ctx, id, bridgeToken(id, changes)), /credential/);
  }
});
test('distinct bridge accounts with the same display name receive stable distinct usernames', () => {
  const f = fixture();
  const first = f.authenticate('quizzy_first', { bridgeToken: bridgeToken('quizzy_first') });
  const second = f.authenticate('quizzy_second', { bridgeToken: bridgeToken('quizzy_second') });
  const repeated = f.authenticate('quizzy_first', { bridgeToken: bridgeToken('quizzy_first', { displayName: 'Renamed' }) });
  assert.notEqual(first.username, second.username);
  assert.equal(first.username, repeated.username);
});
test('new and existing bridge/web accounts cannot forge admin identity or retain poisoned legacy privileges', () => {
  for (const bootstrap of [true, false]) for (const provider of ['bridge', 'web']) for (const existing of [false, true]) {
    const f = fixture({ bootstrap });
    if (existing) f.nk.storageWrite([{ collection: 'player_data', key: 'telegram', userId: 'user', value: { telegramId: 42 } }]);
    const id = provider === 'bridge' ? 'quizzy_known-account' : 'web_alice';
    const vars = { ...spoof, ...(provider === 'bridge' ? { bridgeToken: bridgeToken(id), displayName: 'Untrusted display' } : { webSessionToken: 'web-secret' }) };
    const accepted = f.authenticate(id, vars, !existing);
    for (const name of Object.keys(spoof)) assert.equal(accepted.account.vars[name], undefined, name);
    assert.throws(() => requireAdmin(f.ctx, f.nk, logger), /Verified admin identity/);
    assert.equal(f.identities.get('user').provider, provider);
    if (provider === 'bridge') assert.equal(accepted.account.vars.displayName, 'Host identity');
  }
});
test('verified admin-token, Telegram Mini App and widget sign-ins keep legitimate admin access', t => {
  t.mock.method(config, 'getTelegramBotToken', () => botToken);
  for (const bootstrap of [true, false]) for (const method of ['token', 'mini', 'widget']) {
    const f = fixture({ bootstrap });
    const vars = method === 'token' ? { ...spoof, adminToken: 'actual-admin-credential' }
      : method === 'mini' ? { ...spoof, initData: signedMiniApp(), adminTelegramId: '999' }
      : { ...spoof, telegramSessionToken: 'telegram-secret', adminTelegramId: '999' };
    f.authenticate(method === 'token' ? 'admin_token_42' : 'telegram_42', vars);
    assert.equal(requireAdmin(f.ctx, f.nk, logger).telegramId, 42);
    assert.equal(requireAdmin(f.ctx, f.nk, logger).adminLevel, 'super_admin');
  }
});
test('legacy identity metadata alone never authorizes an existing session', () => {
  const f = fixture();
  f.nk.storageWrite(['global_mmr', 'telegram'].map(key => ({ collection: 'player_data', key, userId: 'user', value: { telegramId: 42 } })));
  assert.throws(() => requireAdmin(f.ctx, f.nk, logger), /sign in again/);
});

test('native storage cannot forge proof and client account linking cannot bypass custom auth', () => {
 const f=fixture();
 f.nk.storageWrite([{collection:'auth_identity',key:'verified',userId:'user',value:{version:1,provider:'telegram',customId:'telegram_42',telegramId:42},permissionRead:0,permissionWrite:0}]);
 assert.throws(()=>requireAdmin(f.ctx,f.nk,logger), /Verified admin identity/);
 assert.throws(()=>beforeNativeIdentityMutation(), /verified sign-in/);
 assert.throws(()=>beforeNativeStorageMutation(), /authorized app operation/);
});
