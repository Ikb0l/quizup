const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.CLIENT_TEST_URL || 'http://localhost:5298';

async function fixture(t, query, width = 390) {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width, height: 844 }, reducedMotion: 'reduce' });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.goto(base + '/tests/progression-harness.html?' + query + '#/profile');
  await page.waitForFunction(() => window.progressionFixture);
  await page.evaluate(() => document.fonts.ready);
  return page;
}

test('owner medals precede XP and explicit visibility settings save without changing equipped awards', async t => {
  const page = await fixture(t, 'profile');
  await expect(page.locator('.profile-awards-gallery .profile-achievement')).toHaveCount(3);
  assert.equal(await page.evaluate(() => !!(document.querySelector('.profile-achievements').compareDocumentPosition(document.querySelector('.profile-progress-rail')) & Node.DOCUMENT_POSITION_FOLLOWING)), true);
  const before = await page.evaluate(() => structuredClone(window.progressionFixture.profile));
  await expect(page.locator('.profile-awards-visibility')).toContainText('Mutual friends');
  await page.getByRole('button', { name: 'Change visibility', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Who can see all achievements')).toHaveValue('friends');
  assert.equal(await page.evaluate(() => window.progressionFixture.calls.filter(call => call.id === 'update_progression_profile').length), 0);
  await dialog.getByLabel('Who can see all achievements').selectOption('public');
  await expect(dialog.getByLabel('Who can see all achievements')).toHaveValue('public');
  const after = await page.evaluate(() => structuredClone(window.progressionFixture.profile));
  assert.deepEqual(after.selections, before.selections);
  assert.equal(after.preferences.achievementCollectionVisibility, 'public');
  assert.equal(after.preferences.topicProgressVisibility, before.preferences.topicProgressVisibility);
  assert.equal(after.revision, before.revision + 1);
  await page.keyboard.press('Escape');
  await expect(page.locator('.profile-awards-visibility')).toContainText('Everyone');
});

test('a failed owner visibility save keeps the existing audience and earned showcase', async t => {
  const page = await fixture(t, 'profile');
  await page.getByRole('button', { name: 'Change visibility', exact: true }).click();
  await page.evaluate(() => { window.progressionFixture.failSave = true; });
  const select = page.getByRole('dialog').getByLabel('Who can see all achievements');
  await select.selectOption('public');
  await expect(page.getByRole('alert')).toContainText('Changes could not be saved');
  await expect(select).toHaveValue('friends');
  await page.keyboard.press('Escape');
  await expect(page.locator('.profile-awards-gallery .profile-achievement')).toHaveCount(3);
  await expect(page.locator('.profile-awards-visibility')).toContainText('Mutual friends');
});

test('strangers see selected medals but never request a friends-only or private collection', async t => {
  for (const query of ['public&stranger', 'public&stranger&private-collection']) {
    const page = await fixture(t, query);
    await expect(page.locator('.progression-public-medals button')).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'View collection', exact: true })).toHaveCount(0);
    await expect(page.getByText('Achievement collection is private', { exact: true })).toBeVisible();
    assert.equal(await page.evaluate(() => window.progressionFixture.calls.some(call => call.id === 'get_player_progression' && call.payload.section === 'achievements')), false);
    await page.locator('.progression-public-medals button').click();
    await expect(page.getByRole('dialog')).toContainText('First Steps');
    await expect(page.getByRole('dialog')).toContainText('Earned');
  }
});

test('mutual friends and explicitly public collections show featured plus recent earned medals without duplicates', async t => {
  for (const query of ['public', 'public&stranger&public-collection', 'public&hidden-progression']) {
    const page = await fixture(t, query);
    await expect(page.locator('.progression-public-medals button')).toHaveCount(3);
    await expect(page.locator('.progression-public-medals button[data-featured=true]')).toHaveCount(1);
    await expect(page.getByText('3 achievements earned', { exact: true })).toBeVisible();
    const names = await page.locator('.progression-public-medals strong').allTextContents();
    assert.equal(new Set(names).size, 3);
    await page.locator('.progression-public-medals button').last().click();
    await expect(page.getByRole('dialog')).toContainText('Regular Learner · 50');
  }
});

test('reducing access removes recent medals and their open detail while preserving the permitted featured medal', async t => {
  const page = await fixture(t, 'public&stranger&public-collection');
  await expect(page.locator('.progression-public-medals button')).toHaveCount(3);
  await page.locator('.progression-public-medals button').last().click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.evaluate(() => { window.progressionFixture.profile.preferences.achievementCollectionVisibility = 'private'; window.progressionFixture.refreshPublic(); });
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.progression-public-medals button')).toHaveCount(1);
  await expect(page.getByText('3 achievements earned', { exact: true })).toHaveCount(0);
  await page.evaluate(() => { window.progressionFixture.profile.preferences.showPublicProgression = false; window.progressionFixture.refreshPublic(); });
  await expect(page.locator('.progression-public-medals')).toHaveCount(0);
  await expect(page.getByText('This player’s progression is private.', { exact: true })).toBeVisible();
});

test('a failed permitted collection keeps featured awards and exposes a working retry for recent medals', async t => {
  const page = await fixture(t, 'public&collection-error');
  await expect(page.locator('.progression-public-medals button')).toHaveCount(1);
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByText('3 achievements earned', { exact: true })).toHaveCount(0);
  await page.evaluate(() => { window.progressionFixture.failAchievementReads = false; });
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(page.locator('.progression-public-medals button')).toHaveCount(3);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('unearned and private collections have honest empty states without invented medals', async t => {
  const owner = await fixture(t, 'profile&empty');
  await expect(owner.locator('.profile-first-achievement')).toContainText('First Steps');
  await expect(owner.locator('.profile-awards-gallery')).toHaveCount(0);
  await expect(owner.locator('.profile-first-achievement .progression-medal')).toHaveClass(/is-locked/);
  const publicPage = await fixture(t, 'public&empty');
  await expect(publicPage.getByText('No achievements earned yet.', { exact: true })).toBeVisible();
  await expect(publicPage.locator('.progression-public-medals')).toHaveCount(0);
  const privatePage = await fixture(t, 'public&stranger&no-featured');
  await expect(privatePage.getByText('Achievement collection is private', { exact: true })).toBeVisible();
  await expect(privatePage.getByText('No achievements earned yet.', { exact: true })).toHaveCount(0);
});

test('owner and public medal galleries retain readable artwork and titles on narrow English and Uzbek profiles', async t => {
  for (const language of ['en', 'uz']) {
    for (const query of ['profile', 'public']) {
      const page = await fixture(t, query + '&lang=' + language, 320);
      const gallery = page.locator(query === 'profile' ? '.profile-awards-gallery' : '.progression-public-medals');
      await expect(gallery.locator('button')).toHaveCount(3);
      for (const width of [320, 390, 768]) {
        await page.setViewportSize({ width, height: 844 });
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
        assert.equal(await gallery.evaluate(element => element.scrollWidth > element.clientWidth + 2), false);
        assert.equal(await gallery.evaluate(element => element.getBoundingClientRect().left >= 12), true, 'Gallery keeps an inset from the screen edge');
        for (const title of await gallery.locator('strong').all()) {
          assert.equal(await title.evaluate(element => element.scrollWidth > element.clientWidth + 1), false);
        }
        assert.equal(await gallery.locator('.progression-medal').first().evaluate(element => element.getBoundingClientRect().width >= 65), true);
      }
      await page.setViewportSize({ width: 390, height: 844 });
      await gallery.scrollIntoViewIfNeeded();
      await page.screenshot({ path: '/tmp/profile-awards-' + query + '-' + language + '.png' });
    }
  }
});
