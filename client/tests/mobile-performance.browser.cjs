const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.CLIENT_TEST_URL || 'http://127.0.0.1:5200';
async function setup(t) {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'no-preference' });
  const errors = []; page.on('pageerror', error => errors.push(error.message)); t.after(() => assert.deepEqual(errors, []));
  await page.goto(base + '/tests/mobile-performance-harness.html');
  await expect(page.locator('.animated-number > [aria-hidden]').first()).toHaveText('1,000');
  return page;
}
test('totals animate without committing React on each frame, including interrupted updates and live locale changes', async t => {
  const page = await setup(t);
  const visual = page.locator('.animated-number > [aria-hidden]').first();
  const accessible = page.locator('.animated-number > .sr-only').first();
  await page.evaluate(() => { window.mobilePerformance.counterCommits = 0; });
  await page.getByRole('button', { name: 'Increase', exact: true }).click();
  await expect(accessible).toHaveText('2,000');
  await expect.poll(async () => Number((await visual.textContent()).replaceAll(',', ''))).toBeGreaterThan(1000);
  await expect(visual).toHaveText('2,000');
  assert.equal(await page.evaluate(() => window.mobilePerformance.counterCommits), 1, 'one real value update should not schedule a React commit for each animation frame');
  await page.getByRole('button', { name: 'Increase', exact: true }).click();
  await page.getByRole('button', { name: 'Increase', exact: true }).click();
  await expect(accessible).toHaveText('4,000');
  await expect(visual).toHaveText('4,000');
  await page.getByRole('button', { name: 'Decrease', exact: true }).click();
  await expect(accessible).toHaveText('3,000');
  await page.getByRole('button', { name: 'Change language' }).click();
  const uzbekTotal = await page.evaluate(() => new Intl.NumberFormat('uz').format(3000));
  await expect(accessible).toHaveText(uzbekTotal);
  await expect(visual).toHaveText(uzbekTotal);
});
test('totals settle immediately while hidden or reduced and resume from the current value', async t => {
  const page = await setup(t);
  const visual = page.locator('.animated-number > [aria-hidden]').first();
  await page.getByRole('button', { name: 'Increase', exact: true }).click();
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await expect(visual).toHaveText('2,000');
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: false, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await expect(visual).toHaveText('2,000');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.getByRole('button', { name: 'Increase', exact: true }).click();
  await expect(visual).toHaveText('3,000');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.getByRole('button', { name: 'Toggle motion' }).click();
  await page.getByRole('button', { name: 'Increase', exact: true }).click();
  await expect(visual).toHaveText('4,000');
  await page.getByRole('button', { name: 'Toggle motion' }).click();
  await expect(visual).toHaveText('4,000');
});
test('leaving a screen cancels every pending counter frame', async t => {
  const page = await setup(t);
  await page.evaluate(() => {
    const pending = new Set();
    const request = window.requestAnimationFrame.bind(window);
    const cancel = window.cancelAnimationFrame.bind(window);
    window.pendingCounterFrames = pending;
    window.requestAnimationFrame = callback => {
      const id = request(time => { pending.delete(id); callback(time); });
      pending.add(id); return id;
    };
    window.cancelAnimationFrame = id => { pending.delete(id); cancel(id); };
  });
  await page.getByRole('button', { name: 'Increase', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.pendingCounterFrames.size)).toBe(3);
  await page.getByRole('button', { name: 'Toggle counters' }).click();
  await expect(page.locator('.animated-number')).toHaveCount(0);
  assert.equal(await page.evaluate(() => window.pendingCounterFrames.size), 0);
});
test('unchanged visual viewport events do not rewrite root CSS, while a real resize still updates layout', async t => {
  const page = await setup(t);
  const writes = await page.evaluate(async () => {
    let count = 0;
    const original = CSSStyleDeclaration.prototype.setProperty;
    CSSStyleDeclaration.prototype.setProperty = function (...args) { if (this === document.documentElement.style) count++; return original.apply(this, args); };
    try {
      for (let index = 0; index < 20; index++) {
        window.visualViewport.dispatchEvent(new Event('scroll'));
        window.dispatchEvent(new Event('resize'));
        await new Promise(requestAnimationFrame);
      }
      await new Promise(requestAnimationFrame);
      return count;
    } finally { CSSStyleDeclaration.prototype.setProperty = original; }
  });
  assert.equal(writes, 0);
  await page.setViewportSize({ width: 320, height: 568 });
  await expect(page.getByLabel('Viewport')).toHaveText('320 × 568');
  await expect(page.locator('html')).toHaveClass(/ultra-compact-height/);
  assert.equal(await page.evaluate(() => document.documentElement.style.getPropertyValue('--tg-viewport-height')), '568px');
});
