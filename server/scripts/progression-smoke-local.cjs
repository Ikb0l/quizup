#!/usr/bin/env node
// Real SDK/runtime regression on the dedicated beta stack only. No bank cleanup.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { Pool } = require('../node_modules/pg');
globalThis.window ||= globalThis;
const { Client } = require('../../client/node_modules/@heroiclabs/nakama-js');
const ROOT = path.resolve(__dirname, '../..');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
if (!process.argv.includes('--run')) {
  console.log('Use --run with the isolated beta API 7360 / PostgreSQL 5443. Optional --restart verifies durable recovery.');
  process.exit(0);
}
const env = Object.fromEntries(fs.readFileSync(path.join(ROOT, 'logs/beta-local.env'), 'utf8').split(/\r?\n/)
  .filter(line => /^[A-Z_]+=/.test(line)).map(line => {
    const i = line.indexOf('='); return [line.slice(0, i), line.slice(i + 1).replace(/^(['"])(.*)\1$/, '$2')];
  }));
const db = new Pool({ host: '127.0.0.1', port: 5443, database: 'nakama', user: 'postgres', password: env.POSTGRES_PASSWORD, max: 4 });
const client = new Client(env.NAKAMA_SERVER_KEY, '127.0.0.1', '7360', false, 20000, false);
const runId = crypto.randomUUID();
const prefix = 'xpqa_' + runId.slice(0, 8);
const report = { runId, startedAt: new Date().toISOString(), apiPort: 7360, dbPort: 5443, accounts: [], categories: [], matches: [], checks: [], timings: [] };
const reportPath = path.join(ROOT, 'logs', prefix + '.json');
const actors = []; const tasks = new Set(); const errors = [];
let control;
const persist = () => fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), { mode: 0o600 });
const checked = name => { report.checks.push(name); console.log(JSON.stringify({ check: name, passed: true })); persist(); };
async function rpc(actor, name, payload = {}) {
  const start = performance.now();
  try {
    const result = await client.rpc(actor.session, name, payload);
    return typeof result.payload === 'string' ? JSON.parse(result.payload) : result.payload;
  } catch (error) {
    if (typeof error?.json === 'function') { const body = await error.json(); throw new Error(body.message || body.error || 'RPC failed'); }
    throw error;
  } finally { report.timings.push({ name, ms: Math.round((performance.now() - start) * 100) / 100 }); }
}
async function until(read, predicate, budget = 90000) {
  const start = Date.now();
  while (Date.now() - start < budget) {
    if (errors.length) throw errors[0];
    const result = await read(); if (predicate(result)) return result;
    await wait(750);
  }
  throw new Error('Smoke deadline exceeded');
}
async function connect(actor) {
  actor.socket = client.createSocket(false, false, undefined, 20000);
  actor.socket.onnotification = message => { if (message.code === 130) actor.hints++; };
  actor.socket.onmatchdata = message => {
    const data = JSON.parse(new TextDecoder().decode(message.data));
    if (message.op_code === 30) { actor.ends.set(message.match_id, data); return; }
    if (message.op_code !== 20 || data.answersAvailable === false) return;
    const key = message.match_id + ':' + data.questionNumber;
    if (actor.answered.has(key)) return; actor.answered.add(key);
    const task = (async () => {
      assert.ok(report.categories.some(category => category.questionIds.includes(data.question.id)), 'Only owned temporary fixtures may be played');
      await wait(1050);
      const correct = data.question.options.indexOf('Correct progression fixture answer');
      assert.ok(correct >= 0);
      const payload = JSON.stringify({ answerIndex: actor.wrong ? (correct + 1) % data.question.options.length : correct,
        questionNumber: data.questionNumber, questionId: data.question.id });
      await actor.socket.sendMatchState(message.match_id, 10, payload);
      await actor.socket.sendMatchState(message.match_id, 10, payload);
    })();
    tasks.add(task); task.catch(error => errors.push(error)).finally(() => tasks.delete(task));
  };
  await actor.socket.connect(actor.session, true, 20000);
}
async function actor(index) {
  const session = await client.authenticateDevice(crypto.randomUUID(), true, prefix + '_' + index);
  const value = { id: session.user_id, session, hints: 0, ends: new Map(), answered: new Set(), wrong: false };
  actors.push(value); report.accounts.push(value.id); persist(); await connect(value); return value;
}
async function category(index, copiedFrom = index) {
  const value = { id: crypto.randomUUID(), key: prefix + '_' + index, questionIds: Array.from({ length: 7 }, () => crypto.randomUUID()) };
  report.categories.push(value); persist();
  await db.query(`INSERT INTO categories(id,category_key,name,is_active,min_questions_required,questions_per_match,time_per_question,display_order)
    VALUES($1,$2,$3,true,7,7,5,999999)`, [value.id, value.key, 'Progression QA ' + index]);
  for (const [i, id] of value.questionIds.entries()) await db.query(`INSERT INTO questions
    (id,category,category_id,difficulty,question_text,options,correct_index,is_active,created_by,source_reference)
    VALUES($1,$2,$3,$4,$5,$6::jsonb,0,true,$7,$8)`, [id, value.key, value.id, ['easy', 'medium', 'hard'][i % 3],
    prefix + ' category ' + copiedFrom + ' item ' + i + ': choose the correct fixture answer.',
    JSON.stringify(['Correct progression fixture answer', 'Wrong A', 'Wrong B', 'Wrong C']), actors[0].id, prefix]);
  return value;
}
async function practice(user, topic) {
  const { matchId } = await rpc(user, 'start_practice_match', { parentCategory: topic.key, allInCategory: true });
  report.matches.push(matchId); persist(); await user.socket.joinMatch(matchId);
  await until(() => user.ends.get(matchId), Boolean);
  return matchId;
}
async function receipt(user, matchId) {
  return until(() => rpc(user, 'get_progression_receipt', { matchId }), value => value.status === 'applied' || value.status === 'ineligible', 30000);
}
async function ranked(me, other, topic) {
  other.wrong = true;
  const matched = user => new Promise((resolve, reject) => {
    user.socket.onmatchmakermatched = message => {
      user.socket.joinMatch(message.match_id).then(() => resolve(message.match_id), reject);
    };
    user.socket.addMatchmaker('+properties.category:' + topic.key, 2, 2,
      { category: topic.key, all_in_category: '1' }, { mmr: 1000 }).catch(reject);
  });
  const matches = await Promise.race([Promise.all([matched(me), matched(other)]), wait(45000).then(() => { throw new Error('Ranked matchmaking deadline exceeded'); })]);
  assert.equal(matches[0], matches[1]); report.matches.push(matches[0]); persist();
  await until(() => me.ends.has(matches[0]) && other.ends.has(matches[0]), Boolean);
  return matches[0];
}
async function reconcile() {
  const url = new URL('http://127.0.0.1:7360/v2/rpc/_cron_progression_reconcile');
  url.searchParams.set('http_key', env.NAKAMA_HTTP_KEY);
  const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '""', signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error('Recovery service HTTP ' + response.status);
  return response.json();
}
async function main() {
  assert.equal((await db.query("SELECT 1 FROM local_beta_rehearsal_guard WHERE stack_id='beneficial-knowledge-beta-2026-09-13'")).rowCount, 1);
  assert.ok((await fetch('http://127.0.0.1:7360/healthcheck')).ok);
  control = (await db.query('SELECT * FROM progression_control WHERE singleton')).rows[0];
  await db.query('UPDATE progression_control SET capture_enabled=true,apply_enabled=true,ui_enabled=true,notifications_enabled=true,cohort_percent=100,starts_at=now()-interval \'1 minute\' WHERE singleton');
  const me = await actor(1), other = await actor(2); const topic = await category(1);
  const initial = await rpc(me, 'get_my_progression');
  assert.equal(initial.overall.xp, 0); assert.equal(initial.overall.level, 1); assert.equal(initial.enabled, true);
  assert.equal((await rpc(me, 'get_progression_catalog')).achievements.length, 30);
  checked('fresh account and complete catalogue');
  const first = await practice(me, topic); const award = await receipt(me, first);
  assert.equal(award.overall.delta, 98); assert.equal(award.topics[0].delta, 63);
  assert.ok(award.unlocks.some(unlock => unlock.id === 'first_completion_1'));
  assert.equal((await rpc(me, 'get_my_progression')).overall.xp, 98);
  await assert.rejects(() => rpc(other, 'get_progression_receipt', { sourceId: award.sourceId }), /UNAVAILABLE/);
  await assert.rejects(() => rpc(me, '_cron_progression_reconcile'), /Service authentication/);
  checked('real seven-question practice, replayed answers, receipt ownership and service boundary');
  await reconcile(); await reconcile();
  assert.equal((await rpc(me, 'get_my_progression')).overall.xp, 98);
  const notifications = await db.query("SELECT count(*)::int AS count FROM notifications WHERE user_id=$1 AND type='progression_reward' AND data->>'sourceId'=$2", [me.id, award.sourceId]);
  assert.equal(notifications.rows[0].count, 1);
  checked('recovery replay and durable inbox deduplication');
  const repeatedTopic = await category(2, 1);
  const duplicate = await receipt(me, await practice(me, repeatedTopic));
  assert.equal(duplicate.overall.delta, 0);
  assert.equal(duplicate.reason, 'repeated_questions');
  checked('cross-topic duplicate-content identity and 24-hour question freshness');
  let snapshot = await rpc(me, 'get_my_progression');
  const selection = { ...snapshot.selections, showcaseIds: ['first_completion_1'] };
  const mutation = { expectedRevision: snapshot.revision, requestId: crypto.randomUUID(), selections: selection,
    preferences: { showPublicProgression: false } };
  snapshot = await rpc(me, 'update_progression_profile', mutation);
  const repeatedSave = await rpc(me, 'update_progression_profile', mutation);
  assert.equal(repeatedSave.revision, snapshot.revision);
  assert.equal((await rpc(other, 'get_player_progression', { userId: me.id })).visible, false);
  const exported = await rpc(me, 'export_my_progression');
  assert.equal(exported.profile.overall.xp, 98); assert.deepEqual(exported.profile.selections.showcaseIds, ['first_completion_1']);
  checked('atomic profile save, idempotency, public privacy and owner export');
  const nextTopic = await category(3);
  await db.query('UPDATE progression_control SET apply_enabled=false WHERE singleton');
  const delayedMatch = await practice(me, nextTopic);
  const pending = await rpc(me, 'get_progression_receipt', { matchId: delayedMatch });
  assert.equal(pending.status, 'pending'); assert.equal(pending.overall, undefined);
  assert.equal((await rpc(me, 'get_my_progression')).overall.xp, 98);
  checked('paused application retains a pending source without claimed XP');
  for (const value of actors) value.socket.disconnect(false);
  if (process.argv.includes('--restart')) {
    execFileSync('docker', ['restart', 'beneficial-knowledge-beta-nakama'], { stdio: 'ignore', timeout: 60000 });
    await until(async () => fetch('http://127.0.0.1:7360/healthcheck').then(r => r.ok).catch(() => false), Boolean, 30000);
  }
  await db.query('UPDATE progression_control SET apply_enabled=true WHERE singleton');
  await reconcile();
  const delayed = await receipt(me, delayedMatch);
  assert.equal(delayed.overall.delta, 73);
  snapshot = await rpc(me, 'get_my_progression');
  assert.equal(snapshot.overall.xp, 171); assert.equal(snapshot.overall.level, 2);
  assert.deepEqual(snapshot.selections.showcaseIds, ['first_completion_1']);
  const rewards = await rpc(me, 'list_my_rewards', { ownedOnly: true });
  const title = rewards.items.find(item => item.kind === 'title');
  assert.ok(title, 'Level 2 grants the first title');
  snapshot = await rpc(me, 'update_progression_profile', { expectedRevision: snapshot.revision, requestId: crypto.randomUUID(), selections: { ...snapshot.selections, titleId: title.instanceId } });
  assert.equal(snapshot.selections.titleId, title.instanceId);
  checked(process.argv.includes('--restart') ? 'server restart recovery, frozen award, durable showcase and earned title' : 'delayed recovery, frozen award, durable showcase and earned title');
  for (const value of actors) await connect(value);
  const rankedMatch = await ranked(me, other, await category(4));
  const [winnerReceipt, loserReceipt] = await Promise.all([receipt(me, rankedMatch), receipt(other, rankedMatch)]);
  assert.equal(winnerReceipt.overall.delta, 103); assert.equal(winnerReceipt.topics[0].delta, 84);
  assert.equal(loserReceipt.overall.delta, 42); assert.equal(loserReceipt.topics[0].delta, 28);
  assert.equal(me.ends.get(rankedMatch).winnerId, me.id);
  checked('real human ranked winner and engaged losing player both earn correct XP');
  const balances = await db.query(`SELECT a.xp,(SELECT COALESCE(sum(l.granted),0) FROM progression_ledger l WHERE l.user_id=a.user_id AND l.epoch_id=a.epoch_id AND l.scope='overall') ledger
    FROM progression_accounts a WHERE a.user_id=ANY($1::uuid[])`, [report.accounts]);
  for (const balance of balances.rows) assert.equal(String(balance.xp), String(balance.ledger));
  assert.equal((await db.query('SELECT count(*)::int count FROM progression_sources WHERE user_id=$1', [me.id])).rows[0].count, 4);
  checked('ledger conservation and exactly one durable source per logical completion');
  report.passed = true;
}
main().catch(error => { report.passed = false; report.error = String(error.message).slice(0, 700); console.error(report.error); process.exitCode = 1; }).finally(async () => {
  await Promise.allSettled([...tasks]); for (const value of actors) value.socket?.disconnect(false);
  if (control) await db.query(`UPDATE progression_control SET capture_enabled=$1,apply_enabled=$2,ui_enabled=$3,notifications_enabled=$4,cohort_percent=$5,starts_at=$6 WHERE singleton`,
    [control.capture_enabled, control.apply_enabled, control.ui_enabled, control.notifications_enabled, control.cohort_percent, control.starts_at]).catch(() => {});
  report.completedAt = new Date().toISOString(); persist(); await db.end();
  console.log(JSON.stringify({ report: path.relative(ROOT, reportPath), passed: report.passed }));
});
