const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const url = (process.env.CLIENT_TEST_URL || 'http://localhost:5200') + '/tests/tab-motion-harness.html';

async function launch(t) {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  return browser;
}

test('navigation indicator follows the active tab and touch controls settle after release', async t => {
  const browser = await launch(t);
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'no-preference' });
  await page.goto(url);
  const indicator = page.locator('.discovery-nav__indicator');
  const initial = await indicator.boundingBox();
  assert.ok(initial);
  await page.getByRole('button', { name: 'Topics', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Topics', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(indicator).toHaveCount(1);
  await expect.poll(async () => (await indicator.boundingBox())?.x ?? 0).toBeGreaterThan(initial.x + 60);

  const filter = page.getByRole('button', { name: 'Filter topics' });
  await filter.hover();
  await page.mouse.down();
  await expect.poll(() => filter.evaluate(el => new DOMMatrix(getComputedStyle(el).transform).a)).toBeLessThan(.98);
  await page.mouse.up();
  await expect(filter).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => filter.evaluate(el => new DOMMatrix(getComputedStyle(el).transform).a)).toBeGreaterThan(.995);

  const back = page.getByRole('button', { name: 'Back' });
  await back.hover();
  await page.mouse.down();
  await expect.poll(() => back.evaluate(el => new DOMMatrix(getComputedStyle(el).transform).a)).toBeLessThan(.98);
  await page.mouse.up();
  await expect.poll(() => back.evaluate(el => new DOMMatrix(getComputedStyle(el).transform).a)).toBeGreaterThan(.995);

  const start = page.getByRole('button', { name: 'Start practice' });
  await start.hover();
  await page.mouse.down();
  await expect.poll(() => start.evaluate(el => new DOMMatrix(getComputedStyle(el).transform).m42)).toBeGreaterThan(1.5);
  await page.mouse.up();
  await expect.poll(() => start.evaluate(el => new DOMMatrix(getComputedStyle(el).transform).m42)).toBeLessThan(.1);

  const sound = page.getByRole('switch', { name: 'Sound effects' });
  await sound.hover();
  await page.mouse.down();
  await expect.poll(() => sound.evaluate(el => parseFloat(getComputedStyle(el, '::after').width))).toBeGreaterThan(22);
  await page.mouse.up();
  await expect(sound).toBeChecked();
  await expect.poll(() => sound.evaluate(el => new DOMMatrix(getComputedStyle(el, '::after').transform).m41)).toBeGreaterThan(23);

  const artButton = page.getByRole('button', { name: /Practice topic/ });
  const art = artButton.locator('.topic-art');
  await artButton.hover();
  await page.mouse.down();
  await expect.poll(() => art.evaluate(el => new DOMMatrix(getComputedStyle(el).transform).a)).toBeLessThan(.95);
  await page.mouse.up();
  await expect.poll(() => art.evaluate(el => new DOMMatrix(getComputedStyle(el).transform).a)).toBeGreaterThan(.995);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
});

test('OS and app reduced-motion preferences remove decorative entrance and press transforms', async t => {
  const browser = await launch(t);
  const page = await browser.newPage({ viewport: { width: 320, height: 568 }, reducedMotion: 'reduce' });
  await page.goto(url);
  assert.equal(await page.locator('.discovery-header__title').evaluate(el => getComputedStyle(el).animationName), 'none');
  const filter = page.getByRole('button', { name: 'Filter topics' });
  await filter.hover();
  await page.mouse.down();
  assert.equal(await filter.evaluate(el => getComputedStyle(el).transform), 'none');
  await page.mouse.up();
  const back = page.getByRole('button', { name: 'Back' });
  await back.hover();
  await page.mouse.down();
  assert.equal(await back.evaluate(el => getComputedStyle(el).transform), 'none');
  await page.mouse.up();
  const start = page.getByRole('button', { name: 'Start practice' });
  await start.hover();
  await page.mouse.down();
  assert.equal(await start.evaluate(el => getComputedStyle(el).transform), 'none');
  await page.mouse.up();
  const sound = page.getByRole('switch', { name: 'Sound effects' });
  assert.equal(await sound.evaluate(el => getComputedStyle(el, '::after').transitionDuration), '0s');
  await sound.check();
  await expect(sound).toBeChecked();

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.getByRole('button', { name: 'Toggle app motion' }).click();
  await expect(page.locator('html')).toHaveClass(/reduced-motion/);
  assert.ok(parseFloat(await sound.evaluate(el => getComputedStyle(el, '::after').transitionDuration)) <= .001);
  await filter.hover();
  await page.mouse.down();
  assert.equal(await filter.evaluate(el => getComputedStyle(el).transform), 'none');
  await page.mouse.up();
  await page.getByRole('button', { name: 'People', exact: true }).click();
  await expect(page.getByRole('button', { name: 'People', exact: true })).toHaveAttribute('aria-current', 'page');
  assert.equal(await page.locator('.discovery-nav__item[aria-current="page"] > svg').evaluate(el => getComputedStyle(el).transform), 'none');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
});
