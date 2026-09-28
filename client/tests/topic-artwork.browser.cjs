const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.CLIENT_TEST_URL || 'http://127.0.0.1:5200';
async function setup(t, query = '') {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = []; page.on('pageerror', error => errors.push(error.message)); t.after(() => assert.deepEqual(errors, []));
  await page.goto(base + '/tests/topic-artwork-harness.html' + query);
  return page;
}
const art = page => page.getByTestId('cover').locator('[data-artwork-state]');
const ready = page => expect(art(page)).toHaveAttribute('data-artwork-state', 'ready');
test('slow covers keep their geometry and never flash unrelated art; remounts paint cached covers immediately', async t => {
  const page = await setup(t, '?delay=1000');
  await expect(art(page)).toHaveAttribute('data-artwork-state', 'loading');
  assert.equal(await art(page).locator('svg,img').count(), 0);
  const before = await art(page).boundingBox(); await ready(page);
  assert.deepEqual(await art(page).boundingBox(), before);
  await expect(page.getByTestId('community').locator('img')).toBeVisible();
  assert.equal(await page.evaluate(() => window.__artworkFixture.calls.length), 1);
  const result = await page.evaluate(() => { const f = window.__artworkFixture; f.remount(); return { commit: f.commits.at(-1), community: !!document.querySelector('[data-testid=community] img') }; });
  assert.equal(result.commit.state, 'ready'); assert.ok(result.commit.src.startsWith('data:image/jpeg;')); assert.equal(result.community, true);
  assert.equal(await art(page).locator('img').evaluate(image => image.complete && image.naturalWidth === 128), true);
  assert.equal(await page.evaluate(() => window.__artworkFixture.calls.length), 1);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
});
test('a fresh page reuses uploaded artwork from disk even when the artwork RPC is offline', async t => {
  const page = await setup(t); await ready(page);
  await expect.poll(() => page.evaluate(async () => (await (await caches.open('bk-topic-artwork-v1')).keys()).length)).toBe(1);
  await page.goto(base + '/tests/topic-artwork-harness.html?offline'); await ready(page);
  assert.equal(await page.evaluate(() => window.__artworkFixture.calls.length), 0);
});
test('new artwork IDs replace cached covers and older in-flight responses cannot overwrite them', async t => {
  const page = await setup(t, '?delay=1000');
  await expect.poll(() => page.evaluate(() => window.__artworkFixture.calls.length)).toBe(1);
  await page.evaluate(() => { window.__artworkFixture.delayMs = 10; window.__artworkFixture.showBroken(); });
  await expect(art(page)).toHaveAttribute('data-artwork-state', 'fallback');
  await expect(page.getByTestId('community').locator('img')).toBeVisible();
  await expect(art(page)).toHaveAttribute('data-artwork-state', 'fallback');
  await page.evaluate(() => window.__artworkFixture.replace()); await ready(page);
  assert.equal(await page.evaluate(() => window.__artworkFixture.calls.includes(window.__artworkFixture.ids.changed)), true);
});
test('offscreen covers wait for proximity and genuine missing artwork keeps its deliberate fallback', async t => {
  const page = await setup(t); await ready(page);
  await expect(page.getByTestId('local').locator('img')).toBeVisible();
  await expect(page.getByTestId('empty').locator('svg')).toBeVisible();
  assert.equal(await page.evaluate(() => window.__artworkFixture.calls.includes(window.__artworkFixture.ids.far)), false);
  await page.getByTestId('far').scrollIntoViewIfNeeded(); await expect(page.getByTestId('far').locator('img')).toBeVisible();
  assert.equal(await page.evaluate(() => window.__artworkFixture.calls.includes(window.__artworkFixture.ids.far)), true);
});
test('blocked browser storage still renders and caches covers in memory', async t => {
  const page = await setup(t);
  await page.addInitScript(() => { Object.defineProperty(window, 'caches', { value: { open: () => Promise.reject(new Error('Storage denied')) }, configurable: true }); });
  await page.reload(); await ready(page);
  await page.evaluate(() => window.__artworkFixture.remount()); await ready(page);
  assert.equal(await page.evaluate(() => window.__artworkFixture.calls.length), 1);
});
test('corrupt persisted artwork is replaced from the server without a broken image', async t => {
  const page = await setup(t); await ready(page);
  await expect.poll(() => page.evaluate(async () => (await (await caches.open('bk-topic-artwork-v1')).keys()).length)).toBe(1);
  await page.evaluate(async () => { const cache = await caches.open('bk-topic-artwork-v1'); await cache.put('/__topic-artwork/v1/' + window.__artworkFixture.ids.first, new Response('data:image/jpeg;base64,AAAA')); });
  await page.reload(); await ready(page);
  assert.equal(await page.evaluate(() => window.__artworkFixture.calls.length), 1);
  assert.equal(await art(page).locator('img').evaluate(image => image.complete && image.naturalWidth === 128), true);
});
