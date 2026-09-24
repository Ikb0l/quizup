const test = require('node:test');
const assert = require('node:assert/strict');
const { handleAnswer, canOfferRematch } = require('../../build/main/match-helpers.js');
const { matchLoop } = require('../../build/main/match-handlers.js');
const logger = { info() {}, warn() {}, error() {}, debug() {} };
const player = id => ({ oderId: id, username: id, score: 0, streak: 0, answers: [], connected: true, answeredCurrent: false });
function setup(overrides = {}) {
  const messages = [];
  const dispatcher = { broadcastMessage: (code, data, recipients) => messages.push({ code, data: JSON.parse(data), recipients }) };
  const state = { phase: 'question', tickRate: 10, questionStartTick: 0, phaseStartTick: 0,
    currentQuestionIndex: 1, questions: [null, { id: 'q2', options: ['A', 'B', 'C'], correctIndex: 1 }],
    players: { u1: player('u1'), u2: player('u2') }, timePerQuestionMs: 15000, questionReadMs: 2000, ...overrides };
  return { state, dispatcher, messages };
}
test('delayed answers cannot select an option in another round', () => {
  for (const [round, id] of [[1, 'q1'], [2, 'q1'], [1, 'q2']]) {
    const { state, dispatcher, messages } = setup();
    handleAnswer(state, 'u1', 1, 10, dispatcher, logger, round, id);
    assert.equal(state.players.u1.answeredCurrent, false);
    assert.equal(state.players.u1.score, 0);
    assert.equal(messages.length, 0);
  }
});
test('accepted answers are scored once and acknowledgement does not disclose the choice', () => {
  const { state, dispatcher, messages } = setup();
  handleAnswer(state, 'u1', 1, 10, dispatcher, logger, 2, 'q2');
  const score = state.players.u1.score;
  assert.ok(score > 0);
  handleAnswer(state, 'u1', 0, 11, dispatcher, logger, 2, 'q2');
  assert.equal(state.players.u1.score, score);
  assert.equal(state.players.u1.answers.length, 1);
  assert.deepEqual(messages, [{ code: 11, data: { userId: 'u1', questionNumber: 2 }, recipients: undefined }]);
});
test('flagged answer acknowledgements also keep choices private', () => {
  for (const tick of [0, 180]) {
    const { state, dispatcher, messages } = setup();
    handleAnswer(state, 'u1', 1, tick, dispatcher, logger, 2, 'q2');
    assert.equal(state.players.u1.score, 0);
    assert.equal(messages[0].code, 11);
    assert.equal(Object.hasOwn(messages[0].data, 'answerIndex'), false);
  }
});
test('rematch requires two connected human players outside practice and tournaments', () => {
  const { state } = setup();
  assert.equal(canOfferRematch(state), true);
  for (const overrides of [{ practiceMode: true }, { isTournament: true }, { botMatch: true }, { botId: 'u2' },
    { players: { u1: player('u1') } }, { players: { ...state.players, u2: { ...player('u2'), connected: false } } },
    { players: { ...state.players, u2: { ...player('u2'), isBot: true } } }]) {
    assert.equal(canOfferRematch({ ...state, ...overrides }), false);
  }
});
test('both players agreeing creates one rematch, even with duplicate requests', () => {
  const { state, dispatcher, messages } = setup({ phase: 'ended', category: 'science', lastMatchEnd: { rematchAvailable: true, rematchExpiresAt: Date.now() + 20000 } });
  const created = [];
  const nk = { matchCreate: (handler, params) => { created.push({ handler, params }); return 'new-match'; } };
  const request = userId => ({ opCode: 40, sender: { userId }, data: '{}' });
  matchLoop({}, logger, nk, dispatcher, 1, state, [request('u1')]);
  assert.equal(created.length, 0);
  matchLoop({}, logger, nk, dispatcher, 2, state, [request('u2'), request('u1')]);
  assert.equal(created.length, 1);
  assert.equal(created[0].params.player1, 'u1');
  assert.equal(created[0].params.player2, 'u2');
  assert.equal(created[0].params.category, 'science');
  assert.ok(messages.some(message => message.code === 42 && message.data.matchId === 'new-match'));
});
test('expired and departed-opponent rematch requests fail without creating matches', () => {
  for (const expired of [true, false]) {
    const { state, dispatcher, messages } = setup({ phase: 'ended', lastMatchEnd: { rematchAvailable: true, rematchExpiresAt: Date.now() + (expired ? -1 : 20000) } });
    if (!expired) state.players.u2.connected = false;
    matchLoop({}, logger, { matchCreate() { assert.fail('Must not create a rematch'); } }, dispatcher, 1, state, [{ opCode: 40, sender: { userId: 'u1' }, data: '{}' }]);
    assert.equal(messages[0].code, 43);
    assert.deepEqual(messages[0].recipients, [{ userId: 'u1' }]);
  }
});
