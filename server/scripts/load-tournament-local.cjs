#!/usr/bin/env node
/** Local-only, automated-client tournament load test. No production rule changes.
 * node server/scripts/load-tournament-local.cjs --run [--size 8] [--matchmaking] [--reconnect]
 * node server/scripts/load-tournament-local.cjs --cleanup logs/<manifest>.json
 * Creates a manifest-owned category/question/event to avoid notifications and
 * question-analytics writes to existing content. Never logs authentication data.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const { Pool } = require('../node_modules/pg');
// The browser SDK references window only for heartbeat error logging. Node24
// provides the actual standards-based WebSocket/fetch transport used below.
globalThis.window ||= globalThis;
const { Client } = require('../../client/node_modules/@heroiclabs/nakama-js');
const ROOT = path.resolve(__dirname, '../..');
const { STACK_ID, parseOptions, reportStatus, summarizeSamples, validateAccountOwnership } = require('./beta-rehearsal-options.cjs');
const options = parseOptions(process.argv.slice(2));
const size = options.size;
const budgetMs = options.timeoutMs;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function envFile(file) {
  const output = {};
  for (const line of fs.readFileSync(path.join(ROOT, file), 'utf8').split(/\r?\n/)) {
    const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (match) output[match[1]] = match[2].trim().replace(/^(['"])(.*)\1$/, '$2');
  }
  return output;
}
const env = options.run || options.cleanup ? envFile(options.envFile) : {};
const target = { host: '127.0.0.1', apiPort: options.apiPort, dbPort: options.dbPort, stackId: STACK_ID };
const db = new Pool({
  host: '127.0.0.1',
  port: options.dbPort,
  database: 'nakama',
  user: 'postgres',
  password: env.POSTGRES_PASSWORD,
  max: 4,
  connectionTimeoutMillis: 10000,
  query_timeout: 25000,
  statement_timeout: 20000,
});
const client = new Client(
  env.NAKAMA_SERVER_KEY,
  '127.0.0.1',
  String(options.apiPort),
  false,
  20000,
  false
);
let manifest;
let manifestPath;
let stopped = false;
let cleanupStarted = false;
const actors = new Map();
const operations = new Set();
const metrics = {
  rpc: {},
  rounds: [],
  errors: [],
  questionMessages: 0,
  answerSubmissions: 0,
  duplicateAnswerSubmissions: 0,
  endMessages: 0,
  peakConnectedSockets: 0,
  runtimeIds: [],
  runtimeAudits: [],
  recoveries: [],
  matchmaking: { queueSamples: [], cancelledTickets: 0, matchedPlayers: 0, completedMatches: 0 },
};
const safeError = (error) =>
  String(error?.message || error?.error || 'Operation failed')
    .replace(/eyJ[A-Za-z0-9._-]{30,}/g, '[session redacted]')
    .slice(0, 500);
const log = (phase, info = {}) =>
  console.log(JSON.stringify({ at: new Date().toISOString(), phase, ...info }));
function persist() {
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), { mode: 0o600 });
}
function track(promise) {
  operations.add(promise);
  promise.finally(() => operations.delete(promise)).catch(() => {});
  return promise;
}
function check() {
  if (stopped) throw new Error('Load test stopped');
  if (Date.now() - manifest.startedAt > budgetMs) throw new Error('Overall load deadline exceeded');
}
async function measure(name, task) {
  const start = performance.now();
  let ok = false;
  try {
    const result = await task();
    ok = true;
    return result;
  } catch (error) {
    if (typeof error?.json === 'function') {
      const body = await error.json().catch(() => ({}));
      throw new Error(body.message || body.error || `${name} returned HTTP ${error.status}`);
    }
    throw error;
  } finally {
    (metrics.rpc[name] ||= []).push({ ms: performance.now() - start, ok });
  }
}
async function rpc(session, id, payload = {}) {
  check();
  return measure(id, async () => {
    const response = await client.rpc(session, id, payload);
    return typeof response.payload === 'string' ? JSON.parse(response.payload) : response.payload;
  });
}
async function poolMap(items, concurrency, task) {
  let index = 0;
  let failed = false;
  const results = await Promise.allSettled(
    Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      try {
        while (index < items.length && !failed) {
          check();
          const current = index++;
          await task(items[current], current);
        }
      } catch (error) {
        failed = true;
        throw error;
      }
    })
  );
  const failure = results.find((result) => result.status === 'rejected');
  if (failure) throw failure.reason;
}
async function until(task, test, timeoutMs = 90000, interval = 300) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    check();
    const result = await task();
    if (test(result)) return result;
    await sleep(interval);
  }
  throw new Error('State deadline exceeded');
}
async function verifyStack() {
  const guard = await db.query('SELECT stack_id FROM local_beta_rehearsal_guard WHERE stack_id=$1', [STACK_ID]);
  assert.equal(guard.rows.length, 1, 'Expected isolated beta database marker');
  const health = await fetch(`http://127.0.0.1:${options.apiPort}/healthcheck`, { signal: AbortSignal.timeout(10000) });
  assert.ok(health.ok, 'Isolated Nakama must be healthy');
}
async function adminSession() {
  const telegramId = String(env.ADMIN_TELEGRAM_IDS || '').split(',')[0].trim();
  assert.ok(telegramId && env.ADMIN_LOGIN_TOKEN && env.NAKAMA_SERVER_KEY && env.POSTGRES_PASSWORD,
    'Dedicated local environment must contain the admin, server and database credentials');
  return client.authenticateCustom(`admin_token_${telegramId}`, true, undefined, {
    adminToken: env.ADMIN_LOGIN_TOKEN,
    adminTelegramId: telegramId,
  });
}
async function fixture() {
  const createdBy = manifest.accounts[0].id;
  const connection = await db.connect();
  try {
    await connection.query('BEGIN');
    await connection.query(
      `INSERT INTO categories (id,category_key,name,is_active,min_questions_required,questions_per_match,time_per_question,display_order) VALUES ($1,$2,$3,true,3,3,5,999999)`,
      [manifest.categoryId, manifest.categoryKey, manifest.name]
    );
    for (const [index, questionId] of manifest.questionIds.entries()) {
      await connection.query(
        `INSERT INTO questions (id,category,category_id,difficulty,question_text,options,correct_index,is_active,created_by,source_reference) VALUES ($1,$2,$3,$4,$5,$6::jsonb,0,true,$7,$8)`,
        [questionId, manifest.categoryKey, manifest.categoryId, ['easy', 'medium', 'hard'][index],
          `Automated QA fixture ${index + 1}: choose the correct answer.`,
          JSON.stringify(['Correct QA answer', 'Wrong QA answer A', 'Wrong QA answer B', 'Wrong QA answer C']),
          createdBy, manifest.name]
      );
    }
    await connection.query(
      `INSERT INTO tournaments (id,name,description,format,bracket_size,category,min_mmr,max_mmr,question_count,time_per_question_ms,registration_start,registration_end,tournament_start,status,total_rounds,rewards,allow_spectators,question_pool_ids,created_by,seeding_mode,best_of_by_round,bot_policy) VALUES ($1,$2,$3,'single_elimination',$4,$5,0,10000,3,5000,NOW()-INTERVAL '1 hour',NOW()+INTERVAL '1 hour',NOW()+INTERVAL '2 hours','registration',$6,'{}'::jsonb,false,$7::uuid[],$8,'mmr',$9::jsonb,$10::jsonb)`,
      [
        manifest.tournamentId,
        manifest.name,
        'Isolated local automated-client concurrency test. Temporary fixture.',
        size,
        manifest.categoryKey,
        Math.log2(size),
        manifest.questionIds,
        createdBy,
        JSON.stringify({ winners: Array(Math.log2(size)).fill(1) }),
        JSON.stringify({ enabled: false, fillOnStart: false, replaceMissingBeforeMatch: false }),
      ]
    );
    await connection.query('COMMIT');
    manifest.fixtureCreated = true;
    persist();
  } catch (error) {
    await connection.query('ROLLBACK');
    throw error;
  } finally {
    connection.release();
  }
}
function onMatchData(actor, message) {
  const runtime = actor.games.get(message.match_id);
  if (!runtime || stopped) return;
  let data;
  try {
    data = JSON.parse(new TextDecoder().decode(message.data));
  } catch {
    metrics.errors.push({ phase: 'decode', message: 'Invalid game payload' });
    return;
  }
  if (message.op_code === 20) {
    metrics.questionMessages++;
    const key = `${data.questionNumber}:${data.question?.id}`;
    if (!manifest.questionIds.includes(data.question?.id)) {
      metrics.errors.push({ phase: 'question', message: 'Unexpected question outside isolated pool' });
      stopped = true;
      return;
    }
    if (runtime.reconnect && !runtime.recovery) {
      runtime.recovery = { matchId: message.match_id, questionId: data.question.id,
        questionNumber: data.questionNumber, startedAt: Date.now(), stage: 'disconnecting' };
      track(recoverActor(actor, message.match_id, runtime).catch((error) => {
        metrics.errors.push({ phase: 'recovery', message: safeError(error) });
        stopped = true;
      }));
      return;
    }
    if (runtime.recovery?.stage === 'joining') {
      const recovery = runtime.recovery;
      if (recovery.questionId !== data.question.id || recovery.questionNumber !== data.questionNumber) {
        metrics.errors.push({ phase: 'recovery', message: 'Rejoin did not restore the same active question' });
        stopped = true;
        return;
      }
      recovery.stage = 'restored';
      recovery.ms = Date.now() - recovery.startedAt;
      metrics.recoveries.push({ matchId: message.match_id, sameQuestion: true, sameRuntime: true, ms: recovery.ms });
      log('recovery_restored', metrics.recoveries.at(-1));
    }
    if (data.answersAvailable === false) return;
    if (runtime.answers.has(key)) return;
    runtime.answers.add(key);
    track(
      (async () => {
        // Clear the real 500ms anti-cheat minimum. Lower seed answers correctly;
        // the opponent answers incorrectly, producing deterministic decisive games.
        await sleep(1050);
        if (stopped || runtime.end) return;
        const correctIndex = data.question.options.indexOf('Correct QA answer');
        assert.ok(correctIndex >= 0, 'Fixture answer must survive server option shuffle');
        const answerIndex = runtime.shouldWin
          ? correctIndex
          : (correctIndex + 1) % data.question.options.length;
        const payload = JSON.stringify({
          answerIndex,
          questionNumber: data.questionNumber,
          questionId: data.question.id,
        });
        await actor.socket.sendMatchState(message.match_id, 10, payload);
        metrics.answerSubmissions++;
        // Replayed client answer must not produce a second authoritative result.
        await actor.socket.sendMatchState(message.match_id, 10, payload);
        metrics.duplicateAnswerSubmissions++;
      })().catch((error) => metrics.errors.push({ phase: 'answer', message: safeError(error) }))
    );
  }
  if (message.op_code === 30) {
    metrics.endMessages++;
    if (runtime.end) {
      metrics.errors.push({ phase: 'duplicate_end', match: runtime.bracketId });
      return;
    }
    runtime.end = data;
    runtime.endedAt = Date.now();
  }
}
async function connectActor(actor) {
  const socket = client.createSocket(false, false, undefined, 20000);
  actor.socket = socket;
  socket.onmatchdata = (message) => onMatchData(actor, message);
  socket.onmatchmakermatched = (message) => {
    if (stopped) return;
    try {
      const users = message.users.map((user) => user.presence.user_id);
      assert.equal(users.length, 2, 'Only paired matchmaking is expected');
      assert.ok(users.every((id) => actors.has(id)), 'Matchmaking must stay in the owned category');
      assert.ok(message.match_id, 'Authoritative matchmaking must return a runtime');
      assert.ok(!actor.matched, 'One queue attempt must produce one match');
      actor.matched = message.match_id;
      actor.ticket = null;
      metrics.matchmaking.matchedPlayers++;
      metrics.matchmaking.queueSamples.push({ ms: Date.now() - actor.queuedAt, ok: true });
      if (!manifest.runtimeIds.includes(message.match_id)) {
        manifest.runtimeIds.push(message.match_id);
        persist();
      }
      const winner = users.map((id) => actors.get(id)).sort((a, b) => a.username.localeCompare(b.username))[0];
      actor.games.set(message.match_id, { bracketId: null, shouldWin: actor.id === winner.id, answers: new Set(), end: null });
      track(measure('matchmaking_join', () => socket.joinMatch(message.match_id))
        .catch((error) => metrics.errors.push({ phase: 'matchmaking_join', message: safeError(error) })));
    } catch (error) {
      metrics.errors.push({ phase: 'matchmaking', message: safeError(error) });
      stopped = true;
    }
  };
  socket.onerror = (error) => {
    if (!cleanupStarted && !actor.expectedDisconnect) metrics.errors.push({ phase: 'socket', message: safeError(error) });
  };
  socket.ondisconnect = () => {
    if (actor.socket === socket) actor.connected = false;
    if (!cleanupStarted && !actor.expectedDisconnect)
      metrics.errors.push({ phase: 'disconnect', message: 'Automated client unexpectedly disconnected' });
  };
  await measure('socket_connect', () => socket.connect(actor.session, true, 20000));
  actor.connected = true;
  metrics.peakConnectedSockets = Math.max(metrics.peakConnectedSockets,
    [...actors.values()].filter((item) => item.connected).length);
}
async function recoverActor(actor, runtimeId, runtime) {
  actor.expectedDisconnect = true;
  actor.connected = false;
  actor.socket.disconnect(false);
  await sleep(500);
  check();
  await connectActor(actor);
  runtime.recovery.stage = 'joining';
  await measure('rejoin_match', () => actor.socket.joinMatch(runtimeId));
  await until(async () => runtime.recovery.stage === 'restored', Boolean, 8000, 100);
  actor.expectedDisconnect = false;
}
async function matchmaking(admin) {
  const participants = [...actors.values()];
  const enqueue = async (actor) => {
    actor.queuedAt = Date.now();
    const result = await measure('matchmaking_add', () => actor.socket.addMatchmaker(
      `+properties.category:${manifest.categoryKey} +properties.mmr:>=800 +properties.mmr:<=1200`,
      2, 2, { category: manifest.categoryKey, all_in_category: '1' }, { mmr: 1000 }
    ));
    if (!actor.matched) actor.ticket = result.ticket;
  };
  // A single waiting client can cancel its queue ticket without creating a game.
  const cancelled = participants[0];
  await enqueue(cancelled);
  await measure('matchmaking_cancel', () => cancelled.socket.removeMatchmaker(cancelled.ticket));
  cancelled.ticket = null;
  metrics.matchmaking.cancelledTickets++;
  assert.ok(!cancelled.matched);
  await poolMap(participants, 8, enqueue);
  await until(async () => participants.every((actor) => actor.matched), Boolean, 30000, 100);
  log('matchmaking_matched', { players: participants.length, queue: summarizeSamples(metrics.matchmaking.queueSamples) });
  await until(async () => participants.every((actor) => actor.games.get(actor.matched)?.end), Boolean, 90000);
  const groups = new Map();
  for (const actor of participants) {
    const group = groups.get(actor.matched) || [];
    group.push(actor);
    groups.set(actor.matched, group);
  }
  assert.equal(groups.size, size / 2);
  for (const [runtimeId, pair] of groups) {
    assert.equal(pair.length, 2);
    const winner = pair.find((actor) => actor.games.get(runtimeId).shouldWin);
    assert.ok(winner);
    assert.ok(pair.every((actor) => actor.games.get(runtimeId).end.winnerId === winner.id));
    await Promise.all(pair.map((actor) => actor.socket.leaveMatch(runtimeId)));
  }
  await until(() => listOwnedRuntimes(admin), (active) => active.length === 0, 90000, 1000);
  const history = await db.query('SELECT count(*)::int AS count FROM match_history WHERE match_id=ANY($1::text[])', [[...groups.keys()]]);
  assert.equal(history.rows[0].count, groups.size, 'Every paired game must persist once');
  metrics.matchmaking.completedMatches = groups.size;
  log('matchmaking_completed', { matches: groups.size });
}
async function createActors() {
  await poolMap(Array.from({ length: size }), 8, async (_, index) => {
    const username = `${manifest.accountPrefix}${String(index + 1).padStart(3, '0')}`;
    const session = await measure('authenticate_device', () =>
      client.authenticateDevice(crypto.randomUUID(), true, username)
    );
    const account = { id: session.user_id, username };
    manifest.accounts.push(account);
    persist();
    const actor = { ...account, session, games: new Map(), connected: false };
    actors.set(actor.id, actor);
    await connectActor(actor);
  });
  log('authenticated_sockets', { connected: actors.size });
}

async function verifyProgressionRuntimeAwards(expectedGames) {
  if (!(await db.query("SELECT to_regclass('progression_control') IS NOT NULL AS available")).rows[0].available) return;
  const control = await db.query("SELECT capture_enabled,apply_enabled,cohort_percent FROM progression_control WHERE singleton");
  if (!control.rows[0]?.capture_enabled || !control.rows[0]?.apply_enabled || control.rows[0]?.cohort_percent !== 100) return;
  const ids = manifest.accounts.map(account => account.id);
  const summary = await until(async () => (await db.query(`SELECT count(*)::int total,
    count(*) FILTER(WHERE status IN ('applied','ineligible'))::int terminal,
    percentile_cont(.95) WITHIN GROUP(ORDER BY extract(epoch FROM(applied_at-captured_at))*1000) processing_p95_ms
    FROM progression_sources WHERE user_id=ANY($1::uuid[]) AND source_kind='match_completed'`, [ids])).rows[0],
    value => value.total === expectedGames * 2 && value.terminal === value.total, 90000, 1000);
  const integrity = await db.query(`SELECT
    (SELECT count(*)::int FROM progression_accounts a WHERE a.user_id=ANY($1::uuid[]) AND a.xp<>(
      SELECT COALESCE(sum(l.granted),0) FROM progression_ledger l WHERE l.user_id=a.user_id AND l.epoch_id=a.epoch_id AND l.scope='overall')) AS account_mismatches,
    (SELECT count(*)::int FROM progression_sources s CROSS JOIN LATERAL jsonb_array_elements(COALESCE(s.receipt->'topics','[]')) topic
      WHERE s.user_id=ANY($1::uuid[]) AND (topic->>'delta')::bigint<>(SELECT COALESCE(sum(l.granted),0)
        FROM progression_ledger l WHERE l.source_id=s.id AND l.scope='topic' AND l.topic_id::text=topic->>'topicId')) AS receipt_mismatches,
    (SELECT count(*)::int FROM progression_sources s WHERE s.user_id=ANY($1::uuid[]) AND s.facts->>'mode'='tournament'
      AND s.source_kind='match_completed' AND s.logical_source_id NOT LIKE 'tournament:%:game:%') AS invalid_game_keys`, [ids]);
  assert.deepEqual(integrity.rows[0], { account_mismatches: 0, receipt_mismatches: 0, invalid_game_keys: 0 });
  metrics.progression = { ...summary, ...integrity.rows[0] };
  log('progression_verified', metrics.progression);
}
async function rows() {
  const result = await db.query(
    `SELECT tm.*,p1.user_id AS p1_user,p2.user_id AS p2_user FROM tournament_matches tm LEFT JOIN tournament_participants p1 ON p1.id=tm.player1_participant_id LEFT JOIN tournament_participants p2 ON p2.id=tm.player2_participant_id WHERE tm.tournament_id=$1 ORDER BY tm.round_number,tm.match_number`,
    [manifest.tournamentId]
  );
  return result.rows;
}
async function playPair(match) {
  check();
  const pair = [actors.get(match.p1_user), actors.get(match.p2_user)];
  assert.ok(pair.every(Boolean), 'Every paired participant must belong to this manifest');
  await Promise.all(
    pair.map((actor) =>
      rpc(actor.session, 'tournament_ready_check', {
        tournamentId: manifest.tournamentId,
        matchId: match.id,
        ready: true,
      })
    )
  );
  const starts = await Promise.all(
    pair.map((actor) =>
      rpc(actor.session, 'start_tournament_match', { tournamentId: manifest.tournamentId, matchId: match.id })
    )
  );
  const runtimeIds = starts.map((result) => result.matchId);
  assert.ok(
    runtimeIds[0] && runtimeIds[0] === runtimeIds[1],
    'Concurrent starts must return one shared runtime'
  );
  const runtimeId = runtimeIds[0];
  assert.ok(!manifest.runtimeIds.includes(runtimeId), 'One runtime cannot serve two bracket matches');
  manifest.runtimeIds.push(runtimeId);
  metrics.runtimeIds.push(runtimeId);
  persist();
  pair.forEach((actor, index) =>
    actor.games.set(runtimeId, { bracketId: match.id, shouldWin: index === 0, answers: new Set(), end: null,
      reconnect: options.reconnect && match.round_number === 1 && match.match_number === 1 && index === 0 })
  );
  await Promise.all(pair.map((actor) => measure('join_match', () => actor.socket.joinMatch(runtimeId))));
  return { pair, runtimeId };
}
async function listOwnedRuntimes(admin) {
  const result = await client.listMatches(admin, 100, true);
  const all = result.matches || [];
  assert.ok(all.length < 100, 'Runtime enumeration reached its limit; audit coverage is incomplete');
  return all.filter((runtime) => {
    let label = {};
    try {
      label = JSON.parse(runtime.label || '{}');
    } catch {
      /* Non-JSON labels are allowed globally. */
    }
    return label.category === manifest.categoryKey || manifest.runtimeIds.includes(runtime.match_id);
  });
}
async function auditRuntimes(admin, round) {
  // Match registry indexing is asynchronous. An immediate empty listing is not
  // evidence of absence; wait until all rooms joined in this burst are visible.
  const runtimes = await until(
    () => measure('list_runtimes', () => listOwnedRuntimes(admin)),
    (active) => active.length >= size / 2 ** round,
    10000,
    300
  );
  assert.ok(
    runtimes.every((runtime) => manifest.runtimeIds.includes(runtime.match_id)),
    'Unexpected duplicate/orphan runtime in isolated category'
  );
  metrics.runtimeAudits.push({
    round,
    activeRuntimes: runtimes.length,
    sampleLabel: JSON.parse(runtimes[0].label || '{}'),
  });
}
async function round(admin, number) {
  const expected = size / 2 ** number;
  const before = Date.now();
  const bracket = await until(
    rows,
    (all) =>
      all.filter(
        (match) => match.round_number === number && match.status === 'ready' && match.p1_user && match.p2_user
      ).length === expected
  );
  const matches = bracket.filter((match) => match.round_number === number);
  const started = await Promise.all(matches.map((match) => track(playPair(match))));
  log('round_started', { round: number, matches: expected, players: expected * 2 });
  await auditRuntimes(admin, number);
  await until(
    async () => started.every(({ pair, runtimeId }) => pair.every((actor) => actor.games.get(runtimeId).end)),
    Boolean,
    90000
  );
  for (const { pair, runtimeId } of started) {
    const ends = pair.map((actor) => actor.games.get(runtimeId).end);
    assert.equal(ends[0].winnerId, pair[0].id, 'Correct-answer player must win');
    assert.equal(ends[1].winnerId, pair[0].id, 'Both clients must receive the same winner');
    await Promise.all(pair.map((actor) => actor.socket.leaveMatch(runtimeId)));
  }
  const after = await until(
    rows,
    (all) =>
      all.filter((match) => match.round_number === number && match.status === 'completed').length === expected
  );
  for (const match of after.filter((item) => item.round_number === number)) {
    assert.equal(match.series_game_count, 1, 'Duplicate client traffic must not double-count series results');
    assert.equal(Number(match.series_wins_player1) + Number(match.series_wins_player2), 1);
  }
  metrics.rounds.push({
    round: number,
    started: expected,
    completed: expected,
    durationMs: Date.now() - before,
  });
  log('round_completed', metrics.rounds.at(-1));
  // The listing API has a bounded result count. Drain ended rooms between
  // bursts so each complete runtime audit fits; all actors stay connected.
  const drainStart = Date.now();
  await until(
    () => listOwnedRuntimes(admin),
    (active) => active.length === 0,
    90000,
    1000
  );
  metrics.rounds.at(-1).runtimeDrainMs = Date.now() - drainStart;
}

function summarizedMetrics() {
  const output = { ...metrics, rpc: {}, runtimeIds: undefined,
    matchmaking: { ...metrics.matchmaking, queueSamples: undefined,
      queue: summarizeSamples(metrics.matchmaking.queueSamples) } };
  for (const [name, entries] of Object.entries(metrics.rpc)) output.rpc[name] = summarizeSamples(entries);
  return output;
}
async function cleanup() {
  if (!manifest || cleanupStarted) return;
  cleanupStarted = true;
  stopped = true;
  if (!manifest.namespaceVerified) {
    log('cleanup_skipped', { reason: 'No verified fixture namespace was created' });
    return;
  }
  assert.deepEqual(manifest.target, target, 'Cleanup must use the original isolated stack');
  await verifyStack();
  log('cleanup_started');
  await Promise.allSettled([...operations]);
  const eventOwnership = await db.query('SELECT name FROM tournaments WHERE id=$1', [manifest.tournamentId]);
  if (eventOwnership.rows.length)
    assert.equal(eventOwnership.rows[0].name, manifest.name, 'Event ownership mismatch');
  const categoryOwnership = await db.query('SELECT category_key FROM categories WHERE id=$1', [
    manifest.categoryId,
  ]);
  if (categoryOwnership.rows.length)
    assert.equal(categoryOwnership.rows[0].category_key, manifest.categoryKey, 'Category ownership mismatch');
  const questionOwnership = await db.query('SELECT source_reference FROM questions WHERE id=ANY($1::uuid[])', [
    manifest.questionIds,
  ]);
  assert.ok(questionOwnership.rows.every((row) => row.source_reference === manifest.name), 'Question ownership mismatch');
  const matchIds = (
    await db.query('SELECT id FROM tournament_matches WHERE tournament_id=$1', [manifest.tournamentId])
  ).rows.map((row) => row.id);
  await db.query(
    `UPDATE tournaments SET status='cancelled' WHERE id=$1 AND name=$2 AND status NOT IN ('completed','cancelled')`,
    [manifest.tournamentId, manifest.name]
  );
  for (const actor of actors.values())
    for (const [runtimeId, game] of actor.games) {
      if (!game.end) await actor.socket.sendMatchState(runtimeId, 14, '{}').catch(() => {});
    }
  for (const actor of actors.values()) {
    if (actor.ticket) await actor.socket.removeMatchmaker(actor.ticket).catch(() => {});
    actor.socket.disconnect(false);
  }
  // Do not delete account/event ownership while a runtime can still persist
  // results. If termination stalls, leave the exact manifest for later cleanup.
  if (manifest.fixtureCreated) {
    const cleanupAdmin = await adminSession();
    const deadline = Date.now() + 105000;
    let active = [];
    do {
      active = await listOwnedRuntimes(cleanupAdmin);
      if (!active.length) break;
      await sleep(2000);
    } while (Date.now() < deadline);
    assert.equal(active.length, 0, 'Owned runtimes have not quiesced; preserve fixture for cleanup retry');
  }
  const planned = manifest.plannedUsernames || manifest.accounts.map((account) => account.username);
  assert.ok(
    planned.every((name) => name.startsWith(manifest.accountPrefix)),
    'Invalid planned account namespace'
  );
  const owned = await db.query(
    `SELECT id,username FROM users WHERE username=ANY($1::text[]) OR id=ANY($2::uuid[])`,
    [planned, manifest.accounts.map((account) => account.id)]
  );
  // Already-deleted accounts are safe on cleanup retry; changed identities are not.
  validateAccountOwnership(manifest.accounts, owned.rows);
  assert.ok(owned.rows.every((account) => planned.includes(account.username)), 'Unexpected account outside planned namespace');
  // Include accounts whose authentication response timed out after creation.
  manifest.accounts = owned.rows;
  persist();
  const ids = owned.rows.map((row) => row.id);
  const connection = await db.connect();
  try {
    await connection.query('BEGIN');
    await connection.query(
      'DELETE FROM match_history WHERE tournament_id=$1 OR (player1_id=ANY($2::uuid[]) AND player2_id=ANY($2::uuid[]))',
      [manifest.tournamentId, ids]
    );
    await connection.query('DELETE FROM tournaments WHERE id=$1 AND name=$2', [
      manifest.tournamentId,
      manifest.name,
    ]);
    await connection.query('DELETE FROM questions WHERE id=ANY($1::uuid[]) AND source_reference=$2', [
      manifest.questionIds,
      manifest.name,
    ]);
    await connection.query('DELETE FROM categories WHERE id=$1 AND category_key=$2', [
      manifest.categoryId,
      manifest.categoryKey,
    ]);
    const columns = await connection.query(
      `SELECT table_name,column_name FROM information_schema.columns WHERE table_schema='public' AND table_name NOT IN ('match_history','users') AND column_name IN ('user_id','owner_id','source_id','destination_id') AND data_type='uuid'`
    );
    for (const column of columns.rows) {
      assert.match(column.table_name, /^[a-z_]+$/);
      assert.match(column.column_name, /^[a-z_]+$/);
      await connection.query(
        `DELETE FROM "${column.table_name}" WHERE "${column.column_name}"=ANY($1::uuid[])`,
        [ids]
      );
    }
    await connection.query('DELETE FROM runtime_locks WHERE lock_key LIKE ANY($1::text[])', [
      [manifest.tournamentId, ...matchIds, ...manifest.runtimeIds].map((id) => `%${id}%`),
    ]);
    await connection.query('DELETE FROM users WHERE id=ANY($1::uuid[]) AND username LIKE $2', [
      ids,
      `${manifest.accountPrefix}%`,
    ]);
    await connection.query('COMMIT');
  } catch (error) {
    await connection.query('ROLLBACK');
    throw error;
  } finally {
    connection.release();
  }
  const remaining = await db.query(
    `SELECT (SELECT count(*) FROM users WHERE id=ANY($1::uuid[])) AS users,(SELECT count(*) FROM tournaments WHERE id=$2) AS events,(SELECT count(*) FROM categories WHERE id=$3) AS categories,(SELECT count(*) FROM questions WHERE id=ANY($4::uuid[])) AS questions`,
    [ids, manifest.tournamentId, manifest.categoryId, manifest.questionIds]
  );
  assert.ok(Object.values(remaining.rows[0]).every((count) => Number(count) === 0));
  manifest.cleanedAt = new Date().toISOString();
  persist();
  log('cleanup_completed', remaining.rows[0]);
}
async function main() {
  if (!options.run && !options.cleanup) {
    console.log(
      'Isolated local beta test (API7360/DB5443). Use --run [--size 8] [--matchmaking] [--reconnect], or --cleanup <manifest>. No changes made.'
    );
    await db.end();
    return;
  }
  assert.ok([8, 16, 32, 64, 128].includes(size));
  await verifyStack();
  if (options.cleanup) {
    manifestPath = path.resolve(ROOT, options.cleanup);
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    assert.equal(manifest.kind, 'local-tournament-load-v2');
    assert.match(manifest.accountPrefix, /^qa128_[a-f0-9]{6}_$/);
    if (!manifest.cleanedAt) await cleanup();
    await db.end();
    return;
  }
  const suffix = crypto.randomBytes(3).toString('hex');
  manifest = {
    kind: 'local-tournament-load-v2',
    target,
    startedAt: Date.now(),
    name: `QA128_${suffix}`,
    accountPrefix: `qa128_${suffix}_`,
    categoryKey: `qa128_${suffix}`,
    categoryId: crypto.randomUUID(),
    questionIds: Array.from({ length: 3 }, () => crypto.randomUUID()),
    tournamentId: crypto.randomUUID(),
    accounts: [],
    plannedUsernames: Array.from(
      { length: size },
      (_, index) => `qa128_${suffix}_${String(index + 1).padStart(3, '0')}`
    ),
    runtimeIds: [],
    size,
  };
  fs.mkdirSync(path.join(ROOT, 'logs'), { recursive: true });
  manifestPath = path.join(ROOT, `logs/tournament-load-${suffix}-manifest.json`);
  persist();
  const reportPath = path.join(ROOT, `logs/tournament-load-${suffix}-report.json`);
  const overallTimer = setTimeout(() => {
    stopped = true;
  }, budgetMs);
  const signal = () => {
    stopped = true;
  };
  process.on('SIGINT', signal);
  process.on('SIGTERM', signal);
  let failure = null;
  try {
    log('preparing', {
      size,
      report: path.relative(ROOT, reportPath),
      manifest: path.relative(ROOT, manifestPath),
    });
    const existing = await db.query('SELECT count(*) FROM users WHERE username=ANY($1::text[])', [
      manifest.plannedUsernames,
    ]);
    assert.equal(
      Number(existing.rows[0].count),
      0,
      'QA account namespace already exists; choose another run'
    );
    manifest.namespaceVerified = true;
    persist();
    const admin = await adminSession();
    await createActors();
    await fixture();
    // Every Nakama JS VM keeps its own category cache for at most 60 seconds.
    await sleep(62000);
    check();
    const categories = await rpc(admin, 'get_categories');
    assert.ok(JSON.stringify(categories).includes(manifest.categoryId), 'API and DB must resolve the same fixture category');
    if (options.matchmaking) await matchmaking(admin);
    await Promise.all(
      [...actors.values()].map((actor) =>
        track(rpc(actor.session, 'register_for_tournament', { tournamentId: manifest.tournamentId }))
      )
    );
    const entrants = await db.query(
      'SELECT count(*) AS total,count(*) FILTER(WHERE is_bot=true) AS bots FROM tournament_participants WHERE tournament_id=$1',
      [manifest.tournamentId]
    );
    assert.equal(Number(entrants.rows[0].total), size);
    assert.equal(Number(entrants.rows[0].bots), 0);
    log('registered', { entrants: size, bots: 0 });
    await rpc(admin, 'admin_start_tournament', { tournamentId: manifest.tournamentId });
    const generated = await rows();
    assert.equal(generated.length, size - 1);
    manifest.bracketIds = generated.map((match) => match.id);
    persist();
    for (let number = 1; number <= Math.log2(size); number++) await round(admin, number);
    const final = await until(
      () =>
        db
          .query('SELECT status,winner_id FROM tournaments WHERE id=$1', [manifest.tournamentId])
          .then((result) => result.rows[0]),
      (event) => event.status === 'completed'
    );
    const winners = await db.query(
      `SELECT user_id FROM tournament_participants WHERE tournament_id=$1 AND status='winner'`,
      [manifest.tournamentId]
    );
    assert.equal(winners.rows.length, 1);
    assert.equal(winners.rows[0].user_id, final.winner_id);
    const history = await db.query(
      `SELECT match_id,count(*)::int AS count FROM match_history WHERE player1_id=ANY($1::uuid[]) AND player2_id=ANY($1::uuid[]) GROUP BY match_id`,
      [manifest.accounts.map((account) => account.id)]
    );
    const expectedGames = size - 1 + (options.matchmaking ? size / 2 : 0);
    await verifyProgressionRuntimeAwards(expectedGames);
    assert.equal(history.rows.length, expectedGames);
    assert.ok(history.rows.every((row) => row.count === 1));
    assert.equal(new Set(manifest.runtimeIds).size, expectedGames);
    assert.equal(metrics.answerSubmissions, expectedGames * 3 * 2, 'Every actor must answer all three questions');
    assert.equal(metrics.duplicateAnswerSubmissions, metrics.answerSubmissions, 'Each answer replay must be sent');
    assert.equal(metrics.endMessages, expectedGames * 2, 'Both actors must receive every completed result');
    assert.equal(metrics.recoveries.length, options.reconnect ? 1 : 0, 'Expected intentional active-question recoveries');
    assert.equal(
      metrics.errors.length,
      0,
      'No client errors, duplicate end messages or unexpected disconnects'
    );
    metrics.final = {
      status: final.status,
      champions: 1,
      completedBracketMatches: size - 1,
      uniqueRuntimes: manifest.runtimeIds.length,
      durableHistoryRows: history.rows.length,
      automatedEntrants: size,
      realHumanEntrants: 0,
      bots: 0,
    };
    log('load_passed', metrics.final);
  } catch (error) {
    failure = safeError(error);
    log('load_failed', { error: failure });
    process.exitCode = 1;
  } finally {
    clearTimeout(overallTimer);
    fs.writeFileSync(
      reportPath,
      JSON.stringify(
        {
          status: 'cleanup_pending',
          target,
          scenario: { size, matchmaking: options.matchmaking, reconnect: options.reconnect, questionsPerMatch: 3 },
          failure,
          elapsedMs: Date.now() - manifest.startedAt,
          ...summarizedMetrics(),
        },
        null,
        2
      )
    );
    try {
      await cleanup();
    } catch (error) {
      failure ||= `Cleanup failed: ${safeError(error)}`;
      log('cleanup_failed', { error: safeError(error), manifest: path.relative(ROOT, manifestPath) });
      process.exitCode = 1;
    }
    const finalReport = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
    finalReport.status = reportStatus(failure, !!manifest.cleanedAt);
    finalReport.failure = failure;
    finalReport.cleanup = { complete: !!manifest.cleanedAt, cleanedAt: manifest.cleanedAt || null };
    fs.writeFileSync(reportPath, JSON.stringify(finalReport, null, 2));
    await db.end();
  }
}
main().catch((error) => {
  log('harness_failed', { error: safeError(error) });
  process.exitCode = 1;
  db.end().catch(() => {});
});
