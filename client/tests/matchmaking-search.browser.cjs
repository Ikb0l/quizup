const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.CLIENT_TEST_URL || 'http://127.0.0.1:5303';
const browserOptions = process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {};

test('waiting for a human keeps rating and explicit bot controls readable on small screens', async t => {
  const browser = await chromium.launch({ headless: true, ...browserOptions });
  t.after(() => browser.close());
  for (const viewport of [{ width: 320, height: 568 }, { width: 667, height: 375 }, { width: 1280, height: 800 }]) {
    for (const language of ['en', 'uz']) {
    const page = await browser.newPage({ viewport, reducedMotion: 'reduce' });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`${base}/tests/matchmaking-search-harness.html?elapsed=65&lang=${language}`);
    await expect(page.getByRole('heading')).toBeVisible();
    await expect(page.locator('.opponent-search__notice')).toContainText('MMR');
    await page.evaluate(() => document.fonts.ready);
    const bot = page.getByRole('button', { name: /bot/i });
    const cancel = page.getByRole('button', { name: language === 'uz' ? 'Bekor qilish' : 'Cancel', exact: true });
    await expect(bot).toBeInViewport();
    await expect(cancel).toBeInViewport();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'search has horizontal overflow');
    assert.ok(await page.getByRole('button').evaluateAll(buttons => buttons.every(button => {
      const bounds = button.getBoundingClientRect();
      return bounds.top >= 0 && bounds.bottom <= innerHeight + 1 && bounds.height >= 44;
    })), `${viewport.width}x${viewport.height} ${language}: search actions must remain fully visible`);
    assert.deepEqual(await page.evaluate(() => window.matchmakingSearchFixture.calls), [], 'waiting must never start a bot automatically');
    await bot.click();
    await expect(bot).toBeDisabled();
    assert.deepEqual(await page.evaluate(() => window.matchmakingSearchFixture.calls), ['bot']);
    assert.deepEqual(errors, []);
    await page.close();
    }
  }
});

test('bot invitation is hidden before the published wait threshold', async t => {
  const browser = await chromium.launch({ headless: true, ...browserOptions });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 320, height: 568 } });
  await page.goto(`${base}/tests/matchmaking-search-harness.html?elapsed=5`);
  await expect(page.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /bot/i })).toHaveCount(0);
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  assert.deepEqual(await page.evaluate(() => window.matchmakingSearchFixture.calls), ['cancel']);
});
