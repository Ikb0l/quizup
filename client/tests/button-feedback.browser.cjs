const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');

async function setup(t) {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 320, height: 568 }, reducedMotion: 'no-preference' });
  await page.goto((process.env.CLIENT_TEST_URL || 'http://localhost:5200') + '/tests/mobile-layout-harness.html?scenario=controls');
  const button = page.getByRole('button', { name: 'Join tournament', exact: true });
  await expect(button).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  return { page, button };
}

test('pending buttons retain their size and accessible label and cannot send duplicate actions', async t => {
  const { page, button } = await setup(t);
  const size = () => button.evaluate(el => ({ width: el.offsetWidth, height: el.offsetHeight }));
  const before = await size();
  await button.click();
  await expect(button).toBeDisabled();
  await expect(button).toHaveAttribute('aria-busy', 'true');
  await expect(button.locator('.bk-button__spinner')).toBeVisible();
  assert.deepEqual(await size(), before, 'Loading must not shrink the action or move its neighbors');
  await button.evaluate(el => el.click());
  await expect(page.getByLabel('Actions sent')).toHaveText('1');
  await page.getByRole('button', { name: 'Finish request' }).click();
  await expect(button).toBeEnabled();
  await expect(button.locator('.bk-button__spinner')).toHaveCount(0);
  assert.deepEqual(await size(), before);
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Actions sent')).toHaveText('2');
});

test('press feedback is responsive and stops for app, OS and hidden-page preferences', async t => {
  const { page, button } = await setup(t);
  const scale = () => button.evaluate(el => new DOMMatrixReadOnly(getComputedStyle(el).transform).a);
  const point = await button.boundingBox();
  await page.mouse.move(point.x + point.width / 2, point.y + point.height / 2);
  await page.mouse.down();
  await expect.poll(scale).toBeLessThan(.99);
  // Release outside to test the spring without invoking the action.
  await page.mouse.move(1, 1);
  await page.mouse.up();
  await expect.poll(scale).toBeCloseTo(1, 2);
  await page.getByRole('button', { name: 'Toggle motion' }).click();
  await expect(button).toHaveAttribute('data-motion', 'reduced');
  await button.click();
  await expect(button.locator('.bk-button__spinner')).toHaveCSS('animation-name', 'none');
  await expect.poll(scale).toBe(1);
  await page.getByRole('button', { name: 'Toggle motion' }).click();
  await expect(button.locator('.bk-button__spinner')).toHaveCSS('animation-name', 'button-pending-spin');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(button.locator('.bk-button__spinner')).toHaveCSS('animation-name', 'none');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await expect(button).toHaveAttribute('data-motion', 'reduced');
  await expect(button.locator('.bk-button__spinner')).toHaveCSS('animation-name', 'none');
});
