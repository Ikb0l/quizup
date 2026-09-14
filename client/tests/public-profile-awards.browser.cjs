const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.CLIENT_TEST_URL || 'http://localhost:5201';

async function fixture(t, query = '', width = 390, height = 844) {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width, height }, reducedMotion: 'reduce' });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, [], 'Public awards do not cause uncaught browser errors'));
  await page.goto(base + '/tests/progression-harness.html?player&' + query + '#/profile');
  await expect(page.locator('.profile-public-hero')).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  return page;
}

async function featureThree(page) {
  await page.evaluate(() => {
    window.progressionFixture.profile.selections.showcaseIds = ['first_completion_1', 'completed_sessions_10', 'completed_sessions_50'];
    window.progressionFixture.refreshPublic();
  });
  await expect(page.locator('.public-profile-awards__pin')).toHaveCount(3);
}

test('public portrait and ribbons show only the permitted earned showcase even when the collection is private', async t => {
  const page = await fixture(t, 'stranger&private-collection');
  await expect(page.locator('.public-profile-awards__pin')).toHaveCount(1);
  await expect(page.locator('.public-profile-awards__ribbon-name')).toHaveText('First Steps');
  await expect(page.locator('.public-profile-awards__ribbon-date')).toContainText('2026');
  await expect(page.locator('.public-profile-awards__pin .progression-medal')).toHaveClass(/is-earned/);
  assert.equal(await page.evaluate(() => window.progressionFixture.calls.some(call => call.id === 'get_player_progression' && call.payload.section === 'achievements')), false);
  await page.locator('.public-profile-awards__ribbon').click();
  await expect(page.getByRole('dialog')).toContainText('First Steps');
  await expect(page.getByRole('dialog').getByText('Earned', { exact: true })).toBeVisible();
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Remove from profile', exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.locator('.public-profile-awards__ribbon')).toBeFocused();
});

test('portrait medals select one corresponding gold name ribbon without saving or inventing extra awards', async t => {
  const page = await fixture(t, 'custom');
  await featureThree(page);
  await expect(page.locator('.public-profile-awards__ribbon')).toHaveCount(1);
  const pin = page.locator('.public-profile-awards__pin').filter({ has: page.locator('.progression-medal--tier-2') });
  await expect(pin).toHaveCount(1);
  await pin.click();
  await expect(pin).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.public-profile-awards__pin[aria-pressed=true]')).toHaveCount(1);
  await expect(page.locator('.public-profile-awards__ribbon-name')).toHaveText('Regular Learner · 50');
  await page.locator('.public-profile-awards__ribbon').click();
  await expect(page.getByRole('dialog')).toContainText('Regular Learner · 50');
  assert.equal(await page.evaluate(() => window.progressionFixture.calls.some(call => call.id === 'update_progression_profile')), false);
  await page.keyboard.press('Escape');
  await page.locator('.public-profile-awards__pin').first().focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.public-profile-awards__ribbon-name')).toHaveText('First Steps');
  await expect(page.locator('.profile-public-hero')).not.toContainText(/Best in|World rank|Club/);
});

test('privacy revocation, account exit or viewer changes remove portrait medals, ribbons and an open achievement detail', async t => {
  for (const change of ['revokeVisibility', 'signOut', 'switchViewer']) {
    const page = await fixture(t);
    await page.locator('.public-profile-awards__ribbon').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.evaluate(async method => {
      if (method !== 'switchViewer') { window.progressionFixture[method](); return; }
      const path = '/src/stores/authStore.ts';
      const resource = performance.getEntriesByType('resource').map(item => item.name).filter(url => new URL(url).pathname === path).at(-1) || path;
      const { useAuthStore } = await import(resource);
      useAuthStore.setState(state => ({ user: { ...state.user, userId: '66666666-6666-4666-8666-666666666666' } }));
    }, change);
    await expect(page.locator('.public-profile-awards__pin')).toHaveCount(0);
    await expect(page.locator('.public-profile-awards__ribbon')).toHaveCount(0);
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
});

test('profiles without earned showcase medals do not render placeholder pins or ribbons', async t => {
  for (const query of ['empty', 'no-featured', 'stranger&hidden-progression']) {
    const page = await fixture(t, query);
    await expect(page.locator('.profile-public-hero h1')).toHaveText('Ikboljon');
    await expect(page.locator('.public-profile-awards__pin')).toHaveCount(0);
    await expect(page.locator('.public-profile-awards__ribbon')).toHaveCount(0);
  }
});

test('three medal pins stay clear of the name and translated ribbons fit the classic public page', async t => {
  for (const language of ['en', 'uz']) {
    const page = await fixture(t, 'custom&lang=' + language, 390, 1120);
    await featureThree(page);
    for (const width of [320, 390, 768]) {
      await page.setViewportSize({ width, height: 1120 });
      const geometry = await page.evaluate(() => {
        const name = document.querySelector('.profile-public-hero h1').getBoundingClientRect();
        const pins = [...document.querySelectorAll('.public-profile-awards__pin')].map(element => element.getBoundingClientRect());
        const ribbons = [...document.querySelectorAll('.public-profile-awards__ribbon-name,.public-profile-awards__ribbon-date')];
        return { overflow: document.documentElement.scrollWidth > innerWidth, pinsInsideScreen: pins.every(pin => pin.left >= 0 && pin.right <= innerWidth), pinsAboveName: pins.every(pin => pin.bottom <= name.top + 1), ribbonsFit: ribbons.every(element => element.scrollWidth <= element.clientWidth + 1), minimumTarget: Math.min(...pins.map(pin => pin.width)) };
      });
      assert.equal(geometry.overflow, false); assert.equal(geometry.pinsInsideScreen, true);
      assert.equal(geometry.pinsAboveName, true); assert.equal(geometry.ribbonsFit, true);
      assert.ok(geometry.minimumTarget >= 44);
    }
    await page.setViewportSize({ width: 390, height: 1120 });
    await expect.poll(() => page.locator('.profile-public-hero__background').evaluate(image => image.complete && image.naturalWidth > 0)).toBe(true);
    await page.screenshot({ path: '/tmp/public-profile-awards-' + language + '-390.png' });
  }
});
