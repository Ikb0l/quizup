const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.CLIENT_TEST_URL || 'http://localhost:5200';

test('Uzbek boolean questions keep canonical indices through answering and reveal', async t => {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(base + '/tests/match-sequence-harness.html?round&lang=uz');
  await page.waitForFunction(() => window.matchSequenceFixture);
  await page.evaluate(async () => {
    const { game: useGameStore, nakama } = window.matchSequenceFixture;
    window.booleanSubmitted = [];
    nakama.submitAnswer = async (...args) => { window.booleanSubmitted.push(args); };
    const now = Date.now();
    useGameStore.getState().handleQuestion({
      questionNumber: 6, totalQuestions: 7,
      question: { id: 'uz-boolean-fixture', text: 'Odam yuragida uchta kamera bor.', options: ['True', 'False'], type: 'true_false', difficulty: 'easy' },
      timeLimit: 10, timeLimitMs: 10000, questionShownAtMs: now - 2100,
      answersOpenAtMs: now - 100, questionStartTimeMs: now - 100,
      serverTimeMs: now, answersAvailable: true,
      scores: Object.fromEntries(useGameStore.getState().players.map(p => [p.userId, p.score])),
    });
  });
  const buttons = page.locator('.duel-answer');
  await expect(buttons).toHaveCount(2);
  await expect(buttons.nth(0)).toContainText('To‘g‘ri');
  await expect(buttons.nth(1)).toContainText('Noto‘g‘ri');
  await buttons.nth(1).click();
  const submitted = await page.evaluate(() => window.booleanSubmitted);
  assert.equal(submitted.length, 1);
  assert.equal(submitted[0][0], 1, 'The displayed false answer submits canonical index 1');
  assert.equal(submitted[0][1], 6, 'The question number remains unchanged');
  await page.evaluate(async () => {
    const { game: useGameStore } = window.matchSequenceFixture;
    const state = useGameStore.getState();
    state.handleReveal({ questionNumber: 6, correctIndex: 1, explanation: 'Odam yuragi to‘rtta kameradan iborat.',
      playerResults: Object.fromEntries(state.players.map((p, i) => [p.userId, {
        answerIndex: i === 0 ? 1 : 0, correct: i === 0, scoreGained: i === 0 ? 100 : 0,
        totalScore: p.score + (i === 0 ? 100 : 0), streak: i === 0 ? 1 : 0, timeMs: 1200,
      }])),
    });
  });
  await expect(buttons).toHaveCount(2);
  await expect(buttons.nth(1)).toContainText('Noto‘g‘ri');
  await expect(buttons.nth(1)).toHaveClass(/duel-answer--correct/);
  const explanation = await page.evaluate(async () => {
    const { game: useGameStore } = window.matchSequenceFixture;
    return useGameStore.getState().lastReveal.explanation;
  });
  assert.equal(explanation, 'Odam yuragi to‘rtta kameradan iborat.');
  assert.deepEqual(errors, []);
});
