const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.CLIENT_TEST_URL || 'http://localhost:5200';

async function open(t, query) {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'no-preference' });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.addInitScript(() => {
    window.startedCues = [];
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      if (this.buffer?.duration > .05) window.startedCues.push(this.buffer.duration);
      return start.apply(this, args);
    };
  });
  await page.goto(base + '/tests/progression-harness.html?sound&motion&' + query + '#/play');
  await expect(page.getByRole('button', { name: 'Play preview', exact: true })).toBeEnabled();
  await page.evaluate(async () => {
    const resource = path => performance.getEntriesByType('resource').map(item => item.name).filter(url => new URL(url).pathname === path).at(-1) || path;
    const { useSettingsStore } = await import(resource('/src/stores/settingsStore.ts'));
    window.setEffects = enabled => useSettingsStore.setState(state => ({ settings: { ...state.settings, soundEffectsEnabled: enabled } }));
  });
  return page;
}
const cues = page => page.evaluate(() => window.startedCues);
const count = page => page.evaluate(() => window.startedCues.length);
const start = page => page.getByRole('button', { name: 'Play preview', exact: true }).click();
const isAchievement = duration => Math.abs(duration - 2.4) < .015;

test('a newly unlocked award uses the supplied achievement cue after a win, even with a level-up', async t => {
  const page = await open(t, 'game&award=correct_answers_250');
  assert.equal(await count(page), 0, 'Preview waits for the browser gesture');
  await start(page);
  await expect(page.locator('.duel--victory')).toBeVisible();
  await expect(page.locator('.social-dialog--award')).toBeVisible();
  await expect.poll(() => count(page)).toBe(2);
  const heard = await cues(page);
  assert.ok(heard[0] > 3.1 && heard[0] < 3.3, JSON.stringify(heard));
  assert.ok(isAchievement(heard[1]), JSON.stringify(heard));
  await page.evaluate(() => window.progressionFixture.setReceiptStatus('applied'));
  await page.waitForTimeout(150);
  assert.equal(await count(page), 2, 'Refreshing the same receipt never repeats its sound');
  await page.getByRole('button', { name: 'Replay the moment', exact: true }).click();
  await expect.poll(() => count(page)).toBe(3);
  assert.ok(isAchievement((await cues(page)).at(-1)), 'Replay has no extra generic click');
});

test('a loss can still reveal an earned achievement with the defeat and achievement recordings', async t => {
  const page = await open(t, 'game&outcome=loss&award=correct_answers_250');
  await start(page);
  await expect(page.locator('.duel--defeat')).toBeVisible();
  await expect(page.locator('.social-dialog--award')).toBeVisible();
  await expect.poll(() => count(page)).toBe(2);
  const heard = await cues(page);
  assert.ok(heard[0] > 3 && heard[0] < 3.15, JSON.stringify(heard));
  assert.ok(isAchievement(heard[1]), JSON.stringify(heard));
});

test('each chosen reward in a fresh queue gets one reveal cue without stacking button sounds', async t => {
  const page = await open(t, 'result&cosmetic-receipt');
  await start(page);
  await expect(page.locator('.award-reveal__position')).toHaveText('1 of 3');
  await expect.poll(() => count(page)).toBe(1);
  for (let position = 2; position <= 3; position++) {
    await page.waitForTimeout(100);
    await page.getByRole('button', { name: 'Next reward', exact: true }).click();
    await expect(page.locator('.award-reveal__position')).toHaveText(position + ' of 3');
    await expect.poll(() => count(page)).toBe(position);
  }
  assert.ok((await cues(page)).every(isAchievement));
});

test('muting keeps automatic reveals and explicit replay silent and unmuting does not replay them', async t => {
  const page = await open(t, 'result&award=correct_answers_250');
  await page.evaluate(() => window.setEffects(false));
  await start(page);
  await expect(page.locator('.social-dialog--award')).toBeVisible();
  await page.getByRole('button', { name: 'Replay the moment', exact: true }).click();
  assert.equal(await count(page), 0);
  await page.evaluate(() => window.setEffects(true));
  await page.waitForTimeout(200);
  assert.equal(await count(page), 0);
  await page.getByRole('button', { name: 'Replay the moment', exact: true }).click();
  await expect.poll(() => count(page)).toBe(1);
  assert.ok(isAchievement((await cues(page))[0]));
});

test('plain match XP keeps its XP or level-up sound without an achievement cue', async t => {
  for (const levelUp of [false, true]) {
    const page = await open(t, 'game');
    await page.evaluate(levelUp => {
      const receipt = window.progressionFixture.receipt;
      receipt.unlocks = [];
      if (!levelUp) receipt.overall.levelBefore = receipt.overall.levelAfter;
    }, levelUp);
    await start(page);
    await expect(page.locator('.match-xp')).toBeVisible();
    await expect.poll(() => count(page)).toBe(2);
    await expect(page.locator('.social-dialog--award')).toHaveCount(0);
    const heard = await cues(page);
    const reward = heard.find(duration => duration < 1);
    assert.ok(Math.abs(reward - (levelUp ? .8 : .55)) < .02, JSON.stringify(heard));
    assert.equal(heard.some(isAchievement), false);
    await page.close();
  }
});

test('an acknowledged receipt is silent until its award is explicitly replayed', async t => {
  const page = await open(t, 'result&acknowledged&award=correct_answers_250');
  await start(page);
  await expect(page.locator('.progression-receipt')).toBeVisible();
  assert.equal(await count(page), 0);
  await page.getByRole('button', { name: 'View XP breakdown', exact: true }).click();
  await page.locator('.progression-receipt-award').first().click();
  await expect(page.locator('.social-dialog--award')).toBeVisible();
  assert.ok((await cues(page)).every(duration => duration < .25), 'Opening history only has interface clicks');
  const before = await count(page);
  await page.getByRole('button', { name: 'Replay the moment', exact: true }).click();
  await expect.poll(() => count(page)).toBe(before + 1);
  assert.ok(isAchievement((await cues(page)).at(-1)));
});
