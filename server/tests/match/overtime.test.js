const test = require('node:test');
const assert = require('node:assert/strict');
const { createOvertimeRules, initializeMatchQuestions, advanceOvertime, getMatchStageMetadata } = require('../../build/main/match-overtime.js');
const { selectQuestionsFromList, buildQuestionPayload, buildRoundIntroPayload, sendMatchStateSnapshot, handleAnswer, startQuestion } = require('../../build/main/match-helpers.js');
const { matchLoop, matchJoin } = require('../../build/main/match-handlers.js');

const logger = { info() {}, warn() {}, error() {}, debug() {} };
const questions = count => Array.from({ length: count }, (_, i) => ({ id: `q-${i}`, questionText: `Question ${i}`, options: ['A', 'B'], correctIndex: 0, difficulty: 'medium' }));
function fixture(regulation = 7, enabled = true) {
  const state = { matchId: 'overtime-test', phase: 'reveal', category: 'science', tickRate: 5,
    questionsPerMatch: regulation, overtime: createOvertimeRules(regulation, enabled), currentQuestionIndex: 0,
    phaseStartTick: 0, roundIntroMs: 1200, questionReadMs: 2000, timePerQuestionMs: 15000, revealDelayMs: 1000,
    players: { a: { oderId: 'a', score: 300, streak: 3, answers: [], connected: true }, b: { oderId: 'b', score: 300, streak: 1, answers: [], connected: true } }, spectators: {} };
  initializeMatchQuestions(state, questions(regulation + (enabled ? 15 : 0)));
  const messages = [];
  const dispatcher = { broadcastMessage(code, payload, recipients) { messages.push({ code, payload: JSON.parse(payload), recipients }); } };
  return { state, dispatcher, messages };
}
function finishBlock(state) { state.currentQuestionIndex = state.questions.length; state.revealedQuestionCount = state.questions.length; }

test('ties append complete blocks of 3, then 5, then 7 without revealing reserves or changing identities', () => {
  const { state } = fixture();
  assert.equal(state.questions.length, 7);
  assert.equal(state.overtimeReserveQuestions.length, 15);
  const expected = [10, 15, 22];
  expected.forEach((length, index) => {
    finishBlock(state);
    assert.equal(advanceOvertime(state), 'started');
    assert.equal(state.questions.length, length);
    assert.equal(state.players.a.score, 300);
    assert.equal(state.players.a.streak, 0);
    assert.equal(state.players.b.streak, 0);
    assert.equal(state.players.a.peakStreak, 3);
    const metadata = getMatchStageMetadata(state);
    assert.equal(metadata.stage, 'overtime');
    assert.equal(metadata.overtimeBlock, index + 1);
    assert.equal(metadata.blockQuestionNumber, 1);
    assert.equal(metadata.blockLength, [3, 5, 7][index]);
    assert.equal(metadata.lastQuestionOfStage, false);
    assert.equal(new Set(state.questions.map(question => question.id)).size, length);
  });
  finishBlock(state);
  assert.equal(advanceOvertime(state), 'finished');
  assert.equal(state.questions.length, 22);
  assert.equal(getMatchStageMetadata(state).absoluteQuestionNumber, 22);
  assert.equal(getMatchStageMetadata(state).lastQuestionOfStage, true);
});

test('overtime only evaluates a fully revealed tied boundary, and never starts for legacy/practice rules', () => {
  const { state } = fixture();
  assert.equal(advanceOvertime(state), 'finished');
  state.currentQuestionIndex = 7;
  assert.equal(advanceOvertime(state), 'finished');
  state.revealedQuestionCount = 7;
  state.players.b.score++;
  assert.equal(advanceOvertime(state), 'finished');
  const legacy = fixture(7, false).state;
  finishBlock(legacy);
  assert.equal(advanceOvertime(legacy), 'finished');
  assert.equal(legacy.overtimeReserveQuestions.length, 0);
});

test('a duplicate or missing overtime reserve fails closed instead of repeating content', () => {
  for (const corrupted of [[], [{ id: 'q-0' }, { id: 'next' }, { id: 'last' }]]) {
    const { state } = fixture();
    finishBlock(state);
    state.overtimeReserveQuestions = corrupted;
    assert.equal(advanceOvertime(state), 'unavailable');
    assert.equal(state.questions.length, 7);
    assert.equal(state.overtime.blockIndex, 0);
  }
  assert.throws(() => initializeMatchQuestions(fixture().state, Array(22).fill(questions(1)[0])), /Repeated/);
  assert.throws(() => createOvertimeRules(986, true), /limit/);
  assert.equal(createOvertimeRules(985, true).regulationQuestions, 985);
});

test('selection never repeats duplicate question rows, even when recent history covers the entire bank', () => {
  const bank = questions(22);
  const selected = selectQuestionsFromList('science', bank.concat(bank), {}, logger, bank.map(q => q.id), 22, false);
  assert.equal(selected.length, 22);
  assert.equal(new Set(selected.map(q => q.id)).size, 22);
  assert.equal(selectQuestionsFromList('science', Array(22).fill(bank[0]), {}, logger, [], 22, false).length, 1);
});

test('match loop advances into overtime before completion acceptance and question packets keep a monotonic number', () => {
  const { state, dispatcher, messages } = fixture();
  state.currentQuestionIndex = 6;
  state.revealedQuestionCount = 7;
  state.questionsAsked = 7;
  const nk = { sqlExec() { throw new Error('Must not settle at tied regulation boundary'); } };
  matchLoop({}, logger, nk, dispatcher, 5, state, []);
  assert.equal(state.phase, 'round_intro');
  assert.equal(state.currentQuestionIndex, 7);
  assert.equal(state.completionAccepted, undefined);
  const intro = messages.at(-1).payload;
  assert.equal(intro.questionNumber, 8);
  assert.equal(intro.totalQuestions, 10);
  assert.equal(intro.overtimeBlock, 1);
  assert.equal(intro.blockQuestionNumber, 1);
  startQuestion(state, 20, dispatcher, logger);
  const question = buildQuestionPayload(state, 20);
  assert.equal(question.stage, 'overtime');
  assert.equal(question.question.id, 'q-7');
  assert.deepEqual(question.question.options, []);
  handleAnswer(state, 'a', 0, 31, dispatcher, logger, 7, 'q-6');
  assert.equal(state.players.a.answers.length, 0);
  assert.equal(state.players.a.answeredCurrent, false);
});

for (const introMs of [0, 1200]) for (const regulation of [1, 2]) {
  test(`managed tournament records question two in ${regulation === 1 ? 'overtime' : 'regulation'} with ${introMs}ms intro`, () => {
    const {state, dispatcher} = fixture(regulation);
    Object.assign(state, { roundIntroMs: introMs, questionsAsked: 1, revealedQuestionCount: 1,
      isTournament: true, tournamentMatchId: 'series', tournamentOperationsEnabled: true });
    const exposures = [];
    const nk = {sqlQuery(sql, params) {
      assert.match(sql, /tournament_operations_question/);
      exposures.push(params);
      return [{accepted:true}];
    }};
    matchLoop({}, logger, nk, dispatcher, 5, state, []);
    if (introMs) {
      assert.equal(state.phase, 'round_intro');
      matchLoop({}, logger, nk, dispatcher, 11, state, []);
    }
    assert.equal(state.phase, 'question');
    assert.equal(state.currentQuestionIndex, 1);
    assert.deepEqual(exposures, [['series', state.matchId, 'q-1']]);
  });
}

test('reconnect and spectator intros carry the same stage and suppress replay cues', () => {
  const { state, dispatcher, messages } = fixture();
  finishBlock(state); advanceOvertime(state);
  state.phase = 'round_intro'; state.phaseStartTick = 50;
  const live = buildRoundIntroPayload(state, 52);
  sendMatchStateSnapshot(state, 52, dispatcher, { userId: 'spectator', sessionId: 'watch' });
  const snapshot = messages.at(-1).payload;
  for (const key of ['stage', 'regulationQuestions', 'overtimeBlock', 'blockQuestionNumber', 'blockLength', 'absoluteQuestionNumber']) assert.equal(snapshot[key], live[key]);
  assert.equal(snapshot.authoritativeSnapshot, true);
  assert.equal(snapshot.totalQuestions, 10);
  assert.equal('overtimeReserveQuestions' in snapshot, false);
});

test('a tournament only retains a bounded copied reserve after starting', () => {
  const ids = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'];
  const state = { matchId: 'tournament-ot', category: 'science', phase: 'waiting', players: {}, expectedPlayers: ids,
    isTournament: true, tournamentMatchId: 'fixture', questionPoolQuestions: questions(200),
    questionsPerMatch: 7, overtime: createOvertimeRules(7, true), countdownSeconds: 1, tickRate: 5 };
  const nk = { usersGetId: requested => requested.map(userId => ({ userId, username: userId })), storageRead: () => [],
    storageWrite() {}, sqlQuery: () => [], sqlExec: () => ({ rowsAffected: 1 }) };
  matchJoin({}, logger, nk, { broadcastMessage() {} }, 1, state, ids.map(userId => ({ userId, username: userId, sessionId: userId })));
  assert.equal(state.phase, 'countdown');
  assert.equal(state.questionPoolQuestions, null);
  assert.equal(state.questions.length, 7);
  assert.equal(state.overtimeReserveQuestions.length, 15);
  assert.equal(new Set(state.questions.concat(state.overtimeReserveQuestions).map(q => q.id)).size, 22);
});

test('reserving overtime questions preserves the existing regulation difficulty mix', () => {
  const ids = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'];
  const bank = questions(90);
  bank.forEach((question, index) => { question.difficulty = ['easy', 'medium', 'hard'][index % 3]; });
  const state = { matchId: 'difficulty-ot', category: 'science', phase: 'waiting', players: {}, expectedPlayers: ids,
    questionPoolQuestions: bank, questionsPerMatch: 7, overtime: createOvertimeRules(7, true), countdownSeconds: 1, tickRate: 5 };
  const nk = { usersGetId: requested => requested.map(userId => ({ userId, username: userId })), storageRead: () => [],
    storageWrite() {}, sqlQuery: () => [], sqlExec: () => ({ rowsAffected: 1 }) };
  matchJoin({}, logger, nk, { broadcastMessage() {} }, 1, state, ids.map(userId => ({ userId, username: userId, sessionId: userId })));
  assert.deepEqual(['easy', 'medium', 'hard'].map(difficulty => state.questions.filter(q => q.difficulty === difficulty).length), [2, 3, 2]);
  assert.equal(state.overtimeReserveQuestions.length, 15);
  assert.equal(new Set(state.questions.concat(state.overtimeReserveQuestions).map(q => q.id)).size, 22);
});
