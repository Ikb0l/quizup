#!/usr/bin/env node
// Functional integration check for the marked, disposable capacity stack.
// Run with FUNCTIONAL_SMOKE_DISPOSABLE=1 and FUNCTIONAL_SMOKE_DATABASE_URL.
// FUNCTIONAL_SMOKE_NATIVE_WINDOWS=1 selects the isolated native HTTP port.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Client: PgClient } = require('../server/node_modules/pg');
const { Client: NakamaClient, Session } = require('../client/node_modules/@heroiclabs/nakama-js');

const nativeWindows = process.env.FUNCTIONAL_SMOKE_NATIVE_WINDOWS === '1';
const expectedPort = nativeWindows ? '18450' : '18350';
const base = process.env.FUNCTIONAL_SMOKE_URL || `http://127.0.0.1:${expectedPort}`;
const databaseUrl = process.env.FUNCTIONAL_SMOKE_DATABASE_URL;
const url = new URL(base);
const database = databaseUrl && new URL(databaseUrl);
if (process.env.FUNCTIONAL_SMOKE_DISPOSABLE !== '1'
    || url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.port !== expectedPort
    || !database || database.hostname !== '127.0.0.1' || database.port !== '55439'
    || database.pathname !== '/nakama') {
  throw Error(`This script requires the marked disposable 127.0.0.1:${expectedPort} / 127.0.0.1:55439 capacity stack`);
}
const serverKey = process.env.FUNCTIONAL_SMOKE_SERVER_KEY || 'loadtest-key';
const adminToken = process.env.FUNCTIONAL_SMOKE_ADMIN_TOKEN || 'loadtest-admin';
const adminId = process.env.FUNCTIONAL_SMOKE_ADMIN_ID || '999000199';
const basic = 'Basic ' + Buffer.from(serverKey + ':').toString('base64');
const db = new PgClient({ connectionString: databaseUrl });
const nakama = new NakamaClient(serverKey, url.hostname, url.port, false);
const sockets = [];
const notes = [];
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const check = (label, details) => { notes.push({ label, ...details }); console.log('PASS ' + label); };

async function request(method, path, body, authorization) {
  const response = await fetch(base + path, { method, headers: {
    ...(authorization ? { Authorization: authorization } : {}),
    ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
  }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(20000) });
  const text = await response.text();
  let data;
  try { data = text ? JSON.parse(text) : {}; } catch { data = { message: text.slice(0, 200) }; }
  if (!response.ok) throw Error(`${method} ${path}: ${data.message || data.error || response.status}`);
  return data;
}
async function auth(id, vars = {}, type = 'custom') {
  const result = await request('POST', `/v2/account/authenticate/${type}?create=true`, { id, vars }, basic);
  assert.ok(result.token);
  const claims = JSON.parse(Buffer.from(result.token.split('.')[1], 'base64url').toString());
  return { ...result, userId: claims.uid };
}
async function rpc(user, name, payload = {}) {
  const response = await request('POST', '/v2/rpc/' + name, JSON.stringify(payload), 'Bearer ' + user.token);
  return JSON.parse(response.payload || '{}');
}
async function until(read, predicate, label, timeout = 45000) {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    last = await read();
    if (predicate(last)) return last;
    await wait(250);
  }
  throw Error(`Timed out waiting for ${label}: ${JSON.stringify(last).slice(0, 400)}`);
}
async function connect(user) {
  const socket = nakama.createSocket(false, false);
  await socket.connect(Session.restore(user.token, user.refresh_token), false);
  sockets.push(socket);
  return socket;
}
async function createFixture(admin, suffix) {
  const category = 'smokefunc_' + suffix;
  const result = await rpc(admin, 'admin_create_category', { category: {
    categoryKey: category, name: 'Functional smoke ' + suffix,
    minQuestionsRequired: 1, questionsPerMatch: 1, useGlobalQuestionCount: false,
    timePerQuestion: 5, isActive: true,
  } });
  assert.ok(result.category || result.categoryId || result.success || result.id,
    'Admin category creation must return a receipt');
  for (let i = 0; i < 8; i++) {
    await db.query(`INSERT INTO questions(category,difficulty,question_text,options,correct_index)
      VALUES($1,'easy',$2,'["Correct QA answer","Wrong QA answer"]',0)`,
    [category, `Functional smoke ${suffix} question ${i + 1}`]);
  }
  await rpc(admin, 'admin_refresh_question_cache', { category });
  await until(() => rpc(admin, 'admin_list_categories'),
    list => list.categories?.some(item => item.categoryKey === category && item.questionCount >= 8),
    'seeded category in admin library');
  return category;
}
async function playRanked(users, category) {
  const actors = await Promise.all(users.map(async (user, index) => ({
    user, index, socket: await connect(user), matched: null, joined: false, ended: null,
    answers: new Set(), errors: [],
  })));
  for (const actor of actors) {
    actor.socket.onerror = error => actor.errors.push(String(error));
    actor.socket.onmatchmakermatched = message => {
      actor.matched = message.match_id;
      actor.socket.joinMatch(message.match_id).then(() => { actor.joined = true; })
        .catch(error => actor.errors.push('join: ' + error));
    };
    actor.socket.onmatchdata = message => {
      let data;
      try { data = JSON.parse(new TextDecoder().decode(message.data)); }
      catch (error) { actor.errors.push('packet: ' + error); return; }
      if (message.op_code === 20 && data.answersAvailable && data.question?.options?.length) {
        const key = `${data.question.id}:${data.questionNumber}`;
        if (actor.answers.has(key)) return;
        actor.answers.add(key);
        // The server enforces a 500 ms minimum response time. The first actor
        // wins deterministically even after answer options are shuffled.
        const correct = data.question.options.indexOf('Correct QA answer');
        if (correct < 0) { actor.errors.push('Seeded answer absent'); return; }
        const answerIndex = actor.index === 0 ? correct : (correct + 1) % data.question.options.length;
        setTimeout(() => actor.socket.sendMatchState(message.match_id, 10, JSON.stringify({
          answerIndex, questionNumber: data.questionNumber, questionId: data.question.id,
        })).catch(error => actor.errors.push('answer: ' + error)), 1050);
      }
      if (message.op_code === 30 && data.resultRevision !== 0) actor.ended = data;
    };
  }
  await Promise.all(actors.map(actor => actor.socket.addMatchmaker(
    `+properties.category:${category} +properties.mmr:>=800 +properties.mmr:<=1200`,
    2, 2, { category, all_in_category: '1' }, { mmr: 1000 })));
  await until(() => actors, value => value.every(actor => actor.ended), 'ranked match result', 60000);
  assert.ok(actors.every(actor => actor.matched && actor.joined && actor.errors.length === 0),
    JSON.stringify(actors.map(actor => actor.errors)));
  assert.equal(actors[0].matched, actors[1].matched);
  assert.ok(actors.every(actor => actor.answers.size === 1));
  return { matchId: actors[0].matched, result: actors[0].ended };
}

async function playPractice(user, category) {
  const socket = await connect(user);
  const answers = new Set();
  const errors = [];
  let ended;
  socket.onerror = error => errors.push(String(error));
  socket.onmatchdata = message => {
    let data;
    try { data = JSON.parse(new TextDecoder().decode(message.data)); }
    catch (error) { errors.push('packet: ' + error); return; }
    if (message.op_code === 20 && data.answersAvailable && data.question?.options?.length) {
      const key = `${data.question.id}:${data.questionNumber}`;
      if (answers.has(key)) return;
      answers.add(key);
      const answerIndex = data.question.options.indexOf('Correct QA answer');
      if (answerIndex < 0) { errors.push('Seeded answer absent'); return; }
      setTimeout(() => socket.sendMatchState(message.match_id, 10, JSON.stringify({
        answerIndex, questionNumber: data.questionNumber, questionId: data.question.id,
      })).catch(error => errors.push('answer: ' + error)), 1050);
    }
    if (message.op_code === 30 && data.resultRevision !== 0) ended = data;
  };
  const { matchId } = await rpc(user, 'start_practice_match', { parentCategory: category, allInCategory: true });
  assert.ok(matchId);
  await socket.joinMatch(matchId);
  await until(() => ended, Boolean, 'practice result', 45000);
  assert.equal(answers.size, 1);
  assert.deepEqual(errors, []);
  return matchId;
}

async function main() {
  await db.connect();
  const guard = await db.query('SELECT stack_id FROM local_capacity_guard WHERE stack_id=$1',
    ['beneficial-knowledge-capacity-2026-09-23']);
  assert.equal(guard.rowCount, 1, 'Disposable stack marker required before writes');
  assert.equal((await fetch(base + '/healthcheck', { signal: AbortSignal.timeout(5000) })).ok, true);
  const suffix = randomUUID().slice(0, 8);
  const admin = await auth('admin_token_' + adminId, { adminToken, adminTelegramId: adminId });
  assert.equal((await rpc(admin, 'admin_verify_session')).valid, true);
  check('admin sign in and session verification');

  // Exercise the ordinary web entry path, including referral gating and a
  // session restored from the short lived web credential.
  const referralCode = 'CF' + suffix.toUpperCase();
  await rpc(admin, 'admin_create_referral_code', { code: referralCode, maxUses: 1, notes: 'Disposable functional smoke' });
  const anonymous = await auth('capacity-functional-' + suffix, {}, 'device');
  const nickname = 'smoke_' + suffix;
  const password = randomUUID();
  assert.equal((await rpc(anonymous, 'web_register', { nickname, password, referralCode })).success, true);
  await assert.rejects(rpc(anonymous, 'web_login', { nickname, password: password + 'x' }), /Invalid nickname or password/);
  const login = await rpc(anonymous, 'web_login', { nickname, password });
  assert.equal(login.success, true);
  const player = await auth(login.authToken, { webSessionToken: login.sessionToken });
  const opponent = await auth('quizzy_capacity_functional_' + suffix);
  check('web registration, wrong password, login, restored session, second player');

  const category = await createFixture(admin, suffix);
  const [profile, detailed, categories, settings, ranks] = await Promise.all([
    rpc(player, 'get_profile'), rpc(player, 'get_detailed_profile'), rpc(player, 'get_categories'),
    rpc(player, 'get_game_settings'), rpc(player, 'get_rank_tiers'),
  ]);
  assert.equal(profile.userId, player.userId);
  assert.ok(detailed.globalStats && Number.isFinite(profile.globalMmr.mmr));
  assert.ok(categories.categories.some(item => item.id === category));
  assert.ok(settings.configRevision >= 0 || settings.questionsPerMatch > 0);
  assert.ok(ranks && typeof ranks === 'object');
  const mmrBefore = profile.globalMmr.mmr;
  const edit = await rpc(player, 'get_profile_editor');
  const changed = await rpc(player, 'update_profile', { displayName: 'Functional Smoke ' + suffix,
    expectedRevision: edit.revision, requestId: randomUUID() });
  assert.equal(changed.success, true);
  assert.equal((await rpc(player, 'get_profile')).displayName, 'Functional Smoke ' + suffix);
  check('profile read/edit, category discovery, settings and rank tiers', { category });

  const [leaderboard, categoryMmr, questionStats, topicFollows, home, season,
    tournaments, myTournaments, friends, requests, notifications, community, feed,
    progression, catalogue, topics, achievements, rewards] = await Promise.all([
    rpc(player, 'get_leaderboard', { limit: 10 }), rpc(player, 'get_category_mmr', { category }),
    rpc(player, 'get_question_stats'), rpc(player, 'get_topic_follows'), rpc(player, 'get_home_config'),
    rpc(player, 'get_current_season'), rpc(player, 'get_tournaments', { limit: 5 }),
    rpc(player, 'get_my_tournaments'), rpc(player, 'get_friends'), rpc(player, 'get_friend_requests'),
    rpc(player, 'get_notifications', { limit: 5 }), rpc(player, 'community_read', { view: 'config' }),
    rpc(player, 'community_read', { view: 'feed', scope: 'discover', limit: 5 }),
    rpc(player, 'get_my_progression'), rpc(player, 'get_progression_catalog'),
    rpc(player, 'get_my_topic_progression'), rpc(player, 'list_my_achievements'),
    rpc(player, 'list_my_rewards'),
  ]);
  assert.ok(Array.isArray(leaderboard.records));
  assert.equal(categoryMmr.category, category);
  assert.ok(questionStats.categories?.[category]?.total >= 8);
  assert.ok(Array.isArray(topicFollows.topicIds));
  assert.ok(home && season && tournaments && myTournaments && friends && requests && notifications);
  assert.equal(typeof community.enabled, 'boolean');
  assert.ok(Array.isArray(feed.items));
  assert.equal(progression.schemaVersion, 1);
  assert.ok(catalogue && Array.isArray(topics.items) && Array.isArray(achievements.items) && Array.isArray(rewards.items));
  check('leaderboard, MMR, discovery, home, tournaments, friends, notifications, community and progression reads');

  const { matchId } = await playRanked([player, opponent], category);
  const result = await until(() => rpc(player, 'get_match_result', { matchId }),
    value => value.accepted && !value.pending, 'accepted match result');
  assert.ok(result.result);
  const archive = await until(() => rpc(player, 'get_match_archive', { mode: 'ranked', category }),
    value => value.matches?.some(item => item.matchId === matchId), 'ranked archive');
  const review = await rpc(player, 'get_match_review', { matchId });
  assert.equal(review.questions.length, 1);
  const history = await rpc(player, 'get_match_history');
  assert.ok(history.matches.some(item => item.matchId === matchId));
  const after = await rpc(player, 'get_profile');
  assert.ok(after.globalMmr.gamesPlayed >= profile.globalMmr.gamesPlayed + 1);
  assert.notEqual(after.globalMmr.mmr, mmrBefore, 'Decisive ranked match should change MMR');
  const receipt = await rpc(player, 'get_progression_receipt', { matchId });
  assert.ok(['applied', 'disabled', 'pending', 'unconfirmed', 'review_required'].includes(receipt.status),
    `Progression receipt status ${receipt.status}`);
  const wallet = await request('GET', '/v2/account', undefined, 'Bearer ' + player.token);
  const parsedWallet = typeof wallet.wallet === 'string' ? JSON.parse(wallet.wallet || '{}') : wallet.wallet;
  assert.ok(parsedWallet && typeof parsedWallet === 'object');
  const adminMatches = await rpc(admin, 'admin_list_matches', { userId: player.userId, limit: 5 });
  assert.ok(adminMatches.items?.some(item => item.matchId === matchId)
    || adminMatches.matches?.some(item => item.matchId === matchId));
  check('real ranked matchmaking, answers, completion, history, review, MMR, wallet and admin match list',
    { matchId, mmrBefore, mmrAfter: after.globalMmr.mmr, receiptStatus: receipt.status });

  const adminCategories = await rpc(admin, 'admin_list_categories');
  const adminUsers = await rpc(admin, 'admin_list_users', { search: nickname, limit: 5 });
  const dashboard = await rpc(admin, 'admin_get_dashboard_snapshot', { days: 1 });
  assert.ok(adminCategories.categories.some(item => item.categoryKey === category));
  assert.ok(adminUsers && dashboard);
  check('admin category, users and dashboard reads');

  // The copied local configuration has progression turned off. Exercise its
  // enabled path for a newly created synthetic player, then restore the
  // global control row even when an assertion fails.
  const control = (await db.query('SELECT capture_enabled,apply_enabled,ui_enabled,notifications_enabled,cohort_percent,starts_at FROM progression_control WHERE singleton')).rows[0];
  assert.ok(control, 'Progression control row exists');
  try {
    await db.query(`UPDATE progression_control SET capture_enabled=true,apply_enabled=true,
      ui_enabled=true,notifications_enabled=false,cohort_percent=100,
      starts_at=NOW()-INTERVAL '1 minute' WHERE singleton`);
    const xpPlayer = await auth('quizzy_capacity_progression_' + suffix);
    const beforeXp = await rpc(xpPlayer, 'get_my_progression');
    assert.equal(beforeXp.enabled, true);
    const practiceId = await playPractice(xpPlayer, category);
    const award = await until(() => rpc(xpPlayer, 'get_progression_receipt', { matchId: practiceId }),
      value => value.status === 'applied', 'applied progression receipt', 30000);
    assert.ok(award.overall.delta > 0);
    const afterXp = await rpc(xpPlayer, 'get_my_progression');
    assert.equal(afterXp.overall.xp, beforeXp.overall.xp + award.overall.delta);
    const ledger = await db.query(`SELECT a.xp,COALESCE(SUM(l.granted),0) AS ledger
      FROM progression_accounts a LEFT JOIN progression_ledger l
      ON l.epoch_id=a.epoch_id AND l.user_id=a.user_id AND l.scope='overall'
      WHERE a.user_id=$1 GROUP BY a.xp`, [xpPlayer.userId]);
    assert.equal(String(ledger.rows[0].xp), String(ledger.rows[0].ledger));
    check('real practice completion applies XP and balances its ledger',
      { matchId: practiceId, xpGranted: award.overall.delta });
  } finally {
    await db.query(`UPDATE progression_control SET capture_enabled=$1,apply_enabled=$2,
      ui_enabled=$3,notifications_enabled=$4,cohort_percent=$5,starts_at=$6 WHERE singleton`,
    [control.capture_enabled, control.apply_enabled, control.ui_enabled,
      control.notifications_enabled, control.cohort_percent, control.starts_at]);
  }
  console.log(JSON.stringify({ status: 'passed', coverage: notes }, null, 2));
}

main().catch(error => { console.error(error.stack || error); process.exitCode = 1; })
  .finally(async () => {
    for (const socket of sockets) socket.disconnect(false);
    await db.end().catch(() => {});
  });
