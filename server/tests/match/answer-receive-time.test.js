const test = require('node:test');
const assert = require('node:assert/strict');
const { handleAnswer, startQuestion, publishQuestionOptions } = require('../../build/main/match-helpers.js');
const { matchLoop } = require('../../build/main/match-handlers.js');

const NOW = 1_800_000_000_000;
const logger = { info() {}, warn() {}, error() {}, debug() {} };

function atFixedTime(run) {
  const originalNow = Date.now;
  Date.now = () => NOW;
  try { run(); } finally { Date.now = originalNow; }
}

function fixture(overrides = {}) {
  const messages = [];
  const player = id => ({ oderId: id, username: id, score: 0, streak: 0, answers: [], connected: true, answeredCurrent: false });
  const state = {
    phase: 'question', tickRate: 10, phaseStartTick: 100, questionStartTick: 100,
    questionShownTick: 80, currentQuestionIndex: 0, questionsAsked: 1,
    questions: [{ id: 'q1', options: ['A', 'B'], correctIndex: 1 }],
    players: { u1: player('u1'), u2: player('u2') },
    timePerQuestionMs: 15000, questionReadMs: 2000,
    questionShownAtMs: NOW - 18000, answersOpenAtMs: NOW - 16000,
    answerDeadlineMs: NOW - 1000, optionsBroadcast: true,
    optionsBroadcastAtMs: NOW - 16000,
    ...overrides,
  };
  const dispatcher = { broadcastMessage(code, payload) { messages.push({ code, data: JSON.parse(payload) }); } };
  return { state, dispatcher, messages };
}

for (const tickRate of [5, 10]) test(`at ${tickRate} Hz a server-received answer queued past the processing deadline keeps its original speed and score`, () => atFixedTime(() => {
  const { state, dispatcher } = fixture({ tickRate, phaseStartTick: 10 * tickRate,
    questionStartTick: 10 * tickRate, questionShownTick: 8 * tickRate });
  handleAnswer(state, 'u1', 1, 27 * tickRate, dispatcher, logger, 1, 'q1', NOW - 15000);
  assert.equal(state.players.u1.answers[0].timeMs, 1000);
  assert.equal(state.players.u1.answers[0].correct, true);
  assert.equal(state.players.u1.answers[0].flagged, undefined);
  assert.equal(state.players.u1.score, 150);
}));

test('five and ten Hz award identical points at every received-time speed boundary', () => atFixedTime(() => {
  for (const [timeMs, speed] of [[3000, 50], [3001, 35], [5000, 35], [5001, 20],
    [8000, 20], [8001, 10], [10000, 10], [10001, 0]]) {
    const answers = [5, 10].map(tickRate => {
      const { state, dispatcher } = fixture({ tickRate, questionStartTick: 10 * tickRate,
        questionShownTick: 8 * tickRate });
      handleAnswer(state, 'u1', 1, 27 * tickRate, dispatcher, logger, 1, 'q1', state.answersOpenAtMs + timeMs);
      const answer = state.players.u1.answers[0];
      assert.equal(answer.timeMs, timeMs);
      assert.equal(answer.scoreGained, 100 + speed);
      return answer;
    });
    assert.deepEqual(answers[0], answers[1]);
  }
}));

test('matchLoop forwards Nakama receiveTimeMs before the overdue question reveals', () => atFixedTime(() => {
  const { state, dispatcher, messages } = fixture();
  const result = matchLoop({}, logger, {}, dispatcher, 270, state, [{
    opCode: 10, sender: { userId: 'u1' }, receiveTimeMs: NOW - 15000,
    data: JSON.stringify({ answerIndex: 1, questionNumber: 1, questionId: 'q1' }),
  }]);
  assert.equal(result.state.phase, 'reveal');
  assert.equal(state.players.u1.answers[0].timeMs, 1000);
  assert.equal(state.players.u1.answers[0].correct, true);
  assert.equal(state.players.u2.answers[0].flagged, 'timeout');
  assert.ok(messages.some(message => message.code === 21));
}));

test('a receipt at the deadline is too late and a revealed question stays closed', () => atFixedTime(() => {
  const { state, dispatcher } = fixture();
  handleAnswer(state, 'u1', 1, 270, dispatcher, logger, 1, 'q1', NOW - 1000);
  assert.equal(state.players.u1.answers[0].flagged, 'too_slow');
  const revealed = fixture({ phase: 'reveal' });
  handleAnswer(revealed.state, 'u1', 1, 270, revealed.dispatcher, logger, 1, 'q1', NOW - 15000);
  assert.equal(revealed.state.players.u1.answers.length, 0);
}));

test('an answer cannot beat the actual options broadcast on a delayed tick', () => atFixedTime(() => {
  const reading = fixture({ optionsBroadcast: false });
  handleAnswer(reading.state, 'u1', 1, 270, reading.dispatcher, logger, 1, 'q1', NOW - 15000);
  assert.equal(reading.state.players.u1.answers.length, 0);

  const released = fixture({ optionsBroadcastAtMs: NOW - 14000 });
  handleAnswer(released.state, 'u1', 1, 270, released.dispatcher, logger, 1, 'q1', NOW - 15000);
  assert.equal(released.state.players.u1.answers.length, 0);
  handleAnswer(released.state, 'u1', 1, 270, released.dispatcher, logger, 1, 'q1', NOW - 13000);
  assert.equal(released.state.players.u1.answers[0].timeMs, 1000);
  assert.equal(released.state.players.u1.answers[0].correct, true);
}));

test('question release records the real broadcast time when a reading tick is late', () => {
  const originalNow = Date.now;
  let clockMs = NOW;
  Date.now = () => clockMs;
  try {
    const { state, dispatcher } = fixture({ phase: 'countdown' });
    startQuestion(state, 100, dispatcher, logger);
    assert.equal(state.optionsBroadcast, false);
    assert.equal(state.optionsBroadcastAtMs, null);
    assert.equal(state.answerDeadlineMs, NOW + 17000);
    clockMs += 3500;
    publishQuestionOptions(state, 130, dispatcher);
    assert.equal(state.optionsBroadcastAtMs, NOW + 3500);
    assert.equal(state.answersOpenAtMs, NOW + 3500);
    assert.equal(state.answerDeadlineMs, NOW + 18500);
    assert.equal(state.questionStartTick, 130);
    clockMs += 1000;
    handleAnswer(state, 'u1', 1, 140, dispatcher, logger, 1, 'q1', NOW + 3000);
    assert.equal(state.players.u1.answers.length, 0);
    handleAnswer(state, 'u1', 1, 140, dispatcher, logger, 1, 'q1', NOW + 4500);
    assert.equal(state.players.u1.answers[0].timeMs, 1000);
    clockMs = NOW + 18499;
    matchLoop({}, logger, {}, dispatcher, 279, state, []);
    assert.equal(state.phase, 'question');
    clockMs = NOW + 18500;
    matchLoop({}, logger, {}, dispatcher, 280, state, []);
    assert.equal(state.phase, 'reveal');
  } finally { Date.now = originalNow; }
});

test('late release preserves a bot answer delay after the new opening tick', () => {
  const originalNow = Date.now;
  let clockMs = NOW;
  Date.now = () => clockMs;
  try {
    const { state, dispatcher } = fixture({ phase: 'countdown', botMatch: true, botId: 'u2' });
    state.players.u2.isBot = true;
    startQuestion(state, 100, dispatcher, logger);
    const originalDelayTicks = state.players.u2.botAnswerTick - state.questionStartTick;
    assert.ok(originalDelayTicks > 0);
    clockMs += 3500;
    publishQuestionOptions(state, 130, dispatcher);
    assert.equal(state.players.u2.botAnswerTick, 130 + originalDelayTicks);
  } finally { Date.now = originalNow; }
});

test('invalid or absent receipt metadata falls back to processing time and cannot rescue a late answer', () => atFixedTime(() => {
  for (const invalid of [undefined, NOW + 60000, NOW - 360000, NaN, '1800000000000']) {
    const { state, dispatcher } = fixture();
    handleAnswer(state, 'u1', 1, 270, dispatcher, logger, 1, 'q1', invalid);
    assert.equal(state.players.u1.answers[0].flagged, 'too_slow');
    assert.equal(state.players.u1.score, 0);
  }
}));
