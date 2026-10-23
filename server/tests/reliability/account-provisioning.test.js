const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { Client } = require('pg');
const auth = require('../../build/main/auth-telegram.js');
const web = require('../../build/main/web-auth.js');
const rate = require('../../build/rate-limiter.js');
const { beforeMatchmakerAdd } = require('../../build/main/matchmaker.js');
const { rpcStartBotMatch, rpcStartPracticeMatch } = require('../../build/main/rpc-core.js');
const { rpcAcceptChallenge } = require('../../build/features/challenges.js');
const { matchJoinAttempt } = require('../../build/main/match-handlers.js');
const logger = { info() {}, warn() {}, debug() {}, error() {} };
const required = ['global_mmr', 'category_mmr', 'stats', 'recent_questions', 'telegram'];
function storageFixture() {
  let version = 0;
  const records = new Map();
  const fixture = {
    records, fail: null,
    sqlExec(sql) { assert.match(sql, /INSERT INTO verified_auth_identities/); },
    storageRead(requests) { return requests.map(r => records.get(r.key)).filter(Boolean); },
    storageWrite(writes) {
      for (const write of writes) {
        if (fixture.fail) fixture.fail(write);
        const previous = records.get(write.key);
        if (write.version === '*' && previous) throw new Error('create conflict');
        if (write.version && write.version !== '*' && write.version !== previous?.version) throw new Error('version conflict');
        records.set(write.key, { ...write, version: String(++version) });
      }
      return [];
    },
  };
  return fixture;
}
const person = { id: 42, first_name: 'Original' };
test('every required storage boundary recovers on login without resetting existing progress', () => {
  const boundaries = ['pending', ...required, 'complete'];
  for (const boundary of boundaries) {
    const nk = storageFixture();
    nk.fail = write => {
      if (write.key === boundary || (write.key === 'provisioning' && write.value.status === boundary)) throw new Error('storage outage');
    };
    assert.throws(() => auth.initializePlayerData(nk, 'user', person, logger), /PROVISIONING_PENDING/);
    assert.throws(() => auth.assertPlayerProvisioningReady(nk, 'user'), /PROVISIONING_PENDING/);
    const original = nk.records.get('global_mmr');
    if (original) original.value = { mmr: 2134, wins: 19 };
    nk.fail = null;
    auth.initializePlayerData(nk, 'user', person, logger);
    auth.initializePlayerData(nk, 'user', { ...person, first_name: 'New provider value' }, logger);
    auth.assertPlayerProvisioningReady(nk, 'user');
    assert.equal(nk.records.get('provisioning').value.status, 'complete');
    assert.equal(nk.records.size, 6);
    if (original) assert.deepEqual(nk.records.get('global_mmr').value, { mmr: 2134, wins: 19 });
    assert.equal(nk.records.get('telegram').value.firstName, 'Original');
  }
});
test('concurrent bootstrap create conflict preserves the winning rating', () => {
  const nk = storageFixture();
  nk.fail = write => {
    if (write.key === 'global_mmr') {
      nk.fail = null;
      nk.records.set('global_mmr', { key: 'global_mmr', value: { mmr: 2001 }, version: 'other-device' });
    }
  };
  auth.initializePlayerData(nk, 'user', person, logger);
  assert.equal(nk.records.get('global_mmr').value.mmr, 2001);
  assert.doesNotThrow(() => auth.assertPlayerProvisioningReady(nk, 'user'));
});
test('existing accounts retry provisioning on every custom provider login', () => {
  for (const account of [
    { id: 'web_alice', vars: {} },
    { id: 'quizzy_alice', vars: { bridgeDisplayName: 'Alice' } },
    { id: 'telegram_42', vars: { telegram_login: JSON.stringify(person) } },
    { id: 'telegram_42', vars: { adminLogin: 'token', adminTelegramId: '42' } },
  ]) {
    const nk = storageFixture();
    nk.records.set('global_mmr', { key: 'global_mmr', value: { mmr: 1555 }, version: 'prior' });
    auth.afterAuthenticateCustom({ env: {} }, logger, nk, { userId: 'user', created: false }, { account });
    assert.equal(nk.records.get('global_mmr').value.mmr, 1555);
    assert.doesNotThrow(() => auth.assertPlayerProvisioningReady(nk, 'user'));
  }
});
test('pending required state blocks all player admissions and rejoin, while spectators remain allowed', () => {
  const nk = storageFixture(), ctx = { userId: 'user' };
  for (const rpc of [rpcStartBotMatch, rpcStartPracticeMatch, rpcAcceptChallenge]) {
    assert.throws(() => rpc(ctx, logger, nk, '{}'), /PROVISIONING_PENDING/);
  }
  assert.throws(() => beforeMatchmakerAdd(ctx, logger, nk, { matchmakerAdd: {} }), /PROVISIONING_PENDING/);
  const state = { phase: 'waiting', players: { user: {} }, expectedPlayers: ['user'], allowSpectators: true };
  assert.equal(matchJoinAttempt(ctx, logger, nk, {}, 0, state, { userId: 'user' }, {}).accept, false);
  assert.equal(matchJoinAttempt({}, logger, nk, {}, 0, state, { userId: 'viewer' }, { role: 'spectator' }).accept, true);
});
function webFixture(t) {
  t.mock.method(rate, 'checkRateLimitByKey', () => {});
  const nk = storageFixture();
  let credential = null, admissions = 0;
  Object.assign(nk, {
    failToken: false, uuidv4: randomUUID, sha256Hash: x => x, bcryptHash: () => '$2fake', bcryptCompare: () => true,
    authenticateCustom: () => ({ userId: 'user', created: true }), accountGetId: () => ({ user: {} }),
    sqlExec(sql) { assert.ok(!/DELETE|current_uses/.test(sql), 'must not compensate valid credentials'); },
    sqlQuery(sql) {
      if (sql.includes('SELECT id FROM web_credentials')) return credential ? [{ id: 'cred' }] : [];
      if (sql.includes('FROM referral_codes')) return [{ id: 'referral', is_active: true, expired: false, current_uses: 0, max_uses: 1 }];
      if (sql.includes('register_web_credentials')) { admissions++; credential = { user_id: 'user', password_hash: '$2fake' }; return [{ user_id: 'user' }]; }
      if (sql.includes('SELECT user_id, password_hash')) return credential ? [credential] : [];
      if (sql.includes('ensure_user_referral_code')) return [{ code: 'PERSONAL' }];
      if (sql.includes('SET session_token_hash')) { if (nk.failToken) throw new Error('token write failed'); return [{ user_id: 'user' }]; }
      throw new Error('Unexpected SQL ' + sql);
    },
  });
  return { nk, admissions: () => admissions, credential: () => credential };
}
test('storage failure after credential admission returns explicit pending state; login repairs once', t => {
  const f = webFixture(t), ctx = { env: { WEB_AUTH_PEPPER: 'test' } };
  f.nk.fail = write => { if (write.key === 'stats') throw new Error('storage outage'); };
  const pending = JSON.parse(web.rpcWebRegister(ctx, logger, f.nk, JSON.stringify({ nickname: 'Alice', password: 'password', referralCode: 'INVITE' })));
  assert.equal(pending.registrationComplete, true); assert.equal(pending.provisioningStatus, 'pending'); assert.equal(pending.retryAction, 'login');
  f.nk.fail = null;
  const complete = JSON.parse(web.rpcWebLogin(ctx, logger, f.nk, JSON.stringify({ nickname: 'Alice', password: 'password' })));
  assert.equal(complete.success, true); assert.equal(complete.provisioningStatus, 'complete'); assert.equal(f.admissions(), 1);
});
test('token failure after registration never deletes credentials or refunds an accepted referral', t => {
  const f = webFixture(t), ctx = { env: { WEB_AUTH_PEPPER: 'test' } };
  f.nk.failToken = true;
  const pending = JSON.parse(web.rpcWebRegister(ctx, logger, f.nk, JSON.stringify({ nickname: 'Alice', password: 'password', referralCode: 'INVITE' })));
  assert.equal(pending.registrationComplete, true); assert.equal(pending.retryAction, 'login'); assert.ok(f.credential());
  f.nk.failToken = false;
  assert.equal(JSON.parse(web.rpcWebLogin(ctx, logger, f.nk, JSON.stringify({ nickname: 'Alice', password: 'password' }))).success, true);
  assert.equal(f.admissions(), 1);
});

test('PostgreSQL credential/referral admission is atomic, race-safe, and personal codes are idempotent',
  { skip: !process.env.MIGRATION_TEST_DATABASE_URL && process.env.CONTENT_SQL_TESTS !== '1' }, async t => {
  const db = new Client(process.env.MIGRATION_TEST_DATABASE_URL ? { connectionString: process.env.MIGRATION_TEST_DATABASE_URL } : undefined); await db.connect();
  const schema = 'account_provisioning_' + process.pid;
  await db.query('CREATE SCHEMA ' + schema); await db.query('SET search_path TO ' + schema + ',public');
  t.after(async () => { await db.query('DROP SCHEMA ' + schema + ' CASCADE'); await db.end(); });
  for (const name of ['009_web_auth_referrals.sql', '011_web_auth_nickname_ci.sql', '069_account_provisioning.sql']) {
    await db.query(fs.readFileSync(path.join(__dirname, '../../migrations', name), 'utf8'));
  }
  const peer = new Client(process.env.MIGRATION_TEST_DATABASE_URL ? { connectionString: process.env.MIGRATION_TEST_DATABASE_URL } : undefined); await peer.connect(); await peer.query('SET search_path TO ' + schema + ',public'); t.after(() => peer.end());
  const referral = (await db.query("INSERT INTO referral_codes(code,creator_type,max_uses) VALUES('INVITE','system',1) RETURNING id")).rows[0].id;
  const sql = 'SELECT register_web_credentials($1,$2,$3,$4,$5)';
  const races = await Promise.allSettled([db.query(sql, [randomUUID(), 'Alice', 'hash', 'salt', referral]), peer.query(sql, [randomUUID(), 'Bob', 'hash', 'salt', referral])]);
  assert.equal(races.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM web_credentials')).rows[0].n, 1);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM referral_usage')).rows[0].n, 1);
  const credential = (await db.query('SELECT * FROM web_credentials')).rows[0];
  await db.query('UPDATE referral_codes SET max_uses=5 WHERE id=$1', [referral]);
  await assert.rejects(db.query(sql, [randomUUID(), credential.nickname.toUpperCase(), 'hash', 'salt', referral]));
  assert.equal((await db.query('SELECT current_uses FROM referral_codes WHERE id=$1', [referral])).rows[0].current_uses, 1);
  // Failure at the last admission boundary must also roll back the credential and quota.
  const blocked = randomUUID();
  await db.query('INSERT INTO referral_usage(code_id,user_id) VALUES($1,$2)', [referral, blocked]);
  await assert.rejects(db.query(sql, [blocked, 'NewName', 'hash', 'salt', referral]));
  assert.equal((await db.query('SELECT count(*)::int AS n FROM web_credentials WHERE user_id=$1', [blocked])).rows[0].n, 0);
  assert.equal((await db.query('SELECT current_uses FROM referral_codes WHERE id=$1', [referral])).rows[0].current_uses, 1);
  const codes = await Promise.all([db.query('SELECT ensure_user_referral_code($1,$2) AS code', [credential.user_id, 'CODEONE']), peer.query('SELECT ensure_user_referral_code($1,$2) AS code', [credential.user_id, 'CODETWO'])]);
  assert.equal(codes[0].rows[0].code, codes[1].rows[0].code);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM referral_codes WHERE creator_type='user'")).rows[0].n, 1);
});
