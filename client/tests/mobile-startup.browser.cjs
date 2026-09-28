const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.CLIENT_TEST_URL || 'http://localhost:5200';
async function fixture(t) {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 320, height: 568 } });
  await page.addInitScript(() => localStorage.setItem('beneficial-knowledge-settings', JSON.stringify({ state: { settings: { language: 'en' } }, version: 0 })));
  return page;
}
test('web startup renders when Telegram and external fonts are unavailable', async t => {
  const page = await fixture(t);
  await page.route(/https:\/\/(telegram\.org\/js\/telegram-web-app\.js|fonts\.(googleapis|gstatic)\.com)/, () => new Promise(() => {}));
  await page.goto(base + '/#/people', { waitUntil: 'commit' });
  await expect(page.getByLabel('Nickname', { exact: true })).toBeVisible({ timeout: 5000 });
  assert.equal(await page.locator('body').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(255, 255, 255)');
});
test('the first paint has a visible branded fallback before the app bundle loads', async t => {
  const page = await fixture(t);
  await page.route(/\/src\/main\.tsx(?:\?|$)/, () => new Promise(() => {}));
  await page.route('https://telegram.org/**', route => route.abort());
  await page.route('https://fonts.googleapis.com/**', route => route.abort());
  await page.goto(base, { waitUntil: 'commit' });
  await expect(page.locator('#root')).toContainText('Beneficial Knowledge', { timeout: 5000 });
  assert.equal(await page.locator('html').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(255, 255, 255)');
});
test('the branded loading surface stays visible while the lazy app is downloading', async t => {
  const page = await fixture(t);
  await page.route(/\/src\/App\.tsx(?:\?|$)/, () => new Promise(() => {}));
  await page.route('https://telegram.org/**', route => route.abort());
  await page.route('https://fonts.googleapis.com/**', route => route.abort());
  await page.goto(base, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#root [role="status"][aria-busy="true"]')).toContainText('Beneficial Knowledge');
  await expect(page.locator('.app-startup__vector .vector-motion--loading')).toBeVisible();
  assert.equal(await page.locator('#root').evaluate(el => el.scrollWidth > innerWidth), false);
});
test('Mini App loading remains visible and a failed SDK request can retry', async t => {
  const page = await fixture(t);
  let requests = 0, release;
  await page.route('https://telegram.org/js/telegram-web-app.js', async route => {
    requests++;
    if (requests === 1) { await new Promise(resolve => { release = resolve; }); await route.abort(); }
    else await route.fulfill({ contentType: 'application/javascript', body: 'window.Telegram = { WebApp: { initData: "" } };' });
  });
  await page.goto(base + '/#tgWebAppData=fixture&tgWebAppPlatform=ios', { waitUntil: 'domcontentloaded' });
  await expect(page.getByText('Getting ready.', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Nickname', { exact: true })).toHaveCount(0);
  await expect.poll(() => requests).toBe(1);
  release();
  await expect(page.getByRole('button', { name: 'Try again', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(page.getByLabel('Nickname', { exact: true })).toBeVisible();
  assert.equal(requests, 2);
});
