const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = (process.env.CLIENT_TEST_URL || 'http://localhost:5200') + '/tests/mobile-layout-harness.html?scenario=';
async function launch(t) {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  return browser;
}
test('animated totals keep the real accessible value and recover after visibility and preference changes', async t => {
  const browser = await launch(t);
  const page = await browser.newPage({ reducedMotion: 'no-preference' });
  await page.goto(base + 'counter');
  const number = page.locator('.animated-number > [aria-hidden="true"]');
  const accessibleNumber = page.locator('.animated-number > .sr-only');
  await expect(accessibleNumber).toHaveText('1,000');
  await expect(number).toHaveText('1,000');

  await page.getByRole('button', { name: 'Increase' }).click();
  await expect(accessibleNumber).toHaveText('1,250');
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await expect(number).toHaveText('1,250');
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: false, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await expect(number).toHaveText('1,250');

  await page.getByRole('button', { name: 'Toggle motion' }).click();
  await page.getByRole('button', { name: 'Increase' }).click();
  await expect(number).toHaveText('1,500');
  await page.getByRole('button', { name: 'Toggle motion' }).click();
  await expect(number).toHaveText('1,500');

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForTimeout(60);
  await page.getByRole('button', { name: 'Increase' }).click();
  assert.equal(await number.textContent(), '1,750', 'OS preference changes must show the total immediately');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.getByRole('button', { name: 'Increase' }).click();
  await expect(number).toHaveText('2,000');
});
test('search radar stops on hidden tabs and honors live reduced-motion changes', async t => {
  const browser = await launch(t);
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'no-preference' });
  await page.goto(base + 'search');
  const search = page.locator('.opponent-search');
  const signals = page.locator('.opponent-search__radar');
  const sweep = page.locator('.opponent-search__radar-sweep');
  await expect(signals).toHaveCount(2);
  await expect(signals.first()).toHaveCSS('animation-name', 'search-radar-wave');
  await expect(sweep).toHaveCSS('animation-name', 'search-radar-sweep');
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await expect(search).toHaveAttribute('data-motion', 'paused');
  assert.equal(await signals.first().evaluate(el => getComputedStyle(el).animationPlayState), 'paused');
  await expect(sweep).toHaveCSS('animation-play-state', 'paused');
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: false, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await expect(search).toHaveAttribute('data-motion', 'running');
  await expect(signals.first()).toHaveCSS('animation-play-state', 'running');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(search).toHaveAttribute('data-motion', 'reduced');
  assert.equal(await signals.first().evaluate(el => getComputedStyle(el).animationName), 'none');
  await expect(sweep).toHaveCSS('animation-name', 'none');
  await expect(page.getByRole('button', { name: 'Cancel', exact: true })).toBeInViewport();
});
test('reference results retain the real review and rematch actions on a narrow phone', async t => {
  const browser = await launch(t);
  const page = await browser.newPage({ viewport: { width: 320, height: 568 }, reducedMotion: 'reduce' });
  await page.goto(base + 'results');
  await expect(page.getByRole('heading', { name: 'You win!' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Rematch', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Review Answers', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('Choose the matching word.');
  await page.getByRole('button', { name: 'Back to results' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
});
test('victory confetti is visible above the result background and stops when motion is paused', async t => {
  const browser = await launch(t);
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'no-preference' });
  await page.goto(base + 'results');
  const effect = page.locator('.duel-celebration');
  await expect(effect.locator('i')).toHaveCount(48);
  assert.ok(Number(await effect.evaluate(el => getComputedStyle(el).zIndex)) >= 0, 'Celebration must render above the opaque result background');
  await expect.poll(() => effect.locator('i').evaluateAll(nodes => nodes.filter(el => Number(getComputedStyle(el).opacity) > .2).length)).toBeGreaterThan(0);
  assert.equal(await effect.evaluate(el => getComputedStyle(el).pointerEvents), 'none', 'Confetti must never intercept result controls');
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await expect(effect).toHaveAttribute('data-motion', 'paused');
  assert.equal(await effect.locator('i').first().evaluate(el => getComputedStyle(el).animationPlayState), 'paused');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(await effect.locator('i').first().evaluate(el => getComputedStyle(el).animationName), 'none');
  await expect(page.getByRole('heading', { name: 'You win!' })).toBeVisible();
});
