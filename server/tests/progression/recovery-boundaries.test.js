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
const completion = require('../../build/main/match-completion.js');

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

test('accepted completion freezes the progression source clock before live and delayed recovery', t => {
  const time = clock(t);
  const saved = [], writes = [], insertSql = [];
  const nk = database({ sqlExec: (sql, args) => {
    insertSql.push(sql); saved.push(JSON.parse(args[1])); return { rowsAffected: 1 };
  } });
  replace(t, service, 'captureProgressionSources', (...args) => {
    writes.push(structuredClone(args[2]));
    return capturedRecords(...args);
  });
  const state = runtime({ progressionQuestionFacts: [{ questionId, itemId: 'item-reading',
    topicId: topic, topicName: 'Reading', contentHash: 'frozen', index: 0 }] });
  completion.acceptMatchCompletion(state, 25, nk, owner, 'completed');
  assert.equal(saved.length, 1);
  assert.match(insertSql[0], /retry_at[\s\S]*30 seconds/,
    'the recovery runner must not race a newly accepted live settlement');
  assert.equal(saved[0].state.completedAtMs, time.now());
  assert.equal(saved[0].state.progressionCompletedAtMs, time.now());
  time.advance(21);
  sources.prepareProgressionCompletion(state, outcome, nk, logger);
  time.advance(30_000);
  sources.prepareProgressionCompletion(saved[0].state, outcome, nk, logger);
  assert.equal(writes.length, 2);
  assert.deepEqual(writes[1], writes[0], 'recovery must preserve every source fact and hash');
  assert.equal(writes[1][0].completedAtMs, saved[0].state.completedAtMs);
});

test('legacy accepted intent reuses its already captured source clock on recovery', t => {
  const time = clock(t);
  const state = runtime({ completedAtMs: time.now(), progressionQuestionFacts: [{ questionId,
    itemId: 'item-reading', topicId: topic, topicName: 'Reading', contentHash: 'frozen', index: 0 }] });
  const capturedAt = state.completedAtMs + 4;
  state.progressionCompletedAtMs = capturedAt;
  const nk = database();
  const captured = sources.buildProgressionSources(state, outcome, nk);
  delete state.progressionCompletedAtMs;
  const intent = { state: structuredClone(state), request: { tick: 25, forcedWinnerId: owner, endReason: 'completed' } };
  const queries = [], replayed = [];
  let claimed = false;
  nk.sqlQuery = (sql, args) => {
    queries.push({ sql, args });
    if (sql.includes('FROM progression_sources')) return [{ completed_at_ms: capturedAt }];
    if (claimed) return [];
    claimed = true;
    return [{ input: JSON.stringify(intent) }];
  };
  time.advance(30_000);
  const recovered = completion.recoverMatchCompletions(nk, logger, rebuilt => {
    replayed.push(sources.buildProgressionSources(rebuilt, outcome, nk));
    rebuilt.completionPending = false;
  });
  assert.equal(recovered, 1);
  assert.equal(queries.filter(q => q.sql.includes('FROM progression_sources')).length, 1);
  assert.deepEqual(replayed[0], captured, 'pre-upgrade source hashes must remain idempotent');
});

test('recovery leaves inconsistent legacy source clocks pending for review', t => {
  clock(t);
  let claimed = false, settled = false, warnings = [];
  const state = runtime({ completedAtMs: Date.now() - 100 });
  const nk = database({ sqlQuery: sql => {
    if (sql.includes('FROM progression_sources')) return [{ completed_at_ms: state.completedAtMs + 1 },
      { completed_at_ms: state.completedAtMs + 2 }];
    if (claimed) return [];
    claimed = true;
    return [{ input: JSON.stringify({ state, request: { tick: 25 } }) }];
  } });
  const recovered = completion.recoverMatchCompletions(nk, { ...logger, warn: message => warnings.push(message) },
    () => { settled = true; });
  assert.equal(recovered, 0);
  assert.equal(settled, false);
  assert.ok(warnings.some(message => message.includes('Inconsistent captured progression completion clocks')));
});

test('deadline-bound completion recovery leaves unclaimed work for the next cron tick', t => {
  const time = clock(t);
  let claimed = 0, settled = 0;
  const nk = database({ sqlQuery: () => {
    if (claimed === 10) return [];
    claimed++;
    return [{ input: { state: runtime({ matchId: 'pending-' + claimed, progressionContext: null }),
      request: { tick: 25 } } }];
  } });
  const recovered = completion.recoverMatchCompletions(nk, logger, state => {
    settled++;
    state.completionPending = false;
    time.advance(1200);
  }, time.now() + 2000);
  assert.equal(recovered, 2);
  assert.equal(settled, 2);
  assert.equal(claimed, 2, 'unstarted intents must not be leased by this cron call');
});

test('cron skips unstarted phases near its HTTP deadline and still records a heartbeat', t => {
  const time = clock(t);
  const statements = [];
  replace(t, completion, 'recoverMatchCompletions', () => { time.advance(6300); return 1; });
  replace(t, service, 'getProgressionConfig', () => ({ applyEnabled: true, notificationsEnabled: true }));
  replace(t, service, 'reconcileProgression', () => { assert.fail('Accounting should wait for the next cron tick'); });
  const nk = database({ sqlQuery: () => { assert.fail('A new phase should not start near the deadline'); },
    sqlExec: (sql, args) => { statements.push({ sql, args }); return { rowsAffected: 1 }; } });
  const result = JSON.parse(recovery.rpcCronProgressionReconcile({ executionMode: 'rpc' }, logger, nk, ''));
  assert.equal(result.recoveredMatches, 1);
  assert.equal(result.tournamentReports, 0);
  assert.equal(result.processed, null);
  assert.equal(result.delivery, null);
  assert.equal(statements.length, 1);
  assert.match(statements[0].sql, /progression_runner_health/);
});

test('cron keeps a full accounting batch allowance before the HTTP deadline', t => {
  const time = clock(t);
  const heartbeats = [];
  replace(t, completion, 'recoverMatchCompletions', () => { time.advance(2600); return 0; });
  replace(t, service, 'getProgressionConfig', () => ({ applyEnabled: true, notificationsEnabled: false }));
  replace(t, service, 'reconcileProgression', () => assert.fail('A two-second batch cannot fit safely'));
  const nk = database({ sqlQuery: () => [], sqlExec: (sql, args) => {
    if (sql.includes('progression_runner_health')) heartbeats.push(JSON.parse(args[0]));
    return { rowsAffected: 1 };
  } });
  const result = JSON.parse(recovery.rpcCronProgressionReconcile({ executionMode: 'rpc' }, logger, nk, ''));
  assert.equal(result.processed, null);
  assert.equal(heartbeats.length, 1);
});

test('cron drains several ordered 50-source batches but stops before its HTTP deadline', t => {
  const time = clock(t);
  const limits = [], heartbeats = [];
  replace(t, completion, 'recoverMatchCompletions', () => 0);
  replace(t, service, 'getProgressionConfig', () => ({ applyEnabled: true, notificationsEnabled: false }));
  replace(t, service, 'reconcileProgression', (_nk, limit, deadline) => {
    limits.push(limit);
    assert.equal(limit, 50, 'each fresh selection retains the per-user ordering bound');
    assert.ok(time.now() + 500 < deadline);
    time.advance(1200);
    return { processed: 50, applied: 50, ineligible: 0, retries: 0,
      reviewRequired: 0, pending: 300 - limits.length * 50, paused: false };
  });
  const nk = database({ sqlQuery: () => [], sqlExec: (sql, args) => {
    if (sql.includes('progression_runner_health')) heartbeats.push(JSON.parse(args[0]));
    return { rowsAffected: 1 };
  } });
  const result = JSON.parse(recovery.rpcCronProgressionReconcile({ executionMode: 'rpc' }, logger, nk, ''));
  assert.deepEqual(limits, [50, 50, 50]);
  assert.equal(result.processed.applied, 150);
  assert.equal(result.processed.batches, 3);
  assert.equal(result.processed.pending, 150);
  assert.equal(heartbeats.length, 1);

  limits.length = 0;
  service.reconcileProgression = (_nk, limit) => {
    limits.push(limit); time.advance(6100);
    return { processed: 50, applied: 50, ineligible: 0, retries: 0,
      reviewRequired: 0, pending: 250, paused: false };
  };
  const budgeted = JSON.parse(recovery.rpcCronProgressionReconcile({ executionMode: 'rpc' }, logger, nk, ''));
  assert.deepEqual(limits, [50]);
  assert.equal(budgeted.processed.batches, 1);
});

test('deadline-bound accounting leaves an interrupted source queued without recording a false attempt', t => {
  const time = clock(t);
  const writes = [];
  const nk = database({ sqlQuery: sql => {
    if (sql.includes("to_regclass('progression_control')")) return [{ present: true }];
    if (sql.includes('progression_get_config()')) return [{ result: JSON.stringify({ epochId: 'test', applyEnabled: true }) }];
    if (sql.includes('ORDER BY s.next_attempt_at')) return [{ id: 'queued-source', attempts: 0 }];
    if (sql.includes('SELECT apply_progression_source')) {
      time.advance(4600);
      throw new Error('failed to exec db query: context canceled');
    }
    assert.fail('A canceled context must not run later SQL: ' + sql);
  },
  sqlExec: sql => { writes.push(sql); return { rowsAffected: 1 }; } });
  const result = service.reconcileProgression(nk, 50, time.now() + 5000);
  assert.equal(result.interrupted, true);
  assert.equal(result.processed, 0);
  assert.equal(result.retries, 0);
  assert.deepEqual(writes, [], 'a canceled request must not increment attempts or write health');
});

test('deadline-bound accounting defers its heartbeat to cron while public accounting still retries failures', t => {
  clock(t);
  const writes = [];
  const nk = database({ sqlQuery: sql => {
    if (sql.includes("to_regclass('progression_control')")) return [{ present: true }];
    if (sql.includes('progression_get_config()')) return [{ result: JSON.stringify({ epochId: 'test', applyEnabled: true }) }];
    if (sql.includes('ORDER BY s.next_attempt_at')) return [{ id: 'queued-source', attempts: 0 }];
    if (sql.includes('SELECT apply_progression_source')) throw new Error('temporary database failure');
    if (sql.includes('SELECT count(*) count')) return [{ count: 1 }];
    assert.fail('Unexpected accounting SQL: ' + sql);
  },
  sqlExec: sql => { writes.push(sql); return { rowsAffected: 1 }; } });
  const budgeted = service.reconcileProgression(nk, 50, Date.now() + 5000);
  assert.equal(budgeted.retries, 1);
  assert.equal(writes.filter(sql => sql.includes('UPDATE progression_sources')).length, 1);
  assert.equal(writes.filter(sql => sql.includes('progression_runner_health')).length, 0);
  writes.length = 0;
  const publicResult = service.reconcileProgression(nk, 50);
  assert.equal(publicResult.retries, 1);
  assert.equal(writes.filter(sql => sql.includes('UPDATE progression_sources')).length, 1);
  assert.equal(writes.filter(sql => sql.includes('progression_runner_health')).length, 1);
});

test('cron does not run later SQL phases after an interrupted accounting source', t => {
  clock(t);
  replace(t, completion, 'recoverMatchCompletions', () => 0);
  replace(t, service, 'getProgressionConfig', () => ({ applyEnabled: true, notificationsEnabled: false }));
  replace(t, service, 'reconcileProgression', () => ({ processed: 0, applied: 0, ineligible: 0,
    retries: 0, reviewRequired: 0, pending: 0, paused: false, interrupted: true }));
  const nk = database({ sqlQuery: () => [], sqlExec: () => assert.fail('Canceled context cannot accept a heartbeat') });
  const result = JSON.parse(recovery.rpcCronProgressionReconcile({ executionMode: 'rpc' }, logger, nk, ''));
  assert.equal(result.processed.batches, 1);
  assert.equal(result.processed.retries, 0);
});

test('accepted intents without a progression clock reuse their durable completion time', t => {
  const time = clock(t);
  const state = runtime({ completedAtMs: time.now(), progressionQuestionFacts: [{ questionId,
    itemId: 'item-reading', topicId: topic, topicName: 'Reading', contentHash: 'frozen', index: 0 }] });
  time.advance(30_000);
  const rebuilt = sources.buildProgressionSources(state, outcome, database());
  assert.equal(state.progressionCompletedAtMs, state.completedAtMs);
  assert.equal(rebuilt[0].completedAtMs, state.completedAtMs);
});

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

test('cancelled tournament attempts cannot report a result or consume the replacement game identity', () => {
  const nk = database();
  const state = pendingTournament({
    progressionCompletedAtMs: 2000,
    progressionQuestionFacts: [{questionId, itemId: 'item-reading', topicId: topic, index: 0}],
  });
  for (const reason of ['all_disconnected','waiting_timeout','insufficient_questions','media_unavailable',
    'terminated','tournament_cancelled','configuration_unavailable','ranked_reset','cancelled','unknown']) {
    for (const score of [80, 120]) {
      state.players[owner].score = score;
      const cancelled = sources.buildProgressionSources(state, {winnerId: null, reason}, nk);
      assert.equal(cancelled.length, 2);
      assert.ok(cancelled.every(s => s.facts.tournamentReport === null));
      const next = {...state, matchId: 'replacement-runtime'};
      const played = sources.buildProgressionSources(next, outcome, nk);
      assert.notEqual(played[0].logicalSourceId, cancelled[0].logicalSourceId);
      assert.deepEqual(played, sources.buildProgressionSources(next, outcome, nk));
      assert.equal(played[0].facts.tournamentReport.runtimeId, next.matchId);
      assert.equal(played[0].facts.tournamentReport.ordinal, 2);
    }
  }
});

test('recovery preserves pre-upgrade captures only for the same runtime, owner and ordinal', () => {
  const state = pendingTournament({ recoveringCompletion: true,
    progressionQuestionFacts: [{questionId, itemId: 'item-reading', topicId: topic, index: 0}] });
  const nk = database({ sqlQuery(sql, args) {
    assert.match(sql, /match_id=\$2/);
    assert.deepEqual(args, ['recovery-test', state.matchId, 'tournament:series:game:2', [owner, peer]]);
    return [{user_id:owner}];
  }});
  assert.deepEqual(sources.buildProgressionSources(state, outcome, nk).map(s=>s.userId), [peer]);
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

test('a queued report cannot override a cancelled outcome on live retry', () => {
  const state = pendingTournament({lastMatchEnd:{reason:'terminated'}, progressionCaptured:[]});
  const nk = database({ sqlQuery: () => assert.fail('cancellation cannot enter result handling') });
  helpers.flushProgressionTournamentResult(state, nk, logger);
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
  const nk = database({ sqlQuery: sql => {
    assert.match(sql, /s\.captured_at<=NOW\(\)-INTERVAL '30 seconds'/,
      'durable recovery must give live settlement its initial retry window');
    return [
    { id: 'failed-series', report: JSON.stringify({ winnerId: owner, player1Score: 45, player2Score: 10, ordinal: 1 }) },
    { id: 'healthy-series', report: JSON.stringify({ winnerId: peer, player1Score: 80, player2Score: 120, ordinal: 2 }) },
    ];
  } });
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

test('durable tournament report waits until both completed-match owners can be released', t => {
  const records = new Map([owner, peer].map(id => [id, { value: { phase: 'playing', matchId: 'old-runtime' }, version: 'v1' }]));
  const reports = [];
  let writeBlocked = true;
  const nk = database({
    sqlQuery: () => [{ id: 'series', match_id: 'old-runtime', user_id: owner, opponent_id: peer,
      report: JSON.stringify({ winnerId: owner, player1Score: 45, player2Score: 10, ordinal: 1 }) }],
    storageRead: requests => [records.get(requests[0].userId)],
    storageWrite: requests => {
      if (writeBlocked && requests[0].userId === peer) throw new Error('Temporary owner version conflict');
      records.set(requests[0].userId, { value: requests[0].value, version: 'v2' });
    },
  });
  replace(t, tournament, 'autoReportTournamentResult', (...args) => reports.push(args));
  assert.equal(recovery.recoverProgressionTournamentReports(nk, logger), 0);
  assert.equal(records.get(peer).value.phase, 'playing');
  assert.equal(reports.length, 0);
  writeBlocked = false;
  assert.equal(recovery.recoverProgressionTournamentReports(nk, logger), 1);
  assert.equal(records.get(peer).value.phase, 'idle');
  assert.equal(reports.length, 1);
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
