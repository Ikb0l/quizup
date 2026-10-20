#!/usr/bin/env node
// Consume genuine SDK/socket results from ranked-game-proof-local.cjs. The
// fixed database guard prevents this fixture from touching any other stack.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Pool } = require('../node_modules/pg');
const root = path.resolve(__dirname, '../..');
const db = new Pool({ connectionString: 'postgresql://postgres@127.0.0.1:55451/opponent_preference_test' });
async function scan() {
  const response = await fetch('http://127.0.0.1:57550/v2/rpc/_cron_fair_play_scan?http_key=isolated-opponent-preference-http', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify('{}')
  });
  assert.equal(response.ok, true, 'Actual authenticated local worker RPC must succeed');
  const result = await response.json();
  return typeof result.payload === 'string' ? JSON.parse(result.payload) : result.payload;
}
async function gameplaySnapshot(ids) {
  return (await db.query(`SELECT user_id::text,collection,key,value,version,read,write FROM storage
    WHERE user_id=ANY($1::uuid[]) AND collection='player_data' ORDER BY user_id,collection,key`, [ids])).rows;
}
(async () => {
  const guard = await db.query("SELECT stack_id FROM local_opponent_preference_guard WHERE stack_id='isolated-opponent-preference-20261012'");
  assert.equal(guard.rowCount, 1, 'Disposable lab guard missing');
  const gameplay = JSON.parse(fs.readFileSync(path.join(root, 'logs/ranked-game-runtime-proof.json')));
  assert.equal(gameplay.passed, 19, 'Complete the live gameplay proof first');
  const source = gameplay.cases.find(row => row.case === 'three_real_forfeit_detector_sources');
  assert.ok(source && source.sourceMatchIds.length === 3);
  const ids = [source.subjectId, source.opponentId];
  const actual = await db.query(`SELECT match_id,input,result FROM accepted_match_results WHERE completed
    AND input->'state'->'players' ? $1 AND input->'state'->'players' ? $2 ORDER BY accepted_at`, ids);
  assert.equal(actual.rowCount, 4, 'One naturally completed game plus three genuine forfeits required');
  assert.equal(actual.rows.filter(row => ['forfeit', 'surrender', 'afk'].includes(row.result.reason)).length, 3);
  assert.ok(actual.rows.every(row => row.input.state.questionsAsked >= 1));
  const before = await gameplaySnapshot(ids);
  const accountBefore = (await db.query('SELECT id::text,metadata,disable_time FROM users WHERE id=ANY($1::uuid[]) ORDER BY id', [ids])).rows;
  const bansBefore = (await db.query('SELECT * FROM user_bans WHERE user_id=ANY($1::uuid[]) ORDER BY id', [ids])).rows;
  // Accelerate only the local source retry clock after the native timestamp
  // regression. Source payloads, receipts, facts and case evidence are untouched.
  await db.query("UPDATE fair_play_sources SET retry_at=now() WHERE state='error' AND match_id=ANY($1::text[])", [actual.rows.map(row => row.match_id)]);
  const calls = [];
  let found;
  for (let index = 0; index < 30; index++) {
    calls.push(await scan());
    found = (await db.query("SELECT id::text,revision,evidence_revision FROM fair_play_cases WHERE user_id=$1 AND status<>'closed'", [source.subjectId])).rows[0];
    if (found) break;
  }
  assert.ok(found, 'Actual worker must publish a case from genuine played results');
  const detail = (await db.query('SELECT fair_play_detail($1::uuid) AS value', [found.id])).rows[0].value;
  const evidence = detail.evidence;
  assert.ok(evidence && evidence.matches.length === 4);
  const signal = evidence.signals.find(row => row.key === 'repeated_forfeit_gains');
  assert.ok(signal && signal.count === 3 && signal.oneSidedWins === 4 && signal.oneSidedGames === 4);
  assert.equal(signal.gain, 90, 'Detector uses three actual +30 paired receipts');
  assert.deepEqual((await db.query('SELECT match_id FROM fair_play_case_sources WHERE case_id=$1 ORDER BY match_id', [found.id])).rows.map(row => row.match_id), actual.rows.map(row => row.match_id).sort(), 'Evidence links include the naturally completed denominator game');
  assert.deepEqual(await gameplaySnapshot(ids), before, 'Scanner leaves rating, history and conduct storage unchanged');
  assert.deepEqual((await db.query('SELECT id::text,metadata,disable_time FROM users WHERE id=ANY($1::uuid[]) ORDER BY id', [ids])).rows, accountBefore);
  assert.deepEqual((await db.query('SELECT * FROM user_bans WHERE user_id=ANY($1::uuid[]) ORDER BY id', [ids])).rows, bansBefore);
  calls.push(await scan());
  assert.deepEqual((await db.query('SELECT id::text,revision,evidence_revision FROM fair_play_cases WHERE id=$1', [found.id])).rows[0], found, 'A repeated worker call does not duplicate evidence');
  const session = JSON.parse(fs.readFileSync('/tmp/opponent-preference-admin-session.json'));
  const privateFile = '/tmp/ranked-integrity-admin-live.json';
  fs.writeFileSync(privateFile, JSON.stringify({ admin: { token: session.token, userId: session.userId, telegramId: session.telegramId },
    adminLoginToken: 'opponent-local-admin', caseId: found.id, subjectId: source.subjectId }), { mode: 0o600 });
  fs.chmodSync(privateFile, 0o600);
  const report = { nakama: '3.21.1+cd82b6c5', recordedAt: new Date().toISOString(),
    transport: 'Actual authenticated native service RPC over HTTP', caseId: found.id, subjectId: source.subjectId,
    actualMatches: 4, actualForfeitSources: source.sourceMatchIds, forfeitGain: signal.gain,
    workerCalls: calls, passed: 5, checks: ['actual played source normalization', 'actual paired receipt gains',
      'actual combined-pattern case', 'no gameplay or ban effects', 'idempotent worker repeat'] };
  fs.writeFileSync(path.join(root, 'logs/ranked-scanner-runtime-proof.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ passed: report.passed, caseId: found.id, subjectId: source.subjectId, adminConfigFile: privateFile }));
})().catch(error => { console.error(error.stack || error); process.exitCode = 1; }).finally(() => db.end());
