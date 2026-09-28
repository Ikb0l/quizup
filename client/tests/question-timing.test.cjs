const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

const source = fs.readFileSync(require.resolve('../src/lib/gameplay/questionTiming.ts'), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const timingModule = {};
vm.runInNewContext(compiled, {
  exports: timingModule,
  require() {
    throw new Error('questionTiming must stay dependency-free');
  },
});
const { resolveQuestionWindows, resolveQuestionTiming, nextQuestionTimingBoundaryMs, questionTimingsEqual } = timingModule;

const T0 = 1_000_000;
const question = (overrides = {}) => ({
  questionNumber: 1,
  totalQuestions: 7,
  question: { id: 'q1', text: 'Question', options: ['A', 'B', 'C', 'D'], difficulty: 'easy' },
  timeLimit: 15,
  timeLimitMs: 15000,
  questionStartTimeMs: T0 + 2000,
  questionShownAtMs: T0,
  answersOpenAtMs: T0 + 2000,
  answersAvailable: true,
  serverTimeMs: T0,
  ...overrides,
});

test('answer windows favour explicit packet fields and fall back exactly like submitAnswer', () => {
  const explicit = resolveQuestionWindows(question(), T0 + 2000, 15000);
  assert.equal(explicit.answerStartMs, T0 + 2000);
  assert.equal(explicit.deadlineMs, T0 + 17000);
  const fallback = resolveQuestionWindows(question({ answersOpenAtMs: undefined, answerDeadlineMs: undefined }), T0 + 500, 15000);
  assert.equal(fallback.answerStartMs, T0 + 500);
  assert.equal(fallback.deadlineMs, T0 + 15500);
  const overridden = resolveQuestionWindows(question({ answersOpenAtMs: T0, answerDeadlineMs: T0 + 7000 }), T0, 15000);
  assert.equal(overridden.answerStartMs, T0);
  assert.equal(overridden.deadlineMs, T0 + 7000);
  const empty = resolveQuestionWindows(null, null, 15000);
  assert.equal(empty.answerStartMs, null);
  assert.equal(empty.deadlineMs, null);
});

test('reading phase renders the question but holds the clock at the full limit', () => {
  const timing = resolveQuestionTiming(question(), T0 + 2000, 15000, T0);
  assert.equal(timing.reading, true);
  assert.equal(timing.answersReady, false);
  assert.equal(timing.remainingMs, 15000);
  assert.equal(timing.seconds, 15);
  assert.equal(timing.progress, 1);
  assert.equal(timing.readSeconds, 2);
  assert.equal(timing.optionsEntering, false);
});

test('options open on the server boundary and the entrance window clears 250 ms later', () => {
  const opened = resolveQuestionTiming(question(), T0 + 2000, 15000, T0 + 2000);
  assert.equal(opened.reading, false);
  assert.equal(opened.answersReady, true);
  assert.equal(opened.optionsEntering, true);
  const settled = resolveQuestionTiming(question(), T0 + 2000, 15000, T0 + 2250);
  assert.equal(settled.optionsEntering, false);
  assert.equal(settled.seconds, 15);
});

test('seconds and progress follow the authoritative deadline, never a local counter', () => {
  const deadline = T0 + 17000;
  const at = (serverNowMs) => resolveQuestionTiming(question(), T0 + 2000, 15000, serverNowMs);
  assert.equal(at(deadline - 15000).seconds, 15);
  assert.equal(at(deadline - 14999).seconds, 15);
  assert.equal(at(deadline - 14000).seconds, 14);
  assert.equal(at(deadline - 1).seconds, 1);
  assert.equal(at(deadline).seconds, 0);
  assert.equal(at(deadline).remainingMs, 0);
  assert.equal(at(deadline).progress, 0);
  assert.equal(at(deadline).optionsEntering, false);
  assert.equal(at(deadline + 5000).seconds, 0);
});

test('legacy packets without answersOpenAtMs never enter the reading phase', () => {
  const legacy = question({ answersOpenAtMs: undefined, answersAvailable: true });
  const timing = resolveQuestionTiming(legacy, T0 + 5000, 15000, T0);
  assert.equal(timing.reading, false);
  assert.equal(timing.answerStartMs, T0 + 5000);
  assert.equal(timing.deadlineMs, T0 + 20000);
  assert.equal(timing.answersReady, true);
  assert.equal(timing.seconds, 15);
});

test('an unreleased question keeps answers unavailable regardless of the clock', () => {
  const waiting = resolveQuestionTiming(question({ answersAvailable: false }), T0 + 2000, 15000, T0 + 5000);
  assert.equal(waiting.reading, false);
  assert.equal(waiting.answersReady, false);
  assert.equal(waiting.seconds, 12);
});

test('boundary scheduling lands on read seconds, release, entrance end, answer seconds and deadline', () => {
  const reading = resolveQuestionTiming(question(), T0 + 2000, 15000, T0 + 1200);
  assert.equal(nextQuestionTimingBoundaryMs(reading, T0 + 1200), T0 + 2000);

  const opened = resolveQuestionTiming(question(), T0 + 2000, 15000, T0 + 2000);
  assert.equal(nextQuestionTimingBoundaryMs(opened, T0 + 2000), T0 + 2250);

  const answering = resolveQuestionTiming(question(), T0 + 2000, 15000, T0 + 2500);
  assert.equal(nextQuestionTimingBoundaryMs(answering, T0 + 2500), T0 + 3000);

  const lastSecond = resolveQuestionTiming(question(), T0 + 2000, 15000, T0 + 17000 - 1200);
  assert.equal(nextQuestionTimingBoundaryMs(lastSecond, T0 + 17000 - 1200), T0 + 16000);

  const finalSecond = resolveQuestionTiming(question(), T0 + 2000, 15000, T0 + 16000);
  assert.equal(nextQuestionTimingBoundaryMs(finalSecond, T0 + 16000), T0 + 17000);

  const expired = resolveQuestionTiming(question(), T0 + 2000, 15000, T0 + 18000);
  assert.equal(nextQuestionTimingBoundaryMs(expired, T0 + 18000), null);
});

test('snapshot equality ignores nothing that the UI renders', () => {
  const baseline = resolveQuestionTiming(question(), T0 + 2000, 15000, T0 + 3000);
  assert.equal(questionTimingsEqual(baseline, { ...baseline }), true);
  for (const key of ['answerStartMs', 'deadlineMs', 'readStartMs', 'remainingMs', 'seconds', 'progress', 'reading', 'answersReady', 'readProgress', 'readSeconds', 'optionsEntering']) {
    const changed = { ...baseline, [key]: typeof baseline[key] === 'boolean' ? !baseline[key] : (baseline[key] ?? 0) + 1 };
    assert.equal(questionTimingsEqual(baseline, changed), false, `${key} must participate in equality`);
  }
});

test('the question clock no longer polls React at 20 Hz', () => {
  const source = fs.readFileSync(require.resolve('../src/hooks/useMatchPresentation.ts'), 'utf8');
  assert.equal(source.includes('setInterval'), false, 'the 50 ms render loop must not return');
});
