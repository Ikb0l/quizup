// Exercise authentication against the isolated WSL stack, including the real bcrypt runtime.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

const env = Object.fromEntries(
  readFileSync(new URL('../.env.wsl', import.meta.url), 'utf8')
    .split(/\r?\n/)
    .filter(line => line && !line.startsWith('#') && line.includes('='))
    .map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
);
const base = 'http://127.0.0.1:7350';
const basic = 'Basic ' + Buffer.from(env.NAKAMA_SERVER_KEY + ':').toString('base64');

async function post(path, body, authorization) {
  const response = await fetch(base + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: authorization },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(`${path}: ${data.message || data.error || response.status}`);
  return data;
}

async function rpc(name, payload, session) {
  const data = await post('/v2/rpc/' + name, JSON.stringify(payload), 'Bearer ' + session.token);
  return JSON.parse(data.payload);
}

const admin = await post('/v2/account/authenticate/custom?create=true', {
  id: 'admin_token_' + env.ADMIN_TELEGRAM_IDS,
  vars: { adminToken: env.ADMIN_LOGIN_TOKEN, adminTelegramId: env.ADMIN_TELEGRAM_IDS },
}, basic);
assert.equal((await rpc('admin_verify_session', {}, admin)).valid, true);

const suffix = randomBytes(4).toString('hex');
const nickname = 'wsl_test_' + suffix;
const password = randomBytes(18).toString('hex');
const referralCode = 'WSL' + suffix.toUpperCase();
await rpc('admin_create_referral_code', { code: referralCode, maxUses: 1, notes: 'Local authentication smoke test' }, admin);
const anonymous = await post('/v2/account/authenticate/device?create=true', { id: 'wsl-smoke-' + suffix }, basic);
const registered = await rpc('web_register', { nickname, password, referralCode }, anonymous);
assert.equal(registered.success, true);

await assert.rejects(
  rpc('web_login', { nickname, password: password + '-wrong' }, anonymous),
  /Invalid nickname or password/,
);
const loggedIn = await rpc('web_login', { nickname, password }, anonymous);
assert.equal(loggedIn.success, true, 'A newly registered player must be able to log in again');
const player = await post('/v2/account/authenticate/custom?create=false', {
  id: loggedIn.authToken,
  vars: { webSessionToken: loggedIn.sessionToken },
}, basic);
const { categories } = await rpc('get_categories', {}, player);
assert.ok(categories.length > 0, 'The restored quiz categories must be available');
console.log('PASS: registration, login, wrong-password rejection, admin authentication, and quiz categories.');
console.log('Local test account created: ' + nickname);
