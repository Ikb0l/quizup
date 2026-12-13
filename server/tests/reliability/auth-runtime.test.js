// Run only against a disposable loopback Nakama instance with synthetic accounts.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHmac, randomUUID } = require('node:crypto');

const base = process.env.AUTH_RUNTIME_TEST_URL;
test('native Nakama enforces verified identity and native endpoint boundaries', { skip: !base }, async t => {
  const url = new URL(base);
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname), 'Disposable loopback server required');
  const key = process.env.AUTH_RUNTIME_SERVER_KEY;
  const bridgeSecret = process.env.AUTH_RUNTIME_BRIDGE_SECRET;
  const adminToken = process.env.AUTH_RUNTIME_ADMIN_TOKEN;
  const adminId = process.env.AUTH_RUNTIME_ADMIN_ID;
  const botToken = process.env.AUTH_RUNTIME_BOT_TOKEN;
  assert.ok(key && bridgeSecret && adminToken && adminId && botToken, 'Explicit synthetic credentials required');
  const basic = 'Basic ' + Buffer.from(key + ':').toString('base64');
  const suffix = randomUUID().replace(/-/g, '');
  async function request(path, body, token, method = 'POST') {
    const response = await fetch(base + path, { method, headers: {
      authorization: token ? 'Bearer ' + token : basic, 'content-type': 'application/json',
    }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  }
  const authenticate = (id, vars = {}) => request('/v2/account/authenticate/custom?create=true', { id, vars });
  const rpc = (name, payload, token) => request('/v2/rpc/' + name, JSON.stringify(payload), token);
  const spoof = { adminLogin: 'token', adminTelegramId: adminId, admin_telegram_id: adminId,
    telegram_login: JSON.stringify({ id: Number(adminId) }), telegramLogin: JSON.stringify({ id: Number(adminId) }) };
  const id = 'quizzy_audit_' + suffix;
  const issuedAt = Math.floor(Date.now() / 1000);
  const claims = { version: 1, userId: id, displayName: 'Synthetic bridge user', issuedAt, expiresAt: issuedAt + 120 };
  claims.signature = createHmac('sha256', bridgeSecret).update('bk-bridge-v1\n' + JSON.stringify([
    claims.userId, claims.displayName, claims.issuedAt, claims.expiresAt,
  ])).digest('hex');
  let player, admin;

  await t.test('unsigned bridge metadata cannot authenticate', async () => {
    const result = await authenticate(id, spoof);
    assert.notEqual(result.status, 200);
    assert.match(JSON.stringify(result.body), /bridge credential/);
  });
  await t.test('signed bridge authenticates without trusting admin metadata', async () => {
    const result = await authenticate(id, { ...spoof, bridgeToken: JSON.stringify(claims) });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    player = result.body.token;
    const check = await rpc('admin_verify_session', {}, player);
    assert.equal(JSON.parse(check.body.payload).valid, false);
    assert.match(JSON.stringify(check.body), /Verified admin identity/);
    const repeated = await authenticate(id, { ...spoof, bridgeToken: JSON.stringify(claims) });
    assert.equal(repeated.status, 200, JSON.stringify(repeated.body));
    assert.equal(JSON.parse((await rpc('admin_verify_session', {}, repeated.body.token)).body.payload).valid, false);
  });
  await t.test('two verified host accounts can share a display name', async () => {
    const other = { ...claims, userId: id + '_other' };
    other.signature = createHmac('sha256', bridgeSecret).update('bk-bridge-v1\n' + JSON.stringify([
      other.userId, other.displayName, other.issuedAt, other.expiresAt,
    ])).digest('hex');
    const result = await authenticate(other.userId, { bridgeToken: JSON.stringify(other) });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.notEqual(result.body.token, player);
  });
  await t.test('native link and unlink cannot bypass verified custom authentication', async () => {
    assert.ok(player);
    for (const action of ['link', 'unlink']) {
      const result = await request('/v2/account/' + action + '/custom', { id: action === 'link' ? 'telegram_9' + Date.now() : id }, player);
      assert.notEqual(result.status, 200);
      assert.match(JSON.stringify(result.body), /verified sign-in/);
    }
  });
  await t.test('native storage cannot create or delete authorization or application data', async () => {
    assert.ok(player);
    const result = await request('/v2/storage', { objects: [{ collection: 'auth_identity', key: 'verified',
      value: JSON.stringify({ provider: 'telegram', customId: 'telegram_' + adminId, telegramId: Number(adminId) }),
      permission_read: 0, permission_write: 0 }] }, player, 'PUT');
    assert.notEqual(result.status, 200);
    assert.match(JSON.stringify(result.body), /authorized app operation/);
    const deletion = await request('/v2/storage/delete', { object_ids: [{ collection: 'player_data', key: 'global_mmr' }] }, player, 'PUT');
    assert.notEqual(deletion.status, 200);
    assert.match(JSON.stringify(deletion.body), /authorized app operation/);
    assert.equal(JSON.parse((await rpc('admin_verify_session', {}, player)).body.payload).valid, false);
  });
  await t.test('verified admin token creates SQL provenance and retains capabilities', async () => {
    const result = await authenticate('admin_token_' + adminId, { adminToken });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    admin = result.body.token;
    const check = await rpc('admin_verify_session', {}, admin);
    assert.equal(check.status, 200, JSON.stringify(check.body));
    assert.equal(JSON.parse(check.body.payload).valid, true);
    assert.equal(JSON.parse(check.body.payload).adminInfo.adminLevel, 'super_admin');
  });
  await t.test('verified Telegram Mini App login retains administrator access', async () => {
    const fields = { auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify({ id: Number(adminId), first_name: 'Synthetic Admin' }) };
    const secret = createHmac('sha256', 'WebAppData').update(botToken).digest();
    const hash = createHmac('sha256', secret).update(Object.keys(fields).sort().map(k => k + '=' + fields[k]).join('\n')).digest('hex');
    const result = await authenticate('telegram_' + adminId, { ...spoof, initData: new URLSearchParams({ ...fields, hash }).toString() });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    const check = await rpc('admin_verify_session', {}, result.body.token);
    assert.equal(check.status, 200, JSON.stringify(check.body));
    assert.equal(JSON.parse(check.body.payload).valid, true);
  });
  await t.test('Telegram private chat settings and Mini App preferences share verified storage', async () => {
    const chatId = Number(adminId);
    const denied = await rpc('_telegram_preferences', { chatId, action: 'pause' }, player);
    assert.notEqual(denied.status, 200);
    assert.match(JSON.stringify(denied.body), /Service authentication required/);
    const key = process.env.AUTH_RUNTIME_HTTP_KEY;
    if (!key) return;
    const { preferences } = await import('../../../telegram-bot/api.mjs');
    const service = preferences(key, base);
    const change = action => service(chatId, 'uz', action);
    const unlinked = await service(799992222222, 'en', 'set:pushNotifications:0');
    assert.deepEqual(unlinked, { linked: false, lang: 'en' });
    assert.equal((await change('read')).linked, true);
    assert.equal((await change('lang:en')).lang, 'en');
    assert.equal((await change('read')).lang, 'en');
    assert.equal((await change('set:tournamentNotification:0')).tournamentNotification, false);
    const read = await rpc('get_notification_preferences', {}, admin);
    assert.equal(JSON.parse(read.body.payload).preferences.tournamentNotification, false);
    const paused = await change('pause');
    assert.ok(paused.snoozedUntil > Date.now() + 3500000);
    const result = await rpc('update_notification_preferences', { challengeNotification: false }, admin);
    assert.equal(result.status, 200);
    assert.equal((await change('read')).challengeNotification, false);
    assert.equal((await change('read')).snoozedUntil, paused.snoozedUntil);
    assert.equal((await change('resume')).snoozedUntil, 0);
    assert.equal((await change('set:quietHoursEnabled:1')).quietHoursStart, 17);
    assert.equal((await change('hour:quietHoursStart:2')).conflict, true);
    assert.equal((await change('hour:quietHoursStart:18')).quietHoursStart, 18);
    for (const action of ['set:quietHoursEnabled:0', 'set:tournamentNotification:1', 'set:challengeNotification:1']) await change(action);
  });
  await t.test('Home publication rejects a stale revision and replays a committed operation', async () => {
    assert.ok(admin);
    const response = await rpc('admin_get_home_control_snapshot', {}, admin);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    const snapshot = JSON.parse(response.body.payload);
    const draft = { operationId: 'auth-smoke-' + suffix, expectedRevision: snapshot.revision,
      banners: snapshot.banners, sections: snapshot.sections, featuredItems: snapshot.featuredItems };
    const first = await rpc('admin_publish_home', draft, admin);
    assert.equal(first.status, 200, JSON.stringify(first.body));
    const replay = await rpc('admin_publish_home', draft, admin);
    assert.equal(replay.status, 200, JSON.stringify(replay.body));
    assert.deepEqual(replay.body, first.body);
    const stale = await rpc('admin_publish_home', { ...draft, operationId: draft.operationId + '-stale' }, admin);
    assert.notEqual(stale.status, 200);
    assert.match(JSON.stringify(stale.body), /HOME_REVISION_CONFLICT/);
  });
});
