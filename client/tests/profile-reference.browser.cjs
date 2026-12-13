const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.CLIENT_TEST_URL || 'http://127.0.0.1:5341';

async function fixture(t, query = '', motion = 'reduce') {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 1040 }, reducedMotion: motion });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.goto(base + '/tests/progression-harness.html?profile&' + query + '#/profile');
  await expect(page.locator('.profile-match-stats')).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  return page;
}
const animations = page => page.locator('.profile-ribbon,.profile-level,.profile-match-stats').evaluateAll(nodes => nodes.flatMap(node => node.getAnimations({ subtree: true })).length);
const changeProfile = (page, values) => page.evaluate(async values => {
  const resource = path => performance.getEntriesByType('resource').map(item => item.name).filter(url => new URL(url).pathname === path).at(-1) || path;
  const { useProfileStore } = await import(resource('/src/stores/profileStore.ts'));
  useProfileStore.setState(state => ({ profile: { ...state.profile, ...values, globalStats: { ...state.profile.globalStats, ...(values.globalStats || {}) } } }));
}, values);

test('the reference layout shows real match and follow counts, including draws and empty results', async t => {
  const page = await fixture(t);
  await changeProfile(page, { globalStats: { gamesPlayed: 10, wins: 6, losses: 3, draws: 1 } });
  await expect(page.locator('.profile-hero__games dt')).toHaveText('Global matches');
  await expect(page.locator('.profile-hero__games dd')).toHaveText('10');
  await expect(page.locator('.profile-hero__stats .follow-counts button')).toHaveCount(2);
  await expect(page.locator('.profile-match-stats__values [data-outcome=wins] dd')).toContainText('60%');
  await expect(page.locator('.profile-match-stats__values [data-outcome=draws] dd')).toContainText('10%');
  await expect(page.locator('.profile-match-stats__values [data-outcome=losses] dd')).toContainText('30%');
  assert.equal(await page.locator('.profile-match-stats__fill rect').evaluateAll(nodes => nodes.reduce((sum, node) => sum + Number(node.getAttribute('width')), 0)), 600);
  await changeProfile(page, { globalStats: { gamesPlayed: 0, wins: 0, losses: 0, draws: 0 } });
  await expect(page.locator('.profile-hero__games dd')).toHaveText('0');
  await expect(page.locator('.profile-match-stats__chart')).toHaveCount(0);
  await expect(page.locator('.profile-match-stats__empty')).toHaveText('Play a globally rated match to start this record.');
});

test('earned ribbon navigation has an honest counter, opens details, and never saves while browsing', async t => {
  const page = await fixture(t, 'full-showcase');
  await expect(page.locator('.profile-hero-awards__position')).toHaveAttribute('aria-label', 'Award 1 of 3');
  const names = [];
  for (let index = 0; index < 3; index++) {
    names.push(await page.locator('.profile-ribbon__name').innerText());
    await page.getByRole('button', { name: 'Next award', exact: true }).click();
  }
  assert.equal(new Set(names).size, 3);
  await expect(page.locator('.profile-ribbon__name')).toHaveText(names[0]);
  await page.getByRole('button', { name: 'Previous award', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.profile-hero-awards__position')).toHaveAttribute('aria-label', 'Award 3 of 3');
  await page.locator('.profile-ribbon').click();
  await expect(page.getByRole('dialog')).toContainText(names[2]);
  await expect(page.getByRole('dialog').getByText('Earned', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.profile-ribbon')).toBeFocused();
  assert.equal(await page.evaluate(() => window.progressionFixture.calls.filter(call => call.id === 'update_progression_profile').length), 0);
  await expect(page.locator('.profile-hero')).not.toContainText(/Best in|World rank|335/);
});

test('follow counters and profile editing retain their existing actions', async t => {
  const page = await fixture(t);
  await page.locator('.profile-hero__stats .follow-counts button').first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByRole('dialog').locator('button[aria-pressed=true]')).toContainText('Followers');
  assert.equal(await page.evaluate(() => window.progressionFixture.calls.some(call => call.id === 'list_player_follows' && call.payload.direction === 'followers')), true);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Edit profile', exact: true }).click();
  await expect(page.locator('#profile-editor-screen')).toBeVisible();
  await expect(page.locator('#profile-game-name')).toHaveValue('A learner with a thoughtfully long display name');
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.locator('#my-profile-screen')).toBeVisible();
});

test('the ribbon, SVG level meter and result bar animate finitely and respect motion preferences', async t => {
  const page = await fixture(t, 'full-showcase', 'no-preference');
  await page.locator('.profile-ribbon').scrollIntoViewIfNeeded();
  await page.getByRole('button', { name: 'Next award', exact: true }).click();
  await expect.poll(() => animations(page)).toBeGreaterThan(0);
  assert.equal(await page.locator('.profile-ribbon').evaluate(node => node.getAnimations({ subtree: true }).every(animation => animation.effect.getTiming().iterations === 1)), true);
  await expect.poll(() => animations(page), { timeout: 5000 }).toBe(0);
  await page.evaluate(() => window.progressionFixture.refreshProgression());
  assert.equal(await animations(page), 0, 'An unchanged snapshot does not replay motion');
  await page.getByRole('button', { name: 'Next award', exact: true }).click();
  await expect.poll(() => animations(page)).toBeGreaterThan(0);
  await page.evaluate(() => window.progressionFixture.setReducedMotion(true));
  await expect.poll(() => animations(page)).toBe(0);
  await page.evaluate(() => window.progressionFixture.setReducedMotion(false));
  assert.equal(await animations(page), 0);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.getByRole('button', { name: 'Next award', exact: true }).click();
  assert.equal(await animations(page), 0);
});

test('the hero progress meter follows confirmed XP and presents max level correctly', async t => {
  const page = await fixture(t, '', 'no-preference');
  await page.locator('.profile-level').scrollIntoViewIfNeeded();
  await expect(page.locator('.profile-level [role=progressbar]')).toHaveAttribute('aria-valuenow', '60');
  await page.evaluate(() => { window.progressionFixture.profile.overall = { ...window.progressionFixture.profile.overall, xp: 650, xpIntoLevel: 100, xpRemaining: 100 }; return window.progressionFixture.refreshProgression(); });
  await expect(page.locator('.profile-level__percent')).toHaveText('50%');
  await expect.poll(() => page.locator('.profile-level__fill').evaluate(node => node.getAnimations().length)).toBeGreaterThan(0);
  await expect.poll(() => page.locator('.profile-level__fill').evaluate(node => node.getAnimations().length)).toBe(0);
  assert.equal(await page.locator('.profile-level__fill').evaluate(node => parseFloat(getComputedStyle(node).strokeDashoffset)), .5);
  await page.goto(base + '/tests/progression-harness.html?profile&max#/profile');
  await expect(page.locator('.profile-level__percent')).toHaveText('Max');
  await expect(page.locator('.profile-level [role=progressbar]')).toHaveAttribute('aria-valuenow', '1');
});

test('no earned awards, disabled progression and owner exit never expose a false ribbon', async t => {
  for (const query of ['empty', 'disabled']) {
    const page = await fixture(t, query);
    await expect(page.locator('.profile-ribbon')).toHaveCount(0);
    await expect(page.locator('.profile-hero-awards__position')).toHaveCount(0);
  }
  const page = await fixture(t);
  await page.locator('.profile-ribbon').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.evaluate(() => window.progressionFixture.signOut());
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.profile-ribbon,.profile-level')).toHaveCount(0);
});

test('long English and Uzbek identity and award text stay inside the photo and screen', async t => {
  for (const language of ['en', 'uz']) {
    const page = await fixture(t, 'full-showcase&lang=' + language);
    await changeProfile(page, { displayName: 'Oʻtkir Karimov Abdulaziz Muhammadali Shamsiddin', bio: 'Learning history, languages and science. '.repeat(4), countryCode: 'UZ' });
    for (const [width, height] of [[320, 640], [390, 844], [768, 500], [1440, 900]]) {
      await page.setViewportSize({ width, height });
      const result = await page.evaluate(() => {
        const elements = [...document.querySelectorAll('.profile-hero__name,.profile-ribbon__name,.profile-ribbon__date,.profile-hero__bio,.profile-hero__stats')];
        const ids = [...document.querySelectorAll('[id]')].map(node => node.id);
        return { overflow: document.documentElement.scrollWidth > innerWidth, clipped: elements.some(node => node.scrollWidth > node.clientWidth + 1), duplicates: ids.length !== new Set(ids).size };
      });
      assert.deepEqual(result, { overflow: false, clipped: false, duplicates: false }, language + ' at ' + width);
    }
    assert.equal(await animations(page), 0);
  }
});


test('profile navigation keeps sections separate and Customize replaces the hero Play action', async t => {
  const page = await fixture(t);
  const sections = page.getByRole('group', { name: 'Profile sections', exact: true });
  assert.deepEqual(await sections.getByRole('button').allTextContents(), ['Overview', 'Progress', 'History']);
  await expect(sections.getByRole('button', { name: 'Overview', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.profile-hero__actions').getByRole('button', { name: 'Customize', exact: true })).toHaveCount(1);
  await expect(page.locator('.profile-hero__actions').getByRole('button', { name: 'Play', exact: true })).toHaveCount(0);
  await expect(page.locator('.profile-progress-rail,.progression-topic-toggle,.topic-grid')).toHaveCount(0);
  assert.equal(await page.evaluate(() => window.progressionFixture.calls.some(call => call.id === 'get_topic_follows')), false);
  await sections.getByRole('button', { name: 'Progress', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Your performance', exact: true })).toBeVisible();
  await expect(page.locator('.profile-overview,.profile-shortcuts,.history-panel')).toHaveCount(0);
  await expect(page.getByText('Followed topics', { exact: true })).toHaveCount(0);
  await sections.getByRole('button', { name: 'History', exact: true }).click();
  await expect(page.locator('.history-panel')).toBeVisible();
  await expect(page.locator('.profile-overview,.profile-shortcuts,.profile-performance')).toHaveCount(0);
  await expect(page.locator('.history-panel [role=alert]')).toHaveCount(0);
  await sections.getByRole('button', { name: 'Overview', exact: true }).click();
  await expect(page.locator('.profile-match-stats')).toBeVisible();
});
