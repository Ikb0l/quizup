const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.CLIENT_TEST_URL || 'http://127.0.0.1:5200';

for (const language of ['en', 'uz']) for (const retryable of [false, true]) {
  test(`pre-play eligibility cancellation stays unrated and does not autoqueue (${language}, retryable=${retryable})`, async t => {
    const browser = await chromium.launch({ headless: true }); t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto(`${base}/tests/match-sequence-harness.html?lang=${language}`);
    await page.waitForFunction(() => !!window.matchSequenceFixture);
    await page.evaluate(retryable => {
      const f = window.matchSequenceFixture, mine = '11111111-1111-4111-8111-111111111111', other = '22222222-2222-4222-8222-222222222222';
      f.nakama.rpc = () => new Promise(() => {});
      f.settings({ autoQueue: true }); window.eligibilityRequeues = 0;
      f.game.setState({ phase: 'countdown', matchResult: null, playAgain: () => { window.eligibilityRequeues++; } });
      const change = { oldMmr: 1200, newMmr: 1200, change: 0, globalChange: 0, newRankTier: 'silver' };
      f.game.getState().handleMatchEnd({ matchId: 'sequence-fixture', reason: 'cancelled', mode: 'ranked', resultRevision: 1,
        winnerId: null, finalScores: { [mine]: 0, [other]: 0 }, mmrChanges: { [mine]: change, [other]: change },
        playerStats: { [mine]: { correctAnswers: 0, totalAnswers: 0, averageTime: 0 }, [other]: { correctAnswers: 0, totalAnswers: 0, averageTime: 0 } },
        rankedAdmissionError: { retryable }, rematchAvailable: false });
      // This harness routes results explicitly; the real store transition above
      // is the same socket-result path used by the application.
      f.game.setState({ phase: 'results' });
    }, retryable);
    const copy = language === 'en'
      ? retryable ? 'Ranked play is temporarily unavailable.' : 'This ranked match could not start.'
      : retryable ? 'Reytingli o‘yinlar vaqtincha mavjud emas.' : 'Bu reytingli o‘yin boshlanmadi.';
    await expect(page.getByText(copy, { exact: false })).toBeVisible();
    await expect(page.locator('.duel--cancelled')).toBeVisible();
    assert.equal(await page.evaluate(() => window.matchSequenceFixture.game.getState().matchResult.outcome), 'cancelled_void');
    assert.equal(await page.evaluate(() => window.matchSequenceFixture.game.getState().matchResult.isDraw), false);
    await page.clock.install(); await page.clock.fastForward(6000);
    assert.equal(await page.evaluate(() => window.eligibilityRequeues), 0);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    assert.deepEqual(errors, []);
  });
}
