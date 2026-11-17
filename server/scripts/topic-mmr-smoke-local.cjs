'use strict';

const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { Client } = require('pg');

const root = path.resolve(__dirname, '../..');
const env = Object.fromEntries(
  readFileSync(path.join(root, '.env.wsl'), 'utf8')
    .split(/\r?\n/)
    .filter(line => line && !line.startsWith('#') && line.includes('='))
    .map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
);
const base = 'http://127.0.0.1:7350';
const basic = 'Basic ' + Buffer.from(env.NAKAMA_SERVER_KEY + ':').toString('base64');

async function post(url, body, authorization) {
  const response = await fetch(base + url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: authorization },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(`${url}: ${data.message || data.error || response.status}`);
  return data;
}

async function rpc(name, payload, session) {
  const data = await post('/v2/rpc/' + name, JSON.stringify(payload), 'Bearer ' + session.token);
  return JSON.parse(data.payload);
}

async function main() {
  const suffix = randomBytes(5).toString('hex');
  const admin = await post('/v2/account/authenticate/custom?create=true', {
    id: 'admin_token_' + env.ADMIN_TELEGRAM_IDS,
    vars: { adminToken: env.ADMIN_LOGIN_TOKEN, adminTelegramId: env.ADMIN_TELEGRAM_IDS },
  }, basic);
  assert.equal((await rpc('admin_verify_session', {}, admin)).valid, true);

  const referralCode = 'TMMR' + suffix.toUpperCase();
  await rpc('admin_create_referral_code', {
    code: referralCode,
    maxUses: 1,
    notes: 'Topic MMR local runtime verification',
  }, admin);
  const anonymous = await post('/v2/account/authenticate/device?create=true', {
    id: 'topic-mmr-smoke-' + suffix,
  }, basic);
  const nickname = 'topic_mmr_' + suffix;
  const password = randomBytes(18).toString('hex');
  await rpc('web_register', { nickname, password, referralCode }, anonymous);
  const loggedIn = await rpc('web_login', { nickname, password }, anonymous);
  const player = await post('/v2/account/authenticate/custom?create=false', {
    id: loggedIn.authToken,
    vars: { webSessionToken: loggedIn.sessionToken },
  }, basic);

  const tokenClaims = JSON.parse(
    Buffer.from(player.token.split('.')[1], 'base64url').toString('utf8'),
  );
  const userId = player.user_id || tokenClaims.uid || tokenClaims.sub;
  assert.match(userId, /^[0-9a-f-]{36}$/i);
  const before = (await rpc('admin_get_user', { userId }, admin)).user;
  const categories = (await rpc('admin_list_categories', {}, admin)).categories;
  const topic = categories.find(category =>
    category.isActive
    && category.selectableAsTopic
    && !before.categoryStats[category.categoryKey]);
  assert.ok(topic, 'A playable unrated topic is required');

  const operationId = randomUUID();
  const request = {
    userId,
    categoryId: topic.id,
    newMmr: 1460,
    reason: 'Local runtime topic MMR verification',
    operationId,
    mode: 'initialize',
  };
  const applied = await rpc('admin_update_user_topic_mmr', request, admin);
  assert.equal(applied.success, true);
  assert.equal(applied.initialized, true);
  assert.equal(applied.projectionPending, false);

  const rating = await rpc('get_category_mmr', { category: topic.categoryKey }, player);
  assert.equal(rating.mmr, 1460);
  assert.equal(rating.gamesPlayed, 0);
  const detail = (await rpc('admin_get_user', { userId }, admin)).user;
  assert.equal(detail.mmr, before.mmr, 'Global MMR must remain unchanged');
  assert.equal(detail.peakMmr, before.peakMmr, 'Global peak must remain unchanged');
  assert.equal(detail.categoryStats[topic.categoryKey].mmr, 1460);
  const history = detail.mmrHistory.find(entry => entry.id && entry.ratingScope === 'topic'
    && entry.categoryId === topic.id && entry.newMmr === 1460);
  assert.ok(history, 'Topic audit history must be visible');
  assert.equal(history.categoryName, topic.name);
  assert.equal(history.isInitialization, true);

  const replay = await rpc('admin_update_user_topic_mmr', request, admin);
  assert.deepEqual(replay, applied);
  await assert.rejects(
    rpc('admin_update_user_topic_mmr', { ...request, newMmr: 1461 }, admin),
    /different adjustment/,
  );
  const repaired = await rpc('admin_repair_user_topic_mmr_projection', {
    userId,
    operationId,
  }, admin);
  assert.equal(repaired.projectionPending, false);

  const db = new Client({
    host: '127.0.0.1',
    port: 5433,
    user: 'postgres',
    database: 'nakama',
    password: env.POSTGRES_PASSWORD,
  });
  await db.connect();
  try {
    const audit = await db.query(
      `SELECT rating_scope,category_id,category_key,category_name,old_mmr,new_mmr,is_initialization
       FROM mmr_adjustments WHERE user_id=$1 AND operation_id=$2`,
      [userId, operationId],
    );
    assert.equal(audit.rows.length, 1);
    assert.deepEqual(audit.rows[0], {
      rating_scope: 'topic',
      category_id: topic.id,
      category_key: topic.categoryKey,
      category_name: topic.name,
      old_mmr: 1000,
      new_mmr: 1460,
      is_initialization: true,
    });
    const adminAudit = await db.query(
      `SELECT count(*)::int n FROM admin_audit_log
       WHERE action_type='topic_mmr_adjust' AND metadata->>'operationId'=$1`,
      [operationId],
    );
    assert.equal(adminAudit.rows[0].n, 1);
    const boards = await db.query(
      `SELECT leaderboard_id,score FROM leaderboard_record
       WHERE owner_id=$1 AND leaderboard_id LIKE $2 ORDER BY leaderboard_id`,
      [userId, 'category_' + topic.categoryKey + '%'],
    );
    assert.deepEqual(boards.rows.map(row => row.leaderboard_id), [
      'category_' + topic.categoryKey,
      'category_' + topic.categoryKey + '_daily',
      'category_' + topic.categoryKey + '_monthly',
      'category_' + topic.categoryKey + '_weekly',
    ].sort());
    assert.ok(boards.rows.every(row => Number(row.score) === 1460));
  } finally {
    await db.end();
  }

  console.log(JSON.stringify({
    pass: true,
    userId,
    nickname,
    topic: topic.categoryKey,
    operationId,
    globalMmr: detail.mmr,
    topicMmr: rating.mmr,
    auditRows: 1,
    leaderboardRows: 4,
  }, null, 2));
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
