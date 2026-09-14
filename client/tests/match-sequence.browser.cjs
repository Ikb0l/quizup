const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.CLIENT_TEST_URL || 'http://localhost:5201';
async function setup(t, query = '', motion = 'reduce') {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: motion });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.clock.install();
  await page.goto(base + '/tests/match-sequence-harness.html' + query);
  await page.waitForFunction(() => window.matchSequenceFixture);
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
  t.after(() => assert.deepEqual(errors, [], 'No uncaught sequence errors'));
  return page;
}
test('versus panels show actual identities and hide private progression without changing the players', async t => {
  const page = await setup(t);
  await expect(page.locator('.match-sequence-player')).toHaveCount(2);
  await expect(page.locator('.match-sequence-player__cover')).toHaveCount(2);
  await expect(page.locator('.match-sequence-player__title')).toHaveCount(2);
  await expect(page.locator('.match-sequence-player__level').first()).toHaveText('Level 7');
  await expect(page.locator('.match-sequence-player__portrait .duel-avatar img')).toHaveCount(2);
  const aligned = await page.evaluate(() => {
    const bolt = document.querySelector('.match-sequence-divider__bolt').getBoundingClientRect();
    const line = document.querySelector('.match-sequence-divider__line').getBoundingClientRect();
    return Math.abs((bolt.y + bolt.height / 2) - (line.y + line.height / 2)) < 1;
  });
  assert.equal(aligned, true, 'The bolt stays centered on the horizontal seam');
  await page.evaluate(() => window.matchSequenceFixture.hideIdentity());
  await expect(page.locator('.match-sequence-player__cover')).toHaveCount(0);
  await expect(page.locator('.match-sequence-player__title')).toHaveCount(0);
  await expect(page.locator('.match-sequence-player__level')).toHaveCount(0);
  await expect(page.locator('.match-sequence-player__name').first()).toContainText('A learner');
});
test('uploaded avatar and custom cover references resolve through the profile media adapter', async t => {
  const page = await setup(t);
  await page.evaluate(() => window.matchSequenceFixture.media());
  const avatar = page.locator('.match-sequence-player__portrait .duel-avatar img').first();
  const cover = page.locator('.match-sequence-player__cover').first();
  await expect(avatar).toHaveAttribute('src', /^blob:/);
  await expect(cover).toHaveAttribute('src', /^blob:/);
  await expect.poll(() => avatar.evaluate(image => image.complete && image.naturalWidth === 8)).toBe(true);
  await expect.poll(() => cover.evaluate(image => image.complete && image.naturalWidth === 8)).toBe(true);
});
test('round slate retains real scores and an incoming question immediately takes over', async t => {
  const page = await setup(t, '?round');
  await expect(page.getByRole('heading', { name: 'Round 5', exact: true })).toBeVisible();
  await expect(page.getByText('5 of 7', { exact: true })).toBeVisible();
  await expect(page.locator('.duel-score-value').first()).toHaveText('230');
  await expect(page.locator('.duel-score-value').last()).toHaveText('190');
  await page.evaluate(() => window.matchSequenceFixture.read());
  await expect(page.getByRole('heading', { name: 'Which word best completes this sentence?' })).toBeVisible();
  await expect(page.locator('.match-round-content')).toHaveCount(0);
});
test('question gets two reading seconds before all options appear with the full answer clock', async t => {
  const page = await setup(t, '?read&auto');
  await page.evaluate(() => window.matchSequenceFixture.read(true, 6));
  await expect(page.getByRole('heading', { name: 'Which word best completes this sentence?' })).toBeVisible();
  await expect(page.locator('.duel-answer')).toHaveCount(0);
  await page.clock.runFor(1900);
  await expect(page.locator('.duel-answer')).toHaveCount(0);
  await page.clock.runFor(100);
  await expect(page.locator('.duel-answer')).toHaveCount(4);
  await expect(page.locator('.duel-timer strong')).toHaveText('10');
  await expect(page.locator('.duel-answer').first()).toBeEnabled();
  await page.locator('.duel-answer').first().click();
  assert.equal(await page.evaluate(() => window.matchSequenceFixture.submitted), 1);
});
test('an early options packet remains unavailable until the authoritative boundary', async t => {
  const page = await setup(t, '?read');
  await page.evaluate(() => window.matchSequenceFixture.read(false, 6));
  await page.evaluate(() => window.matchSequenceFixture.release());
  await expect(page.locator('.duel-answer')).toHaveCount(0);
  await page.evaluate(() => window.matchSequenceFixture.game.getState().submitAnswer(0));
  assert.equal(await page.evaluate(() => window.matchSequenceFixture.submitted), 0);
  await page.clock.runFor(2000);
  await expect(page.locator('.duel-answer')).toHaveCount(4);
  await expect(page.locator('.duel-timer strong')).toHaveText('10');
});
test('reconnect and legacy packets never add another local reading delay', async t => {
  const page = await setup(t, '?round');
  await page.evaluate(() => window.matchSequenceFixture.reconnect());
  await expect(page.locator('.duel-answer')).toHaveCount(4);
  await expect(page.locator('.duel-timer strong')).toHaveText('7');
  await page.evaluate(() => window.matchSequenceFixture.legacy());
  await expect(page.getByRole('button', { name: 'One', exact: true })).toBeEnabled();
});
test('sequence motion follows preferences and responsive screens keep identities readable', async t => {
  const page = await setup(t, '?lang=uz', 'no-preference');
  await expect(page.locator('.match-sequence-intro')).toHaveAttribute('data-motion', 'running');
  await expect(page.locator('.match-sequence-divider__bolt')).toHaveCSS('animation-name', 'match-sequence-bolt');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(page.locator('.match-sequence-divider__bolt')).toHaveCSS('animation-name', 'none');
  for (const [width, height] of [[320, 640], [390, 844], [768, 360], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await expect(page.locator('.match-sequence-player__name').first()).toBeVisible();
  }
  await page.evaluate(() => window.matchSequenceFixture.round());
  await expect(page.getByRole('heading', { name: '5-raund', exact: true })).toBeVisible();
});
