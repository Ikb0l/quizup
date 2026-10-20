const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture, ids, logger } = require('../practice/matchmaking-fixture.cjs');
const { beforeMatchmakerAdd, onMatchmakerMatched } = require('../../build/main/matchmaker.js');
const { startQuestion, startQuestionWithMedia, endMatch } = require('../../build/main/match-helpers.js');
const { matchLoop } = require('../../build/main/match-handlers.js');

function denied(work, retryable = false) {
  assert.throws(work, error => {
    assert.equal(error.code, retryable ? 14 : 7);
    assert.equal(error.reason, retryable ? 'ranked_eligibility_unavailable' : 'ranked_account_ineligible');
    assert.equal(error.retryable, retryable);
    return true;
  });
}

test('ordinary global and topic searches reject authoritative denial and source outage before ownership', () => {
  for (const mode of ['global', 'topic']) {
    const f = fixture({ mode });
    f.nk.eligibility.set(ids[0], false);
    denied(() => f.start(0));
    assert.equal(f.owner(0), undefined);
    f.nk.eligibility.set(ids[0], true);
    f.nk.eligibilityFailure = Error('Private database details');
    denied(() => f.start(0), true);
    assert.equal(f.owner(0), undefined);
  }
});

test('native admission rechecks a newly banned search owner and ignores forged account flags', () => {
  const f = fixture();
  f.start(0);
  f.nk.eligibility.set(ids[0], false);
  denied(() => f.ticket(0, 1, { eligible: 'true', isBot: 'false', account_id: ids[1] }));
  assert.equal(f.owner(0).value.search.ticketGeneration, 0);
  f.nk.eligibility.set(ids[0], true);
  f.nk.eligibilityFailure = Error('Source offline');
  denied(() => f.ticket(0), true);
  assert.equal(f.owner(0).value.search.ticketGeneration, 0);
  f.nk.eligibilityFailure = null;
  assert.equal(f.ticket(0).stringProperties.account_id, ids[0]);
});

test('raw native ticket cannot bypass server search ownership', () => {
  const f = fixture();
  assert.throws(() => beforeMatchmakerAdd(f.ctx(0), logger, f.nk, {
    matchmakerAdd: { stringProperties: { search_protocol: '2', search_id: 'invented-search', account_id: ids[1] }, numericProperties: { search_generation: 1 } },
  }), /no longer active/);
  assert.equal(f.nk.creates.length, 0);
});

test('pair allocation checks both participants in one read after ticket admission without claiming owners', () => {
  for (const mode of ['global', 'topic']) {
    const f = fixture({ mode });
    f.start(0); f.start(1);
    const tickets = [f.ticket(0), f.ticket(1)];
    f.nk.eligibility.set(ids[1], false);
    const before = ids.map((_, index) => f.owner(index));
    f.nk.eligibilityQueries.length = 0;
    denied(() => onMatchmakerMatched({}, logger, f.nk, tickets.map((ticket, index) => f.entry(index, ticket))));
    assert.deepEqual(f.nk.eligibilityQueries.map(query => query.params), [[ids]]);
    assert.deepEqual(ids.map((_, index) => f.owner(index)), before);
    assert.equal(f.nk.creates.length, 0);
    f.nk.eligibility.set(ids[1], true);
    f.nk.eligibilityFailure = Error('Source offline');
    denied(() => onMatchmakerMatched({}, logger, f.nk, tickets.map((ticket, index) => f.entry(index, ticket))), true);
    assert.deepEqual(ids.map((_, index) => f.owner(index)), before);
    assert.equal(f.nk.creates.length, 0);
  }
});

test('learning searches, native tickets and allocation ignore ordinary ranked source outages', () => {
  const f = fixture({ mode: 'learning' });
  f.nk.eligibilityFailure = Error('Ranked source offline');
  f.start(0); f.start(1);
  const tickets = [f.ticket(0), f.ticket(1)];
  assert.equal(onMatchmakerMatched({}, logger, f.nk, tickets.map((ticket, index) => f.entry(index, ticket))), 'match-1');
  assert.equal(f.nk.eligibilityQueries.length, 0);
});

function questionFixture(overrides = {}) {
  const f = fixture();
  const statements = [], messages = [];
  f.nk.sqlExec = (sql, params = []) => { statements.push({ sql, params }); return { rowsAffected: 1 }; };
  const player = id => ({ oderId: id, username: 'Player', score: 0, streak: 0, answers: [], connected: true,
    answeredCurrent: false, isBot: false, mmr: 1000, globalMmr: 1000 });
  const state = {
    matchId: 'allocated-ranked-match', phase: 'countdown', phaseStartTick: 0, tickRate: 10,
    category: 'physics', questionsAsked: 0, currentQuestionIndex: 0, questionReadMs: 0, timePerQuestionMs: 15000,
    questions: [{ id: 'question', questionText: 'Question', options: ['A', 'B'], correctIndex: 0, difficulty: 'easy' }],
    players: Object.fromEntries(ids.map(id => [id, player(id)])), expectedPlayers: ids,
    ratingPolicy: { version: 1, mode: 'global', category: 'physics', categoryPolicyVersion: 'fixture',
      seasonId: 'legacy-v1', formulaVersion: 'fixed-30-v1', global: true, topic: true, forfeitMultiplier: 1 },
    spectators: {}, ...overrides,
  };
  for (const id of ids) f.nk.put(id, 'player_state', 'game_state', { phase: 'matched', matchId: state.matchId });
  const dispatcher = { broadcastMessage(code, payload) { messages.push({ code, payload: JSON.parse(payload) }); } };
  return { ...f, state, statements, messages, dispatcher };
}

test('ban after allocation durably cancels before any first question with zero rating and conduct effects', () => {
  const f = questionFixture();
  const originalRatings = ids.map(id => f.nk.storageRead([{ userId: id, collection: 'player_data', key: 'global_mmr' }])[0]);
  f.nk.eligibility.set(ids[1], false);
  startQuestion(f.state, 10, f.dispatcher, logger, f.nk);
  assert.equal(f.state.questionsAsked, 0);
  assert.equal(f.state.conductSuppressed, true);
  assert.equal(f.state.phase, 'ended');
  assert.equal(f.state.lastMatchEnd.reason, 'cancelled');
  assert.equal(f.state.lastMatchEnd.winnerId, null);
  assert.equal(f.state.lastMatchEnd.rematchAvailable, false);
  assert.deepEqual(f.state.lastMatchEnd.rankedAdmissionError, { retryable: false });
  assert.doesNotMatch(JSON.stringify(f.state.lastMatchEnd.rankedAdmissionError), /userId|ineligible|11111111|22222222/);
  assert.deepEqual(f.messages.filter(message => message.code === 20), []);
  assert.equal(f.nk.eligibilityQueries.length, 1);
  assert.deepEqual(f.nk.eligibilityQueries[0].params, [ids]);
  const intent = f.statements.find(statement => statement.sql.includes('INSERT INTO accepted_match_results'));
  assert.ok(intent, 'cancellation must remain durably recoverable');
  assert.equal(JSON.parse(intent.params[1]).request.endReason, 'cancelled');
  assert.deepEqual(ids.map(id => f.nk.storageRead([{ userId: id, collection: 'player_data', key: 'global_mmr' }])[0]), originalRatings);
  for (const id of ids) {
    assert.equal(f.nk.storageRead([{ userId: id, collection: 'player_state', key: 'game_state' }])[0].value.phase, 'idle');
    assert.equal(f.nk.storageRead([{ userId: id, collection: 'player_data', key: 'ranked_conduct' }]).length, 0);
    assert.equal(f.nk.storageRead([{ userId: id, collection: 'effect_receipts', key: 'ranked:' + f.state.matchId }]).length, 0);
    assert.equal(f.state.lastMatchEnd.mmrChanges[id].change, 0);
  }
});

test('preplay cancellation preserves ownership that has already moved to another match', () => {
  const f = questionFixture();
  f.nk.put(ids[0], 'player_state', 'game_state', { phase: 'playing', matchId: 'newer-match' });
  f.nk.eligibility.set(ids[1], false);
  startQuestion(f.state, 10, f.dispatcher, logger, f.nk);
  assert.equal(f.owner(0).value.matchId, 'newer-match');
  assert.equal(f.owner(0).value.phase, 'playing');
  assert.equal(f.owner(1).value.phase, 'idle');
});

test('eligibility outage before first question cancels safely; already-started games do not read the source', () => {
  const before = questionFixture();
  before.nk.eligibilityFailure = Error('Private database error');
  startQuestion(before.state, 10, before.dispatcher, logger, before.nk);
  assert.equal(before.state.questionsAsked, 0);
  assert.equal(before.state.lastMatchEnd.reason, 'cancelled');
  assert.deepEqual(before.state.lastMatchEnd.rankedAdmissionError, { retryable: true });
  assert.doesNotMatch(JSON.stringify(before.state.lastMatchEnd), /Private database/);
  const started = questionFixture({ questionsAsked: 1 });
  started.nk.eligibilityFailure = Error('Source offline after play');
  startQuestion(started.state, 20, started.dispatcher, logger, started.nk);
  assert.equal(started.state.phase, 'question');
  assert.equal(started.nk.eligibilityQueries.length, 0);
  assert.equal(started.statements.length, 0);
  assert.ok(started.messages.some(message => message.code === 20));
});

test('eligibility cancellation waits for durable acceptance and then recovers with the same zero-effect result', () => {
  const f = questionFixture();
  f.nk.eligibility.set(ids[1], false);
  const write = f.nk.sqlExec;
  let acceptAttempts = 0;
  f.nk.sqlExec = (sql, params) => {
    if (sql.includes('INSERT INTO accepted_match_results') && ++acceptAttempts === 1) throw Error('Temporary acceptance failure');
    return write(sql, params);
  };
  startQuestion(f.state, 10, f.dispatcher, logger, f.nk);
  assert.equal(f.state.completionPending, true);
  assert.equal(f.messages.some(message => message.code === 30), false);
  assert.equal(f.owner(0).value.matchId, f.state.matchId);
  assert.equal(f.owner(1).value.matchId, f.state.matchId);
  endMatch(f.state, 20, f.dispatcher, f.nk, logger);
  assert.equal(acceptAttempts, 2);
  assert.equal(f.state.lastMatchEnd.reason, 'cancelled');
  assert.deepEqual(f.state.lastMatchEnd.rankedAdmissionError, { retryable: false });
  assert.equal(f.state.questionsAsked, 0);
  assert.equal(f.owner(0).value.phase, 'idle');
  assert.equal(f.owner(1).value.phase, 'idle');
  assert.ok(f.messages.some(message => message.code === 30));
});

test('practice, learning, challenge, rematch, tournament and bot first questions retain their admission behavior', () => {
  const learningPolicy = { version: 1, mode: 'learning', category: 'physics', categoryPolicyVersion: 'fixture',
    seasonId: 'legacy-v1', formulaVersion: 'fixed-30-v1', global: false, topic: false, forfeitMultiplier: 1 };
  for (const overrides of [{ practiceMode: true }, { ratingPolicy: learningPolicy }, { isChallenge: true }, { isRematch: true }, { isTournament: true }, { botMatch: true }]) {
    const f = questionFixture(overrides);
    f.nk.eligibilityFailure = Error('Ranked source offline');
    startQuestion(f.state, 10, f.dispatcher, logger, f.nk);
    assert.equal(f.state.phase, 'question');
    assert.equal(f.nk.eligibilityQueries.length, 0);
  }
  const explicitBot = questionFixture();
  explicitBot.state.players[ids[1]].isBot = true;
  explicitBot.nk.eligibilityFailure = Error('Ranked source offline');
  startQuestion(explicitBot.state, 10, explicitBot.dispatcher, logger, explicitBot.nk);
  assert.equal(explicitBot.state.phase, 'question');
  assert.equal(explicitBot.nk.eligibilityQueries.length, 0);
});

test('ban while essential media loads is caught when both players acknowledge readiness', () => {
  const f = questionFixture();
  f.state.questions[0].image = { id: '55555555-5555-4555-8555-555555555555', width: 400, height: 300, alt: 'Diagram', essential: true };
  startQuestionWithMedia(f.state, 10, f.dispatcher, logger, f.nk);
  assert.equal(f.state.phase, 'media_ready');
  assert.equal(f.state.questionsAsked, 0);
  f.nk.eligibility.set(ids[1], false);
  const readiness = userId => ({ opCode: 24, sender: { userId }, data: JSON.stringify({ questionNumber: 1, questionId: 'question', status: 'ready' }) });
  matchLoop({}, logger, f.nk, f.dispatcher, 11, f.state, [readiness(ids[0])]);
  assert.equal(f.state.phase, 'media_ready');
  matchLoop({}, logger, f.nk, f.dispatcher, 12, f.state, [readiness(ids[1])]);
  assert.equal(f.state.phase, 'ended');
  assert.equal(f.state.questionsAsked, 0);
  assert.equal(f.state.lastMatchEnd.reason, 'cancelled');
  assert.equal(f.messages.some(message => message.code === 20), false);
});

test('a played ordinary game settles ratings normally despite a later eligibility outage or ban', () => {
  const f = questionFixture({ phase: 'question', questionsAsked: 1 });
  f.nk.eligibility.set(ids[1], false);
  f.nk.eligibilityFailure = Error('Source offline after play');
  f.nk.leaderboardRecordWrite = () => {};
  endMatch(f.state, 30, f.dispatcher, f.nk, logger, ids[0], 'forfeit');
  assert.equal(f.nk.eligibilityQueries.length, 0);
  assert.equal(f.state.lastMatchEnd.reason, 'forfeit');
  assert.equal(f.state.lastMatchEnd.winnerId, ids[0]);
  assert.equal(f.state.lastMatchEnd.mmrChanges[ids[0]].change, 30);
  assert.equal(f.state.lastMatchEnd.mmrChanges[ids[1]].change, -30);
  assert.equal(f.nk.storageRead([{ userId: ids[0], collection: 'effect_receipts', key: 'ranked:' + f.state.matchId }]).length, 1);
  assert.equal(f.nk.storageRead([{ userId: ids[1], collection: 'player_data', key: 'ranked_conduct' }])[0].value.incidents.length, 1);
});

test('season first-question retry checks eligibility before marking the reservation started', () => {
  const f = questionFixture({ phase: 'season_start', seasonStartRetryAt: Date.now() + 1000, seasonContext: {
    schemaVersion: 1, seasonId: '33333333-3333-4333-8333-333333333333', admissionId: '44444444-4444-4444-8444-444444444444', rulesHash: 'fixture',
  } });
  f.nk.eligibility.set(ids[0], false);
  startQuestion(f.state, 10, f.dispatcher, logger, f.nk);
  assert.equal(f.state.questionsAsked, 0);
  assert.equal(f.state.phase, 'ended');
  assert.equal(f.statements.some(statement => statement.sql.includes('season_start_admission')), false);
  assert.equal(f.statements.some(statement => statement.sql.includes('season_cancel_admission')), false);
  const accepted = f.statements.find(statement => statement.sql.includes('accept_season_match_completion'));
  assert.ok(accepted);
  assert.equal(JSON.parse(accepted.params[2]).reason, 'cancelled');
  assert.equal(JSON.parse(accepted.params[2]).playedQuestions, 0);
});

test('a lost acknowledgement of durable season start still cancels zero-play with the trusted admission marker', () => {
  const f = questionFixture({ seasonContext: {
    schemaVersion: 1, seasonId: '33333333-3333-4333-8333-333333333333', admissionId: '44444444-4444-4444-8444-444444444444', rulesHash: 'fixture',
  } });
  const sqlExec = f.nk.sqlExec;
  let startCommitted = false;
  f.nk.sqlExec = (sql, params) => {
    if (sql.includes('season_start_admission')) { startCommitted = true; throw Error('Start committed but acknowledgement lost'); }
    return sqlExec(sql, params);
  };
  startQuestion(f.state, 10, f.dispatcher, logger, f.nk);
  assert.equal(startCommitted, true);
  assert.equal(f.state.phase, 'season_start');
  assert.equal(f.state.questionsAsked, 0);
  f.nk.eligibility.set(ids[1], false);
  startQuestion(f.state, 20, f.dispatcher, logger, f.nk);
  assert.equal(f.state.lastMatchEnd.reason, 'cancelled');
  assert.equal(f.state.questionsAsked, 0);
  const accepted = f.statements.find(statement => statement.sql.includes('accept_season_match_completion'));
  assert.ok(accepted);
  const input = JSON.parse(accepted.params[1]);
  assert.equal(input.state.questionsAsked, 0);
  assert.deepEqual(input.state.rankedAdmissionError, { retryable: false });
  assert.equal(JSON.parse(accepted.params[2]).playedQuestions, 0);
  assert.equal(f.messages.some(message => message.code === 20), false);
});
