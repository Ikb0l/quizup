const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.CLIENT_TEST_URL || 'http://localhost:5200';

for (const falseIndex of [0, 1]) test(`Uzbek boolean questions keep False at index ${falseIndex} through answering and reveal`, async t => {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(base + '/tests/match-sequence-harness.html?round&lang=uz');
  await page.waitForFunction(() => window.matchSequenceFixture);
  await page.evaluate(async falseIndex => {
    const { game: useGameStore, nakama } = window.matchSequenceFixture;
    window.booleanSubmitted = [];
    nakama.submitAnswer = async (...args) => { window.booleanSubmitted.push(args); };
    const now = Date.now();
    useGameStore.getState().handleQuestion({
      questionNumber: 6, totalQuestions: 7,
      question: { id: 'uz-boolean-fixture', text: 'Odam yuragida uchta kamera bor.', options: falseIndex === 0 ? ['False', 'True'] : ['True', 'False'], type: 'true_false', difficulty: 'easy' },
      timeLimit: 10, timeLimitMs: 10000, questionShownAtMs: now - 2100,
      answersOpenAtMs: now - 100, questionStartTimeMs: now - 100,
      serverTimeMs: now, answersAvailable: true,
      scores: Object.fromEntries(useGameStore.getState().players.map(p => [p.userId, p.score])),
    });
  }, falseIndex);
  const buttons = page.locator('.duel-answer');
  await expect(buttons).toHaveCount(2);
  await expect(buttons.nth(1 - falseIndex)).toContainText('To‘g‘ri');
  await expect(buttons.nth(falseIndex)).toContainText('Noto‘g‘ri');
  await buttons.nth(falseIndex).click();
  const submitted = await page.evaluate(() => window.booleanSubmitted);
  assert.equal(submitted.length, 1);
  assert.equal(submitted[0][0], falseIndex, 'The displayed false answer submits the original index');
  assert.equal(submitted[0][1], 6, 'The question number remains unchanged');
  await page.evaluate(async falseIndex => {
    const { game: useGameStore } = window.matchSequenceFixture;
    const state = useGameStore.getState();
    state.handleReveal({ questionNumber: 6, correctIndex: falseIndex, explanation: 'Odam yuragi to‘rtta kameradan iborat.',
      playerResults: Object.fromEntries(state.players.map((p, i) => [p.userId, {
        answerIndex: i === 0 ? falseIndex : 1 - falseIndex, correct: i === 0, scoreGained: i === 0 ? 100 : 0,
        totalScore: p.score + (i === 0 ? 100 : 0), streak: i === 0 ? 1 : 0, timeMs: 1200,
      }])),
    });
  }, falseIndex);
  await expect(buttons).toHaveCount(2);
  await expect(buttons.nth(falseIndex)).toContainText('Noto‘g‘ri');
  await expect(buttons.nth(falseIndex)).toHaveClass(/duel-answer--correct/);
  const explanation = await page.evaluate(async () => {
    const { game: useGameStore } = window.matchSequenceFixture;
    return useGameStore.getState().lastReveal.explanation;
  });
  assert.equal(explanation, 'Odam yuragi to‘rtta kameradan iborat.');
  assert.deepEqual(errors, []);
});

test('saved reviews use the current language and preserve reversed boolean choices', async t => {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 320, height: 568 } });
  for (const [lang, labels] of [['uz', ['Noto‘g‘ri', 'To‘g‘ri']], ['en', ['False', 'True']]]) {
    await page.goto(base + '/tests/review-answers-harness.html?boolean&lang=' + lang);
    await page.getByRole('button', { name: 'Open saved review' }).click();
    const first = page.locator('.duel-review-card').first();
    await expect(first.locator('.duel-answer__body > span:first-child')).toHaveText(labels);
    await expect(first.locator('.duel-answer--correct[aria-pressed=true]')).toContainText(labels[0]);
  }
});
