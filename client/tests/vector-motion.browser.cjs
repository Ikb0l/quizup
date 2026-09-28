const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.CLIENT_TEST_URL || 'http://127.0.0.1:5200';
async function setup(t) {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'no-preference' });
  const errors = []; page.on('pageerror', error => errors.push(error.message)); t.after(() => assert.deepEqual(errors, []));
  await page.goto(base + '/tests/vector-motion-harness.html');
  return page;
}
const running = locator => locator.evaluate(el => el.getAnimations({ subtree: true }).filter(a => a.playState === 'running').length);
test('vector feedback responds to real actions once and keeps button geometry stable', async t => {
  const page = await setup(t), heart = page.getByRole('button', { name: 'Like', exact: true });
  const before = await heart.boundingBox();
  await heart.click(); await expect(heart).toHaveAttribute('aria-pressed', 'true');
  assert.ok(await running(heart) > 0);
  const after = await heart.boundingBox(); assert.deepEqual(after, before);
  await expect.poll(() => running(heart)).toBe(0);
  await page.getByRole('button', { name: /Unrelated update/ }).click(); assert.equal(await running(heart), 0);
  await page.getByRole('button', { name: 'Select topic', exact: true }).click();
  await expect(page.locator('.vector-motion--check')).toBeVisible();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  assert.ok(await running(page.locator('.vector-motion--bookmark')) > 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
});
test('waiting vectors stop outside the viewport, when hidden and when either motion preference changes', async t => {
  const page = await setup(t), waiting = page.getByTestId('waiting');
  await waiting.scrollIntoViewIfNeeded(); await expect.poll(() => running(waiting)).toBeGreaterThan(0);
  await page.locator('main').evaluate(el => { el.scrollTop = el.scrollHeight; }); await expect.poll(() => running(waiting)).toBe(0);
  await waiting.scrollIntoViewIfNeeded(); await expect.poll(() => running(waiting)).toBeGreaterThan(0);
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await expect.poll(() => running(waiting)).toBe(0);
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: false, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await expect.poll(() => running(waiting)).toBeGreaterThan(0);
  await page.emulateMedia({ reducedMotion: 'reduce' }); await expect.poll(() => running(waiting)).toBe(0);
  await page.emulateMedia({ reducedMotion: 'no-preference' }); await expect.poll(() => running(waiting)).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Reduced motion: off' }).click(); await expect.poll(() => running(waiting)).toBe(0);
});
test('new notifications and navigation get a bounded cue while progress reflects its real value immediately', async t => {
  const page = await setup(t);
  await page.getByRole('button', { name: 'New notification', exact: true }).click();
  const bell = page.locator('.notification-motion'); assert.ok(await running(bell) > 0);
  await expect(bell.getByRole('button')).toHaveAttribute('aria-label', 'Notifications, 1 unread');
  await expect.poll(() => running(bell)).toBe(0);
  await page.getByRole('button', { name: 'Topics', exact: true }).click();
  assert.ok(await running(page.locator('.discovery-nav__item[aria-current=page] svg')) > 0);
  await page.getByRole('button', { name: 'Add progress' }).click();
  const progress = page.getByRole('progressbar');
  await expect(progress).toHaveAttribute('aria-valuenow', '40'); assert.ok(await running(progress) > 0);
  await page.emulateMedia({ reducedMotion: 'reduce' }); await expect.poll(() => running(progress)).toBe(0);
  await page.getByRole('button', { name: 'Add progress' }).click(); await expect(progress).toHaveAttribute('aria-valuenow', '55');
  assert.equal(await running(progress), 0);
});
