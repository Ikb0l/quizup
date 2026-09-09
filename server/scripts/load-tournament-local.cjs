#!/usr/bin/env node
/** Local-only, automated-client tournament load test. No production rule changes.
 * node server/scripts/load-tournament-local.cjs --run [--size 128]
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
const argv = process.argv.slice(2);
const option = (name, fallback) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
const size = Number(option('--size', 128));
const budgetMs = Number(option('--timeout-ms', 12 * 60000));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function envFile(file) {
  const output = {};
  for (const line of fs.readFileSync(path.join(ROOT, file), 'utf8').split(/\r?\n/)) {
    const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (match) output[match[1]] = match[2].trim().replace(/^(['"])(.*)\1$/, '$2');
  }
  return output;
}
const env = envFile('.env.wsl');
const clientEnv = { ...envFile('client/.env'), ...envFile('client/.env.development.local') };
const db = new Pool({
  host: '127.0.0.1',
  port: 5433,
  database: 'nakama',
  user: 'postgres',
  password: env.POSTGRES_PASSWORD,
  max: 4,
  statement_timeout: 20000,
});
const client = new Client(
  clientEnv.VITE_NAKAMA_KEY || env.NAKAMA_SERVER_KEY,
  '127.0.0.1',
  '7350',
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
async function adminSession() {
  const { admin } = JSON.parse(fs.readFileSync(path.join(ROOT, 'logs/local-login.json'), 'utf8'));
  return client.authenticateCustom(`admin_token_${admin.telegramId}`, true, undefined, {
    adminToken: admin.token,
    adminTelegramId: String(admin.telegramId),
  });
}
async function fixture() {
  const createdBy = manifest.accounts[0].id;
  const connection = await db.connect();
  try {
    await connection.query('BEGIN');
    await connection.query(
      `INSERT INTO categories (id,category_key,name,is_active,min_questions_required,questions_per_match,time_per_question,display_order) VALUES ($1,$2,$3,true,1,1,5,999999)`,
      [manifest.categoryId, manifest.categoryKey, manifest.name]
    );
    await connection.query(
      `INSERT INTO questions (id,category,category_id,difficulty,question_text,options,correct_index,is_active,created_by,source_reference) VALUES ($1,$2,$3,'easy',$4,$5::jsonb,0,true,$6,$7)`,
      [
        manifest.questionId,
        manifest.categoryKey,
        manifest.categoryId,
        'Automated QA fixture: choose the correct answer.',
        JSON.stringify(['Correct QA answer', 'Wrong QA answer A', 'Wrong QA answer B', 'Wrong QA answer C']),
        createdBy,
        manifest.name,
      ]
    );
    await connection.query(
      `INSERT INTO tournaments (id,name,description,format,bracket_size,category,min_mmr,max_mmr,question_count,time_per_question_ms,registration_start,registration_end,tournament_start,status,total_rounds,rewards,allow_spectators,question_pool_ids,created_by,seeding_mode,best_of_by_round,bot_policy) VALUES ($1,$2,$3,'single_elimination',$4,$5,0,10000,1,5000,NOW()-INTERVAL '1 hour',NOW()+INTERVAL '1 hour',NOW()+INTERVAL '2 hours','registration',$6,'{}'::jsonb,false,$7::uuid[],$8,'mmr',$9::jsonb,$10::jsonb)`,
      [
        manifest.tournamentId,
        manifest.name,
        'Isolated local automated-client concurrency test. Temporary fixture.',
        size,
        manifest.categoryKey,
        Math.log2(size),
        [manifest.questionId],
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
    if (runtime.answers.has(key)) return;
    runtime.answers.add(key);
    if (data.question?.id !== manifest.questionId) {
      metrics.errors.push({ phase: 'question', message: 'Unexpected question outside isolated pool' });
      stopped = true;
      return;
    }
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
async function createActors() {
  await poolMap(Array.from({ length: size }), 8, async (_, index) => {
    const username = `${manifest.accountPrefix}${String(index + 1).padStart(3, '0')}`;
    const session = await measure('authenticate_device', () =>
      client.authenticateDevice(crypto.randomUUID(), true, username)
    );
    const account = { id: session.user_id, username };
    manifest.accounts.push(account);
    persist();
    const socket = client.createSocket(false, false, undefined, 20000);
    const actor = { ...account, session, socket, games: new Map(), connected: false };
    actors.set(actor.id, actor);
    socket.onmatchdata = (message) => onMatchData(actor, message);
    socket.onerror = (error) => {
      if (!cleanupStarted) metrics.errors.push({ phase: 'socket', message: safeError(error) });
    };
    socket.ondisconnect = () => {
      actor.connected = false;
      if (!cleanupStarted)
        metrics.errors.push({ phase: 'disconnect', message: 'Automated client unexpectedly disconnected' });
    };
    await measure('socket_connect', () => socket.connect(session, true, 20000));
    actor.connected = true;
    metrics.peakConnectedSockets = Math.max(
      metrics.peakConnectedSockets,
      [...actors.values()].filter((item) => item.connected).length
    );
  });
  log('authenticated_sockets', { connected: actors.size });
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
    actor.games.set(runtimeId, { bracketId: match.id, shouldWin: index === 0, answers: new Set(), end: null })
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
  // bursts so each complete runtime audit fits;128 sockets stay connected.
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
  const output = { ...metrics, rpc: {}, runtimeIds: undefined };
  for (const [name, entries] of Object.entries(metrics.rpc)) {
    const samples = entries.map((entry) => entry.ms).sort((a, b) => a - b);
    const percentile = (p) => Math.round(samples[Math.max(0, Math.ceil(samples.length * p) - 1)] * 10) / 10;
    output.rpc[name] = {
      count: samples.length,
      failures: entries.filter((entry) => !entry.ok).length,
      p50Ms: percentile(0.5),
      p95Ms: percentile(0.95),
      maxMs: Math.round(samples.at(-1) * 10) / 10,
    };
  }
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
  const questionOwnership = await db.query('SELECT source_reference FROM questions WHERE id=$1', [
    manifest.questionId,
  ]);
  if (questionOwnership.rows.length)
    assert.equal(questionOwnership.rows[0].source_reference, manifest.name, 'Question ownership mismatch');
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
  for (const actor of actors.values()) actor.socket.disconnect(false);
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
  const owned = await db.query(`SELECT id,username FROM users WHERE username=ANY($1::text[])`, [planned]);
  assert.ok(
    manifest.accounts.every((account) =>
      owned.rows.some((row) => row.id === account.id && row.username === account.username)
    ),
    'Cleanup ownership mismatch; refusing broad deletion'
  );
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
    await connection.query('DELETE FROM questions WHERE id=$1 AND source_reference=$2', [
      manifest.questionId,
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
    manifest.cleanedAt = new Date().toISOString();
    persist();
  } catch (error) {
    await connection.query('ROLLBACK');
    throw error;
  } finally {
    connection.release();
  }
  const remaining = await db.query(
    `SELECT (SELECT count(*) FROM users WHERE id=ANY($1::uuid[])) AS users,(SELECT count(*) FROM tournaments WHERE id=$2) AS events,(SELECT count(*) FROM categories WHERE id=$3) AS categories,(SELECT count(*) FROM questions WHERE id=$4) AS questions`,
    [ids, manifest.tournamentId, manifest.categoryId, manifest.questionId]
  );
  assert.ok(Object.values(remaining.rows[0]).every((count) => Number(count) === 0));
  log('cleanup_completed', remaining.rows[0]);
}
async function main() {
  if (!argv.includes('--run') && !argv.includes('--cleanup')) {
    console.log(
      'Local-only automated load test. Use --run [--size 128] or --cleanup <manifest>. No changes made.'
    );
    await db.end();
    return;
  }
  assert.ok([8, 16, 32, 64, 128].includes(size));
  if (argv.includes('--cleanup')) {
    manifestPath = path.resolve(ROOT, option('--cleanup'));
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    assert.equal(manifest.kind, 'local-tournament-load-v1');
    assert.match(manifest.accountPrefix, /^qa128_[a-f0-9]{6}_$/);
    if (!manifest.cleanedAt) await cleanup();
    await db.end();
    return;
  }
  const suffix = crypto.randomBytes(3).toString('hex');
  manifest = {
    kind: 'local-tournament-load-v1',
    startedAt: Date.now(),
    name: `QA128_${suffix}`,
    accountPrefix: `qa128_${suffix}_`,
    categoryKey: `qa128_${suffix}`,
    categoryId: crypto.randomUUID(),
    questionId: crypto.randomUUID(),
    tournamentId: crypto.randomUUID(),
    accounts: [],
    plannedUsernames: Array.from(
      { length: size },
      (_, index) => `qa128_${suffix}_${String(index + 1).padStart(3, '0')}`
    ),
    runtimeIds: [],
    size,
  };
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
    // Every Nakama JS VM keeps its own category cache for at most60seconds.
    await sleep(62000);
    check();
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
    assert.equal(history.rows.length, size - 1);
    assert.ok(history.rows.every((row) => row.count === 1));
    assert.equal(new Set(manifest.runtimeIds).size, size - 1);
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
      humanEntrants: size,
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
          status: failure ? 'failed' : 'passed',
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
      log('cleanup_failed', { error: safeError(error), manifest: path.relative(ROOT, manifestPath) });
      process.exitCode = 1;
    }
    const finalReport = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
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
