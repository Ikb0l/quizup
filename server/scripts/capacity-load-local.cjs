#!/usr/bin/env node
/**
 * Local-only capacity harness. Every player authenticates, owns a Nakama socket,
 * and joins a real authoritative match. Run against a disposable fixture only.
 *
 * node server/scripts/capacity-load-local.cjs --run --fixture logs/capacity-fixture.json \
 *   --users 10000 --tournaments 20 --workers 8 --hold-ms 150000
 *
 * Fixture: {runId,categoryKey,categoryId,questionIds,tournaments:[{id,size:128}],
 *           accountPrefix}. Tournament rows must be in registration state.
 * Secrets are read from environment, never put into the report or child args.
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const { fork } = require('node:child_process');
const { Pool } = require('../node_modules/pg');
globalThis.window ||= globalThis;
const { Client } = require('../../client/node_modules/@heroiclabs/nakama-js');

const ROOT = path.resolve(__dirname, '../..');
const STACK_ID = 'beneficial-knowledge-capacity-2026-09-23';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const safeError = error => String(error?.message || error?.error || error || 'unknown error')
  .replace(/eyJ[A-Za-z0-9._-]{30,}/g, '[redacted]')
  .replace(/(Bearer|Basic)\s+\S+/gi, '$1 [redacted]').slice(0, 350);
function parseArgs(args) {
  const out = { run: false, nativeWindows: false, externalRssGuard: false,
    users: 10000, idleUsers: 0, tournaments: 20, tournamentSize: 128,
    workers: 8, apiPort: 18350, dbPort: 55439, metricsPort: 19100,
    rampBatch: 160, rampMs: 250, authConcurrency: 16, taskConcurrency: 16,
    disconnectBatch: 8, disconnectIntervalMs: 100,
    holdMs: 150000, peakHoldMs: 60000, socketHoldMs: 0,
    matchmakerWindow: 0, matchmakerBatch: 128,
    timeoutMs: 20 * 60000, sampleMs: 1000,
    maxNakamaRssMiB: 4500,
    fixture: null, report: null, envFile: null, minAnswerMs: 1050 };
  const flags = new Set(['--run', '--native-windows', '--external-rss-guard']);
  const fields = { '--users': 'users', '--idle-users': 'idleUsers',
    '--tournaments': 'tournaments', '--tournament-size': 'tournamentSize',
    '--workers': 'workers', '--api-port': 'apiPort', '--db-port': 'dbPort', '--metrics-port': 'metricsPort',
    '--ramp-batch': 'rampBatch', '--ramp-ms': 'rampMs', '--auth-concurrency': 'authConcurrency',
    '--task-concurrency': 'taskConcurrency', '--disconnect-batch': 'disconnectBatch',
    '--disconnect-interval-ms': 'disconnectIntervalMs', '--hold-ms': 'holdMs',
    '--peak-hold-ms': 'peakHoldMs', '--socket-hold-ms': 'socketHoldMs', '--timeout-ms': 'timeoutMs',
    '--matchmaker-window': 'matchmakerWindow', '--matchmaker-batch': 'matchmakerBatch',
    '--sample-ms': 'sampleMs', '--max-nakama-rss-mib': 'maxNakamaRssMiB',
    '--fixture': 'fixture', '--report': 'report', '--env-file': 'envFile' };
  const paths = new Set(['fixture', 'report', 'envFile']);
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (flags.has(arg)) {
      if (arg === '--run') out.run = true;
      if (arg === '--native-windows') out.nativeWindows = true;
      if (arg === '--external-rss-guard') out.externalRssGuard = true;
      continue;
    }
    assert.ok(fields[arg], `Unknown option ${arg}`);
    const field = fields[arg], raw = args[++i];
    assert.ok(raw && !raw.startsWith('--'), `Missing value for ${arg}`);
    out[field] = paths.has(field) ? raw : Number(raw);
  }
  for (const [field, value] of Object.entries(out)) {
    if (typeof value === 'number') assert.ok(Number.isSafeInteger(value) && value >= 0, `Invalid ${field}`);
  }
  assert.ok(out.users > 0 && out.users % 2 === 0, 'users must be positive and even');
  assert.ok(out.users + out.idleUsers <= 10000, 'Local capacity lab is limited to 10,000 total sockets');
  assert.ok(out.tournaments * out.tournamentSize <= out.users, 'Tournament entrants exceed users');
  assert.ok([8, 16, 32, 64, 128].includes(out.tournamentSize), 'Tournament size must match a supported fixture bracket');
  assert.ok(out.workers >= 1 && out.workers <= 32);
  assert.ok(out.rampBatch >= out.workers && out.authConcurrency > 0 && out.taskConcurrency > 0);
  assert.ok(out.matchmakerBatch > 0 && out.matchmakerBatch % 2 === 0 &&
    (!out.matchmakerWindow || (out.matchmakerWindow >= out.matchmakerBatch && out.matchmakerWindow % 2 === 0)),
  'Matchmaker window and batch must preserve pairs; the window must fit one batch');
  assert.ok(out.disconnectBatch > 0 && out.disconnectIntervalMs > 0,
    'Disconnect pacing must use a positive batch and interval');
  assert.ok(out.holdMs >= 0 && out.holdMs <= 190000, 'hold-ms must fit within the 200s question deadline');
  if (out.nativeWindows) {
    if (!args.includes('--api-port')) out.apiPort = 18450;
    if (!args.includes('--metrics-port')) out.metricsPort = 19110;
  }
  assert.ok(out.maxNakamaRssMiB >= 512 ||
    (out.maxNakamaRssMiB === 0 && out.nativeWindows && out.externalRssGuard),
  'max-nakama-rss-mib must be at least 512, or zero with native Windows external guard');
  assert.ok(!out.externalRssGuard || out.nativeWindows,
    'An external RSS guard is supported only for the native Windows target');
  assert.ok(out.apiPort === (out.nativeWindows ? 18450 : 18350) && out.dbPort === 55439 &&
    out.metricsPort === (out.nativeWindows ? 19110 : 19100),
  'Capacity harness is pinned to the disposable local ports');
  return out;
}
function readEnv(file) {
  if (!file) return;
  const contents = fs.readFileSync(path.resolve(ROOT, file), 'utf8');
  for (const line of contents.split(/\r?\n/)) {
    const match = line.match(/^([A-Z][A-Z0-9_]*)=(.*)$/);
    if (match && !process.env[match[1]]) process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
  }
}
function clientFor(port) { return new Client(process.env.NAKAMA_SERVER_KEY, '127.0.0.1', String(port), false, 30000, false); }
function percentile(values, q) {
  if (!values.length) return null;
  const ordered = values.slice().sort((a, b) => a - b);
  return Math.round(ordered[Math.min(ordered.length - 1, Math.ceil(q * ordered.length) - 1)] * 10) / 10;
}
function summarize(values) {
  return { count: values.length, p50Ms: percentile(values, .5), p95Ms: percentile(values, .95),
    p99Ms: percentile(values, .99), maxMs: values.length ? Math.round(Math.max(...values)) : null };
}
function countLiveMatches(states) {
  let matches = 0, matchmaking = 0, tournament = 0;
  const pairedActors = new Set();
  let duplicateActors = 0;
  for (const state of states) {
    if (state.joined.size !== 2 || state.ended.size !== 0 || state.provisional?.size) continue;
    matches++;
    for (const actor of state.joined) {
      if (pairedActors.has(actor)) duplicateActors++;
      pairedActors.add(actor);
    }
    if (state.tournament) tournament++; else matchmaking++;
  }
  return { matches, matchmaking, tournament, pairedUsers: pairedActors.size, duplicateActors };
}
function expectedRewardClaimsFor(events) {
  return events.reduce((sum, event) => {
    const count = event.expectedRewardClaims ?? 0;
    assert.ok(Number.isSafeInteger(count) && count >= 0 && count <= event.size,
      'Fixture reward-claim expectation is invalid');
    return sum + count;
  }, 0);
}
function flattenTournamentRoundPlans(plans) {
  const actors = new Set();
  const entries = [];
  for (const plan of plans) for (const entry of plan.entries) {
    assert.ok(!actors.has(entry.index), 'An actor appears twice in one tournament round');
    actors.add(entry.index);
    entries.push(entry);
  }
  return entries;
}
function workerCommandTimeoutMs(op, itemCount, parallelism, overallMs) {
  if (op !== 'enqueue') return 120000;
  const waves = Math.ceil(itemCount / parallelism);
  // A 10k-user stage submits thousands of real matchmaker tickets. The
  // command covers an entire worker partition, not one socket request.
  return Math.min(overallMs, 600000, Math.max(120000, waves * 10000 + 30000));
}
function outstandingMatchmakerTickets(queuedActors, matchedActors) {
  let pending = 0;
  for (const index of queuedActors) if (!matchedActors.has(index)) pending++;
  return pending;
}
function isClosedAdapterCleanupError(error) {
  return error instanceof TypeError &&
    error.message === "Cannot read properties of undefined (reading 'close')" &&
    /WebSocketAdapterText\.close/.test(error.stack || '');
}
function disconnectSocketForCleanup(socket) {
  if (!socket) return;
  try { socket.disconnect(false); }
  catch (error) {
    // Nakama JS can close its adapter in the heartbeat path just before
    // teardown calls disconnect. Suppress only that already-closed race.
    if (!isClosedAdapterCleanupError(error) || socket.adapter?.isOpen?.() !== false) throw error;
  }
}
async function poolMap(items, limit, task) {
  let next = 0;
  const failures = [];
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next++];
      try { await task(item); } catch (error) { failures.push(error); }
    }
  }));
  return failures;
}
async function decodeError(error) {
  if (typeof error?.json === 'function') {
    const body = await error.json().catch(() => ({}));
    return safeError(body.message || body.error || error);
  }
  const root = safeError(error);
  const nested = [error?.cause, ...(Array.isArray(error?.cause?.errors) ? error.cause.errors : [])]
    .filter(Boolean).slice(0, 3)
    .map(cause => `${cause.code || cause.name || 'cause'}: ${safeError(cause)}`);
  return nested.length ? safeError(`${root}; ${nested.join('; ')}`) : root;
}

async function worker() {
  let config, client, released = false, closing = false, closePromise = null;
  const actors = new Map();
  const latencies = { auth: [], connect: [], profile: [], progression: [], register: [],
    enqueue: [], beginSearch: [], ready: [], start: [], join: [], question: [], answer: [], queue: [] };
  const failures = {};
  const counts = { auth: 0, connected: 0, registered: 0, queued: 0, matched: 0,
    joined: 0, ended: 0, provisional: 0, questions: 0, answers: 0, reconnects: 0,
    disconnects: 0, heartbeatTimeouts: 0 };
  const send = data => { if (process.connected) process.send(data); };
  const markError = (phase, error, actorIndex) => {
    failures[phase] = (failures[phase] || 0) + 1;
    send({ type: 'error', phase, message: safeError(error),
      actorIndex: Number.isInteger(actorIndex) ? actorIndex : undefined });
  };
  process.on('uncaughtException', error => {
    // The SDK's late onError callback can call close() after the adapter was
    // cleared by heartbeat. During teardown this cannot affect live sockets.
    if (closing && isClosedAdapterCleanupError(error)) return;
    process.stderr.write(`Unhandled worker error: ${safeError(error)}\n`);
    process.exit(1);
  });
  async function timed(name, task, actorIndex) {
    const start = performance.now();
    try { return await task(); }
    catch (error) { markError(name, await decodeError(error), actorIndex); throw error; }
    finally { latencies[name]?.push(performance.now() - start); }
  }
  async function submit(actor, game, question) {
    if (game.ended || game.answered.has(question.key) || closing) return;
    const elapsed = Date.now() - question.seenAt;
    if (elapsed < config.minAnswerMs) await sleep(config.minAnswerMs - elapsed);
    if (game.ended || game.answered.has(question.key) || closing) return;
    const options = question.data.question?.options || [];
    const correct = options.indexOf(config.correctAnswer);
    if (correct < 0) { markError('question', 'Synthetic answer missing'); return; }
    const answerIndex = game.win ? correct : (correct + 1) % options.length;
    const payload = JSON.stringify({ answerIndex, questionNumber: question.data.questionNumber,
      questionId: question.data.question.id });
    try {
      await timed('answer', () => actor.socket.sendMatchState(game.id, 10, payload));
      game.answered.add(question.key);
      counts.answers++;
    } catch (_) { /* recorded by timed */ }
  }
  function onData(actor, message) {
    const game = actor.games.get(message.match_id);
    if (!game) return;
    let data;
    try { data = JSON.parse(new TextDecoder().decode(message.data)); }
    catch (error) { markError('decode', error); return; }
    if (message.op_code === 20) {
      if (!config.questionIds.includes(data.question?.id)) {
        markError('question', 'Question outside owned fixture'); return;
      }
      if (data.answersAvailable === false) return;
      const key = `${data.questionNumber}:${data.question.id}`;
      if (game.seen.has(key)) return;
      game.seen.add(key);
      counts.questions++;
      if (game.seen.size === 1) latencies.question.push(Date.now() - game.joinedAt);
      const question = { key, data, seenAt: Date.now(), timer: null };
      game.pending.set(key, question);
      const delay = released ? config.minAnswerMs : config.holdMs;
      question.timer = setTimeout(() => {
        game.pending.delete(key);
        void submit(actor, game, question);
      }, delay);
    } else if (message.op_code === 30 && data.resultRevision === 0 && !game.ended) {
      if (!game.provisional) {
        game.provisional = true;
        counts.provisional++;
        send({ type: 'provisional', runtimeId: game.id, actorIndex: actor.index });
      }
    } else if (message.op_code === 30 && !game.ended) {
      game.ended = true;
      for (const q of game.pending.values()) clearTimeout(q.timer);
      game.pending.clear();
      counts.ended++;
      send({ type: 'ended', runtimeId: game.id, actorIndex: actor.index, winnerId: data.winnerId || null,
        tournament: game.tournament });
      // Leave only after the server has sent its authoritative result.
      void actor.socket.leaveMatch(game.id).catch(error => markError('leave', error));
    }
  }
  async function connect(actor, recovery = false) {
    assert.ok(!closing, 'Worker closing');
    const socket = client.createSocket(false, false, undefined, 30000);
    actor.socket = socket;
    socket.onmatchdata = data => { if (actor.socket === socket) onData(actor, data); };
    socket.onmatchmakermatched = match => {
      if (closing) return;
      const ids = (match.users || []).map(user => user.presence?.user_id).filter(Boolean);
      if (ids.length !== 2 || !ids.includes(actor.userId) || !match.match_id) {
        markError('matchmaker', 'Expected two users including this actor and a runtime'); return;
      }
      const game = { id: match.match_id, tournament: false,
        win: actor.userId < ids.find(id => id !== actor.userId),
        seen: new Set(), answered: new Set(), pending: new Map(), ended: false, joinedAt: 0 };
      actor.games.set(game.id, game);
      counts.matched++;
      latencies.queue.push(Date.now() - actor.queuedAt);
      send({ type: 'matched', runtimeId: game.id, actorIndex: actor.index });
      void join(actor, game).catch(() => {});
    };
    socket.onerror = error => { if (!closing) markError('socket', error); };
    socket.onheartbeattimeout = () => {
      if (!closing) {
        counts.heartbeatTimeouts++;
        send({ type: 'heartbeat_timeout', actorIndex: actor.index });
      }
    };
    socket.ondisconnect = () => {
      if (actor.socket !== socket) return;
      actor.socket = null;
      if (!actor.socketOpen) return;
      actor.socketOpen = false;
      counts.connected = Math.max(0, counts.connected - 1);
      if (!closing) {
        counts.disconnects++;
        send({ type: 'disconnect', actorIndex: actor.index });
        if (!actor.reconnecting) {
          actor.reconnecting = true;
          void (async () => {
            for (let attempt = 0; attempt < 3 && !closing; attempt++) {
              await sleep(500 * (attempt + 1));
              try {
                await connect(actor, true);
                for (const game of actor.games.values()) if (!game.ended) await join(actor, game, true);
                counts.reconnects++;
                actor.reconnecting = false;
                return;
              } catch (error) {
                const failedSocket = actor.socket;
                if (failedSocket) {
                  actor.socket = null;
                  if (actor.socketOpen) {
                    actor.socketOpen = false;
                    counts.connected = Math.max(0, counts.connected - 1);
                    counts.disconnects++;
                    send({ type: 'disconnect', actorIndex: actor.index });
                  }
                  failedSocket.disconnect(false);
                }
                markError('reconnect', error, actor.index);
              }
            }
            actor.reconnecting = false;
          })();
        }
      }
    };
    try { await timed('connect', () => socket.connect(actor.session, true, 30000), actor.index); }
    catch (error) {
      if (actor.socket === socket) actor.socket = null;
      socket.disconnect(false);
      throw error;
    }
    if (closing) {
      actor.socket = null;
      socket.disconnect(false);
      throw new Error('Worker closing');
    }
    actor.socketOpen = true;
    counts.connected++;
    send({ type: 'connected', actorIndex: actor.index, recovery });
  }
  async function join(actor, game, recovery = false) {
    if (!recovery && !game.joinedAt) game.joinedAt = Date.now();
    await timed('join', () => actor.socket.joinMatch(game.id, undefined, { questionSequenceVersion: '2' }), actor.index);
    if (!recovery) {
      counts.joined++;
      send({ type: 'joined', runtimeId: game.id, actorIndex: actor.index, tournament: game.tournament });
    }
  }
  async function create(index) {
    assert.ok(!closing, 'Worker closing');
    const username = `${config.accountPrefix}${String(index).padStart(5, '0')}`;
    // The app's bridge login runs the account provisioning hook required by
    // matchmaking and authoritative admission. Device auth creates only an
    // anonymous Nakama account and is deliberately insufficient here.
    const session = await timed('auth', () => client.authenticateCustom(
      `quizzy_${username}`, true, undefined, { source: 'quizzy_bridge' }));
    const actor = { index, userId: session.user_id, username, session,
      socket: null, socketOpen: false, queuedAt: 0, games: new Map(), reconnecting: false };
    actors.set(index, actor);
    counts.auth++;
    send({ type: 'created', actorIndex: index, userId: actor.userId });
    await connect(actor);
  }
  async function register(entry) {
    assert.ok(!closing, 'Worker closing');
    const actor = actors.get(entry.index);
    assert.ok(actor, `Actor ${entry.index} missing`);
    await timed('register', () => client.rpc(actor.session, 'register_for_tournament',
      { tournamentId: entry.tournamentId }));
    counts.registered++;
  }
  async function enqueue(index) {
    assert.ok(!closing, 'Worker closing');
    const actor = actors.get(index);
    assert.ok(actor?.socket, `Actor ${index} missing`);
    actor.queuedAt = Date.now();
    const response = await timed('beginSearch', () => client.rpc(actor.session, 'begin_matchmaking', {
      searchId: `capacity_${config.accountPrefix}_${index}_${Date.now()}`,
      category: config.categoryKey, allInCategory: true,
    }));
    const search = typeof response.payload === 'string' ? JSON.parse(response.payload) : response.payload;
    assert.ok(search.searchId && !search.matchId, 'Capacity actor must own a fresh search');
    actor.searchId = search.searchId;
    await timed('enqueue', () => actor.socket.addMatchmaker('*', 2, 2,
      { search_id: search.searchId, search_protocol: '2' }, { search_generation: 1 }));
    counts.queued++;
    send({ type: 'queued', actorIndex: index });
  }
  async function ready(entry) {
    assert.ok(!closing, 'Worker closing');
    const actor = actors.get(entry.index);
    assert.ok(actor?.socket, `Actor ${entry.index} missing`);
    await timed('ready', () => client.rpc(actor.session, 'tournament_ready_check',
      { tournamentId: entry.tournamentId, matchId: entry.bracketId, ready: true }));
  }
  async function tournament(entry) {
    assert.ok(!closing, 'Worker closing');
    const actor = actors.get(entry.index);
    assert.ok(actor?.socket, `Actor ${entry.index} missing`);
    const response = await timed('start', () => client.rpc(actor.session, 'start_tournament_match',
      { tournamentId: entry.tournamentId, matchId: entry.bracketId }));
    const payload = typeof response.payload === 'string' ? JSON.parse(response.payload) : response.payload;
    assert.ok(payload?.matchId, 'Tournament start returned no runtime');
    const game = { id: payload.matchId, tournament: true, win: entry.win,
      seen: new Set(), answered: new Set(), pending: new Map(), ended: false, joinedAt: 0 };
    actor.games.set(game.id, game);
    send({ type: 'started', runtimeId: game.id, bracketId: entry.bracketId, actorIndex: actor.index });
    await join(actor, game);
  }
  function release() {
    released = true;
    for (const actor of actors.values()) for (const game of actor.games.values()) {
      for (const question of game.pending.values()) {
        clearTimeout(question.timer);
        game.pending.delete(question.key);
        void submit(actor, game, question);
      }
    }
  }
  async function execute(message) {
    if (message.op === 'init') {
      config = message.config;
      client = clientFor(config.apiPort);
      return { ready: true };
    }
    if (message.op === 'create') return { failures: (await poolMap(message.items, config.authConcurrency, create)).map(safeError) };
    if (message.op === 'verify') {
      const actor = actors.get(message.items);
      assert.ok(actor, 'Provisioning probe actor missing');
      const profile = await timed('profile', () => client.rpc(actor.session, 'get_profile', {}));
      const progression = await timed('progression', () => client.rpc(actor.session, 'get_my_progression', {}));
      assert.ok(profile?.payload && progression?.payload, 'Provisioning profile probe incomplete');
      return { verified: true };
    }
    if (message.op === 'register') return { failures: (await poolMap(message.items, config.taskConcurrency, register)).map(safeError) };
    if (message.op === 'enqueue') return { failures: (await poolMap(message.items, config.taskConcurrency, enqueue)).map(safeError) };
    if (message.op === 'ready') return { failures: (await poolMap(message.items, config.taskConcurrency, ready)).map(safeError) };
    if (message.op === 'tournament') return { failures: (await poolMap(message.items, config.taskConcurrency, tournament)).map(safeError) };
    if (message.op === 'release') { release(); return { released: true }; }
    if (message.op === 'stats') return { counts, failures, latencies };
    if (message.op === 'close') {
      if (!closePromise) closePromise = (async () => {
        closing = true;
        const active = [];
        for (const actor of actors.values()) {
          for (const game of actor.games.values()) for (const q of game.pending.values()) clearTimeout(q.timer);
          if (actor.socket) active.push(actor);
        }
        let closeError = null;
        for (let start = 0; start < active.length; start += config.disconnectBatch) {
          for (const actor of active.slice(start, start + config.disconnectBatch)) {
            try { disconnectSocketForCleanup(actor.socket); }
            catch (error) { closeError ||= error; }
          }
          if (start + config.disconnectBatch < active.length) await sleep(config.disconnectIntervalMs);
        }
        if (closeError) throw closeError;
        return { closed: true, sockets: active.length };
      })();
      return closePromise;
    }
    throw new Error(`Unknown worker operation ${message.op}`);
  }
  process.on('message', message => {
    void execute(message).then(value => send({ type: 'reply', id: message.id, value }),
      error => send({ type: 'reply', id: message.id, error: safeError(error) }));
  });
}

async function controller() {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.run) {
    console.log('Local capacity harness. Use --run --fixture <fresh disposable fixture JSON> [--users 10000 --tournaments 20].');
    return;
  }
  assert.ok(opts.fixture, '--fixture is required');
  readEnv(opts.envFile);
  for (const key of ['POSTGRES_PASSWORD', 'NAKAMA_SERVER_KEY', 'ADMIN_LOGIN_TOKEN', 'ADMIN_TELEGRAM_IDS'])
    assert.ok(process.env[key], `${key} is required`);
  const fixture = JSON.parse(fs.readFileSync(path.resolve(ROOT, opts.fixture), 'utf8'));
  assert.match(fixture.runId || '', /^[a-zA-Z0-9_-]{3,48}$/);
  assert.match(fixture.categoryKey || '', /^[a-zA-Z0-9_-]{3,60}$/);
  assert.match(fixture.accountPrefix || '', /^[a-zA-Z0-9_-]{3,50}$/);
  assert.ok(Array.isArray(fixture.questionIds) && fixture.questionIds.length >= 3);
  assert.ok(Array.isArray(fixture.tournaments) && fixture.tournaments.length >= opts.tournaments);
  const selectedTournaments = fixture.tournaments.slice(0, opts.tournaments);
  assert.ok(selectedTournaments.every(t => t.size === opts.tournamentSize && typeof t.id === 'string'));
  const expectedRewardClaims = expectedRewardClaimsFor(selectedTournaments);
  if (fixture.expectedRewardClaims !== undefined)
    assert.equal(fixture.expectedRewardClaims, expectedRewardClaimsFor(fixture.tournaments),
      'Fixture reward-claim total disagrees with its events');
  const pool = new Pool({ host: '127.0.0.1', port: opts.dbPort, database: 'nakama', user: 'postgres',
    password: process.env.POSTGRES_PASSWORD, max: 8, connectionTimeoutMillis: 10000, query_timeout: 20000 });
  const startedAt = Date.now();
  let reportPath, workers = [], timer, progressTimer, watchdog, stopping = false, aborting = false,
    failed = null, durability = null, guardVerified = false,
    released = false, targetSince = null;
  const runSuffix = crypto.randomBytes(3).toString('hex');
  const accountPrefix = `${fixture.accountPrefix}${runSuffix}_`;
  const totals = { authenticated: 0, connected: 0, registered: 0, queued: 0,
    matchedPlayers: 0, startedPlayers: 0, joinedPlayers: 0, endedPlayers: 0, provisionalPlayers: 0,
    disconnects: 0, reconnects: 0, heartbeatTimeouts: 0, errors: 0, peakConnected: 0,
    peakLiveMatches: 0, peakMatchmaking: 0, peakTournament: 0,
    peakPairedUsers: 0, peakDuplicatePairedActors: 0,
    peakServerSessions: 0, peakServerAuthoritativeMatches: 0,
    peakServerResidentMiB: 0, socketHoldObservedMs: 0, targetHoldObservedMs: 0 };
  const actorIds = new Map(), actorWorker = new Map(), connectedActors = new Set(),
    queuedActors = new Set(), matchedActors = new Set(),
    live = new Map(), bracketRuntime = new Map();
  const errors = [], samples = [], tournamentRounds = [], commands = new Map();
  let commandId = 0;
  const client = clientFor(opts.apiPort);
  const log = (phase, info = {}) => console.log(JSON.stringify({ at: new Date().toISOString(), phase, ...info }));
  function abort(reason) {
    if (aborting) return;
    aborting = true;
    failed ||= reason;
    for (const [id, task] of commands) {
      commands.delete(id);
      clearTimeout(task.timer);
      task.reject(new Error(reason));
    }
    // Halt already scheduled worker loops immediately; the workers remain
    // alive long enough to return their counters for the failure report.
    for (const child of workers) {
      if (child.connected) try { child.send({ id: 0, op: 'close' }); } catch (_) { /* child exited */ }
    }
  }
  const onSignal = signal => abort(`Interrupted by ${signal}`);
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);
  process.on('unhandledRejection', error => abort(`Unhandled rejection: ${safeError(error)}`));
  function updatePeak() {
    const current = countLiveMatches(live.values());
    totals.peakLiveMatches = Math.max(totals.peakLiveMatches, current.matches);
    totals.peakMatchmaking = Math.max(totals.peakMatchmaking, current.matchmaking);
    totals.peakTournament = Math.max(totals.peakTournament, current.tournament);
    totals.peakPairedUsers = Math.max(totals.peakPairedUsers, current.pairedUsers);
    totals.peakDuplicatePairedActors = Math.max(totals.peakDuplicatePairedActors, current.duplicateActors);
    return current;
  }
  function handle(workerIndex, message) {
    if (message.type === 'reply') {
      const task = commands.get(message.id);
      if (!task) return;
      commands.delete(message.id);
      clearTimeout(task.timer);
      if (message.error) task.reject(new Error(message.error)); else task.resolve(message.value);
    } else if (message.type === 'created') {
      actorIds.set(message.userId, message.actorIndex);
      actorWorker.set(message.actorIndex, workerIndex);
      totals.authenticated++;
    } else if (message.type === 'matched' || message.type === 'started') {
      const state = live.get(message.runtimeId) || { joined: new Set(), ended: new Set(), provisional: new Set(),
        tournament: message.type === 'started' };
      live.set(message.runtimeId, state);
      if (message.type === 'matched') {
        totals.matchedPlayers++;
        matchedActors.add(message.actorIndex);
      } else {
        totals.startedPlayers++;
        const before = bracketRuntime.get(message.bracketId);
        if (before && before !== message.runtimeId) {
          errors.push({ phase: 'duplicate_runtime', message: 'Bracket players received different runtimes' });
        }
        bracketRuntime.set(message.bracketId, message.runtimeId);
      }
    } else if (message.type === 'queued') {
      queuedActors.add(message.actorIndex);
      totals.queued = queuedActors.size;
    } else if (message.type === 'joined') {
      const state = live.get(message.runtimeId) || { joined: new Set(), ended: new Set(), provisional: new Set(),
        tournament: message.tournament };
      live.set(message.runtimeId, state);
      state.joined.add(message.actorIndex);
      totals.joinedPlayers++;
      updatePeak();
    } else if (message.type === 'ended') {
      const state = live.get(message.runtimeId);
      if (state) {
        state.ended.add(message.actorIndex);
        state.provisional?.delete(message.actorIndex);
      }
      totals.endedPlayers++;
    } else if (message.type === 'provisional') {
      const state = live.get(message.runtimeId);
      if (state) (state.provisional ||= new Set()).add(message.actorIndex);
      totals.provisionalPlayers++;
    } else if (message.type === 'connected') {
      connectedActors.add(message.actorIndex);
      totals.connected = connectedActors.size;
      totals.peakConnected = Math.max(totals.peakConnected, totals.connected);
      if (message.recovery) totals.reconnects++;
    } else if (message.type === 'disconnect') {
      totals.disconnects++;
      connectedActors.delete(message.actorIndex);
      totals.connected = connectedActors.size;
    } else if (message.type === 'heartbeat_timeout') {
      totals.heartbeatTimeouts++;
    } else if (message.type === 'error') {
      totals.errors++;
      if (errors.length < 100) errors.push({ phase: message.phase, message: message.message,
        actorIndex: message.actorIndex });
    }
  }
  function call(index, op, items) {
    if (failed && op !== 'stats' && op !== 'close') return Promise.reject(new Error(failed));
    const child = workers[index], id = ++commandId;
    const timeoutMs = workerCommandTimeoutMs(op, Array.isArray(items) ? items.length : 0,
      opts.taskConcurrency, opts.timeoutMs);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        commands.delete(id);
        reject(new Error(`Worker ${index} ${op} exceeded ${Math.round(timeoutMs / 1000)}s`));
      }, timeoutMs);
      commands.set(id, { resolve, reject, timer });
      try { child.send({ id, op, items, config: op === 'init' ? items : undefined }); }
      catch (error) { clearTimeout(timer); commands.delete(id); reject(error); }
    });
  }
  async function byWorker(op, items, strict = true) {
    const partitions = Array.from({ length: workers.length }, () => []);
    for (const item of items) partitions[(typeof item === 'number' ? item : item.index) % workers.length].push(item);
    const answers = await Promise.all(partitions.map((part, index) => part.length ? call(index, op, part) : null));
    const failures = answers.flatMap(answer => answer?.failures || []);
    if (failures.length && strict) throw new Error(`${op} failed for ${failures.length} actors: ${failures[0]}`);
    return failures;
  }
  async function enqueueMatchmakers(items, deadline) {
    if (!opts.matchmakerWindow) return byWorker('enqueue', items);
    for (let start = 0; start < items.length; start += opts.matchmakerBatch) {
      const batch = items.slice(start, start + opts.matchmakerBatch);
      while (!failed && Date.now() < deadline &&
        outstandingMatchmakerTickets(queuedActors, matchedActors) + batch.length > opts.matchmakerWindow)
        await sleep(100);
      assert.ok(!failed && Date.now() < deadline, failed || 'Matchmaker window stalled before all tickets were submitted');
      await byWorker('enqueue', batch);
    }
  }
  async function preflight() {
    const guard = await pool.query('SELECT stack_id FROM local_capacity_guard WHERE stack_id=$1', [STACK_ID]);
    assert.equal(guard.rows.length, 1, 'Disposable stack marker missing');
    guardVerified = true;
    const health = await fetch(`http://127.0.0.1:${opts.apiPort}/healthcheck`, { signal: AbortSignal.timeout(10000) });
    assert.ok(health.ok, 'Local Nakama healthcheck failed');
    const metrics = await fetch(`http://127.0.0.1:${opts.metricsPort}/metrics`,
      { signal: AbortSignal.timeout(10000) });
    assert.ok(metrics.ok, 'Local Nakama metrics endpoint unavailable');
    const metricsBody = await metrics.text();
    // Nakama omits these gauges before the first socket and match exist.
    if (opts.nativeWindows && !opts.externalRssGuard)
      assert.match(metricsBody, /^process_resident_memory_bytes\s+[\d.eE+-]+$/m,
        'Native Windows target requires process RSS metric or --external-rss-guard');
    const category = await pool.query('SELECT id,category_key,time_per_question,use_global_answer_time FROM categories WHERE id=$1', [fixture.categoryId]);
    assert.equal(category.rows[0]?.category_key, fixture.categoryKey);
    assert.ok(Number(category.rows[0].time_per_question) >= 190 && category.rows[0].use_global_answer_time === false,
      'Category must hold matchmaking questions for 190-200 seconds');
    const questions = await pool.query('SELECT count(*)::int AS count FROM questions WHERE id=ANY($1::uuid[]) AND category_id=$2 AND is_active=true',
      [fixture.questionIds, fixture.categoryId]);
    assert.equal(questions.rows[0].count, fixture.questionIds.length);
    if (selectedTournaments.length) {
      const check = await pool.query(`SELECT count(*)::int AS count FROM tournaments WHERE id=ANY($1::uuid[])
        AND status='registration' AND bracket_size=$2 AND time_per_question_ms>=190000
        AND question_count>=3 AND category=$3`,
      [selectedTournaments.map(t => t.id), opts.tournamentSize, fixture.categoryKey]);
      assert.equal(check.rows[0].count, selectedTournaments.length, 'Tournament fixture is not ready');
      if (expectedRewardClaims) {
        const savedRewards = await pool.query('SELECT id,rewards FROM tournaments WHERE id=ANY($1::uuid[])',
          [selectedTournaments.map(event => event.id)]);
        assert.ok(savedRewards.rows.every(row =>
          ['1st', '2nd', '3rd', 'top8', 'participant'].every(key =>
            Number(row.rewards?.[key]?.[fixture.rewardPolicy === 'progression' ? 'competition_points' : 'mmr_bonus']) > 0 &&
            !row.rewards?.[key]?.coins && !row.rewards?.[key]?.badge)),
        'Synthetic reward fixtures require the declared single reward currency at every placement');
      }
    }
    const adminTelegramId = String(process.env.ADMIN_TELEGRAM_IDS).split(',')[0].trim();
    assert.match(adminTelegramId, /^\d+$/);
  }
  async function adminSession() {
    const telegramId = String(process.env.ADMIN_TELEGRAM_IDS).split(',')[0].trim();
    return client.authenticateCustom(`admin_token_${telegramId}`, true, undefined,
      { adminToken: process.env.ADMIN_LOGIN_TOKEN, adminTelegramId: telegramId });
  }
  async function rpc(session, name, data) {
    const response = await client.rpc(session, name, data);
    return typeof response.payload === 'string' ? JSON.parse(response.payload) : response.payload;
  }
  async function sampleMetrics() {
    const liveNow = updatePeak();
    const sample = { elapsedMs: Date.now() - startedAt, connected: totals.connected,
      liveMatches: liveNow.matches, pairedUsers: liveNow.pairedUsers,
      duplicatePairedActors: liveNow.duplicateActors, matchmakingMatches: liveNow.matchmaking,
      tournamentMatches: liveNow.tournament };
    try {
      const response = await fetch(`http://127.0.0.1:${opts.metricsPort}/metrics`, { signal: AbortSignal.timeout(2000) });
      if (response.ok) {
        const raw = await response.text();
        const gauges = {};
        for (const line of raw.split('\n')) {
          const match = line.match(/^(nakama_(?:authoritative_matches|sessions|presences|matchmaker_active_tickets|matchmaker_tickets))(?:\{[^}]*\})?\s+([\d.eE+-]+)$/);
          if (match && !match[1].endsWith('_bucket') && !match[1].endsWith('_sum'))
            gauges[match[1]] = Number(match[2]);
        }
        sample.serverGauges = gauges;
        const residentLine = raw.match(/^process_resident_memory_bytes\s+([\d.eE+-]+)$/m);
        if (residentLine) {
          sample.serverResidentMiB = Number(residentLine[1]) / 1048576;
          totals.peakServerResidentMiB = Math.max(totals.peakServerResidentMiB, sample.serverResidentMiB);
          if (opts.maxNakamaRssMiB && sample.serverResidentMiB >= opts.maxNakamaRssMiB)
            abort(`Nakama resident memory ${Math.round(sample.serverResidentMiB)} MiB reached local abort threshold ${opts.maxNakamaRssMiB} MiB`);
        }
        totals.peakServerSessions = Math.max(totals.peakServerSessions, gauges.nakama_sessions || 0);
        totals.peakServerAuthoritativeMatches = Math.max(totals.peakServerAuthoritativeMatches,
          gauges.nakama_authoritative_matches || 0);
      }
    } catch (_) { /* A missing metrics sample cannot contribute to verified overlap. */ }
    samples.push(sample);
    if (samples.length > 1800) samples.shift();
    if (failed) return;
    const serverMatches = sample.serverGauges?.nakama_authoritative_matches || 0;
    const serverSessions = sample.serverGauges?.nakama_sessions || 0;
    if (liveNow.matches >= opts.users / 2 && liveNow.pairedUsers === opts.users &&
        liveNow.duplicateActors === 0 && sample.connected === opts.users + opts.idleUsers &&
        serverMatches >= opts.users / 2 && serverSessions === opts.users + opts.idleUsers) {
      targetSince ||= Date.now();
      totals.targetHoldObservedMs = Date.now() - targetSince;
      if (!released && Date.now() - targetSince >= opts.peakHoldMs) {
        released = true;
        log('target_overlap_held', { liveMatches: liveNow.matches, pairedUsers: liveNow.pairedUsers,
          connected: sample.connected,
          heldMs: Date.now() - targetSince });
        await Promise.all(workers.map((_, index) => call(index, 'release')));
      }
    } else if (!released) {
      targetSince = null;
    }
  }
  async function tournamentRoundPlan(event, round, admin) {
    if (round === 1) await rpc(admin, 'admin_start_tournament', { tournamentId: event.id });
    const expected = opts.tournamentSize / 2 ** round;
    let rows;
    const readyDeadline = Date.now() + 90000;
    do {
      rows = await pool.query(`SELECT tm.id, p1.user_id AS player1, p2.user_id AS player2
        FROM tournament_matches tm
        JOIN tournament_participants p1 ON p1.id=tm.player1_participant_id
        JOIN tournament_participants p2 ON p2.id=tm.player2_participant_id
        WHERE tm.tournament_id=$1 AND tm.round_number=$2 AND tm.status='ready'`, [event.id, round]);
      if (rows.rows.length === expected) break;
      await sleep(500);
    } while (Date.now() < readyDeadline && !failed);
    assert.equal(rows.rows.length, expected, `Round ${round} bracket incomplete`);
    const entries = [];
    for (const row of rows.rows) {
      const a = actorIds.get(row.player1), b = actorIds.get(row.player2);
      assert.ok(a !== undefined && b !== undefined, 'Bracket contains an unowned player');
      entries.push({ index: a, tournamentId: event.id, bracketId: row.id, win: true },
        { index: b, tournamentId: event.id, bracketId: row.id, win: false });
    }
    return { event, round, expected, bracketIds: rows.rows.map(row => row.id), entries };
  }
  function roundRuntimeIds(plan) {
    const runtimeIds = plan.bracketIds.map(id => bracketRuntime.get(id));
    assert.equal(new Set(runtimeIds).size, plan.expected,
      `Round ${plan.round} did not create one runtime per bracket`);
    assert.ok(runtimeIds.every(Boolean), `Round ${plan.round} has a missing runtime`);
    return runtimeIds;
  }
  async function playTournamentRoundBatch(round, admin) {
    // A four-event wave limits both bracket creation pressure and ready/start
    // RPCs. One byWorker command per wave caps the whole wave at the configured
    // per-worker task concurrency. No event waits for results before the next
    // wave joins, avoiding game-duration serialization across twenty events.
    const runtimeIds = [];
    for (let start = 0; start < selectedTournaments.length; start += 4) {
      const events = selectedTournaments.slice(start, start + 4);
      const plans = await Promise.all(events.map(event => tournamentRoundPlan(event, round, admin)));
      const entries = flattenTournamentRoundPlans(plans);
      await byWorker('ready', entries);
      await byWorker('tournament', entries);
      runtimeIds.push(...plans.flatMap(plan => roundRuntimeIds(plan)));
      log('tournament_round_joined_batch', { round, events: events.length,
        eventsJoined: start + events.length, players: entries.length,
        liveMatches: updatePeak().matches });
    }
    if (round === 1) return;
    const endDeadline = Date.now() + 90000;
    while (Date.now() < endDeadline && !failed &&
      runtimeIds.some(id => (live.get(id)?.ended.size || 0) !== 2)) await sleep(500);
    assert.ok(runtimeIds.every(id => live.get(id)?.ended.size === 2),
      `Round ${round} clients missed a result`);
  }
  async function collectWorkerStats() {
    const results = await Promise.all(workers.map((_, index) => call(index, 'stats')));
    const counts = {}, failures = {}, latencies = {};
    for (const result of results) {
      for (const [key, value] of Object.entries(result.counts)) counts[key] = (counts[key] || 0) + value;
      for (const [key, value] of Object.entries(result.failures)) failures[key] = (failures[key] || 0) + value;
      for (const [key, value] of Object.entries(result.latencies)) (latencies[key] ||= []).push(...value);
    }
    return { counts, failures, latencies: Object.fromEntries(
      Object.entries(latencies).map(([key, values]) => [key, summarize(values)])) };
  }
  async function collectFailureDurability() {
    const runtimeIds = [...live.keys()];
    const eventIds = selectedTournaments.map(event => event.id);
    const ownedUsers = [...actorIds.keys()];
    const [history, bracket, events, placements, claims, progression] = await Promise.all([
      pool.query(`SELECT count(*)::int AS rows, count(DISTINCT match_id)::int AS distinct_matches
        FROM match_history WHERE match_id=ANY($1::text[])`, [runtimeIds]),
      pool.query(`SELECT count(*) FILTER (WHERE round_number=1 AND status='completed')::int AS first_round,
        count(*) FILTER (WHERE status='completed')::int AS all_completed,
        count(*) FILTER (WHERE status='in_progress')::int AS in_progress
        FROM tournament_matches WHERE tournament_id=ANY($1::uuid[])`, [eventIds]),
      pool.query(`SELECT count(*) FILTER (WHERE status='completed')::int AS completed,
        count(*) FILTER (WHERE status='in_progress')::int AS in_progress
        FROM tournaments WHERE id=ANY($1::uuid[])`, [eventIds]),
      pool.query(`SELECT count(*) FILTER (WHERE final_placement IS NOT NULL)::int AS placed,
        count(*) FILTER (WHERE status='winner' AND final_placement=1)::int AS champions
        FROM tournament_participants WHERE tournament_id=ANY($1::uuid[]) AND is_bot=false`, [eventIds]),
      pool.query(`SELECT count(c.id)::int AS total,
        count(DISTINCT c.user_id)::int AS distinct_users,
        count(c.id) FILTER (WHERE c.grant_status NOT IN ('granted','void_reset'))::int AS pending,
        count(c.id) FILTER (WHERE c.grant_status='granted')::int AS granted,
        count(s.user_id)::int AS receipts,
        count(c.id) FILTER (WHERE s.user_id IS NULL)::int AS missing_receipts
        FROM tournament_reward_claims c
        ${fixture.rewardPolicy === 'progression' ? 'LEFT JOIN tournament_competition_point_grants s ON s.user_id=c.user_id AND s.tournament_id=c.tournament_id AND s.reward_key=c.reward_key' : `LEFT JOIN storage s ON s.collection='effect_receipts' AND s.user_id=c.user_id AND s.key='tournament:' || c.tournament_id::text || ':' || c.reward_key || ':mmr_bonus'`}
        WHERE c.tournament_id=ANY($1::uuid[])`, [eventIds]),
      pool.query(`SELECT status, count(*)::int AS count FROM progression_sources
        WHERE user_id=ANY($1::uuid[]) AND source_kind='match_completed' GROUP BY status`, [ownedUsers]),
    ]);
    const progressionByStatus = Object.fromEntries(progression.rows.map(row => [row.status, row.count]));
    return { partial: true, capturedAt: new Date().toISOString(), ownedActors: actorIds.size,
      runtimeIds: runtimeIds.length, historyRows: history.rows[0].rows,
      distinctHistoryMatches: history.rows[0].distinct_matches,
      firstRoundCompleted: bracket.rows[0].first_round,
      bracketMatchesCompleted: bracket.rows[0].all_completed,
      bracketMatchesInProgress: bracket.rows[0].in_progress,
      completedTournaments: events.rows[0].completed,
      tournamentsInProgress: events.rows[0].in_progress,
      placedEntrants: placements.rows[0].placed, champions: placements.rows[0].champions,
      totalClaims: claims.rows[0].total, distinctClaimUsers: claims.rows[0].distinct_users,
      pendingClaims: claims.rows[0].pending, grantedClaims: claims.rows[0].granted,
      rewardReceipts: claims.rows[0].receipts, missingRewardReceipts: claims.rows[0].missing_receipts,
      progressionSources: Object.values(progressionByStatus).reduce((sum, count) => sum + count, 0),
      progressionTerminal: (progressionByStatus.applied || 0) + (progressionByStatus.ineligible || 0),
      progressionByStatus };
  }
  async function saveReport(status) {
    let workerStats = null;
    try { if (workers.length && workers.every(child => child.connected)) workerStats = await collectWorkerStats(); }
    catch (_) { /* preserve controller results */ }
    if (workerStats) {
      totals.registered = workerStats.counts.registered;
      totals.queued = workerStats.counts.queued;
    }
    const paired = [...live.values()].filter(state => state.joined.size === 2).length;
    const completed = [...live.values()].filter(state => state.ended.size >= 2).length;
    const report = { kind: 'local-capacity-load-v1', status, runId: fixture.runId,
      target: { host: '127.0.0.1', apiPort: opts.apiPort, dbPort: opts.dbPort, metricsPort: opts.metricsPort },
      scenario: { users: opts.users, idleUsers: opts.idleUsers,
        totalConnectedUsers: opts.users + opts.idleUsers,
        tournaments: opts.tournaments, tournamentSize: opts.tournamentSize,
        matchmakingUsers: opts.users - opts.tournaments * opts.tournamentSize,
        expectedRewardClaims,
        targetConcurrentMatches: opts.users / 2, holdMs: opts.holdMs,
        peakHoldMs: opts.peakHoldMs, socketHoldMs: opts.socketHoldMs,
        workers: opts.workers,
        matchmakerWindow: opts.matchmakerWindow, matchmakerBatch: opts.matchmakerBatch,
        disconnectBatchPerWorker: opts.disconnectBatch,
        disconnectIntervalMs: opts.disconnectIntervalMs,
        maxNakamaRssMiB: opts.maxNakamaRssMiB, nativeWindows: opts.nativeWindows,
        externalRssGuard: opts.externalRssGuard },
      elapsedMs: Date.now() - startedAt, totals, pairedRuntimes: paired,
      completedRuntimes: completed, tournamentRounds, durability, workerStats, errors, failure: failed,
      samples, generatedAt: new Date().toISOString() };
    fs.mkdirSync(path.dirname(reportPath), { recursive: true });
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), { mode: 0o600 });
    return report;
  }
  try {
    reportPath = path.resolve(ROOT, opts.report || `logs/capacity-load-${fixture.runId}-${runSuffix}.json`);
    await preflight();
    const workerConfig = { apiPort: opts.apiPort, categoryKey: fixture.categoryKey,
      questionIds: fixture.questionIds, accountPrefix, authConcurrency: opts.authConcurrency,
      taskConcurrency: opts.taskConcurrency, disconnectBatch: opts.disconnectBatch,
      disconnectIntervalMs: opts.disconnectIntervalMs,
      holdMs: opts.holdMs, minAnswerMs: opts.minAnswerMs,
      correctAnswer: fixture.correctAnswer || 'Correct' };
    workers = Array.from({ length: opts.workers }, (_, index) => {
      const child = fork(__filename, ['--worker'], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
        env: { ...process.env, CAPACITY_WORKER_INDEX: String(index) } });
      child.on('message', message => handle(index, message));
      child.on('exit', (code, signal) => {
        if (!stopping) abort(`Worker ${index} exited (${code ?? signal})`);
      });
      return child;
    });
    await Promise.all(workers.map((_, index) => call(index, 'init', workerConfig)));
    watchdog = setTimeout(() => abort('Overall deadline exceeded'), opts.timeoutMs);
    timer = setInterval(() => { void sampleMetrics().catch(error => {
      abort(safeError(error));
    }); }, opts.sampleMs);
    progressTimer = setInterval(() => {
      const current = updatePeak();
      const latest = samples.at(-1);
      log('progress', { authenticated: totals.authenticated, connected: totals.connected,
        queued: totals.queued, matched: totals.matchedPlayers,
        pendingTickets: outstandingMatchmakerTickets(queuedActors, matchedActors),
        joined: totals.joinedPlayers, liveMatches: current.matches,
        ended: totals.endedPlayers, disconnects: totals.disconnects,
        reconnects: totals.reconnects, heartbeatTimeouts: totals.heartbeatTimeouts,
        errors: totals.errors, serverSessions: latest?.serverGauges?.nakama_sessions ?? null,
        serverMatches: latest?.serverGauges?.nakama_authoritative_matches ?? null });
    }, 15000);
    log('started', { report: path.relative(ROOT, reportPath), users: opts.users,
      idleUsers: opts.idleUsers, totalConnectedUsers: opts.users + opts.idleUsers,
      tournaments: opts.tournaments, workers: opts.workers });
    const deadline = startedAt + opts.timeoutMs;
    for (let start = 0; start < opts.users + opts.idleUsers; start += opts.rampBatch) {
      assert.ok(Date.now() < deadline, 'Overall deadline exceeded while connecting');
      const end = Math.min(opts.users + opts.idleUsers, start + opts.rampBatch);
      await byWorker('create', Array.from({ length: end - start }, (_, i) => start + i));
      if (start === 0) await call(0, 'verify', 0);
      if (end % 1000 === 0 || end === opts.users + opts.idleUsers)
        log('socket_ramp', { authenticated: totals.authenticated, target: opts.users + opts.idleUsers });
      if (opts.rampMs) await sleep(opts.rampMs);
    }
    assert.equal(totals.authenticated, opts.users + opts.idleUsers, 'Not every actor authenticated');
    assert.equal(actorIds.size, opts.users + opts.idleUsers, 'Authentication returned duplicate account identities');
    if (opts.socketHoldMs) {
      let stableSince = null;
      const socketHoldDeadline = Math.min(deadline, Date.now() + opts.socketHoldMs + 30000);
      while (Date.now() < socketHoldDeadline && !failed &&
          totals.socketHoldObservedMs < opts.socketHoldMs) {
        const latest = samples.at(-1);
        const fresh = latest && Date.now() - startedAt - latest.elapsedMs <= opts.sampleMs * 2;
        const full = fresh && totals.connected === opts.users + opts.idleUsers &&
          latest.serverGauges?.nakama_sessions === opts.users + opts.idleUsers;
        if (full) {
          stableSince ||= Date.now();
          totals.socketHoldObservedMs = Date.now() - stableSince;
        } else {
          stableSince = null;
          totals.socketHoldObservedMs = 0;
        }
        await sleep(500);
      }
      assert.ok(!failed && totals.socketHoldObservedMs >= opts.socketHoldMs,
        failed || 'Full client and server socket count did not hold for requested window');
      log('socket_hold_completed', { connected: totals.connected,
        serverSessions: totals.peakServerSessions, heldMs: totals.socketHoldObservedMs });
    }
    const admin = await adminSession();
    let categoryVisible = false;
    for (let attempt = 0; attempt < 22 && !categoryVisible && !failed; attempt++) {
      const apiCategories = await rpc(admin, 'get_categories', {});
      categoryVisible = JSON.stringify(apiCategories).includes(fixture.categoryId);
      if (!categoryVisible) await sleep(3000);
    }
    assert.ok(categoryVisible, 'Fixture category not visible to runtime after cache window');
    const entrants = opts.tournaments * opts.tournamentSize;
    if (entrants) {
      const registration = Array.from({ length: entrants }, (_, index) => ({ index,
        tournamentId: selectedTournaments[Math.floor(index / opts.tournamentSize)].id }));
      await byWorker('register', registration);
      assert.equal((await pool.query(`SELECT count(*)::int AS count FROM tournament_participants
        WHERE tournament_id=ANY($1::uuid[]) AND is_bot=false`, [selectedTournaments.map(t => t.id)])).rows[0].count,
      entrants, 'Tournament entrant count mismatch');
      log('registered', { entrants });
    }
    // Matchmaking tickets are submitted while event starts run, allowing both
    // workloads to overlap without bypassing production matchmaking or RPCs.
    const matchmakers = Array.from({ length: opts.users - entrants }, (_, i) => entrants + i);
    const enqueueTask = enqueueMatchmakers(matchmakers, deadline);
    // Start each four-event wave immediately before its ready/start RPCs to
    // stay within the production 60-second no-show window.
    const eventTask = playTournamentRoundBatch(1, admin);
    await Promise.all([enqueueTask, eventTask]);
    log('all_work_submitted', { matchmakingUsers: matchmakers.length, tournamentEntrants: entrants });
    while (Date.now() < deadline && !failed) {
      const current = updatePeak();
      if (released && totals.endedPlayers >= opts.users) break;
      if (!released && totals.endedPlayers > 0 && totals.peakLiveMatches < opts.users / 2) {
        failed = 'A first-wave match ended before all requested matches and sockets overlapped';
        break;
      }
      await sleep(500);
    }
    if (released && totals.endedPlayers >= opts.users && selectedTournaments.length) {
      tournamentRounds.push({ round: 1, completed: selectedTournaments.length * opts.tournamentSize / 2 });
      for (let round = 2; round <= Math.log2(opts.tournamentSize); round++) {
        await playTournamentRoundBatch(round, admin);
        tournamentRounds.push({ round, completed: selectedTournaments.length * opts.tournamentSize / 2 ** round });
        log('tournament_round_completed', tournamentRounds.at(-1));
      }
    }
    if (!released && Date.now() >= deadline) failed = 'Deadline exceeded before full socket and match overlap held';
    if (totals.peakLiveMatches < opts.users / 2) failed ||= `Peak ${totals.peakLiveMatches} below target ${opts.users / 2}`;
    if (totals.peakPairedUsers < opts.users || totals.peakDuplicatePairedActors)
      failed ||= `Unique paired users ${totals.peakPairedUsers}/${opts.users}; duplicate pair assignments ${totals.peakDuplicatePairedActors}`;
    if (!released || totals.targetHoldObservedMs < opts.peakHoldMs)
      failed ||= 'Client and server overlap did not hold for the requested window';
    if (totals.endedPlayers < opts.users) failed ||= `Only ${totals.endedPlayers}/${opts.users} players observed game completion`;
    if (totals.errors || errors.length) failed ||= `${totals.errors + errors.length} client errors`;
    if (totals.heartbeatTimeouts) failed ||= `${totals.heartbeatTimeouts} client heartbeat timeouts`;
    if (totals.disconnects) failed ||= `${totals.disconnects} unexpected client disconnects`;
    const expectedTotalMatches = (opts.users - entrants) / 2 +
      selectedTournaments.length * (opts.tournamentSize - 1);
    const runtimeIds = [...live.keys()];
    const eventIds = selectedTournaments.map(event => event.id);
    const control = await pool.query(`SELECT capture_enabled,apply_enabled,cohort_percent
      FROM progression_control WHERE singleton`);
    const progressionEnabled = control.rows[0]?.capture_enabled && control.rows[0]?.apply_enabled &&
      Number(control.rows[0]?.cohort_percent) === 100;
    const durableDeadline = Math.min(deadline, Date.now() + 120000);
    do {
      const history = await pool.query(`SELECT count(*)::int AS rows, count(DISTINCT match_id)::int AS distinct_matches
        FROM match_history WHERE match_id=ANY($1::text[])`, [runtimeIds]);
      let firstRoundCompleted = 0, bracketMatchesCompleted = 0, completedTournaments = 0,
        placedEntrants = 0, champions = 0, totalClaims = 0, distinctClaimUsers = 0,
        pendingClaims = 0, grantedClaims = 0, rewardReceipts = 0, missingRewardReceipts = 0;
      if (selectedTournaments.length) {
        const bracket = await pool.query(`SELECT count(*) FILTER (WHERE round_number=1 AND status='completed')::int AS first_round,
          count(*) FILTER (WHERE status='completed')::int AS all_completed
          FROM tournament_matches WHERE tournament_id=ANY($1::uuid[])`, [eventIds]);
        firstRoundCompleted = bracket.rows[0].first_round;
        bracketMatchesCompleted = bracket.rows[0].all_completed;
        const events = await pool.query(`SELECT count(*)::int AS count FROM tournaments
          WHERE id=ANY($1::uuid[]) AND status='completed'`, [eventIds]);
        completedTournaments = events.rows[0].count;
        const placements = await pool.query(`SELECT count(*) FILTER (WHERE final_placement IS NOT NULL)::int AS placed,
          count(*) FILTER (WHERE status='winner' AND final_placement=1)::int AS champions
          FROM tournament_participants WHERE tournament_id=ANY($1::uuid[]) AND is_bot=false`, [eventIds]);
        placedEntrants = placements.rows[0].placed;
        champions = placements.rows[0].champions;
        // Competition-point grants are atomic receipts in their own ledger.
        // They intentionally do not create legacy MMR reward-claim rows.
        const claims = fixture.rewardPolicy === 'progression' ? await pool.query(`
          SELECT count(*)::int AS total, count(DISTINCT g.user_id)::int AS distinct_users,
            0::int AS pending,
            count(*) FILTER (WHERE g.points > 0 AND g.points =
              (t.rewards -> g.reward_key ->> 'competition_points')::bigint)::int AS granted,
            count(*)::int AS receipts, 0::int AS missing_receipts
          FROM tournament_competition_point_grants g
          JOIN tournaments t ON t.id=g.tournament_id
          WHERE g.tournament_id=ANY($1::uuid[])`, [eventIds]) : await pool.query(`SELECT count(c.id)::int AS total,
          count(DISTINCT c.user_id)::int AS distinct_users,
          count(c.id) FILTER (WHERE c.grant_status NOT IN ('granted','void_reset'))::int AS pending,
          count(c.id) FILTER (WHERE c.grant_status='granted')::int AS granted,
          count(s.user_id)::int AS receipts,
          count(c.id) FILTER (WHERE s.user_id IS NULL)::int AS missing_receipts
          FROM tournament_reward_claims c
          LEFT JOIN storage s ON s.collection='effect_receipts' AND s.user_id=c.user_id
            AND s.key='tournament:' || c.tournament_id::text || ':' || c.reward_key || ':mmr_bonus'
          WHERE c.tournament_id=ANY($1::uuid[])`, [eventIds]);
        totalClaims = claims.rows[0].total;
        distinctClaimUsers = claims.rows[0].distinct_users;
        pendingClaims = claims.rows[0].pending;
        grantedClaims = claims.rows[0].granted;
        rewardReceipts = claims.rows[0].receipts;
        missingRewardReceipts = claims.rows[0].missing_receipts;
      }
      let progressionSources = null, progressionTerminal = null;
      if (progressionEnabled) {
        const progression = await pool.query(`SELECT count(*)::int AS total,
          count(*) FILTER (WHERE status IN ('applied','ineligible'))::int AS terminal
          FROM progression_sources WHERE user_id=ANY($1::uuid[]) AND source_kind='match_completed'`,
        [[...actorIds.keys()]]);
        progressionSources = progression.rows[0].total;
        progressionTerminal = progression.rows[0].terminal;
      }
      durability = { runtimeIds: runtimeIds.length, historyRows: history.rows[0].rows,
        distinctHistoryMatches: history.rows[0].distinct_matches, firstRoundCompleted,
        bracketMatchesCompleted, completedTournaments, placedEntrants, champions,
        totalClaims, distinctClaimUsers, pendingClaims, grantedClaims,
        rewardReceipts, missingRewardReceipts, rewardPolicy: fixture.rewardPolicy || 'legacy_mmr',
        progressionEnabled: !!progressionEnabled, progressionSources, progressionTerminal };
      const complete = durability.runtimeIds === expectedTotalMatches &&
        durability.historyRows === expectedTotalMatches &&
        durability.distinctHistoryMatches === expectedTotalMatches &&
        durability.firstRoundCompleted === entrants / 2 &&
        durability.bracketMatchesCompleted === selectedTournaments.length * (opts.tournamentSize - 1) &&
        durability.completedTournaments === selectedTournaments.length &&
        durability.placedEntrants === entrants && durability.champions === selectedTournaments.length &&
        durability.pendingClaims === 0 &&
        (!expectedRewardClaims || (durability.totalClaims === expectedRewardClaims &&
          durability.distinctClaimUsers === expectedRewardClaims &&
          durability.grantedClaims === expectedRewardClaims &&
          durability.rewardReceipts === expectedRewardClaims &&
          durability.missingRewardReceipts === 0)) &&
        (!progressionEnabled || (progressionSources === expectedTotalMatches * 2 &&
          progressionTerminal === expectedTotalMatches * 2));
      if (complete || failed) break;
      await sleep(3000);
    } while (Date.now() < durableDeadline);
    if (durability.runtimeIds !== expectedTotalMatches || durability.historyRows !== expectedTotalMatches ||
      durability.distinctHistoryMatches !== expectedTotalMatches ||
      durability.firstRoundCompleted !== entrants / 2 ||
      durability.bracketMatchesCompleted !== selectedTournaments.length * (opts.tournamentSize - 1) ||
      durability.completedTournaments !== selectedTournaments.length ||
      durability.placedEntrants !== entrants || durability.champions !== selectedTournaments.length ||
      durability.pendingClaims !== 0 ||
      (expectedRewardClaims && (durability.totalClaims !== expectedRewardClaims ||
        durability.distinctClaimUsers !== expectedRewardClaims ||
        durability.grantedClaims !== expectedRewardClaims ||
        durability.rewardReceipts !== expectedRewardClaims || durability.missingRewardReceipts !== 0)) ||
      (progressionEnabled && (durability.progressionSources !== expectedTotalMatches * 2 ||
        durability.progressionTerminal !== expectedTotalMatches * 2)))
      failed ||= 'Authoritative runtime, durable history, tournament, reward, or progression count mismatch';
    const result = await saveReport(failed ? 'failed' : 'passed');
    log('finished', { status: result.status, peakLiveMatches: totals.peakLiveMatches,
      completedRuntimes: result.completedRuntimes, errors: totals.errors, report: path.relative(ROOT, reportPath) });
    if (failed) process.exitCode = 1;
  } catch (error) {
    failed ||= safeError(error);
    process.exitCode = 1;
    log('failed', { error: failed });
    if (reportPath) {
      if (guardVerified && !durability) {
        try { durability = await collectFailureDurability(); }
        catch (snapshotError) { errors.push({ phase: 'durability_snapshot', message: safeError(snapshotError) }); }
      }
      await saveReport('failed');
    }
  } finally {
    stopping = true;
    if (timer) clearInterval(timer);
    if (progressTimer) clearInterval(progressTimer);
    if (watchdog) clearTimeout(watchdog);
    const closeStartedAt = Date.now();
    const closeResults = await Promise.allSettled(workers.map((_, index) =>
      workers[index].connected ? call(index, 'close') : null));
    const socketCloseDurationMs = Date.now() - closeStartedAt;
    let serverSessionsAfterClose = null;
    let sessionDrainObservedMs = null;
    const drainDeadline = Date.now() + 15000;
    do {
      try {
        const response = await fetch(`http://127.0.0.1:${opts.metricsPort}/metrics`,
          { signal: AbortSignal.timeout(2000) });
        if (response.ok) {
          const raw = await response.text();
          const match = raw.match(/^nakama_sessions(?:\{[^}]*\})?\s+([\d.eE+-]+)$/m);
          if (match) serverSessionsAfterClose = Number(match[1]);
          if (serverSessionsAfterClose === 0) {
            sessionDrainObservedMs = Date.now() - closeStartedAt;
            break;
          }
        }
      } catch (_) { /* Teardown metrics are observational, not a pass gate. */ }
      if (Date.now() < drainDeadline) await sleep(500);
    } while (Date.now() < drainDeadline);
    if (reportPath && fs.existsSync(reportPath)) {
      try {
        const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
        report.teardown = { durationMs: Date.now() - closeStartedAt, socketCloseDurationMs,
          workersClosed: closeResults.filter(result => result.status === 'fulfilled').length,
          workerCloseFailures: closeResults.filter(result => result.status === 'rejected').length,
          socketClosesRequested: closeResults.reduce((sum, result) =>
            sum + (result.status === 'fulfilled' ? result.value?.sockets || 0 : 0), 0),
          serverSessionsAfterClose, sessionDrainObservedMs,
          capturedAt: new Date().toISOString() };
        fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), { mode: 0o600 });
      } catch (error) { log('teardown_report_failed', { error: safeError(error) }); }
    }
    for (const child of workers) child.kill();
    await pool.end().catch(() => {});
  }
}

module.exports = { parseArgs, countLiveMatches, expectedRewardClaimsFor,
  flattenTournamentRoundPlans, workerCommandTimeoutMs, outstandingMatchmakerTickets,
  disconnectSocketForCleanup, decodeError, summarize };
if (require.main === module) {
  if (process.argv[2] === '--worker') void worker();
  else void controller().catch(error => { console.error(safeError(error)); process.exitCode = 1; });
}
