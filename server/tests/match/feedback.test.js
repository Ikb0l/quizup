const test = require('node:test');
const assert = require('node:assert/strict');
const { defaultFeedbackPolicy, feedbackPreset, feedbackPolicyErrors, normalizeFeedbackPolicy, resolveFeedback, feedbackTiming,
  feedbackRevealWindow, feedbackMilestones, speedRecognition, validScoreBreakdown, closeFinishMargin } = require('../../build/shared/match-feedback.js');
const { handleAnswer, revealAnswer, buildRevealPayload, confirmedMatchStreaks, buildQuestionPayload, buildRoundIntroPayload } = require('../../build/main/match-helpers.js');
const { buildParticipantReview } = require('../../build/main/match-review.js');
const logger = { info() {}, warn() {}, error() {}, debug() {} };

test('mode overrides inherit global settings and snapshots do not retain mutable milestone lists', () => {
  const policy = defaultFeedbackPolicy();
  policy.global.milestones = [2, 4, 7];
  policy.overrides.friend = { sound: false, headlineHoldMs: 2400 };
  const friend = resolveFeedback(policy, 'friend'), ranked = resolveFeedback(policy, 'ranked');
  assert.equal(friend.sound, false); assert.equal(ranked.sound, true);
  assert.equal(friend.headlineHoldMs, 2400); assert.equal(ranked.headlineHoldMs, 2000);
  policy.global.milestones.push(10); policy.global.answerTime = false;
  assert.deepEqual(friend.milestones, [2, 4, 7]); assert.equal(friend.answerTime, true);
  assert.equal(ranked.soundGain, 100, 'Default feedback keeps the current audio mix');
});

test('invalid partial overrides and cross-field settings are rejected before persistence', () => {
  for (const patch of [
    { headlineHoldMs: 0 }, { soundGain: NaN }, { headlineCooldown: 1.5 }, { intensity: 'extreme' }, { sound: 'true' },
    { intensity: ['off'] }, { constructor: false }, { toString: true },
    { milestones: [3, 3] }, { milestones: [7, 3] }, { milestones: [] }, { milestones: [1001] }, { lightningPercent: 30, fastPercent: 15 }, { arbitrary: true },
  ]) {
    const policy = defaultFeedbackPolicy(); policy.overrides.practice = patch;
    assert.ok(feedbackPolicyErrors(policy).length, JSON.stringify(patch));
  }
  const crossed = defaultFeedbackPolicy(); crossed.overrides.ranked = { lightningPercent: 40 };
  assert.ok(feedbackPolicyErrors(crossed).some(error => error.includes('Lightning')));
  assert.deepEqual(feedbackPolicyErrors(defaultFeedbackPolicy()), []);
  assert.equal(normalizeFeedbackPolicy({ version: 99 }).global.intensity, 'subtle');
});

test('numeric milestones fit shorter reveal windows without extending the phase', () => {
  const profile = feedbackPreset();
  for (const budget of [0, 120, 649, NaN]) assert.equal(feedbackTiming(budget, profile).full, false);
  for (const budget of [650, 1000, 1500, 2000, 3000, 4000]) {
    const timing = feedbackTiming(budget, profile);
    assert.equal(timing.full, true);
    assert.ok(timing.holdMs > 0);
    assert.ok(timing.durationMs + timing.leadInMs <= budget);
  }
  assert.equal(feedbackTiming(3000, profile).holdMs, 2000);
});

test('speed recognition uses the actual answer window and ignores incorrect or invalid times', () => {
  const profile = feedbackPreset();
  assert.equal(speedRecognition(2250, 15000, true, profile), 'lightning');
  assert.equal(speedRecognition(2251, 15000, true, profile), 'fast');
  assert.equal(speedRecognition(4500, 15000, true, profile), 'fast');
  assert.equal(speedRecognition(4501, 15000, true, profile), null);
  assert.equal(speedRecognition(2000, 5000, true, profile), null);
  for (const time of [null, undefined, NaN, -1, 15000]) assert.equal(speedRecognition(time, 15000, true, profile), null);
  assert.equal(speedRecognition(1200, 15000, false, profile), null);
});

function award(time, correct = true, priorStreak = 2, reading = 0) {
  const open = Date.now() - 20000;
  const state = { phase: 'question', tickRate: 10, phaseStartTick: 0, questionStartTick: 0, questionShownTick: 0,
    currentQuestionIndex: 0, questionsAsked: 1, questions: [{ id: 'q', correctIndex: 0, options: ['A', 'B'], questionText: 'Question' }],
    players: { me: { oderId: 'me', score: 0, streak: priorStreak, answers: [], connected: true, answeredCurrent: false } },
    questionReadMs: reading, questionShownAtMs: open, timePerQuestionMs: 15000, answersOpenAtMs: open, answerDeadlineMs: open + 15000, optionsBroadcast: true, optionsBroadcastAtMs: open };
  handleAnswer(state, 'me', correct ? 0 : 1, Math.ceil(time / 100), { broadcastMessage() {} }, logger, 1, 'q', open + time);
  return state;
}

test('awarded components come from the actual score and survive reveal and review', () => {
  for (const [time, speed] of [[1200, 50], [3000, 50], [3001, 35], [5000, 35], [5001, 20], [8001, 10], [10001, 0]]) {
    const state = award(time), answer = state.players.me.answers[0];
    assert.deepEqual(answer.scoreBreakdown, { base: 100, speed, streak: 25, total: 125 + speed });
    assert.equal(validScoreBreakdown(answer.scoreBreakdown, state.players.me.score), true);
    assert.deepEqual(buildRevealPayload(state).playerResults.me.scoreBreakdown, answer.scoreBreakdown);
    state.revealedQuestionCount = 1;
    assert.deepEqual(buildParticipantReview(state, 'me')[0].myScoreBreakdown, answer.scoreBreakdown);
  }
});

test('incorrect, too-fast and late answers cannot display a positive breakdown; legacy awards are not reconstructed', () => {
  for (const state of [award(1200, false), award(1, true, 2, 2000), award(15000)]) {
    const answer = state.players.me.answers[0];
    assert.deepEqual(answer.scoreBreakdown, { base: 0, speed: 0, streak: 0, total: 0 });
    assert.equal(state.players.me.score, 0);
  }
  const old = award(1200); delete old.players.me.answers[0].scoreBreakdown;
  assert.equal(buildRevealPayload(old).playerResults.me.scoreBreakdown, undefined);
  assert.equal(validScoreBreakdown({ base: 100, speed: 50, streak: 60, total: 175 }, 175), false);
});

test('question and round snapshots expose only previously revealed streaks, including overtime resets', () => {
  const state = award(1200, true, 0);
  state.questions.push({ id: 'q2', correctIndex: 0, options: ['A', 'B'] });
  state.currentQuestionIndex = 1;
  state.players.me.answers.push({ questionIndex: 1, correct: true, streakAfter: 2 });
  state.players.me.streak = 2;
  assert.deepEqual(confirmedMatchStreaks(state), { me: 1 });
  assert.deepEqual(buildQuestionPayload(state, 200).confirmedStreaks, { me: 1 });
  assert.deepEqual(buildRoundIntroPayload(state, 200).confirmedStreaks, { me: 1 });
  state.overtime = { blockStartIndex: 1, blockLength: 3, blockIndex: 1, regulationQuestions: 1 };
  assert.deepEqual(confirmedMatchStreaks(state), { me: 0 });
});

test('close finishes require completed competitive results and a positive configured margin', () => {
  const profile = feedbackPreset();
  assert.equal(closeFinishMargin([1000, 1025], true, true, profile), 25);
  for (const [scores, done, competitive] of [[[1000, 1026], true, true], [[1000, 1000], true, true], [[1000, 1010], false, true], [[1000], true, false]]) {
    assert.equal(closeFinishMargin(scores, done, competitive, profile), null);
  }
});


test('earned streaks get a visible server-owned beat even in turbo pacing; disabled and wrong results keep base pacing', () => {
  const profile = { ...feedbackPreset(), version: 1 };
  const award = { correct: true, scoreGained: 210, streak: 3 };
  for (const count of [3,5,7,9,10,11,13,15]) assert.equal(feedbackRevealWindow(120, profile, [{ ...award, streak: count }], 15), 2900);
  assert.equal(feedbackRevealWindow(120, profile, [{ ...award, streak: 2 }], 15), 1300);
  assert.equal(feedbackRevealWindow(120, { ...profile, intensity: 'off' }, [award], 15), 120);
  assert.equal(feedbackRevealWindow(120, profile, [{ ...award, correct: false }], 15), 120);
  assert.equal(feedbackRevealWindow(120, profile, [{ ...award, flagged: 'too_fast' }], 15), 120);
  assert.equal(feedbackRevealWindow(120, { ...profile, milestones: [4,8], headlineHoldMs: 2800 }, [{ ...award, streak: 4 }], 15), 3700);
  assert.equal(feedbackRevealWindow(5000, profile, [award], 15), 5000);
  assert.deepEqual(feedbackMilestones(15), [3,5,7,9,10,11,13,15]);
});

test('reveal broadcasts its actual celebration deadline without changing future answer timing', () => {
  const state = award(1200, true, 2);
  state.revealDelayMs = 120;
  state.questions = Array.from({ length: 15 }, () => state.questions[0]);
  state.matchPacing = { feedback: { ...feedbackPreset(), version: 1 } };
  const sent = []; const before = Date.now();
  revealAnswer(state, 12, { broadcastMessage(code, body) { sent.push(JSON.parse(body)); } }, logger);
  assert.equal(state.activeRevealDelayMs, 2900);
  assert.equal(state.revealDelayMs, 120);
  assert.equal(state.timePerQuestionMs, 15000);
  assert.ok(sent[0].revealEndsAtMs >= before + 2900);
  assert.equal(sent[0].revealEndsAtMs, state.revealEndsAtMs);
});
