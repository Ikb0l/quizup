const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.CLIENT_TEST_URL || 'http://127.0.0.1:5341';
async function fixture(t, query = '', motion = 'reduce', width = 390) {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width, height: 844 }, reducedMotion: motion });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error' && /<path>|<svg>|Invalid DOM/.test(message.text())) errors.push(message.text()); });
  t.after(() => assert.deepEqual(errors, []));
  await page.goto(base + '/tests/tournament-motion-harness.html?' + query);
  await expect(page.locator(query.includes('list') ? '#tournaments-screen' : '#tournament-detail-screen')).toBeVisible();
  return page;
}
const effectAnimations = page => page.locator('.tournament-moment-effect').evaluateAll(nodes => nodes.flatMap(node => node.getAnimations({ subtree: true })).length);

test('the existing list and detail structure stays intact at mobile and desktop sizes', async t => {
  const page = await fixture(t, 'list');
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(page.locator('.tournament-list-tabs')).toBeVisible();
    await expect(page.locator('.tournament-row')).toHaveCount(3);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  }
  await page.getByRole('button', { name: 'Weekend Knowledge Cup' }).click();
  await expect(page.locator('.tdetail-summary h1')).toHaveText('Weekend Knowledge Cup');
  await expect(page.locator('.tdetail-tabs')).toBeVisible();
  await expect(page.locator('.tournament-moment-effect')).toHaveCount(0);
  await expect(page.locator('.award-stage,.reward-celebration,.spotlight,.journey')).toHaveCount(0);
});

test('a confirmed round win animates once, finishes, and leaves Ready Up usable', async t => {
  const page = await fixture(t, '', 'no-preference');
  await page.evaluate(() => window.tournamentMotionFixture.advance());
  await expect(page.locator('.tournament-moment-label')).toHaveText('Round won. Well played.');
  await expect.poll(() => effectAnimations(page)).toBeGreaterThan(0);
  assert.equal(await page.locator('.tournament-moment-effect').evaluate(node => node.getAnimations({ subtree: true }).every(a => a.effect.getTiming().iterations === 1)), true);
  await expect.poll(() => effectAnimations(page), { timeout: 4000 }).toBe(0);
  await page.evaluate(() => window.tournamentMotionFixture.refresh());
  assert.equal(await effectAnimations(page), 0);
  await page.getByRole('button', { name: 'Ready Up', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  assert.equal(await page.evaluate(() => window.tournamentMotionFixture.gamePhase()), 'idle');
});

test('new champion gets a brief accent, while opening historic standings stays quiet', async t => {
  const page = await fixture(t, '', 'no-preference');
  await page.evaluate(() => window.tournamentMotionFixture.champion());
  await expect(page.locator('.tdetail-champion')).toBeVisible();
  await expect(page.locator('.tournament-moment-label')).toHaveText('You won the tournament.');
  await expect.poll(() => effectAnimations(page)).toBeGreaterThan(0);
  await expect.poll(() => effectAnimations(page), { timeout: 4500 }).toBe(0);
  await page.goto(base + '/tests/tournament-motion-harness.html?history');
  await expect(page.locator('.tdetail-champion')).toBeVisible();
  await expect(page.locator('.tournament-moment-effect')).toHaveCount(0);
});

test('ties, best-of game wins and byes do not trigger victory effects', async t => {
  const page = await fixture(t);
  for (const action of ['tie', 'gameWin', 'bye']) {
    await page.evaluate(action => window.tournamentMotionFixture[action](), action);
    await expect(page.locator('.tournament-moment-effect')).toHaveCount(0);
    await expect(page.locator('.tournament-moment-label')).toHaveCount(0);
  }
});

test('round completion draws in the existing selector without moving selection or focus', async t => {
  const page = await fixture(t, '', 'no-preference');
  await page.getByRole('tab').filter({ hasText: /Bracket/ }).click();
  const round = page.getByRole('combobox', { name: 'Choose a round', exact: true });
  await round.selectOption('winners:1');
  await round.focus();
  await page.evaluate(() => window.tournamentMotionFixture.advance());
  await expect(round).toHaveValue('winners:1');
  await expect(round).toBeFocused();
  const line = page.locator('.tdetail-round-toolbar .tournament-round-line__value');
  await expect.poll(() => line.evaluate(node => node.getAnimations().length)).toBeGreaterThan(0);
  await expect.poll(() => line.evaluate(node => node.getAnimations().length)).toBe(0);
  assert.equal(await line.evaluate(node => parseFloat(getComputedStyle(node).strokeDashoffset)), .75);
});

test('ready rings follow each player’s confirmation without changing ready-check actions', async t => {
  const page = await fixture(t, '', 'no-preference');
  await page.evaluate(() => window.tournamentMotionFixture.ready());
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'I’m ready', exact: true }).click();
  const rings = dialog.locator('.tournament-ready-ring circle');
  await expect.poll(() => rings.first().evaluate(node => node.getAnimations().length)).toBeGreaterThan(0);
  await expect.poll(() => rings.first().evaluate(node => node.getAnimations().length)).toBe(0);
  assert.equal(await rings.first().evaluate(node => parseFloat(getComputedStyle(node).strokeDashoffset)), 0);
  assert.equal(await rings.nth(1).evaluate(node => parseFloat(getComputedStyle(node).strokeDashoffset)), 1);
  await page.evaluate(() => window.tournamentMotionFixture.opponentReady());
  await expect.poll(() => rings.nth(1).evaluate(node => node.getAnimations().length)).toBeGreaterThan(0);
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog).toHaveCount(0);
});

test('system and application reduced motion stop effects, and disabled celebrations stay quiet', async t => {
  const page = await fixture(t, '', 'no-preference');
  await page.evaluate(() => window.tournamentMotionFixture.advance());
  await expect.poll(() => effectAnimations(page)).toBeGreaterThan(0);
  await page.evaluate(() => window.tournamentMotionFixture.reduce(true));
  await expect.poll(() => effectAnimations(page)).toBe(0);
  await page.evaluate(() => window.tournamentMotionFixture.reduce(false));
  assert.equal(await effectAnimations(page), 0);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.evaluate(() => window.tournamentMotionFixture.champion());
  await expect(page.locator('.tournament-moment-label')).toHaveText('You won the tournament.');
  assert.equal(await effectAnimations(page), 0);
  await page.goto(base + '/tests/tournament-motion-harness.html?no-celebrations');
  await page.evaluate(() => window.tournamentMotionFixture.advance());
  await expect(page.locator('.tournament-moment-effect')).toHaveCount(0);
});

test('sign-out and cancellation remove an active celebration', async t => {
  const page = await fixture(t);
  await page.evaluate(() => window.tournamentMotionFixture.advance());
  await expect(page.locator('.tournament-moment-label')).toBeVisible();
  await page.evaluate(() => window.tournamentMotionFixture.cancelled());
  await expect(page.locator('.tournament-moment-effect')).toHaveCount(0);
  await page.goto(base + '/tests/tournament-motion-harness.html');
  await expect(page.locator('.tdetail-action h2')).toHaveText('You vs Aziza');
  await page.evaluate(() => window.tournamentMotionFixture.advance());
  await expect(page.locator('.tournament-moment-label')).toBeVisible();
  await page.evaluate(() => window.tournamentMotionFixture.signOut());
  await expect(page.locator('.tournament-moment-effect')).toHaveCount(0);
});

test('registration confirmation is distinct from an initial registered state', async t => {
  const page = await fixture(t);
  await page.evaluate(() => window.tournamentMotionFixture.prepareRegistration());
  await page.getByRole('button', { name: 'Join tournament', exact: true }).click();
  await expect(page.locator('.tournament-moment-label')).toHaveText('You’re registered.');
  assert.equal(await page.evaluate(() => window.tournamentMotionFixture.calls.filter(call => call.id === 'register_for_tournament').length), 1);
});

test('successful withdrawal immediately removes the registration confirmation', async t => {
  const page = await fixture(t, '', 'no-preference');
  await page.evaluate(() => window.tournamentMotionFixture.prepareRegistration());
  await page.getByRole('button', { name: 'Join tournament', exact: true }).click();
  await expect(page.locator('.tournament-moment-label')).toHaveText('You’re registered.');
  await page.evaluate(() => window.tournamentMotionFixture.refresh());
  await expect(page.locator('.tournament-moment-label')).toHaveText('You’re registered.');
  await page.getByRole('button', { name: 'Withdraw', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Yes, withdraw', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Join tournament', exact: true })).toBeVisible();
  // Must clear on success, well before the 6.5-second caption timeout.
  await expect(page.locator('.tournament-moment-label')).toHaveCount(0, { timeout: 1000 });
  await expect(page.locator('.tournament-moment-effect')).toHaveCount(0);
  assert.equal(await page.evaluate(() => window.tournamentMotionFixture.calls.filter(call => call.id === 'withdraw_from_tournament').length), 1);
});

test('returning to the detail page never replays a consumed round or championship effect', async t => {
  const page = await fixture(t, '', 'no-preference');
  await page.evaluate(() => {
    window.tournamentMotionStarts = 0;
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      if (this.closest('.tournament-moment-effect')) window.tournamentMotionStarts++;
      return animate.apply(this, args);
    };
  });
  for (const [action, label] of [['advance', 'Round won. Well played.'], ['champion', 'You won the tournament.']]) {
    const before = await page.evaluate(() => window.tournamentMotionStarts);
    await page.evaluate(action => window.tournamentMotionFixture[action](), action);
    await expect.poll(() => effectAnimations(page)).toBeGreaterThan(0);
    await expect.poll(() => effectAnimations(page), { timeout: 4000 }).toBe(0);
    const started = await page.evaluate(() => window.tournamentMotionStarts);
    assert.ok(started > before, 'Each newly confirmed result must still animate');
    await page.evaluate(() => window.tournamentMotionFixture.openList());
    await expect(page.locator('#tournaments-screen')).toBeVisible();
    await page.evaluate(() => window.tournamentMotionFixture.openDetail());
    await expect(page.locator('.tournament-moment-label')).toHaveText(label);
    // Allow the new component's intersection observer to run before checking for replay.
    await page.waitForTimeout(300);
    assert.equal(await page.evaluate(() => window.tournamentMotionStarts), started);
    assert.equal(await effectAnimations(page), 0);
  }
});

test('Uzbek labels fit the existing layout at 320 pixels', async t => {
  const page = await fixture(t, 'lang=uz', 'reduce', 320);
  await page.evaluate(() => window.tournamentMotionFixture.advance());
  await expect(page.locator('.tournament-moment-label')).toHaveText('Bosqichda g‘olib bo‘ldingiz. Barakalla!');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await page.evaluate(() => window.tournamentMotionFixture.champion());
  await expect(page.locator('.tournament-moment-label')).toHaveText('Turnirda g‘olib bo‘ldingiz.');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
});
