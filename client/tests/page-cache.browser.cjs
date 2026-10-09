const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.CLIENT_TEST_URL || 'http://127.0.0.1:5200';
async function open(t, screen) {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 568 } });
  const errors = []; page.on('pageerror', error => errors.push(error.message)); t.after(() => assert.deepEqual(errors, []));
  await page.goto(`${base}/tests/client-polish-harness.html?screen=${screen}`);
  await expect(page.locator('main')).toBeVisible(); return page;
}
test('a failed background catalogue read keeps loaded topic links available with retry', async t => {
  const page = await open(t, 'topics');
  const count = await page.locator('.topic-card').count(); assert.ok(count > 0);
  await page.evaluate(() => pageCacheFixture.categories.setState({ error: 'offline', isLoading: false }));
  await expect(page.locator('.topic-card')).toHaveCount(count);
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Retry', exact: true })).toBeVisible();
});
test('rankings retain the personal position and reading position throughout background refresh', async t => {
  const page = await open(t, 'rankings');
  await page.evaluate(() => pageCacheFixture.rankings.setState(state => ({
    leaderboardsByKey: { ...state.leaderboardsByKey, 'global:all:': { ...state.leaderboardsByKey['global:all:'],
      records: Array.from({ length: 30 }, (_, i) => ({ ownerId: i === 3 ? 'learner-1' : 'p-' + i, username: 'Player ' + i, rank: i + 1, score: 2000 - i })) } },
  })));
  await expect(page.locator('.competition-personal')).toBeVisible();
  await page.evaluate(() => pageCacheFixture.rankings.setState({ loadingByKey: { 'global:all:': true }, isLoading: true }));
  await expect(page.locator('.competition-personal')).toBeVisible();
  await page.locator('main').evaluate(element => { element.scrollTop = 500; element.dispatchEvent(new Event('scroll')); });
  const before = await page.locator('main').evaluate(element => element.scrollTop); assert.ok(before > 100);
  await page.evaluate(() => pageCacheFixture.rankings.setState({ loadingByKey: { 'global:all:': false }, isLoading: false }));
  await expect.poll(() => page.locator('main').evaluate(element => element.scrollTop)).toBe(before);
});
