const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.CLIENT_TEST_URL || 'http://localhost:5298';

async function fixture(t, query = 'disabled&permanent-collection') {
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.goto(base + '/tests/progression-harness.html?settings&' + query);
  await page.waitForFunction(() => window.progressionFixture);
  return page;
}

test('permanent collection preferences save and recover from failure while XP is disabled', async t => {
  const page = await fixture(t);
  const panel = page.locator('.progression-settings');
  const celebrations = panel.getByRole('switch', { name: /Progression celebrations/ });
  await expect(celebrations).toBeChecked();
  await page.evaluate(() => { window.progressionFixture.failSave = true; });
  await celebrations.click();
  await expect(panel.getByRole('alert')).toBeVisible();
  await expect(celebrations).toBeChecked();
  await page.evaluate(() => { window.progressionFixture.failSave = false; });
  await celebrations.uncheck();
  await expect(celebrations).not.toBeChecked();
  await panel.getByLabel('Who can see all achievements').selectOption('private');
  await expect.poll(() => page.evaluate(() => window.progressionFixture.profile.preferences.achievementCollectionVisibility)).toBe('private');
  await page.evaluate(() => window.progressionFixture.refreshProgression());
  await expect(celebrations).not.toBeChecked();
  const profile = await page.evaluate(() => window.progressionFixture.profile);
  assert.equal(profile.enabled, false);
  assert.equal(profile.collectionEnabled, true);
  assert.match(profile.selections.titleId, /^season:/);
});

test('XP-disabled owners can export their permanent season collection from Settings', async t => {
  const page = await fixture(t);
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download progression data', exact: true }).click();
  const download = await downloaded;
  const data = JSON.parse(fs.readFileSync(await download.path(), 'utf8'));
  assert.equal(data.profile.enabled, false);
  assert.equal(data.profile.collectionEnabled, true);
  assert.equal(data.rewards.length, 1);
  assert.equal(data.rewards[0].permanent, true);
  assert.equal(data.rewards[0].instanceId, data.profile.selections.titleId);
});

test('Settings does not expose progression controls when both XP and collection access are disabled', async t => {
  const page = await fixture(t, 'disabled');
  await expect(page.locator('.progression-settings')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Download progression data', exact: true })).toHaveCount(0);
});
