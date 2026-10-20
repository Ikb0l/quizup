const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.CLIENT_TEST_URL || 'http://127.0.0.1:5200';

async function setup(t, query = '', viewport = { width: 390, height: 844 }) {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  // No test account or production writes. App data stays deliberately pending.
  await page.route('**/*', route => route.request().url().startsWith(base) ? route.continue() : route.abort());
  await page.goto(`${base}/tests/play-entry-harness.html?${query}`);
  await expect(page.locator('.discovery-nav__play')).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  return page;
}
async function close(page) {
  await page.locator('.play-picker__close').click();
  await expect(page.locator('.play-picker')).toHaveCount(0);
}
async function open(page) {
  await page.locator('.discovery-nav__play').click();
  await expect(page.getByRole('dialog')).toBeVisible();
}

test('real center Play paints before game warmup and reopens without waiting for background requests', async t => {
  const page = await setup(t, 'stale');
  const timings = [];
  for (let attempt = 0; attempt < 3; attempt++) {
    await open(page);
    await expect(page.locator('.play-picker__topic-choice')).toHaveCount(4);
    await expect.poll(() => page.evaluate(() => window.playEntryFixture.warmups.length)).toBe(attempt * 2 + 1);
    assert.ok(await page.evaluate(() => window.playEntryFixture.warmups.every(event => event.dialogVisible)), 'game preparation ran before the picker was visible');
    assert.equal(await page.evaluate(() => window.playEntryFixture.calls.filter(id => id === 'get_categories').length), 1, 'reopening duplicated the pending catalogue request');
    await close(page);
    // Measure the real handler through the first painted frame and completed entrance.
    timings.push(await page.evaluate(async () => {
      const started = performance.now();
      document.querySelector('.discovery-nav__play').click();
      let firstPaint = null;
      while (performance.now() - started < 1500) {
        await new Promise(requestAnimationFrame);
        const backdrop = document.querySelector('.play-picker-backdrop');
        const opacity = backdrop ? Number(getComputedStyle(backdrop).opacity) : 0;
        if (opacity > 0 && firstPaint === null) firstPaint = performance.now() - started;
        if (opacity === 1) return { firstPaint, settled: performance.now() - started };
      }
      return { firstPaint, settled: Infinity };
    }));
    await close(page);
  }
  assert.ok(timings.every(timing => timing.firstPaint !== null && timing.settled < 800), JSON.stringify(timings));
  t.diagnostic('Play open timings (local Chromium, ms): ' + JSON.stringify(timings));
});

test('a cold catalogue opens a closable loading sheet, then renders topics or supports retry', async t => {
  const page = await setup(t, 'cold');
  await open(page);
  await expect(page.locator('.play-picker__notice')).toBeVisible();
  await close(page);
  await open(page);
  assert.equal(await page.evaluate(() => window.playEntryFixture.calls.filter(id => id === 'get_categories').length), 1);
  await page.evaluate(() => window.playEntryFixture.rejectCategories());
  await expect(page.getByRole('alert')).toBeVisible();
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.playEntryFixture.calls.filter(id => id === 'get_categories').length)).toBe(2);
  await page.evaluate(() => window.playEntryFixture.resolveCategories());
  await expect(page.locator('.play-picker__topic-choice')).toHaveCount(4);
  await page.getByRole('button', { name: 'ELS Vocab', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Find opponent', exact: true })).toBeEnabled();
});

test('pending artwork never prevents choosing a topic and the last activity order survives reopening', async t => {
  const page = await setup(t, 'artwork');
  await open(page);
  await expect(page.locator('.play-picker__topic-choice')).toHaveCount(4);
  await expect(page.locator('.play-picker__topic-choice [data-artwork-state="loading"]')).toHaveCount(4);
  await page.evaluate(() => window.playEntryFixture.resolveActivity());
  await expect(page.locator('.play-picker__topic-choice strong').first()).toHaveText('IQ Test');
  await close(page);
  const firstNames = await page.evaluate(async () => {
    document.querySelector('.discovery-nav__play').click();
    await new Promise(requestAnimationFrame);
    return [...document.querySelectorAll('.play-picker__topic-choice strong')].map(node => node.textContent);
  });
  assert.equal(firstNames[0], 'IQ Test', 'cached choices jumped from their default order on reopen');
  await page.getByRole('button', { name: 'IQ Test', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Find opponent', exact: true })).toBeEnabled();
});

test('Global MMR stays in a larger first card; other topics center artwork above their names', async t => {
  for (const viewport of [{ width: 320, height: 568 }, { width: 390, height: 844 }, { width: 1280, height: 800 }]) {
    const page = await setup(t, 'featured', viewport);
    await open(page);
    await expect.poll(() => page.locator('.play-picker-backdrop').evaluate(el => getComputedStyle(el).opacity)).toBe('1');
    const geometry = await page.locator('.play-picker__topics--quick').evaluate(grid => {
      const rect = el => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height, bottom: r.bottom }; };
      return { grid: rect(grid), cards: [...grid.children].map(el => ({ ...rect(el), featured: el.hasAttribute('data-featured'), art: rect(el.querySelector('.topic-art')), name: rect(el.querySelector('strong')) })) };
    });
    const [hero, ...cards] = geometry.cards;
    assert.equal(hero.featured, true);
    assert.ok(Math.abs(hero.width - geometry.grid.width) < 1);
    assert.ok(cards.every(card => card.y >= hero.bottom + 8 && card.width < hero.width / 2));
    assert.ok(cards.every(card => Math.abs((card.x + card.width / 2) - (card.art.x + card.art.width / 2)) < 3 && card.name.y >= card.art.bottom - 2), 'subject artwork and names are not centered vertically');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    for (const card of await page.locator('.play-picker__topic-choice').all()) await expect(card).toBeInViewport();
    await expect(page.locator('[data-featured] small')).toHaveText('Global MMR');
    await page.close();
  }
});
