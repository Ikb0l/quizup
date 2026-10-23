const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.CLIENT_TEST_URL || 'http://localhost:5200';
const { IDENTITY_EXPANSION } = require('../../server/build/main/progression/identityExpansion.js');
async function open(t, query, viewport = { width: 390, height: 844 }, motion = false) {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport, reducedMotion: motion ? 'no-preference' : 'reduce' });
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.goto(`${base}/tests/progression-harness.html?${query}`);
  await page.waitForFunction(() => window.progressionFixture);
  return page;
}

test('cardless ceremonies fit compact phones, landscape, tablets and desktop with reachable controls', async t => {
  const page = await open(t, 'result&award=completed_sessions_500');
  for (const viewport of [{ width: 320, height: 568 }, { width: 390, height: 844 }, { width: 844, height: 390 }, { width: 768, height: 1024 }, { width: 1440, height: 900 }]) {
    await page.setViewportSize(viewport);
    await expect(page.getByRole('dialog')).toBeVisible();
    // The shared viewport hook updates its CSS height on the resize frame.
    // Wait for that measured layout instead of inspecting the previous orientation.
    await expect.poll(async () => {
      const bounds = await page.getByRole('dialog').boundingBox();
      return !!bounds && bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= viewport.width + 1 && bounds.y + bounds.height <= viewport.height + 1;
    }, { message: `The ceremony must fit ${viewport.width}×${viewport.height}` }).toBe(true);
    assert.equal(await page.getByRole('dialog').evaluate(el => { const css = getComputedStyle(el); return css.backgroundColor === 'rgba(0, 0, 0, 0)' && css.borderTopWidth === '0px' && el.scrollWidth <= el.clientWidth + 1; }), true);
    for (const name of ['Close', 'Continue']) {
      const button = page.getByRole('dialog').getByRole('button', { name, exact: true });
      const rect = await button.boundingBox();
      assert.ok(rect.height >= 44 && rect.y >= 0 && rect.y + rect.height <= viewport.height + 1);
    }
    assert.equal(await page.locator('.progression-receipt .reward-celebration').count(), 0);
  }
  await page.keyboard.press('Tab');
  assert.equal(await page.getByRole('dialog').evaluate(el => el.contains(document.activeElement)), true);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('new frames and covers all load, preview on an avatar, and persist together', async t => {
  const page = await open(t, 'all-rewards#/progression/rewards', { width: 320, height: 568 });
  for (const [kind, index, expected] of [['frame', 1, 16], ['cover', 2, 15]]) {
    await page.locator('.progression-reward-tabs button').nth(index).click();
    const items = page.locator(`.progression-reward-grid--${kind} .progression-reward-card`);
    await expect(items).toHaveCount(expected);
    for (const image of await items.locator('img').all()) {
      await image.scrollIntoViewIfNeeded();
      await expect.poll(() => image.evaluate(i => i.complete && i.naturalWidth > 0 && !i.hidden)).toBe(true);
    }
    for (const definition of IDENTITY_EXPANSION.filter(item => item.kind === kind)) {
      const item = items.filter({ has: page.getByText(definition.name.en, { exact: true }) });
      await item.click();
      const preview = page.locator(kind === 'frame' ? '.progression-identity-preview__portrait .progression-portrait__frame' : '.progression-identity-preview__cover');
      await expect(preview).toHaveAttribute('src', kind === 'frame' ? definition.asset : `/assets/progression/cover-${definition.id}-1536.webp`);
      await preview.scrollIntoViewIfNeeded();
      await expect.poll(() => preview.evaluate(i => i.complete && i.naturalWidth > 0)).toBe(true);
    }
  }
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Your identity is saved.', { exact: true })).toBeVisible();
  const selected = await page.evaluate(() => window.progressionFixture.profile.selections);
  assert.equal(selected.frameId, 'eclipse_crown'); assert.equal(selected.coverId, 'eclipse_citadel');
  assert.equal(selected.titleId, 'curious_mind'); assert.deepEqual(selected.showcaseIds, ['first_completion_1']);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
});

test('locked cosmetics can be tried on without granting or saving ownership', async t => {
  const page = await open(t, '#/progression/rewards');
  const savedBefore = await page.evaluate(() => structuredClone(window.progressionFixture.profile.selections));
  await page.locator('.progression-reward-tabs button').nth(1).click();
  await page.locator('.progression-reward-grid--frame button').filter({ has: page.getByText('Eclipse Crown', { exact: true }) }).click();
  await expect(page.locator('.progression-try-on')).toContainText('Reach overall level 100.');
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toHaveCount(0);
  assert.deepEqual(await page.evaluate(() => window.progressionFixture.profile.selections), savedBefore);
});

test('new frame and cover reveal types equip the actual unlocked definition', async t => {
  for (const id of ['engraved_bronze', 'eclipse_crown', 'scholars_desk', 'eclipse_citadel']) {
    const page = await open(t, 'result&cosmetic=' + id, { width: 320, height: 568 });
    const item = IDENTITY_EXPANSION.find(item => item.id === id);
    await expect(page.getByRole('dialog').getByRole('heading', { name: item.name.en, exact: true })).toBeVisible();
    await page.getByRole('dialog').getByRole('button', { name: 'Use on my profile', exact: true }).click();
    assert.equal(await page.evaluate(key => window.progressionFixture.profile.selections[key], item.kind + 'Id'), id);
    await page.getByRole('dialog').getByRole('button', { name: 'Continue', exact: true }).click();
    assert.equal(await page.evaluate(() => window.progressionFixture.receipt.acknowledged), true);
  }
});

test('an open session with the previous catalogue reveals and equips a newly released frame', async t => {
  const page = await open(t, 'game&previous-catalogue&cosmetic=engraved_bronze');
  await expect(page.getByRole('dialog').getByRole('heading', { name: 'Engraved Bronze', exact: true })).toBeVisible();
  assert.equal(await page.evaluate(() => window.progressionFixture.calls.filter(call => call.id === 'get_progression_catalog').length), 2);
  await page.getByRole('dialog').getByRole('button', { name: 'Use on my profile', exact: true }).click();
  await expect(page.locator('.award-equipped')).toBeVisible();
  assert.equal(await page.evaluate(() => window.progressionFixture.profile.selections.frameId), 'engraved_bronze');
  assert.equal(await page.evaluate(() => window.progressionFixture.autoQueues), 0);
});

test('motion waits for results, has finite effects, and dismisses immediately during entrance', async t => {
  const page = await open(t, 'game&motion&award=completed_sessions_500', { width: 390, height: 844 }, true);
  // The celebration is deferred so the result entrance remains visible.
  await expect(page.locator('.duel--results')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('dialog')).toBeVisible({ timeout: 5000 });
  const stage = page.locator('.award-stage');
  await expect.poll(() => stage.evaluate(el => el.getAnimations({ subtree: true }).filter(a => a.playState === 'running').length)).toBeGreaterThan(0);
  assert.equal(await stage.evaluate(el => el.getAnimations({ subtree: true }).every(a => Number.isFinite(a.effect.getTiming().iterations))), true);
  await page.getByRole('dialog').getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  assert.equal(await page.evaluate(() => window.progressionFixture.autoQueues), 0);
  assert.equal(await page.evaluate(() => window.progressionFixture.receipt.acknowledged), true);
});

test('title reveals avoid a duplicated visible title and reward queues advance in order', async t => {
  const page = await open(t, 'result&cosmetic-receipt');
  await expect(page.locator('.award-reveal__position')).toHaveText('1 of 3');
  await page.getByRole('button', { name: 'Next reward', exact: true }).click();
  await expect(page.locator('.award-reveal__position')).toHaveText('2 of 3');
  await page.getByRole('button', { name: 'Next reward', exact: true }).click();
  await expect(page.locator('.award-reveal__position')).toHaveText('3 of 3');
  await expect(page.locator('.award-title-object strong')).toContainText('Explorer');
  assert.equal(await page.locator('.award-reveal__name').evaluate(el => el.getBoundingClientRect().width), 1);
  await expect(page.getByRole('button', { name: 'Next reward', exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'View XP breakdown', exact: true })).toBeFocused();
});

test('sculpted profile frames leave the face and name clear on phones and desktop', async t => {
  const page = await open(t, 'profile&frame=solar_halo&cover=sun_temple#/profile', { width: 320, height: 700 }, true);
  await expect(page.locator('.profile-hero__portrait .progression-frame-fx')).toHaveAttribute('data-motion', 'allowed');
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const dimensions = await page.locator('.profile-hero').evaluate(el => {
      const rect = selector => el.querySelector(selector).getBoundingClientRect();
      const frame = rect('.progression-portrait__frame'), face = rect('.social-portrait'), name = rect('h1'), scene = rect('.profile-hero__scene');
      return { scale: frame.width / face.width, nameGap: name.top - frame.bottom, topGap: frame.top - scene.top, horizontal: document.documentElement.scrollWidth > innerWidth };
    });
    assert.ok(Math.abs(dimensions.scale - 1.8) < .01);
    assert.ok(dimensions.nameGap >= 0, JSON.stringify(dimensions));
    assert.ok(dimensions.topGap >= 0, JSON.stringify(dimensions));
    assert.equal(dimensions.horizontal, false);
  }
  const fx = page.locator('.profile-hero__portrait .progression-frame-fx');
  const running = () => fx.evaluate(el => el.parentElement.getAnimations({ subtree: true }).filter(a => a.playState === 'running').length);
  await expect.poll(running).toBeGreaterThan(0);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect.poll(running).toBe(0);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect.poll(running).toBeGreaterThan(0);
  await page.evaluate(async () => {
    const resource = performance.getEntriesByType('resource').map(item => item.name).find(url => new URL(url).pathname === '/src/stores/settingsStore.ts');
    const { useSettingsStore } = await import(resource);
    useSettingsStore.setState(state => ({ settings: { ...state.settings, reducedMotion: true } }));
  });
  await expect.poll(running).toBe(0);
});

test('profile effects pause offscreen and while the tab is hidden', async t => {
  const page = await open(t, 'profile&frame=eclipse_crown&cover=eclipse_citadel#/profile', { width: 390, height: 700 }, true);
  const fx = page.locator('.profile-hero__portrait .progression-frame-fx');
  const ribbon = page.locator('.profile-hero__portrait .progression-frame-ribbons');
  await expect(fx).toHaveAttribute('data-motion', 'allowed');
  await expect(ribbon).toHaveAttribute('data-motion', 'allowed');
  await expect.poll(() => ribbon.evaluate(el => el.getAnimations({ subtree: true }).filter(a => a.playState === 'running').length)).toBeGreaterThan(0);
  await page.locator('.profile-achievements').scrollIntoViewIfNeeded();
  await expect(fx).toHaveAttribute('data-motion', 'paused');
  await expect(ribbon).toHaveAttribute('data-motion', 'paused');
  assert.equal(await ribbon.evaluate(el => el.getAnimations({ subtree: true }).filter(a => a.playState === 'running').length), 0);
  await fx.scrollIntoViewIfNeeded();
  await expect(fx).toHaveAttribute('data-motion', 'allowed');
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, value: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await expect(fx).toHaveAttribute('data-motion', 'paused');
  await expect(ribbon).toHaveAttribute('data-motion', 'paused');
  assert.equal(await fx.evaluate(el => el.parentElement.getAnimations({ subtree: true }).filter(a => a.playState === 'running').length), 0);
});

test('missing responsive covers fall back once to bundled SVG artwork', async t => {
  const page = await open(t, 'all-rewards#/progression/rewards');
  await page.route('**/assets/progression/cover-eclipse_citadel-*.webp', route => route.abort());
  await page.locator('.progression-reward-tabs button').nth(2).click();
  await page.locator('.progression-reward-grid--cover button').filter({ has: page.getByText('Eclipse Citadel', { exact: true }) }).click();
  const preview = page.locator('.progression-identity-preview__cover');
  await preview.scrollIntoViewIfNeeded();
  await expect(preview).toHaveAttribute('src', '/assets/progression/eclipse_citadel.svg');
  assert.equal(await preview.getAttribute('srcset'), null);
  await expect.poll(() => preview.evaluate(i => i.complete && i.naturalWidth > 0 && !i.hidden)).toBe(true);
});

test('frame ceremonies use finite effects and replay without accumulating old layers', async t => {
  const page = await open(t, 'result&cosmetic=eclipse_crown', { width: 390, height: 844 }, true);
  const fx = page.locator('.award-stage .progression-frame-fx');
  await expect(fx).toHaveAttribute('data-motion', 'allowed');
  await expect.poll(() => fx.evaluate(el => el.parentElement.getAnimations({ subtree: true }).length)).toBeGreaterThan(0);
  assert.equal(await fx.evaluate(el => el.parentElement.getAnimations({ subtree: true }).every(a => Number.isFinite(a.effect.getTiming().iterations))), true);
  await page.getByRole('button', { name: 'Replay the moment', exact: true }).click();
  await expect(fx).toHaveCount(1);
  await expect(page.locator('.award-stage .progression-portrait__frame')).toHaveCount(1);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect.poll(() => fx.evaluate(el => el.parentElement.getAnimations({ subtree: true }).filter(a => a.playState === 'running').length)).toBe(0);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('public profiles keep all three trophy pins outside the face with large frames', async t => {
  const page = await open(t, 'player&frame=eclipse_crown&cover=eclipse_citadel&full-showcase#/people', { width: 320, height: 700 });
  await expect(page.locator('.public-profile-awards__pin')).toHaveCount(3);
  const layout = await page.locator('.profile-public-hero').evaluate(el => {
    const face = el.querySelector('.social-portrait').getBoundingClientRect(), name = el.querySelector('h1').getBoundingClientRect();
    const pins = [...el.querySelectorAll('.public-profile-awards__pin')].map(p => p.getBoundingClientRect());
    return { clear: pins.every(p => p.right <= face.left || p.left >= face.right || p.top >= face.bottom), nameClear: pins.every(p => p.bottom < name.top), fits: pins.every(p => p.x >= 0 && p.right <= innerWidth) };
  });
  assert.deepEqual(layout, { clear: true, nameClear: true, fits: true });
  await page.locator('.public-profile-awards__pin').nth(2).click();
  await expect(page.locator('.public-profile-awards__ribbon-name')).toHaveText('Regular Learner · 50');
});
