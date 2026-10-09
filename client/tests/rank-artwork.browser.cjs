const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const base = process.env.CLIENT_TEST_URL || 'http://localhost:5211';
async function fixture(t, width = 1280, lang = 'en') {
  const browser = await chromium.launch({ headless: true }); t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width, height: 1000 }, reducedMotion: 'no-preference' });
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(base + '/tests/rank-artwork-harness.html?lang=' + lang);
  await expect(page.locator('.rank-preview__gallery .rank-artwork.is-ready')).toHaveCount(7);
  t.after(() => assert.deepEqual(errors, [])); return page;
}
async function shot(page, name) {
  if (!process.env.RANK_SCREENSHOT_DIR) return;
  fs.mkdirSync(process.env.RANK_SCREENSHOT_DIR, { recursive: true });
  await page.screenshot({ path: path.join(process.env.RANK_SCREENSHOT_DIR, name + '.png') });
}
test('seven distinct full emblems decode, and compact badges load small images without animation', async t => {
  const page = await fixture(t);
  const images = await page.locator('.rank-preview__gallery img').evaluateAll(elements => elements.map(e => ({ src: e.currentSrc, width: e.naturalWidth })));
  assert.equal(new Set(images.map(e => e.src)).size, 7); assert.ok(images.every(e => e.width === 512));
  await expect(page.locator('.rank-preview__small .is-ready')).toHaveCount(7);
  assert.ok(await page.locator('.rank-preview__small img').evaluateAll(elements => elements.every(e => e.naturalWidth === 128)));
  assert.equal(await page.locator('.rank-preview__small').evaluate(e => e.getAnimations({ subtree: true }).length), 0);
  await page.emulateMedia({ reducedMotion: 'reduce' }); await shot(page, 'rank-collection-desktop');
});
test('motion is finite, pauses out of view and in hidden tabs, and respects both motion preferences', async t => {
  const page = await fixture(t), first = page.locator('.rank-preview__gallery .rank-artwork').first();
  await expect(first).toHaveAttribute('data-visible', 'true');
  const timing = await first.evaluate(e => e.getAnimations({ subtree: true }).map(a => a.effect.getTiming()));
  assert.ok(timing.length >= 3); assert.ok(timing.every(a => Number.isFinite(a.iterations)));
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, value: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await expect(first).toHaveAttribute('data-visible', 'false');
  assert.ok(await first.evaluate(e => e.getAnimations({ subtree: true }).every(a => a.playState === 'paused')));
  await page.evaluate(() => { delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); });
  await expect(first).toHaveAttribute('data-visible', 'true');
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect(first).toHaveAttribute('data-visible', 'false');
  await page.evaluate(() => window.scrollTo(0, 0)); await expect(first).toHaveAttribute('data-visible', 'true');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(await first.evaluate(e => e.getAnimations({ subtree: true }).length), 0);
  await page.emulateMedia({ reducedMotion: 'no-preference' }); await page.getByRole('button', { name: 'Toggle reduced motion' }).click();
  assert.equal(await first.evaluate(e => e.getAnimations({ subtree: true }).length), 0);
});
test('broken custom art falls back to its rank and unavailable images retain vector artwork', async t => {
  const page = await fixture(t), custom = page.locator('.rank-preview__fallbacks .rank-artwork').first();
  await expect(custom.locator('img')).toHaveAttribute('src', '/assets/ranks/gold-small.webp');
  await expect(page.locator('.rank-preview__fallbacks .rank-artwork').last().locator('svg')).toHaveCount(1);
  await page.route('**/assets/ranks/gold*.webp', route => route.abort()); await page.reload();
  await expect(custom.locator('img')).toHaveCount(0); await expect(custom.locator('svg')).toBeVisible();
});
test('a confirmed promotion reveals the earned rank once across unrelated updates', async t => {
  const page = await fixture(t); await page.getByRole('button', { name: 'Preview rank promotion' }).click();
  const status = page.locator('.rank-promotion'), art = status.locator('.rank-artwork');
  await expect(status).toContainText('Gold'); await expect(status).toContainText('1,310 MMR');
  await art.scrollIntoViewIfNeeded(); await expect(art).toHaveClass(/is-ready/);
  await expect(art).toHaveAttribute('data-visible', 'true');
  await art.evaluate(e => { window.promotedArtwork = e; e.getAnimations({ subtree: true }).forEach(a => a.finish()); });
  await page.getByRole('button', { name: /Unrelated update/ }).click();
  assert.equal(await art.evaluate(e => e === window.promotedArtwork), true);
  assert.ok(await art.evaluate(e => e.getAnimations({ subtree: true }).every(a => a.playState === 'finished')));
  await page.emulateMedia({ reducedMotion: 'reduce' }); await status.scrollIntoViewIfNeeded(); await shot(page, 'rank-promotion');
});
test('all rank names and the expandable guide fit small phones with larger text in English and Uzbek', async t => {
  const page = await fixture(t, 320);
  for (const lang of ['en', 'uz']) {
    if (lang !== 'en') await page.goto(base + '/tests/rank-artwork-harness.html?lang=' + lang);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.evaluate(() => document.documentElement.style.fontSize = '22px');
    await page.locator('.rank-tier-guide summary').click();
    await expect(page.locator('.rank-tier-guide li')).toHaveCount(7);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
    await page.evaluate(() => window.scrollTo(0, 0)); await shot(page, 'rank-collection-320-' + lang);
  }
});
