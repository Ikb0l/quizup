const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.CLIENT_TEST_URL || 'http://localhost:5201';

async function setup(t, language = 'en') {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, [], 'No uncaught profile errors'));
  await page.goto(base + '/tests/progression-harness.html?profile&lang=' + language + '#/profile');
  await page.locator('.profile-hero').waitFor();
  await page.evaluate(async () => {
    const resource = path => performance.getEntriesByType('resource').map(item => item.name).filter(url => new URL(url).pathname === path).at(-1) || path;
    const { useProfileStore } = await import(resource('/src/stores/profileStore.ts'));
    const { useProgressionStore } = await import(resource('/src/stores/progressionStore.ts'));
    window.heroFixture = {
      change(values) { useProfileStore.setState(state => ({ profile: { ...state.profile, ...values } })); },
      frame(frameId) { useProgressionStore.setState(state => ({ snapshot: { ...state.snapshot, selections: { ...state.snapshot.selections, frameId } } })); },
    };
    window.heroFixture.change({ displayName: 'Ikboljon', username: 'learner', avatarUrl: '/art/avatars/owl.svg', bio: 'Always learning.', countryCode: 'UZ', customCoverUrl: '/assets/progression/cover-open-library.webp' });
  });
  await page.evaluate(() => document.fonts.ready);
  await expect(page.locator('.profile-hero__name')).toHaveText('Ikboljon');
  return page;
}

test('profile portrait and identity sit over the full cover with counters on the white strip below', async t => {
  const page = await setup(t);
  const portrait = page.locator('.profile-hero__portrait');
  await expect(portrait.locator('.social-portrait img')).toHaveAttribute('src', '/art/avatars/owl.svg');
  await expect.poll(() => portrait.locator('.social-portrait img').evaluate(image => image.complete && image.naturalWidth > 0)).toBe(true);
  await expect(page.locator('.profile-hero')).toContainText('Uzbekistan');
  await expect(page.locator('.profile-hero')).toContainText('Always learning.');
  await expect(page.locator('.profile-hero')).toContainText(/1[\s,]?200/);
  const geometry = await page.evaluate(() => {
    const rect = selector => document.querySelector(selector).getBoundingClientRect();
    const hero = rect('.profile-hero'), cover = rect('.profile-hero__cover'), portrait = rect('.profile-hero__portrait'), name = rect('.profile-hero__name'), ribbon = rect('.profile-ribbon'), stats = rect('.profile-hero__stats');
    return { centerDifference: Math.abs(hero.x + hero.width / 2 - portrait.x - portrait.width / 2), portraitOverPhoto: portrait.top > cover.top && portrait.bottom < cover.bottom, nameAfterPortrait: name.top >= portrait.bottom - 2, ribbonOverPhoto: ribbon.bottom < cover.bottom, statsBelowPhoto: stats.top >= cover.bottom - 1, coverWidth: cover.width, heroWidth: hero.width };
  });
  assert.ok(geometry.centerDifference < 2, 'Portrait is centered within the profile');
  assert.ok(geometry.portraitOverPhoto, 'Photo extends behind the complete portrait');
  assert.ok(geometry.nameAfterPortrait, 'Name is below the portrait');
  assert.ok(geometry.ribbonOverPhoto, 'Earned ribbon stays over the photo');
  assert.ok(geometry.statsBelowPhoto, 'Counters sit on the white strip below the photo');
  assert.equal(geometry.coverWidth, geometry.heroWidth, 'Cover spans the profile width');
});

test('earned frames remain visible and the achievement gallery starts below the profile actions', async t => {
  const page = await setup(t);
  await page.evaluate(() => window.heroFixture.frame('coral_outline'));
  await expect(page.locator('.profile-hero__portrait .progression-portrait__frame img')).toHaveAttribute('src', /^\/assets\/frames-v2\/coral_outline-[a-f0-9]+\.svg$/);
  await expect.poll(() => page.locator('.profile-hero__portrait .progression-portrait__frame img').evaluate(image => image.complete && image.naturalWidth > 0)).toBe(true);
  await expect(page.locator('.profile-achievements .profile-achievement').first()).toBeAttached();
  assert.equal(await page.evaluate(() => document.querySelector('.profile-achievements').getBoundingClientRect().top >= document.querySelector('.profile-hero').getBoundingClientRect().bottom - 2), true);
  await page.locator('.profile-hero__actions').getByRole('button', { name: 'Customize', exact: true }).click();
  await expect(page.locator('.progression-identity-editor')).toBeVisible();
});

test('long names and missing covers fit narrow Uzbek and wide layouts with reduced motion', async t => {
  const page = await setup(t, 'uz');
  await page.evaluate(() => window.heroFixture.change({ displayName: 'Oʻtkir Karimov Abdulaziz Muhammadali Shamsiddin', customCoverUrl: '', countryCode: null }));
  for (const [width, height] of [[320, 640], [390, 844], [768, 360], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    await expect(page.locator('.profile-hero__name')).toBeVisible();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'No horizontal overflow at ' + width);
    assert.equal(await page.locator('.profile-hero__name').evaluate(element => element.scrollWidth > element.clientWidth + 1), false, 'Name fits at ' + width);
  }
  await expect(page.locator('.profile-hero')).not.toContainText('Uzbekistan');
  const animations = await page.locator('.profile-hero').evaluate(element => element.getAnimations({ subtree: true }).filter(animation => animation.playState === 'running').length);
  assert.equal(animations, 0, 'Profile respects reduced motion');
});

test('searched profiles retain the classic full background and light achievement section', async t => {
  const page = await setup(t);
  await page.goto(base + '/tests/progression-harness.html?player#/people');
  await expect(page.locator('#player-profile-screen .profile-cover')).toBeVisible();
  await expect(page.locator('#player-profile-screen .profile-hero')).toHaveCount(0);
  await expect(page.locator('.profile-cover h1')).toHaveText('Ikboljon');
  await expect(page.locator('.discovery-header__title')).toContainText('Ikboljon');
  await expect(page.locator('.profile-cover .social-portrait img')).toHaveAttribute('src', '/art/avatars/owl.svg');
  await expect(page.locator('.progression-public-achievements')).toBeVisible();
  const presentation = await page.evaluate(() => {
    const hero = document.querySelector('.profile-cover');
    const gallery = document.querySelector('.progression-public-achievements');
    return { background: getComputedStyle(hero).backgroundImage, cover: [...hero.querySelectorAll('img')].map(image => image.currentSrc).join(' '), height: hero.getBoundingClientRect().height, nameColor: getComputedStyle(hero.querySelector('h1')).color, galleryColor: getComputedStyle(gallery).backgroundColor };
  });
  assert.equal(presentation.background, 'none');
  assert.match(presentation.cover, /library-cover\.webp/);
  assert.ok(presentation.height >= 430, 'Background remains behind the full public identity');
  assert.ok(presentation.nameColor.match(/\d+/g).slice(0, 3).every(value => Number(value) >= 200), 'Name stays light on the image');
  assert.ok(presentation.galleryColor.match(/\d+/g).slice(0, 3).every(value => Number(value) >= 220), 'Achievements retain their light surface');
  await expect(page.getByRole('button', { name: 'Add friend', exact: true })).toBeVisible();
  await expect(page.locator('.profile-cover .player-follow__button')).toBeVisible();
  await expect(page.locator('#player-profile-screen .social-stats')).toHaveCount(0);
});

test('searched profiles use their saved background without changing the classic layout', async t => {
  const page = await setup(t);
  await page.goto(base + '/tests/progression-harness.html?player&custom&lang=uz#/people');
  const hero = page.locator('#player-profile-screen .profile-cover');
  await expect(hero).toBeVisible();
  await expect.poll(() => hero.evaluate(element => getComputedStyle(element).backgroundImage + [...element.querySelectorAll('img')].map(image => image.currentSrc).join(' '))).toContain('cover-open-library.webp');
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'Classic profile fits ' + width);
    await expect(hero.locator('h1')).toBeVisible();
  }
});
