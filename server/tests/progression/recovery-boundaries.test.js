const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const service = require('../../build/main/progression/service.js');
const sources = require('../../build/main/progression/sources.js');
const recovery = require('../../build/main/progression/recovery.js');
const history = require('../../build/main/match-history.js');
const helpers = require('../../build/main/match-helpers.js');
const handlers = require('../../build/main/match-handlers.js');
const tournament = require('../../build/main/tournament-advance.js');

const owner = '11111111-1111-4111-8111-111111111111';
const peer = '22222222-2222-4222-8222-222222222222';
const topic = '33333333-3333-4333-8333-333333333333';
const questionId = '44444444-4444-4444-8444-444444444444';
const logger = { debug() {}, info() {}, warn() {}, error() {} };
const dispatcher = { broadcastMessage() {} };
const outcome = { winnerId: owner, reason: 'completed' };

function runtime(overrides = {}) {
  return {
    matchId: 'progression-recovery-runtime', phase: 'ended', phaseStartTick: 0, tickRate: 10,
    category: 'reading', questionsAsked: 1, revealedQuestionCount: 1, lastMatchEnd: outcome,
    questions: [{ id: questionId, questionText: 'Choose A', options: ['A', 'B'], correctIndex: 0 }],
    progressionContext: { epochId: 'recovery-test', rulesVersion: 'xp-v1', catalogueVersion: 'identity-v1',
      startedAtMs: 1000, notificationsEnabled: true, tournamentGameOrdinal: 2 },
    progressionEligibility: { [owner]: true, [peer]: true },
    players: {
      [owner]: { oderId: owner, connected: true, score: 120, username: 'Owner', mmr: 1000,
        answers: [{ questionIndex: 0, answerIndex: 0, correct: true, timeMs: 1000 }] },
      [peer]: { oderId: peer, connected: true, score: 80, username: 'Peer', mmr: 1000,
        answers: [{ questionIndex: 0, answerIndex: 1, correct: false, timeMs: 2000 }] },
    },
    ...overrides,
  };
}

function database(overrides = {}) {
  return {
    sha256Hash: input => crypto.createHash('sha256').update(input).digest('hex'),
    sqlQuery: () => [{ id: questionId, item_id: 'item-reading', topic_id: topic, name: 'Reading' }],
    sqlExec: () => ({ rowsAffected: 1 }), storageRead: () => [], storageWrite: () => [],
    notificationSend() {}, ...overrides,
  };
}

function replace(t, target, key, implementation) {
  const original = target[key];
  target[key] = implementation;
  t.after(() => { target[key] = original; });
}

function clock(t, initial = Date.parse('2026-09-14T23:59:59.900Z')) {
  let now = initial;
  replace(t, Date, 'now', () => now);
  return { advance: ms => { now += ms; }, now: () => now };
}

function capturedRecords(_nk, _archives, captured) {
  return captured.map(source => ({ sourceId: 'source-' + source.userId, userId: source.userId }));
}

function pendingTournament(overrides = {}) {
  return runtime({ isTournament: true, tournamentId: 'event', tournamentMatchId: 'series',
    tournamentPlayer1UserId: owner, tournamentPlayer2UserId: peer,
    pendingProgressionTournamentResult: { winnerId: owner, player1Score: 120, player2Score: 80, ordinal: 2 },
    ...overrides });
}

test('an identity lookup outage across UTC midnight preserves the first completion clock through archive retry', t => {
  const time = clock(t);
  const completedAt = time.now();
  let available = false;
  const writes = [];
  const nk = database({ sqlQuery: () => {
    if (!available) throw new Error('Identity database temporarily unavailable');
    return [{ id: questionId, item_id: 'item-reading', topic_id: topic, name: 'Reading' }];
  } });
  replace(t, service, 'captureProgressionSources', (...args) => {
    writes.push({ archives: structuredClone(args[1]), sources: structuredClone(args[2]) });
    return capturedRecords(...args);
  });
  replace(t, service, 'getProgressionConfig', () => ({ notificationsEnabled: false }));
  replace(t, service, 'applyProgressionSource', () => ({ status: 'applied', revision: 1 }));
  const state = runtime();

  sources.prepareProgressionCompletion(state, outcome, nk, logger);
  assert.equal(state.progressionCompletedAtMs, completedAt);
  assert.equal(state.progressionQuestionFacts, null);
  assert.equal(state.progressionCaptured, undefined);
  assert.equal(writes.length, 0);
  history.persistCompletedMatchArchive(state, nk, logger, 1);
  assert.equal(state.archiveAttempts, 1);
  assert.equal(state.archiveSaved, undefined);

  time.advance(5000);
  available = true;
  history.persistCompletedMatchArchive(state, nk, logger, 11);
  assert.equal(state.archiveSaved, true);
  assert.equal(state.archivePayload, null);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].sources.length, 2);
  for (const source of writes[0].sources) assert.equal(source.completedAtMs, completedAt);
  for (const archive of writes[0].archives) {
    assert.equal(archive.completedAt, completedAt);
    assert.equal(archive.summary.timestamp, completedAt);
  }
  assert.notEqual(new Date(time.now()).getUTCDate(), new Date(completedAt).getUTCDate());
});

test('a lost capture acknowledgement retries identical immutable source facts and provisional archives', t => {
  const time = clock(t);
  const writes = [];
  const state = pendingTournament();
  replace(t, service, 'captureProgressionSources', (...args) => {
    writes.push({ archives: structuredClone(args[1]), sources: structuredClone(args[2]) });
    if (writes.length === 1) throw new Error('Capture committed but acknowledgement was lost');
    return capturedRecords(...args);
  });
  replace(t, service, 'getProgressionConfig', () => ({ notificationsEnabled: false }));
  replace(t, service, 'applyProgressionSource', () => ({ status: 'applied', revision: 1 }));
  const nk = database();
  sources.prepareProgressionCompletion(state, outcome, nk, logger);
  assert.equal(state.progressionCaptured, undefined);
  assert.equal(writes[0].archives[0].review.progressionProvisional, true);
  assert.equal(writes[0].archives[0].summary.ratingPending, true);
  assert.equal(writes[0].archives[0].summary.mmrChange, null);
  time.advance(5000);
  history.persistCompletedMatchArchive(state, nk, logger, 20);
  assert.equal(state.archiveSaved, true);
  assert.deepEqual(writes[1].sources, writes[0].sources, 'The source hash and frozen facts must survive an ambiguous write');
  assert.deepEqual(writes[1].sources[0].facts.tournamentReport,
    { winnerId: owner, winnerSlot: 1, player1Score: 120, player2Score: 80, ordinal: 2, runtimeId: 'progression-recovery-runtime' });
  assert.deepEqual(writes[1].sources[1].facts.tournamentReport, writes[1].sources[0].facts.tournamentReport);
  assert.equal(writes[1].archives[0].completedAt, writes[0].archives[0].completedAt);
});

test('immediate progression delivery uses the current mute flag while durable accounting still completes', t => {
  const hints = [], applied = [];
  let notificationsEnabled = false;
  const nk = database({ notificationSend: (...args) => { hints.push(args); throw new Error('Socket gone'); } });
  replace(t, service, 'captureProgressionSources', capturedRecords);
  replace(t, service, 'getProgressionConfig', () => ({ notificationsEnabled }));
  replace(t, service, 'applyProgressionSource', (_nk, id) => {
    applied.push(id); return { status: 'applied', revision: 7 };
  });
  const state = runtime();
  assert.equal(sources.persistProgressionArchive(state, [], nk, logger), true);
  assert.equal(applied.length, 2);
  assert.equal(hints.length, 0, 'A frozen enabled flag must not bypass the live emergency mute');
  notificationsEnabled = true;
  assert.equal(sources.persistProgressionArchive(state, [], nk, logger), true, 'Socket failure must not fail archival');
  assert.deepEqual(hints.map(args => args[0]), [owner, peer]);
  for (const args of hints) {
    assert.equal(args[3], 130);
    assert.equal(args[5], false);
    assert.deepEqual(args[2], { type: 'progression_changed', revision: 7, sourceId: 'source-' + args[0] });
  }
});

test('muted recovery leaves the notification outbox untouched', t => {
  replace(t, service, 'getProgressionConfig', () => ({ notificationsEnabled: false }));
  const forbidden = () => { assert.fail('Muted delivery must not claim or acknowledge any outbox event'); };
  assert.deepEqual(recovery.deliverProgressionNotifications(database({ sqlQuery: forbidden,
    sqlExec: forbidden, notificationSend: forbidden }), logger), { sent: 0, failed: 0 });
});

test('notification acknowledgement loss retries the same revision hint without marking an unsent event delivered', t => {
  clock(t);
  replace(t, service, 'getProgressionConfig', () => ({ notificationsEnabled: true }));
  const hints = [], writes = [];
  let loseAcknowledgement = true;
  const delivery = { userId: owner, sourceId: 'source-stable', revision: 9 };
  const nk = database({
    sqlQuery: sql => sql.includes('prepare_progression_notification')
      ? [{ delivery: JSON.stringify(delivery) }] : [{ id: 'outbox-stable' }],
    notificationSend: (...args) => hints.push(args),
    sqlExec: (sql, args) => {
      writes.push({ sql, args });
      if (sql.includes('delivered_at=NOW()') && loseAcknowledgement) {
        loseAcknowledgement = false;
        throw new Error('Database acknowledgement unavailable');
      }
      return { rowsAffected: 1 };
    },
  });
  assert.deepEqual(recovery.deliverProgressionNotifications(nk, logger), { sent: 0, failed: 1 });
  assert.match(writes[1].sql, /next_attempt_at=NOW\(\)\+INTERVAL '30 seconds'/);
  assert.deepEqual(recovery.deliverProgressionNotifications(nk, logger), { sent: 1, failed: 0 });
  assert.equal(hints.length, 2);
  assert.deepEqual(hints[1], hints[0], 'At-least-once delivery must preserve the client deduplication identity');
  assert.equal(writes.length, 3);
  assert.ok(writes.every(write => write.args[0] === 'outbox-stable'));
});

test('the ended loop retains a delayed capture, then reports the tournament result only after the capture commits', t => {
  const time = clock(t);
  const state = pendingTournament();
  const events = [];
  let available = false;
  const nk = database({ sqlQuery: sql => sql.includes('SELECT status,series_game_count')
    ? [{ status: 'in_progress', series_game_count: 1 }]
    : [{ id: questionId, item_id: 'item-reading', topic_id: topic, name: 'Reading' }] });
  replace(t, service, 'captureProgressionSources', (...args) => {
    if (!available) throw new Error('Capture unavailable');
    events.push('capture'); return capturedRecords(...args);
  });
  replace(t, service, 'getProgressionConfig', () => ({ notificationsEnabled: false }));
  replace(t, service, 'applyProgressionSource', () => ({ status: 'pending' }));
  replace(t, tournament, 'autoReportTournamentResult', (...args) => {
    events.push('report');
    assert.ok(state.progressionCaptured.length > 0);
    assert.deepEqual(args.slice(2), ['series', owner, 120, 80, true, false, false, 2, undefined, undefined]);
  });
  assert.deepEqual(handlers.matchLoop({}, logger, nk, dispatcher, 2990, state, []), { state });
  assert.equal(state.archiveSaved, undefined);
  assert.ok(state.archivePayload);
  assert.deepEqual(events, []);
  available = true;
  time.advance(1000);
  handlers.matchLoop({}, logger, nk, dispatcher, 3000, state, []);
  assert.deepEqual(events, ['capture', 'report']);
  assert.equal(state.archiveSaved, true);
  assert.equal(state.pendingProgressionTournamentResult, null);
});

test('a report cannot advance before durable capture, and lost acknowledgement cannot count the ordinal twice', t => {
  const time = clock(t);
  const state = pendingTournament();
  let count = 1, reads = 0, reports = 0;
  const nk = database({ sqlQuery: () => { reads++; return [{ status: 'ready', series_game_count: count }]; } });
  replace(t, tournament, 'autoReportTournamentResult', () => {
    reports++; count++;
    throw new Error('Report committed but acknowledgement was lost');
  });
  helpers.flushProgressionTournamentResult(state, nk, logger);
  assert.equal(reads, 0);
  assert.equal(reports, 0);
  state.progressionCaptured = [{ userId: owner, sourceId: 'durable' }];
  helpers.flushProgressionTournamentResult(state, nk, logger);
  assert.equal(reports, 1);
  assert.ok(state.pendingProgressionTournamentResult);
  time.advance(999);
  helpers.flushProgressionTournamentResult(state, nk, logger);
  assert.equal(reads, 1, 'The retry must be throttled');
  time.advance(1);
  helpers.flushProgressionTournamentResult(state, nk, logger);
  assert.equal(reads, 2);
  assert.equal(reports, 1);
  assert.equal(count, 2);
  assert.equal(state.pendingProgressionTournamentResult, null);
});

test('all players leaving retains a captured tournament result until its pending report is resolved', () => {
  const state = pendingTournament({ archiveSaved: true, archivePayload: null,
    progressionCaptured: [{ userId: owner, sourceId: 'durable' }] });
  const leaving = [{ userId: owner }, { userId: peer }];
  assert.deepEqual(handlers.matchLeave({}, logger, database(), dispatcher, 100, state, leaving), { state });
  assert.equal(state.players[owner].connected, false);
  assert.equal(state.players[peer].connected, false);
  state.pendingProgressionTournamentResult = null;
  assert.equal(handlers.matchLeave({}, logger, database(), dispatcher, 101, state, []), null);
});

test('shutdown captures and attempts the result even during backoff, preserving it for durable recovery on report failure', t => {
  const time = clock(t);
  const state = pendingTournament({ archiveNextRetryTick: 99999, progressionReportRetryAt: time.now() + 60000 });
  const events = [], writes = [];
  const nk = database({
    sqlQuery: sql => sql.includes('SELECT status,series_game_count')
      ? [{ status: 'in_progress', series_game_count: 1 }]
      : [{ id: questionId, item_id: 'item-reading', topic_id: topic, name: 'Reading' }],
    sqlExec: (sql, args) => { writes.push({ sql, args }); return { rowsAffected: 1 }; },
  });
  replace(t, service, 'captureProgressionSources', (...args) => { events.push('capture'); return capturedRecords(...args); });
  replace(t, service, 'getProgressionConfig', () => ({ notificationsEnabled: false }));
  replace(t, service, 'applyProgressionSource', () => ({ status: 'pending' }));
  replace(t, tournament, 'autoReportTournamentResult', () => { events.push('report'); throw new Error('Report unavailable'); });
  handlers.matchTerminate({}, logger, nk, dispatcher, 50, state, 15);
  assert.deepEqual(events, ['capture', 'report']);
  assert.equal(state.archiveSaved, true);
  assert.ok(state.pendingProgressionTournamentResult);
  assert.equal(writes.filter(write => /UPDATE tournament_matches/.test(write.sql)).length, 0,
    'A captured game must not be reset to ready and replayed with the same progression identity');
});

test('durable tournament reports recover authoritative scores and ordinal independently after a runtime crash', t => {
  const calls = [];
  const nk = database({ sqlQuery: () => [
    { id: 'failed-series', report: JSON.stringify({ winnerId: owner, player1Score: 45, player2Score: 10, ordinal: 1 }) },
    { id: 'healthy-series', report: JSON.stringify({ winnerId: peer, player1Score: 80, player2Score: 120, ordinal: 2 }) },
  ] });
  replace(t, tournament, 'autoReportTournamentResult', (...args) => {
    calls.push(args.slice(2));
    if (args[2] === 'failed-series') throw new Error('One tournament is temporarily unavailable');
  });
  assert.equal(recovery.recoverProgressionTournamentReports(nk, logger), 1);
  assert.deepEqual(calls, [
    ['failed-series', owner, 45, 10, true, false, false, 1, undefined, undefined],
    ['healthy-series', peer, 80, 120, true, false, false, 2, undefined, undefined],
  ]);
});

test('auto-report rejects future ordinals and ignores committed ordinals before any bracket or score writes', () => {
  let storedCount = 2, reads = 0;
  const nk = database({
    sqlQuery: sql => {
      assert.match(sql, /^SELECT tm\.id/, 'Ordinal rejection must happen before all writes');
      reads++;
      return [{ id: 'series', status: 'ready', tournament_status: 'in_progress', series_game_count: storedCount }];
    },
    sqlExec: () => assert.fail('A stale or out-of-order report must never alter participant scores'),
  });
  assert.doesNotThrow(() => tournament.autoReportTournamentResult(nk, logger, 'series', owner, 120, 80, true, false, false, 2));
  storedCount = 0;
  assert.throws(() => tournament.autoReportTournamentResult(nk, logger, 'series', owner, 120, 80, true, false, false, 2),
    /Earlier tournament game has not been reported/);
  assert.equal(reads, 2);
});

test('accounting pause still recovers durable tournament reports and writes its runner heartbeat', t => {
  const calls = [];
  replace(t, service, 'getProgressionConfig', () => ({ applyEnabled: false, notificationsEnabled: false }));
  replace(t, service, 'reconcileProgression', () => assert.fail('Accounting is paused'));
  replace(t, tournament, 'autoReportTournamentResult', (...args) => calls.push(args.slice(2)));
  const writes = [];
  const nk = database({ sqlQuery: () => [{ id: 'series', report: JSON.stringify({ winnerId: owner,
    player1Score: 120, player2Score: 80, ordinal: 2 }) }],
    sqlExec: (sql, args) => { writes.push({ sql, args }); return { rowsAffected: 1 }; } });
  const result = JSON.parse(recovery.rpcCronProgressionReconcile({ executionMode: 'rpc' }, logger, nk, '{}'));
  assert.equal(result.enabled, false);
  assert.equal(result.tournamentReports, 1);
  assert.equal(result.processed, null);
  assert.deepEqual(result.delivery, { sent: 0, failed: 0 });
  assert.equal(calls.length, 1);
  assert.equal(writes.length, 1);
  assert.match(writes[0].sql, /INSERT INTO progression_runner_health/);
  assert.deepEqual(JSON.parse(writes[0].args[0]), result);
});
