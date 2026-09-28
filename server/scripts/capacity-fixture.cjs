#!/usr/bin/env node
// Creates synthetic content only in the explicitly marked local capacity lab.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Client } = require('pg');
const args = process.argv.slice(2);
function option(name, fallback) { const index = args.indexOf(name); return index < 0 ? fallback : args[index + 1]; }
const events = Number(option('--events', '0'));
const size = Number(option('--size', '128'));
const nativeWindows = args.includes('--native-windows');
const apiPort = Number(option('--api-port', nativeWindows ? '18450' : '18350'));
// Deliberately small, local-only rating rewards exercise all placement grant
// paths without coins, badges, payments, or any external provider.
const rewards = { '1st': { competition_points: 5 }, '2nd': { competition_points: 3 },
  '3rd': { competition_points: 2 }, top8: { competition_points: 1 }, participant: { competition_points: 1 } };
assert.ok(Number.isInteger(events) && events >= 0 && events <= 20);
assert.ok([8, 16, 32, 64, 128].includes(size));
assert.equal(apiPort, nativeWindows ? 18450 : 18350,
  'Fixture API port must match the explicitly selected local target');
assert.ok(args.includes('--run'), 'Use --run to create an isolated fixture');
const db = new Client({ connectionString: 'postgresql://postgres:loadtest-local@127.0.0.1:55439/nakama' });
const base = `http://127.0.0.1:${apiPort}`;
async function post(endpoint, body, authorization) {
  const response = await fetch(base + endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(authorization ? { Authorization: authorization } : {}) }, body: JSON.stringify(body), signal: AbortSignal.timeout(30000) });
  const data = await response.json();
  if (!response.ok) throw Error(data.message || data.error || `HTTP ${response.status}`);
  return data;
}
(async () => {
  await db.connect();
  try {
    assert.equal((await db.query('SELECT stack_id FROM local_capacity_guard WHERE stack_id=$1', ['beneficial-knowledge-capacity-2026-09-23'])).rowCount, 1);
    const session = await post('/v2/account/authenticate/custom?create=true', { id: 'admin_token_999000199', vars: { adminToken: 'loadtest-admin', adminTelegramId: '999000199' } }, 'Basic ' + Buffer.from('loadtest-key:').toString('base64'));
    const rpc = async (name, body) => JSON.parse((await post('/v2/rpc/' + name, JSON.stringify(body), 'Bearer ' + session.token)).payload);
    const runId = randomUUID().slice(0, 8);
    const categoryKey = 'capacity_' + runId;
    await rpc('admin_create_category', { category: { categoryKey, name: 'Capacity fixture ' + runId, minQuestionsRequired: 3, questionsPerMatch: 3, useGlobalQuestionCount: false, timePerQuestion: 200, useGlobalAnswerTime: false, isActive: true, ratingPolicy: 'global' } });
    const categoryId = (await db.query('SELECT id FROM categories WHERE category_key=$1', [categoryKey])).rows[0].id;
    const questionIds = [];
    for (let i = 0; i < 30; i++) {
      const result = await db.query(`INSERT INTO questions(category,category_id,difficulty,question_text,options,correct_index,is_active,source_reference)
        VALUES($1,$2,$3,$4,$5::jsonb,0,true,$6) RETURNING id`,
      [categoryKey, categoryId, ['easy', 'medium', 'hard'][i % 3], 'Capacity question ' + i + ': select Correct', JSON.stringify(['Correct', 'Wrong A', 'Wrong B', 'Wrong C']), 'capacity_' + runId]);
      questionIds.push(result.rows[0].id);
    }
    const tournaments = [];
    for (let i = 0; i < events; i++) {
      const result = await rpc('admin_create_tournament', { name: `Capacity ${runId} event ${i + 1}`, description: 'Disposable load-test event', format: 'single_elimination', bracketSize: size, category: categoryKey,
        questionCount: 3, timePerQuestionMs: 200000, minMmr: 0, maxMmr: 10000,
        registrationStart: new Date(Date.now() - 60000).toISOString(), registrationEnd: new Date(Date.now() + 3600000).toISOString(), tournamentStart: new Date(Date.now() + 7200000).toISOString(),
        botPolicy: { enabled: false, fillOnStart: false, replaceMissingBeforeMatch: false },
        rewards, placementRewardPolicy: 'progression', allowSpectators: false, questionPoolIds: questionIds });
      assert.ok(result.tournamentId);
      const stored = await db.query('SELECT rewards FROM tournaments WHERE id=$1', [result.tournamentId]);
      assert.deepEqual(stored.rows[0]?.rewards, rewards, 'Synthetic competition-point rewards were not persisted');
      tournaments.push({ id: result.tournamentId, size, expectedRewardClaims: size });
    }
    if (events) await post('/v2/rpc/_cron_tournament_status_sync?http_key=loadtest-http', '');
    const fixture = { runId, categoryKey, categoryId, questionIds, tournaments,
      expectedRewardClaims: events * size, rewardPolicy: 'progression', correctAnswer: 'Correct',
      accountPrefix: 'cap_' + runId, createdAt: new Date().toISOString() };
    const output = path.resolve(option('--output', `logs/capacity/${runId}-fixture.json`));
    fs.mkdirSync(path.dirname(output), { recursive: true });
    fs.writeFileSync(output, JSON.stringify(fixture, null, 2) + '\n');
    console.log(JSON.stringify({ fixture: output, categoryKey, tournaments: tournaments.length }));
  } finally { await db.end(); }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
