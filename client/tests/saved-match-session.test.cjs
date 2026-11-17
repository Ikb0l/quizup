const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const { createStore } = require('zustand/vanilla');
function moduleAt(path, imports = {}, globals = {}) {
  const exports = {};
  const code = ts.transpileModule(fs.readFileSync(require.resolve(path), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(code, { exports, ...globals, require(id) { if (id in imports) return imports[id]; throw new Error('Unexpected dependency: ' + id); } });
  return exports;
}
const defaults = { countdownSeconds: 3, roundIntroMs: 1200, revealDelayMs: 5000 };
const { savedMatchSession } = moduleAt('../src/lib/gameplay/savedMatchSession.ts', {
  './matchFeedback': require('./helpers/match-feedback.cjs'),
  '../../stores/gameStore': { DEFAULT_MATCH_PACING: defaults },
  '../saved-challenges': { savedChallengeOpponent: c => c.myRole === 'creator' ? c.recipient : c.creator },
});
const { savedMatchReview } = moduleAt('../src/lib/gameplay/savedMatchReview.ts');
const controls = { now: 10000, offset: 2000, online: true, selected: null, pending: false, error: null, onAnswer: async () => {}, onLeave() {} };
function fixture() { return {
  id: 'challenge', status: 'pending', categoryId: 'science', topicName: 'Science', questionCount: 2, myRole: 'creator',
  creator: { id: 'me', displayName: 'Me' }, recipient: { id: 'friend', displayName: 'Friend' },
  pacing: { ...defaults, revealDelayMs: 4500 },
  myAttempt: { status: 'in_progress', phase: 'reading', score: 140, streak: 1, questionNumber: 2, question: {
    id: 'q2', questionNumber: 2, text: 'Question', options: [], questionShownAtMs: 10000, answersOpenAtMs: 12000,
    answerDeadlineMs: 27000, timeLimitMs: 15000, answersAvailable: false,
  }, reveal: null },
  opponentAttempt: { status: 'completed', score: 999, review: [{ questionNumber: 2, answerIndex: 1, correct: false }] }, result: null,
}; }
test('saved presentation preserves server windows and callbacks without importing a live game', () => {
  const c = fixture(), s = savedMatchSession(c, controls);
  assert.equal(s.serverTimeOffsetMs, -2000);
  assert.equal(s.currentQuestion.answersOpenAtMs, 12000);
  assert.equal(s.currentQuestion.answerDeadlineMs, 27000);
  assert.equal(s.currentQuestion.answersAvailable, false);
  assert.equal(s.currentQuestion.question.options.length, 0);
  assert.equal(s.submitAnswer, controls.onAnswer);
  assert.equal(s.openLeavePrompt, controls.onLeave);
  assert.equal(s.matchRatingPolicy, null);
  assert.equal(s.matchPacing.revealDelayMs, 4500);
  assert.equal(s.players[1].connected, false);
  assert.equal(JSON.stringify(s).includes('999'), false);
  assert.equal(s.savedChallenge.userId, 'me');
});
test('saved countdown and round introductions do not manufacture a question or answer deadline', () => {
  const c = fixture(); c.myAttempt.question = null;
  const prelude = { countdownStart: 10000, countdownEnd: 13000, roundEnd: 14200, number: 1 };
  const intro = savedMatchSession(c, { ...controls, prelude });
  assert.equal(intro.phase, 'countdown'); assert.equal(intro.countdown, 3); assert.equal(intro.currentQuestion, null);
  const round = savedMatchSession(c, { ...controls, now: 13500, prelude });
  assert.equal(round.phase, 'round_intro'); assert.equal(round.roundIntro.endsAtMs, 14200); assert.equal(round.currentQuestion, null);
});
test('clock corrections cannot create a countdown between saved rounds or when countdown is disabled', () => {
  const c = fixture();
  for (const number of [1, 2, 3]) {
    const prelude = { countdownStart: 10000, countdownEnd: 10000, roundEnd: 11200, number };
    for (const now of [9850, 10000, 10150]) {
      const s = savedMatchSession(c, { ...controls, now, prelude });
      assert.equal(s.phase, 'round_intro', `Round ${number} at corrected time ${now} must keep the scoreboard visible`);
      assert.equal(s.countdown, 0);
      assert.equal(s.roundIntro.questionNumber, number);
      assert.equal(s.currentQuestion.answersOpenAtMs, c.myAttempt.question.answersOpenAtMs);
      assert.equal(s.currentQuestion.answerDeadlineMs, c.myAttempt.question.answerDeadlineMs);
    }
  }
});
test('final reveal uses the accepted last answer and review only unlocks peer answers at completion', () => {
  const c = fixture(); c.myAttempt.status = 'completed'; c.myAttempt.question = null;
  c.myAttempt.review = [{ id: 'q2', questionNumber: 2, text: 'Last question', options: ['A', 'B'], correctIndex: 0, answerIndex: 0,
    correct: true, scoreGained: 140, timeMs: 1800, passage: 'Reading text', image: { id: 'diagram' }, explanation: 'Because A.' }];
  const s = savedMatchSession(c, { ...controls, completedReveal: true });
  assert.equal(s.phase, 'reveal'); assert.equal(s.currentQuestion.question.text, 'Last question');
  assert.equal(s.lastReveal.playerResults.me.scoreGained, 140); assert.equal(s.lastReveal.playerResults.me.streak, 1);
  assert.equal(s.lastReveal.playerResults.friend, undefined);
  assert.equal(savedMatchReview(c)[0].opponentAnswerIndex, null);
  c.status = 'completed'; c.result = { winnerId: 'me' };
  const row = savedMatchReview(c)[0];
  assert.equal(row.opponentAnswerIndex, 1); assert.equal(row.questionId, 'q2'); assert.equal(row.image.id, 'diagram'); assert.equal(row.passage, 'Reading text');
  assert.equal(savedMatchSession(c, { ...controls, completedReveal: true }).questionHistory[0].opponentAnswerIndex, null);
});
test('recovered reveals suppress replaying confirmed score effects', () => {
  const c = fixture(); c.myAttempt.reveal = { questionNumber: 2, correctIndex: 0, answerIndex: 0, correct: true, scoreGained: 140 };
  const s = savedMatchSession(c, { ...controls, recoveredReveal: true });
  assert.equal(s.lastReveal.authoritativeSnapshot, true);
  assert.equal(s.currentQuestion.scores.me, 0); assert.equal(s.lastReveal.playerResults.me.totalScore, 140);
});
test('private clocks follow their own server offset and release all subscriptions on unmount', () => {
  let now = 10000, id = 0;
  const timers = new Map(), visibility = new Set();
  const live = createStore(() => ({ phase: 'idle', serverTimeOffsetMs: 0, currentQuestion: null, timeLimitMs: 15000 }));
  const timing = moduleAt('../src/lib/gameplay/questionTiming.ts');
  const { createSessionClocks } = moduleAt('../src/lib/gameplay/matchClockStore.ts', {
    '../../stores/gameStore': { useGameStore: live }, './serverClock': { getServerNow: () => now }, './questionTiming': timing,
  }, { Date: { now: () => now }, window: { setTimeout: fn => { timers.set(++id, fn); return id; }, clearTimeout: key => timers.delete(key) },
    document: { addEventListener: (_, fn) => visibility.add(fn), removeEventListener: (_, fn) => visibility.delete(fn) } });
  const baseline = visibility.size;
  const privateStore = createStore(() => savedMatchSession(fixture(), controls));
  const clock = createSessionClocks(privateStore);
  assert.equal(visibility.size, baseline, 'Idle private clocks have no subscriptions');
  const stop = clock.question.subscribe(() => {});
  assert.equal(visibility.size, baseline + 1);
  assert.equal(clock.now(), 12000);
  assert.equal(clock.question.getSnapshot().remainingMs, 15000);
  now += 3000; privateStore.setState({ serverTimeOffsetMs: -2000 });
  assert.equal(clock.question.getSnapshot().remainingMs, 12000);
  live.setState({ serverTimeOffsetMs: -50000 });
  assert.equal(clock.question.getSnapshot().remainingMs, 12000, 'Live clock packets cannot change saved timing');
  stop(); assert.equal(visibility.size, baseline); assert.equal(timers.size, 0);
});
