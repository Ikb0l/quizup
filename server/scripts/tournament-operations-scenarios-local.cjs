#!/usr/bin/env node
// Real HTTP/WebSocket games against an explicitly owned, disposable database.
// SQL is used only to provision content, inspect receipts and compress calendar
// waits. No SQL or administrator adjudication supplies a game result.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { spawn } = require('node:child_process');
const { Pool } = require('pg');
const { secret: bridgeSecret, bridgeCredential } = require('../tests/helpers/local-bridge-credential.cjs');
globalThis.window ||= globalThis;
const { Client, Session, WebSocketAdapterText } = require('../../client/node_modules/@heroiclabs/nakama-js');
// Node's native WebSocket can deliver an error after its close notification.
// Keep the SDK adapter's cleanup idempotent during deliberate process crashes.
class ScenarioSocketAdapter extends WebSocketAdapterText {
  close() {
    if (!this._socket) return;
    this._socket.onerror = null;
    super.close();
  }
}

assert.ok(process.argv.includes('--run'), 'Pass --run to create disposable local scenarios');
const databaseUrl = process.env.TOURNAMENT_OPERATIONS_TEST_DATABASE_URL;
assert.equal(databaseUrl, 'postgresql://ikbol@127.0.0.1:55418/tournament_operations_scenarios_test');
const root = path.resolve(__dirname, '../..');
const output = path.resolve(root, process.env.TOURNAMENT_OPERATIONS_REPORT_DIR || 'logs/tournament-operations-review-20261010');
const dataDir = '/tmp/bk-operations-scenarios';
const base = 'http://127.0.0.1:18660';
const db = new Pool({ connectionString: databaseUrl, max: 12 });
const sdk = new Client('operations-test-key', '127.0.0.1', '18660', false);
const report = { passed: false, startedAt: new Date().toISOString(), events: [], checks: [], realGames: 0, questionMessages: 0, peakSimultaneousGames: 0, calendarClockCompressed: true };
const sockets = new Set(), answerTasks = new Set(), socketErrors = [], plans = new Map();
let runtime, maintenance, progression, runtimeLog, admin, category;
const players = [];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const iso = ms => new Date(Date.now() + ms).toISOString();
async function until(fn, accepted, label, timeout = 45000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = await fn();
    if (accepted(value)) return value;
    await sleep(200);
  }
  throw Error('Timeout: ' + label);
}
async function post(route, data, authorization = '') {
  const response = await fetch(base + route, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: authorization }, body: JSON.stringify(data), signal: AbortSignal.timeout(45000) });
  const result = await response.json();
  if (!response.ok) throw Error(route + ': ' + (result.message || result.error));
  return result;
}
async function authenticate(id, vars = {}) {
  if (id.startsWith('quizzy_')) vars = { ...vars, bridgeToken: bridgeCredential(id) };
  const session = await post('/v2/account/authenticate/custom?create=true', { id, vars }, 'Basic ' + Buffer.from('operations-test-key:').toString('base64'));
  return { ...session, id: Session.restore(session.token).user_id, seen: new Set() };
}
async function rpc(session, name, input = {}) {
  return JSON.parse((await post('/v2/rpc/' + name, JSON.stringify(input), 'Bearer ' + session.token)).payload);
}
async function operations(id) { return rpc(admin, 'admin_tournament_operations', { tournamentId: id }); }
async function publish(id, version = 1) {
  // A result commits before its progression callback marks standings provisional.
  // The organizer UI waits for that state; the test must observe the same gate.
  await until(() => operations(id), value => value.publicationState === 'provisional', 'provisional standings before publication', 90000);
  await action(id, 'publish');
  // Reward/progression capture can finish on the next maintenance cycle.
  await until(() => db.query("SELECT o.publication_version,t.finalization_completed_at FROM tournament_operations o JOIN tournaments t ON t.id=o.tournament_id WHERE t.id=$1", [id]),
    value => Number(value.rows[0].publication_version) === version && value.rows[0].finalization_completed_at, 'publication and reward settlement', 90000);
  await until(() => db.query('SELECT requested_revision=completed_revision done FROM tournament_progression_work WHERE tournament_id=$1', [id]),
    value => value.rows.length > 0 && value.rows[0].done, 'completed durable bracket work');
  return operations(id);
}
async function action(id, name, data = {}, extra = {}) {
  const state = await operations(id);
  return rpc(admin, 'admin_mutate_tournament_operations', { tournamentId: id, operationId: randomUUID(), expectedRevision: state.revision, action: name, reason: 'Isolated real-world scenario: ' + name, data, ...extra });
}
async function stopMaintenance() {
  if (maintenance && maintenance.exitCode === null) {
    const worker = maintenance;
    await new Promise(resolve => { worker.once('exit', resolve); process.kill(-worker.pid, 'SIGTERM'); });
    maintenance = undefined;
  }
}
async function stopRuntime(signal = 'SIGTERM') {
  await stopMaintenance();
  if (progression && progression.exitCode === null) {
    const worker=progression;
    await new Promise(resolve=>{worker.once('exit',resolve);process.kill(-worker.pid,'SIGTERM');});
    progression=undefined;
  }
  if (!runtime || runtime.exitCode !== null) return;
  const child = runtime;
  await new Promise(resolve => { child.once('exit', resolve); child.kill(signal); });
  runtime = undefined;
}
async function bootRuntime() {
  // Refuse to reuse or stop a process not started by this harness.
  const existing = await fetch(base + '/healthcheck', { signal: AbortSignal.timeout(1000) }).catch(() => null);
  assert.equal(existing, null, 'The local scenario port is already occupied');
  fs.mkdirSync(dataDir + '/modules/build', { recursive: true });
  fs.copyFileSync(root + '/server/build/index.js', dataDir + '/modules/build/index.js');
  const bundleHash=createHash('sha256').update(fs.readFileSync(dataDir + '/modules/build/index.js')).digest('hex');
  report.runtimeBundles ||= [];
  if(!report.runtimeBundles.includes(bundleHash))report.runtimeBundles.push(bundleHash);
  runtimeLog ||= fs.openSync(output + '/scenario-runtime.log', 'a');
  runtime = spawn('/tmp/nakama', ['--name', 'ops-scenarios', '--data_dir', dataDir, '--config', root + '/server/local.yml',
    '--database.address', 'ikbol@127.0.0.1:55418/tournament_operations_scenarios_test?sslmode=disable',
    '--socket.address', '127.0.0.1', '--socket.port', '18660', '--socket.server_key', 'operations-test-key',
    '--console.address', '127.0.0.1', '--console.port', '18661', '--runtime.http_key', 'operations-test-http',
    '--runtime.env', 'TELEGRAM_BOT_TOKEN=', '--runtime.env', 'ALLOW_INSECURE_TELEGRAM_AUTH=false',
    '--runtime.env', 'BRIDGE_AUTH_SECRET=' + bridgeSecret,
    '--runtime.env', 'ADMIN_TELEGRAM_IDS=999000399', '--runtime.env', 'ADMIN_LOGIN_TOKEN=operations-test-admin',
    '--runtime.env', 'WEB_AUTH_PEPPER=operations-test-pepper', '--runtime.env', 'AI_SECRETS_ENCRYPTION_KEY=operations-test-ai-key',
    '--session.encryption_key', 'operations-test-session-key', '--session.refresh_encryption_key', 'operations-test-refresh-key'], { cwd: root, stdio: ['ignore', runtimeLog, runtimeLog] });
  await until(() => fetch(base + '/healthcheck').then(r => r.ok).catch(() => false), Boolean, 'isolated runtime boot');
  maintenance = spawn('sh', [root + '/docker/tournament-cron.sh'], {
    cwd: root, detached: true, stdio: ['ignore', runtimeLog, runtimeLog],
    env: { ...process.env, NAKAMA_HOST: '127.0.0.1', NAKAMA_PORT: '18660', NAKAMA_HTTP_KEY: 'operations-test-http' },
  });
  report.maintenanceWorker = 'Production tournament-cron.sh, every 10 seconds';
  progression = spawn('sh', [root + '/docker/progression-cron.sh'], {
    cwd: root, detached: true, stdio: ['ignore', runtimeLog, runtimeLog],
    env: { ...process.env, NAKAMA_HOST: '127.0.0.1', NAKAMA_PORT: '18660', NAKAMA_HTTP_KEY: 'operations-test-http' },
  });
  report.progressionWorker = 'Production progression-cron.sh, every 1 second';
}
async function connect(player) {
  const socket = sdk.createSocket(false, false, new ScenarioSocketAdapter());
  sockets.add(socket);
  await socket.connect(Session.restore(player.token, player.refresh_token), true);
  player.socket = socket;
  socket.onmatchdata = message => {
    if (message.op_code !== 20) return;
    const data = JSON.parse(new TextDecoder().decode(message.data));
    if (data.answersAvailable === false || !data.question) return;
    const key = message.match_id + ':' + data.question.id;
    if (player.seen.has(key)) return;
    player.seen.add(key);
    report.questionMessages++;
    const plan = plans.get(message.match_id);
    assert.ok(plan, 'Every joined game has a response plan');
    if (plan.pause) { plan.questionReceived = true; return; }
    const task = (async () => {
      await sleep(1100); // Respect the production anti-cheat minimum answer time.
      const correct = data.question.options.indexOf('Correct');
      assert.ok(correct >= 0);
      await socket.sendMatchState(message.match_id, 10, JSON.stringify({ questionNumber: data.questionNumber, questionId: data.question.id, answerIndex: player.id === plan.winner ? correct : (correct + 1) % 2 }));
    })();
    answerTasks.add(task);
    task.catch(error => socketErrors.push(String(error))).finally(() => answerTasks.delete(task));
  };
}
async function create(name, format = 'single_elimination', size = 128, policy = {}, best = 1) {
  const result = await rpc(admin, 'admin_create_tournament', {
    name, format, bracketSize: size, category, questionCount: 1, timePerQuestionMs: 5000,
    registrationStart: iso(-60000), registrationEnd: iso(3600000), tournamentStart: iso(7200000),
    seedingMode: 'mmr', eligibilityMode: 'open', ratingSource: 'global', matchRatingMode: 'unrated', overtimeEnabled: false,
    bestOfByRound: { default: best, winners: Array(Math.log2(size)).fill(best), losers: Array(2 * (Math.log2(size) - 1)).fill(best), grand_final: best },
    grandFinalReset: format === 'double_elimination', botPolicy: { enabled: false, fillOnStart: false, replaceMissingBeforeMatch: false },
    rewards: { '1st': { coins: 25 }, '2nd': { coins: 10 } },
    operationsPolicy: { mode: 'live', timezone: 'Asia/Tashkent', windowMinutes: 240, restMinutes: 0, checkinMinutes: 0, noShowMinutes: 60, disconnectSeconds: 30, appealMinutes: 0, replayBudget: 2, publication: 'manual', ...policy },
  });
  assert.ok(result.tournamentId);
  return result.tournamentId;
}
async function register(id, entrants) {
  for (let offset = 0; offset < entrants.length; offset += 10) {
    await Promise.all(entrants.slice(offset, offset + 10).map(p => rpc(p, 'register_for_tournament', { tournamentId: id })));
  }
  await rpc(admin, 'admin_start_tournament', { tournamentId: id });
}
async function openReady(id) {
  await db.query("UPDATE tournament_matches SET window_opens_at=now()-interval '5 seconds',window_closes_at=now()+interval '4 hours',ready_at=now() WHERE tournament_id=$1 AND status='ready'", [id]);
}
async function readyRows(id) {
  return (await db.query("SELECT m.*,p1.user_id u1,p2.user_id u2 FROM tournament_matches m JOIN tournament_participants p1 ON p1.id=m.player1_participant_id JOIN tournament_participants p2 ON p2.id=m.player2_participant_id WHERE m.tournament_id=$1 AND m.status='ready' ORDER BY m.round_number,m.match_number", [id])).rows;
}
async function startGame(id, row, winnerSlot = 1, pause = false) {
  const pair = [players.find(p => p.id === row.u1), players.find(p => p.id === row.u2)];
  assert.ok(pair.every(Boolean));
  await Promise.all(pair.map(p => rpc(p, 'tournament_ready_check', { tournamentId: id, matchId: row.id, ready: true })));
  const starts = await Promise.all(pair.map(p => rpc(p, 'start_tournament_match', { tournamentId: id, matchId: row.id })));
  assert.equal(starts[0].matchId, starts[1].matchId, 'Concurrent starts must share one runtime');
  const gameId = starts[0].matchId;
  assert.ok(gameId);
  plans.set(gameId, { winner: pair[winnerSlot - 1].id, pause, questionReceived: false });
  await Promise.all(pair.map(p => p.socket.joinMatch(gameId)));
  return { gameId, pair };
}
async function finishGame(row) {
  await until(() => db.query('SELECT status FROM tournament_matches WHERE id=$1', [row.id]), value => value.rows[0].status === 'completed', 'natural game completion ' + row.id, 90000);
  report.realGames++;
}
async function playBatch(id, rows, pickWinner = () => 1) {
  // Advance fixture dates after selecting rows: an upstream receipt can commit
  // just before its worker finishes filling the next round.
  await openReady(id);
  await Promise.all(rows.map(row => startGame(id, row, pickWinner(row))));
  const count = Number((await db.query("SELECT count(*) FROM tournament_matches WHERE tournament_id=$1 AND status='in_progress'", [id])).rows[0].count);
  report.peakSimultaneousGames = Math.max(report.peakSimultaneousGames, count);
  await Promise.all(rows.map(finishGame));
  await until(() => db.query("SELECT count(*) FROM runtime_locks WHERE lock_key LIKE '%'||$1||'%' AND expires_at>now()", [id]), value => Number(value.rows[0].count) === 0, 'bracket advancement workers');
  assert.deepEqual(socketErrors, []);
}
async function bracket(format) {
  const id = await create('Real 100-player ' + format, format);
  const event = { id, format, entrants: 100, games: 0, byes: 28, waves: 0 };
  report.events.push(event);
  await register(id, players);
  const round = (await db.query("SELECT status FROM tournament_matches WHERE tournament_id=$1 AND round_number=1 AND bracket_type='winners'", [id])).rows;
  assert.equal(round.length, 64);
  assert.equal(round.filter(m => m.status === 'bye').length, 28);
  for (let iteration = 0; iteration < 100; iteration++) {
    const next = await until(async () => ({ state: await operations(id), rows: await readyRows(id) }),
      value => value.state.publicationState === 'provisional' || value.rows.length > 0, 'next playable wave');
    if (next.state.publicationState === 'provisional') break;
    const rows = next.rows;
    await playBatch(id, rows, row => row.bracket_type === 'grand_final' && row.match_number === 1 ? 2 : 1);
    event.games += rows.length;
    event.waves++;
    console.log(JSON.stringify({ format, wave: event.waves, games: event.games, concurrent: rows.length }));
  }
  assert.equal(event.games, format === 'single_elimination' ? 99 : 199);
  const provisional = await operations(id);
  assert.equal(provisional.publicationState, 'provisional');
  assert.equal(provisional.publicationVersion, 0);
  let published = await publish(id);
  assert.equal(published.publicationVersion, 1);
  assert.equal(published.publicationState, 'published');
  const placed = (await db.query('SELECT status,final_placement FROM tournament_participants WHERE tournament_id=$1', [id])).rows;
  assert.equal(placed.filter(p => p.status === 'winner').length, 1);
  assert.equal(new Set(placed.map(p => p.final_placement)).size, 100);
  const claimsBefore = (await db.query('SELECT user_id,reward_key,grant_status FROM tournament_reward_claims WHERE tournament_id=$1 ORDER BY user_id,reward_key', [id])).rows;
  assert.ok(claimsBefore.some(c => c.grant_status === 'granted'));
  const final = published.matches.find(m => format === 'double_elimination' ? m.bracketType === 'grand_final' && m.matchNumber === 1 : m.bracketType === 'winners' && m.roundNumber === 7);
  const window = { opensAt: iso(60000), closesAt: iso(241 * 60000) };
  const impact = await rpc(admin, 'admin_preview_tournament_operations', { tournamentId: id, kind: 'replay', matchId: final.id, scope: 'cascade', ...window });
  assert.equal(impact.allowed, true);
  if (format === 'double_elimination') assert.equal(impact.matches.length, 2);
  await action(id, 'replay', { matchId: final.id, scope: 'cascade', impactHash: impact.impactHash, ...window });
  await openReady(id);
  await playBatch(id, await readyRows(id), () => format === 'double_elimination' ? 1 : 2);
  published = await publish(id, 2);
  assert.equal(published.publicationVersion, 2);
  assert.equal(published.publications.length, 2);
  assert.ok(published.rewardAdjustments.length >= 2);
  assert.deepEqual((await db.query('SELECT user_id,reward_key,grant_status FROM tournament_reward_claims WHERE tournament_id=$1 ORDER BY user_id,reward_key', [id])).rows, claimsBefore);
  await action(id, 'resolve_reward', { adjustmentId: published.rewardAdjustments[0].id, status: 'waived' });
  await action(id, 'archive');
  assert.ok((await operations(id)).archivedAt);
  const listing = await rpc(admin, 'get_tournaments', { limit: 100, offset: 0 });
  assert.ok(!(listing.tournaments || []).some(t => t.id === id));
  await action(id, 'unarchive');
  report.checks.push(format + ': 100 real accounts; complete natural WebSocket bracket; published placements and rewards; paid final replay with changed winner; versioned correction; unchanged original grants; archive/unarchive');
}
async function reconnectAndRestart() {
  const id = await create('Disconnect and runtime loss', 'single_elimination', 8);
  report.events.push({ id, kind: 'disconnect-and-restart' });
  await register(id, players.slice(0, 2));
  await openReady(id);
  const row = (await readyRows(id))[0];
  const first = await startGame(id, row, 1, true);
  await until(async () => plans.get(first.gameId).questionReceived, Boolean, 'live question before disconnect');
  const reconnecting = first.pair[0];
  reconnecting.socket.disconnect(false);
  await sleep(500);
  await connect(reconnecting);
  const rejoin = await rpc(reconnecting, 'start_tournament_match', { tournamentId: id, matchId: row.id });
  assert.equal(rejoin.matchId, first.gameId);
  await reconnecting.socket.joinMatch(first.gameId);
  report.checks.push('A player disconnected during a live question and rejoined the same authoritative runtime inside the grace period');
  await stopRuntime('SIGKILL');
  for (const socket of sockets) socket.disconnect(false);
  sockets.clear();
  await bootRuntime();
  for (const player of first.pair) await connect(player);
  await assert.rejects(() => rpc(first.pair[0], 'start_tournament_match', { tournamentId: id, matchId: row.id }), /recover|held|unavailable|review|technical|restart/i);
  const held = await operations(id);
  const incident = held.cases.find(c => c.kind === 'technical' && c.matchId === row.id && c.status !== 'resolved');
  assert.ok(incident, 'Runtime loss must create a recoverable technical case');
  assert.equal(Number((await db.query('SELECT count(*) FROM tournament_game_attempts WHERE match_id=$1', [row.id])).rows[0].count), 0);
  const window = { opensAt: iso(60000), closesAt: iso(241 * 60000) };
  const impact = await rpc(admin, 'admin_preview_tournament_operations', { tournamentId: id, kind: 'replay', matchId: row.id, scope: 'recover', ...window });
  assert.equal(impact.allowed, true);
  await action(id, 'replay', { matchId: row.id, scope: 'recover', impactHash: impact.impactHash, ...window });
  await action(id, 'resolve_case', { caseId: incident.id, status: 'resolved' });
  await openReady(id);
  const second = await startGame(id, (await readyRows(id))[0]);
  assert.notEqual(second.gameId, first.gameId);
  await finishGame(row);
  const attempts = (await db.query('SELECT ordinal FROM tournament_game_attempts WHERE match_id=$1', [row.id])).rows;
  assert.deepEqual(attempts.map(a => a.ordinal), [1]);
  const exposures = (await db.query('SELECT user_id,selection_key FROM tournament_question_exposures WHERE tournament_id=$1', [id])).rows;
  assert.equal(exposures.length, 4);
  assert.equal(new Set(exposures.map(e => e.user_id + ':' + e.selection_key)).size, 4);
  await publish(id);
  report.checks.push('Abrupt process death mid-question; durable technical hold; reviewed recovery after restart; fresh questions; one accepted receipt; natural completion and publication');
}

async function pendingProgressionRestart() {
  const id = await create('Saved result survives advancement interruption', 'double_elimination', 8);
  report.events.push({ id, kind: 'pending-progression-restart' });
  await register(id, players.slice(0, 2));
  await stopMaintenance();
  await openReady(id);
  const row = (await readyRows(id))[0];
  await db.query(`INSERT INTO runtime_locks(lock_key,owner,acquired_at,heartbeat_at,expires_at)
    VALUES($1,'interrupted-scenario-owner',now(),now(),now()+interval '25 seconds')
    ON CONFLICT(lock_key) DO UPDATE SET owner=EXCLUDED.owner,expires_at=EXCLUDED.expires_at`, ['tournament_progression:' + id]);
  await startGame(id,row);
  await finishGame(row);
  const work = () => db.query('SELECT requested_revision,completed_revision,last_error FROM tournament_progression_work WHERE tournament_id=$1',[id]);
  const pending=(await work()).rows[0];
  assert.ok(Number(pending.requested_revision)>Number(pending.completed_revision),'Saved result must remain pending while its lease is owned');
  await stopRuntime('SIGKILL');
  for(const socket of sockets)socket.disconnect(false);
  sockets.clear();
  await bootRuntime();
  for(const player of players.slice(0,2))await connect(player);
  await until(work,result=>Number(result.rows[0].requested_revision)===Number(result.rows[0].completed_revision),'durable progression after owner death and actual lease expiry',60000);
  const next=await readyRows(id);assert.ok(next.length,'Next final must become playable without a new result callback');
  await playBatch(id,next);
  await until(()=>operations(id),value=>value.publicationState==='provisional','recovered bracket completion');
  await publish(id);
  report.checks.push('Saved result survived SIGKILL with a busy progression lease; actual lease expiry and worker retry advanced the double-elimination bracket without another result callback');
}

async function coordinationScenarios() {
  const id = await create('Multi-day attendance and operator races', 'single_elimination', 8,
    { mode: 'multi_day', dayStart: '00:00', dayEnd: '23:59', roundsPerDay: 3, windowMinutes: 240, checkinMinutes: 30 });
  report.events.push({ id, kind: 'attendance-and-coordination' });
  await register(id, players.slice(0, 2));
  await openReady(id);
  const row = (await readyRows(id))[0];
  const pair = [players.find(p => p.id === row.u1), players.find(p => p.id === row.u2)];
  const playerAction = (p, name, data) => rpc(p, 'tournament_operations_action', { tournamentId: id, operationId: randomUUID(), action: name, data });
  await assert.rejects(() => rpc(pair[0], 'tournament_ready_check', { tournamentId: id, matchId: row.id, ready: true }), /check.?in/i);
  const day = (await db.query("SELECT (now() AT TIME ZONE 'Asia/Tashkent')::date::text local_day")).rows[0].local_day;
  await Promise.all(pair.map(p => playerAction(p, 'checkin', { date: day })));
  const incident = await playerAction(pair[0], 'open_case', { matchId: row.id, kind: 'technical', description: 'Both players need a reviewed time after a local power interruption', evidence: [] });
  await assert.rejects(() => rpc(pair[1], 'tournament_ready_check', { tournamentId: id, matchId: row.id, ready: true }), /case|review|held|disputed/i);
  await db.query("UPDATE tournament_matches SET window_closes_at=now()+interval '10 seconds' WHERE id=$1", [row.id]);
  await assert.rejects(() => action(id, 'resolve_case', { caseId: incident.caseId, status: 'resolved' }), /reschedul|attendance|window/i);
  // A fixed local morning stays within the published playing hours even when
  // this rehearsal starts late at night. Relative +48h can cross midnight.
  const rescheduled = (await db.query(`SELECT
    (((now() AT TIME ZONE 'Asia/Tashkent')::date + 2) + time '09:00') AT TIME ZONE 'Asia/Tashkent' AS opens_at,
    (((now() AT TIME ZONE 'Asia/Tashkent')::date + 2) + time '13:00') AT TIME ZONE 'Asia/Tashkent' AS closes_at`)).rows[0];
  await action(id, 'reschedule_match', { matchId: row.id, opensAt: rescheduled.opens_at.toISOString(), closesAt: rescheduled.closes_at.toISOString() });
  await action(id, 'resolve_case', { caseId: incident.caseId, status: 'resolved' });
  await openReady(id);
  const state = await operations(id);
  const command = { tournamentId: id, expectedRevision: state.revision, action: 'hold_match', reason: 'Concurrent operator review', data: { matchId: row.id } };
  const decisions = await Promise.allSettled([1, 2].map(() => rpc(admin, 'admin_mutate_tournament_operations', { ...command, operationId: randomUUID() })));
  assert.equal(decisions.filter(r => r.status === 'fulfilled').length, 1);
  assert.match(String(decisions.find(r => r.status === 'rejected').reason), /changed|revision/i);
  await action(id, 'release_match', { matchId: row.id });
  const latest = await operations(id), operationId = randomUUID();
  const repeated = { tournamentId: id, expectedRevision: latest.revision, action: 'hold_match', reason: 'Retry after a lost operator response', data: { matchId: row.id }, operationId };
  await Promise.all([rpc(admin, 'admin_mutate_tournament_operations', repeated), rpc(admin, 'admin_mutate_tournament_operations', repeated)]);
  assert.equal(Number((await db.query('SELECT count(*) FROM tournament_operation_receipts WHERE operation_id=$1', [operationId])).rows[0].count), 1);
  await action(id, 'release_match', { matchId: row.id });
  await db.query("UPDATE tournament_operations SET created_at=now()-interval '1 hour' WHERE tournament_id=$1", [id]);
  await db.query("UPDATE tournament_operations_heartbeat SET last_seen_at=now()-interval '10 minutes'");
  await post('/v2/rpc/_cron_tournament_noshow_check?http_key=operations-test-http', '{}');
  const outage = await operations(id);
  assert.ok(outage.outageAt);
  assert.equal(outage.matches.find(m => m.id === row.id).status, 'ready');
  const recovery = await rpc(admin, 'admin_preview_tournament_operations', { tournamentId: id, kind: 'recovery', extendMinutes: 15 });
  await action(id, 'recover_outage', { extendMinutes: 15, asOf: recovery.asOf, impactHash: recovery.impactHash });
  await openReady(id);
  await playBatch(id, await readyRows(id));
  await until(() => operations(id), value => value.publicationState === 'provisional', 'reviewed multi-day result');
  await publish(id);
  report.checks.push('Multi-day check-in gate; reported interruption; expired-case closure refused; reviewed reschedule and fresh attendance; simultaneous stale operators; retry idempotency; outage freeze and previewed recovery; natural finish');

  const ids = [await create('Cross-event race A', 'single_elimination', 8), await create('Cross-event race B', 'single_elimination', 8)];
  const entries = [];
  for (const eventId of ids) {
    await register(eventId, players.slice(0, 2));
    await openReady(eventId);
    const match = (await readyRows(eventId))[0];
    const first = players.find(p => p.id === match.u1), second = players.find(p => p.id === match.u2);
    await rpc(first, 'tournament_ready_check', { tournamentId: eventId, matchId: match.id, ready: true });
    entries.push({ eventId, match, second });
  }
  await Promise.allSettled(entries.map(e => rpc(e.second, 'tournament_ready_check', { tournamentId: e.eventId, matchId: e.match.id, ready: true })));
  const active = (await db.query("SELECT id FROM tournament_matches WHERE tournament_id=ANY($1::uuid[]) AND status='in_progress'", [ids])).rows;
  assert.equal(active.length, 1, 'Only one official game may admit the same pair concurrently');
  for (const eventId of ids) await action(eventId, 'cancel');
  report.events.push(...ids.map(eventId => ({ id: eventId, kind: 'cross-event-race' })));
  report.checks.push('Simultaneous attendance in two events admitted exactly one authoritative game; both isolated fixtures then cancelled');
}

(async () => {
  fs.mkdirSync(output, { recursive: true });
  // Disable outbound integrations and unrelated automation in this owned DB.
  await db.query("UPDATE game_config SET config_value='\"\"'::jsonb WHERE config_key='telegram_bot_token'");
  await db.query("UPDATE game_config SET config_value='true'::jsonb WHERE config_key='competition_admissions_enabled'");
  await db.query('UPDATE season_control SET admissions_enabled=false,application_enabled=false,grants_enabled=false,delivery_enabled=false,publication_enabled=false');
  await db.query("UPDATE tournaments SET status='cancelled' WHERE status IN('registration','upcoming','in_progress','paused')");
  await db.query('UPDATE tournament_operations_heartbeat SET last_seen_at=now()');
  await bootRuntime();
  admin = await authenticate('admin_token_999000399', { adminToken: 'operations-test-admin', adminTelegramId: '999000399' });
  assert.equal((await rpc(admin, 'admin_verify_session')).valid, true);
  const suffix = randomUUID().slice(0, 8);
  category = 'world_fixture_' + suffix;
  await rpc(admin, 'admin_create_category', { category: { categoryKey: category, name: 'Private scenario bank', isActive: true, tournamentOnly: true, ratingPolicy: 'learning', minQuestionsRequired: 1, questionsPerMatch: 1, timePerQuestion: 5, useGlobalQuestionCount: false } });
  await db.query(`INSERT INTO questions(category,difficulty,question_text,options,correct_index) SELECT $1,'easy','Isolated scenario '||$2||' question '||v,'["Correct","Wrong"]'::jsonb,0 FROM generate_series(1,500) v`, [category, suffix]);
  for (let offset = 0; offset < 100; offset += 10) {
    players.push(...await Promise.all(Array.from({ length: 10 }, (_, i) => authenticate('quizzy_world_' + suffix + '_' + (offset + i)))));
  }
  for (let offset = 0; offset < players.length; offset += 10) await Promise.all(players.slice(offset, offset + 10).map(connect));
  console.log('Connected 100 real player WebSockets to the isolated runtime');
  if (!process.argv.includes('--recovery-only') && !process.argv.includes('--coordination-only')) {
    await bracket('single_elimination');
    await bracket('double_elimination');
  }
  if (!process.argv.includes('--coordination-only')) {
    await reconnectAndRestart();
    await pendingProgressionRestart();
  }
  // After restart only the two recovery players need live connections here.
  await coordinationScenarios();
  await Promise.allSettled([...answerTasks]);
  assert.deepEqual(socketErrors, []);
  report.passed = true;
})().catch(error => {
  report.error = String(error.stack || error);
  console.error(report.error);
  process.exitCode = 1;
}).finally(async () => {
  for (const socket of sockets) socket.disconnect(false);
  await stopRuntime();
  if (runtimeLog !== undefined) fs.closeSync(runtimeLog);
  report.finishedAt = new Date().toISOString();
  const suffix = process.argv.includes('--coordination-only') ? '-coordination' : process.argv.includes('--recovery-only') ? '-recovery' : '';
  fs.writeFileSync(output + '/real-world-scenarios' + suffix + '.json', JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
  await db.end();
});
