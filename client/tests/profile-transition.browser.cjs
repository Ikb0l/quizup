const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.CLIENT_TEST_URL || 'http://localhost:5200';

async function fixture(t, query, prepare) {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, [], 'No uncaught profile transition errors'));
  await page.addInitScript(() => {
    window.__firstPublicProfileFrame = null;
    const capture = () => {
      if (window.__firstPublicProfileFrame) return;
      const hero = document.querySelector('#player-profile-screen .profile-public-hero');
      if (!hero) return;
      const cover = hero.querySelector('.profile-public-hero__background');
      window.__firstPublicProfileFrame = {
        coverState: hero.getAttribute('data-cover-state'),
        cover: cover instanceof HTMLImageElement ? cover.currentSrc || cover.src : '',
        identity: !!hero.querySelector('.progression-identity'),
        portraitAwards: hero.querySelectorAll('.public-profile-awards__pin').length,
        ribbon: !!hero.querySelector('.public-profile-awards__ribbon'),
        achievementMedals: document.querySelectorAll('.progression-public-medals .profile-award').length,
      };
    };
    new MutationObserver(capture).observe(document, { childList: true, subtree: true });
    document.addEventListener('DOMContentLoaded', capture);
  });
  if (prepare) await prepare(page);
  await page.goto(base + '/tests/progression-harness.html?' + query, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.progressionFixture);
  await page.evaluate(() => document.fonts.ready);
  return page;
}

test('profile identity appears before slow cosmetics and the achievement collection', async t => {
  const page = await fixture(t, 'player&profile-delay=30&identity-delay=600&achievement-delay=1000');
  const hero = page.locator('.profile-public-hero');
  await expect(hero).toBeVisible();
  await expect(hero.locator('h1')).toHaveText('Ikboljon');
  const first = await page.evaluate(() => window.__firstPublicProfileFrame);
  assert.equal(first.coverState, 'loading');
  assert.equal(first.cover, '', 'neutral surface until the correct cover is known');
  assert.equal(first.identity, false);
  assert.equal(first.achievementMedals, 0);
  await expect(hero.locator('.progression-identity')).toBeVisible();
  await expect(hero.locator('.public-profile-awards__pin')).toHaveCount(1);
  await expect(hero.locator('.public-profile-awards__ribbon')).toBeVisible();
  await expect(page.locator('.progression-public-medals .profile-award')).toHaveCount(3);
  await expect(hero).toHaveAttribute('data-cover-state', 'fallback');
});

test('a pending custom cover never blocks the profile or flashes the library cover', async t => {
  let releaseCover, coverRequested;
  const coverGate = new Promise(resolve => { releaseCover = resolve; });
  const requested = new Promise(resolve => { coverRequested = resolve; });
  t.after(() => releaseCover());
  const page = await fixture(t, 'player&custom&profile-delay=20&identity-delay=20&achievement-delay=20', async browserPage => {
    await browserPage.route('**/assets/progression/cover-open-library.webp', async route => {
      coverRequested(); await coverGate; await route.continue();
    });
  });
  await requested;
  const hero = page.locator('.profile-public-hero');
  await expect(hero).toBeVisible();
  await expect(hero).toHaveAttribute('data-cover-state', 'loading');
  await expect(hero.locator('h1')).toHaveText('Ikboljon');
  await expect(hero.locator('.profile-public-hero__background')).toHaveCount(0);
  releaseCover();
  await expect(hero).toHaveAttribute('data-cover-state', 'ready');
  await expect(hero.locator('.profile-public-hero__background')).toHaveAttribute('src', /cover-open-library\.webp/);
});

test('private progression opens without requesting an achievement collection', async t => {
  const page = await fixture(t, 'player&stranger&no-featured');
  await expect(page.locator('.profile-public-hero')).toBeVisible();
  await expect(page.locator('.progression-public-achievements')).toContainText('Achievement collection is private');
  assert.equal(await page.evaluate(() => window.progressionFixture.calls.some(call => call.id === 'get_player_progression' && call.payload.section === 'achievements')), false);
});

test('identity failure and cover failure reveal deterministic fallbacks without trapping the page', async t => {
  const page = await fixture(t, 'player&custom&identity-error', async browserPage => {
    await browserPage.route('**/assets/progression/cover-open-library.webp', route => route.abort());
  });
  const hero = page.locator('.profile-public-hero');
  await expect(hero).toBeVisible({ timeout: 5000 });
  await expect(hero).toHaveAttribute('data-cover-state', 'fallback');
  await expect.poll(() => hero.locator('.profile-public-hero__background').getAttribute('src')).toContain('library-cover.webp');
  await expect(page.locator('.progression-muted').filter({ hasText: 'Progression is unavailable for this player.' })).toBeVisible();
  assert.equal(await page.evaluate(() => window.progressionFixture.calls.some(call => call.id === 'get_player_progression' && call.payload.section === 'achievements')), false);
});

test('seasonal profiles use current artwork directly and keep the portrait aperture square', async t => {
  const oldRequests = [];
  const page = await fixture(t, 'player&seasonal-profile&frame=season_nocturne_crest&cover=season_nocturne_realm', async browserPage => {
    await browserPage.route('**/assets/seasons/season_nocturne_*.svg', route => { oldRequests.push(route.request().url()); return route.abort(); });
  });
  const hero = page.locator('.profile-public-hero');
  await expect(hero).toBeVisible();
  const cover = hero.locator('.profile-public-hero__background img');
  await expect.poll(() => cover.evaluate(i => i.complete && i.naturalWidth > 0)).toBe(true);
  assert.match(await cover.getAttribute('src'), /worlds\/season_nocturne_realm-original\.webp/);
  await expect(hero.locator('.season-title-emblem img')).toBeVisible();
  const metrics = await hero.locator('.profile-public-hero__portrait').evaluate(node => {
    const outer = node.getBoundingClientRect(), aperture = node.querySelector('.progression-portrait__aperture').getBoundingClientRect();
    return { outer: Math.abs(outer.width - outer.height), aperture: Math.abs(aperture.width - aperture.height) };
  });
  assert.ok(metrics.outer < .5 && metrics.aperture < .5, JSON.stringify(metrics));
  assert.deepEqual(oldRequests, []);
});

test('selected friend opens from prepared data and artwork while detailed stats remain pending', async t => {
  let coverLoaded;
  const page = await fixture(t, 'friends&once&seasonal-profile&frame=season_nocturne_crest&cover=season_nocturne_realm&details-delay=4000', browserPage => {
    coverLoaded = browserPage.waitForResponse('**/assets/worlds/season_nocturne_realm-original.webp');
  });
  await expect(page.locator('.people-feature')).toBeVisible();
  await coverLoaded;
  const before = await page.evaluate(() => window.progressionFixture.calls.filter(call => call.id === 'get_player_profile').length);
  assert.equal(before, 1, 'one primary request prepares the selected friend');
  await page.locator('.people-feature__open').click();
  await expect(page.locator('.profile-public-hero')).toBeVisible();
  const first = await page.evaluate(() => window.__firstPublicProfileFrame);
  assert.equal(first.identity, true, 'prepared identity is on the first committed hero');
  assert.equal(first.coverState, 'ready');
  await page.waitForTimeout(250); // allow the profile's unchanged relationship refresh to settle
  await expect(page.locator('.profile-public-loading')).toHaveCount(0);
  assert.equal(await page.evaluate(() => window.progressionFixture.calls.filter(call => call.id === 'get_player_profile').length), before);
});
