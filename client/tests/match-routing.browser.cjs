const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.CLIENT_TEST_URL || 'http://localhost:5200';

for (const mode of ['practice', 'ranked']) for (const correct of [true, false]) {
  test(`${mode}: the first ${correct ? 'correct' : 'wrong'} answer and subsequent phases never flash a loading screen`, async t => {
    const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: mode === 'practice' ? { width: 390, height: 844 } : { width: 1440, height: 900 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    t.after(() => assert.deepEqual(errors, []));
    await page.clock.install();
    await page.goto(`${base}/tests/match-sequence-harness.html?app&lang=en${mode === 'practice' ? '&practice' : ''}`);
    await expect(page.locator('.match-introduction')).toBeVisible();
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
    await page.evaluate(() => window.matchSequenceFixture.round(1));
    await expect(page.locator('.match-round-content')).toBeVisible();
    await page.evaluate(() => { const f = window.matchSequenceFixture; f.start({ number: 1, mine: 0, theirs: 0 }); f.release(); });
    await page.clock.runFor(2100);
    await expect(page.locator('.duel-answer').first()).toBeEnabled();
    // Polling only the final screen misses a fallback that is inserted and
    // removed in a single frame. Watch the real App's committed DOM instead.
    await page.evaluate(() => {
      window.matchLoadingFlashes = [];
      new MutationObserver(records => records.forEach(record => record.addedNodes.forEach(node => {
        if (node instanceof Element && (node.matches('.app-startup') || node.querySelector('.app-startup'))) {
          window.matchLoadingFlashes.push(node.textContent);
        }
      }))).observe(document.getElementById('root'), { childList: true, subtree: true });
    });
    await page.locator('.duel-answer').nth(correct ? 0 : 1).evaluate(node => node.click());
    await page.evaluate(correct => {
      const f = window.matchSequenceFixture;
      f.acknowledge();
      f.reveal({ correct, streak: 1, points: 150 });
    }, correct);
    await expect(page.locator('.duel--reveal .duel-answer--correct')).toBeVisible();
    assert.deepEqual(await page.evaluate(() => window.matchLoadingFlashes), [], 'first reveal must not mount the app loading fallback');
    await page.clock.runFor(1400);
    await expect(page.locator('.duel-score-value').first()).toHaveText(correct ? '150' : '0');
    await page.evaluate(() => window.matchSequenceFixture.round(2));
    await expect(page.locator('.match-round-content')).toBeVisible();
    await page.evaluate(() => { const f = window.matchSequenceFixture; f.start({ number: 2 }); f.release(); });
    await page.clock.runFor(2100);
    await expect(page.locator('.duel-answer').first()).toBeEnabled();
    await page.evaluate(() => window.matchSequenceFixture.reveal({ streak: 2 }));
    await expect(page.locator('.duel--reveal')).toBeVisible();
    await page.evaluate(() => { const f = window.matchSequenceFixture; f.results(); f.game.setState({ phase: 'ended' }); });
    await expect(page.locator('.duel--results')).toBeVisible();
    assert.deepEqual(await page.evaluate(() => window.matchLoadingFlashes), [], 'later rounds and results must stay inside the loaded match');
  });
}
