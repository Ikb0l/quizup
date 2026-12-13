const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.CLIENT_TEST_URL || 'http://localhost:5298';
async function fixture(t, query = '', hash = '#/progression', width = 390, clock = false) {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width, height: 844 }, reducedMotion: 'reduce' });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  if (clock) await page.clock.install();
  await page.goto(base + '/tests/progression-harness.html' + query + hash);
  await page.waitForFunction(() => window.progressionFixture);
  await page.evaluate(() => document.fonts.ready);
  t.after(() => assert.deepEqual(errors, [], 'No uncaught browser errors'));
  return page;
}
// The cover intentionally extends to the screen edges; document overflow still detects off-screen artwork.
const overflow = page => page.evaluate(() => document.documentElement.scrollWidth > innerWidth || [...document.querySelectorAll('.progression-page,.progression-achievement-card,.progression-reward-card')].some(element => element.scrollWidth > element.clientWidth + 2));
test('progression tabs replace one entry and browser Back returns to the originating profile', async t => {
  const page = await fixture(t, '?navigation', '#/profile');
  await page.getByRole('button', { name: 'Journey', exact: true }).click();
  await expect(page.getByRole('progressbar').first()).toHaveAttribute('aria-valuenow', '60');
  const historyLength = await page.evaluate(() => history.length);
  await page.locator('.progression-tabs').getByRole('button', { name: 'Achievements', exact: true }).click();
  await expect(page.locator('.progression-achievement-card')).toHaveCount(10);
  await page.reload(); await expect(page.locator('.progression-achievement-card')).toHaveCount(10);
  await page.locator('.progression-tabs').getByRole('button', { name: 'Rewards', exact: true }).click();
  await expect(page.getByLabel('Owned only')).toBeVisible();
  assert.equal(await page.evaluate(() => history.length), historyLength);
  await page.goBack();
  await expect(page.locator('#my-profile-screen')).toBeVisible();
  assert.equal(new URL(page.url()).hash, '#/profile');
  assert.equal(await overflow(page), false);
});
test('all award families expose exact tiers, keyboard dialogs restore focus, and earned selection is saved', async t => {
  const page = await fixture(t, '', '#/progression/achievements');
  await expect(page.getByText('3 of 30 awards earned', { exact: true })).toBeVisible();
  const card = page.locator('.progression-achievement-card').first(); await card.click();
  const dialog = page.getByRole('dialog'); await expect(dialog).toBeVisible();
  await expect(dialog.getByText('All tiers', { exact: true })).toBeVisible();
  await page.keyboard.press('Tab'); assert.equal(await page.evaluate(() => !!document.activeElement?.closest('[role=dialog]')), true);
  await dialog.getByRole('button', { name: 'Remove from profile', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.progressionFixture.profile.selections.showcaseIds.length)).toBe(0);
  await page.keyboard.press('Escape'); await expect(card).toBeFocused();
  await page.getByLabel('Search achievements').fill('missing achievement');
  await expect(page.getByText('No achievements match these filters.', { exact: true })).toBeVisible();
});
test('identity editor preserves failed drafts and saves title, frame, cover and showcase atomically', async t => {
  const page = await fixture(t, '', '#/progression/rewards', 360);
  await page.getByRole('button', { name: 'Frames', exact: true }).click();
  await page.locator('.progression-reward-card').filter({ has: page.getByText('Coral Outline', { exact: true }) }).click();
  await page.getByRole('button', { name: 'Covers', exact: true }).click();
  await page.locator('.progression-reward-card').filter({ has: page.getByText('Constellation', { exact: true }) }).click();
  await page.evaluate(() => { window.progressionFixture.failSave = true; });
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Changes could not be saved');
  await expect(page.locator('.progression-reward-card[aria-pressed=true]')).toContainText('Constellation');
  await page.evaluate(() => { window.progressionFixture.failSave = false; });
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Your identity is saved.', { exact: true })).toBeVisible();
  const saved = await page.evaluate(() => window.progressionFixture.saved[0]);
  assert.equal(saved.titleId, 'curious_mind'); assert.equal(saved.frameId, 'coral_outline'); assert.equal(saved.coverId, 'constellation'); assert.equal(saved.showcaseIds[0], 'first_completion_1');
  assert.equal(await overflow(page), false);
});
test('stale equipment save keeps local draft and requires an explicit second save after refresh', async t => {
  const page = await fixture(t, '', '#/progression/rewards');
  await page.getByRole('button', { name: /No title/ }).click();
  await page.evaluate(() => { window.progressionFixture.profile.revision++; });
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Your profile changed');
  await expect(page.locator('.progression-reward-card[aria-pressed=true]')).toContainText('No title');
  assert.equal(await page.evaluate(() => window.progressionFixture.saved.length), 0);
  await page.getByRole('button', { name: 'Save my selections over the latest version', exact: true }).click();
  await expect(page.getByText('Your identity is saved.', { exact: true })).toBeVisible();
  assert.equal(await page.evaluate(() => window.progressionFixture.saved[0].titleId), null);
});
test('pending results never invent XP, recover by notification, and details signal auto-queue cancellation', async t => {
  const page = await fixture(t, '?result&pending');
  await expect(page.getByText('Updating your XP…', { exact: true })).toBeVisible();
  await expect(page.locator('.progression-xp')).toHaveCount(0);
  await page.evaluate(() => window.progressionFixture.setReceiptStatus('applied'));
  await expect(page.locator('.progression-xp')).toHaveText('+112 XP');
  await page.getByRole('dialog').getByRole('button', { name: 'Continue', exact: true }).click();
  const before = await page.evaluate(() => window.progressionFixture.detailsOpened);
  await page.getByRole('button', { name: 'View XP breakdown', exact: true }).click();
  assert.equal(await page.evaluate(() => window.progressionFixture.detailsOpened), before + 1);
  await expect(page.getByRole('dialog')).toContainText('Fresh questions');
  await expect(page.getByRole('dialog')).toContainText('+68 XP');
  assert.equal(await page.locator('.progression-celebration').count() === 0 || await page.locator('.progression-celebration').evaluate(element => getComputedStyle(element).animationName === 'none'), true);
});
test('revoked public visibility removes cached collection and open achievement details immediately', async t => {
  const page = await fixture(t, '?public');
  await page.getByRole('button', { name: 'View collection', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('3 achievements earned');
  await page.locator('.progression-achievement-card').first().click();
  await expect(page.locator('[role=dialog]')).toHaveCount(2);
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await page.evaluate(() => window.progressionFixture.revokeVisibility());
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText('This player’s progression is private.', { exact: true })).toBeVisible();
});
test('Uzbek, maximum level, narrow screens and profile assets remain readable without horizontal overflow', async t => {
  const page = await fixture(t, '?lang=uz&max', '#/progression', 320);
  await expect(page.locator('.progression-hero').getByText('XP to‘planishda davom etadi', { exact: true })).toBeVisible();
  await expect(page.getByRole('progressbar').first()).toHaveAttribute('aria-valuetext', /180.*XP/);
  assert.equal(await overflow(page), false);
  await page.getByRole('navigation').getByRole('button', { name: 'Mukofotlar', exact: true }).click();
  await page.getByRole('button', { name: 'Ramkalar', exact: true }).click();
  for (const size of [320, 360, 390, 768, 1280]) { await page.setViewportSize({ width: size, height: size === 768 ? 360 : 844 }); assert.equal(await overflow(page), false, 'No overflow at ' + size); }
  await expect.poll(() => page.locator('.progression-reward-card .progression-portrait__frame img').evaluateAll(images => images.length === 16 && images.every(image => image.complete && image.naturalWidth > 0))).toBe(true);
});
test('owner export downloads valid JSON and disabled rollout does not expose collections', async t => {
  const page = await fixture(t);
  await page.getByRole('button', { name: 'Progression settings', exact: true }).click();
  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download progression data', exact: true }).click();
  const download = await pending; assert.match(download.suggestedFilename(), /^progression-\d{4}-\d{2}-\d{2}\.json$/);
  const data = JSON.parse(require('node:fs').readFileSync(await download.path(), 'utf8')); assert.equal(data.schemaVersion, 1); assert.equal(data.achievements.length, 30);
  await page.goto(base + '/tests/progression-harness.html?disabled#/progression/rewards');
  await expect(page.getByText('Progression is not available for this account yet. Your matches remain available.', { exact: true })).toBeVisible();
  await expect(page.locator('.progression-reward-card')).toHaveCount(0);
});

test('equipped topic title missing from the first reward page is recovered through the owner identity projection', async t => {
  const page = await fixture(t, '?later-title', '#/progression/rewards');
  const preview = page.locator('.progression-preview').first();
  await expect(preview).toContainText('English grammar and advanced academic vocabulary for confident conversations');
  await expect(preview).toContainText('Explorer');
  assert.equal(await page.evaluate(() => window.progressionFixture.calls.some(call => call.id === 'get_player_progression' && call.payload.userId === '11111111-1111-4111-8111-111111111111')), true);
  assert.equal(await overflow(page), false);
});

test('the integrated result screen keeps play actions usable and reward details cancel optional automatic queueing', async t => {
  const page = await fixture(t, '?game');
  await expect(page.locator('.match-xp__earned')).toHaveText('+112 XP');
  await page.getByRole('dialog').getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByRole('button', { name: 'View XP breakdown', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.waitForTimeout(5200);
  assert.equal(await page.evaluate(() => window.progressionFixture.autoQueues), 0);
  await page.keyboard.press('Escape');
  const play = page.locator('.duel-button--another');
  await play.scrollIntoViewIfNeeded(); await expect(play).toBeEnabled(); await play.click();
  assert.equal(await page.evaluate(() => window.progressionFixture.autoQueues), 1);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
});

test('pending receipt polling backs off, pauses while hidden and stops on account exit', async t => {
  const page = await fixture(t, '?result&pending&once', '#/progression', 390, true);
  await expect(page.locator('.progression-receipt')).toBeVisible();
  await page.waitForFunction(() => window.progressionFixture.calls.some(call => call.id === 'get_progression_receipt'));
  await page.evaluate(() => { window.progressionFixture.calls.length = 0; });

  await page.clock.runFor(35000);
  const receiptCalls = () => page.evaluate(() => window.progressionFixture.calls.filter(call => call.id === 'get_progression_receipt').length);
  assert.equal(await receiptCalls(), 5, 'pending results retry after 1, 2, 4, 8 and 15 seconds');

  const beforeHidden = await receiptCalls();
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.clock.runFor(60000);
  assert.equal(await receiptCalls(), beforeHidden, 'hidden results do not continue foreground polling');

  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForFunction(count => window.progressionFixture.calls.filter(call => call.id === 'get_progression_receipt').length > count, beforeHidden);
  const beforeExit = await receiptCalls();
  await page.evaluate(() => window.progressionFixture.signOut());
  await page.clock.runFor(60000);
  assert.equal(await receiptCalls(), beforeExit, 'account exit cancels pending receipt work');
  await expect(page.locator('.progression-receipt')).toHaveCount(0);
});
test('an inaccessible receipt deep link returns to XP history before exiting progression', async t => {
  const page = await fixture(t, '', '#/progression/receipts');
  await expect(page.getByText('This receipt is unavailable. Return to your journey to view your progress.', { exact: true })).toBeVisible();
  await page.locator('.discovery-header').getByRole('button').first().click();
  await expect(page.locator('.progression-history')).toBeVisible();
  assert.equal(new URL(page.url()).hash, '#/progression/history');
});
test('earned tiers with shared catalogue names stay distinct in the showcase editor', async t => {
  const page = await fixture(t, '', '#/progression/rewards');
  const select = page.locator('.progression-showcase-editor select');
  await expect(select.getByRole('option', { name: 'Regular Learner · 10', exact: true })).toHaveCount(1);
  await expect(select.getByRole('option', { name: 'Regular Learner · 50', exact: true })).toHaveCount(1);
  await select.selectOption('completed_sessions_50');
  await expect(page.locator('.progression-showcase-editor li').nth(1)).toContainText('Regular Learner · 50');
});

test('locked cosmetics can be tried on without entering the owned selections sent to the server', async t => {
  const page = await fixture(t, '', '#/progression/rewards', 390);
  await expect(page.locator('.progression-preview')).toHaveCount(1);
  await page.getByRole('button', { name: 'Frames', exact: true }).click();
  await page.locator('.progression-reward-card').filter({ has: page.getByText('Coral Outline', { exact: true }) }).click();
  await page.getByRole('button', { name: 'Covers', exact: true }).click();
  await page.locator('.progression-reward-card').filter({ has: page.getByText('Night Library', { exact: true }) }).click();
  await expect(page.getByText('Preview only · not yet earned', { exact: true })).toBeVisible();
  await expect(page.locator('.progression-identity-preview__cover')).toHaveAttribute('src', '/assets/progression/cover-night-library.webp');
  assert.equal(await page.evaluate(() => window.progressionFixture.saved.length), 0);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Your identity is saved.', { exact: true })).toBeVisible();
  assert.deepEqual(await page.evaluate(() => ({ frame: window.progressionFixture.saved[0].frameId, cover: window.progressionFixture.saved[0].coverId })), { frame: 'coral_outline', cover: null });
  await expect(page.locator('.progression-identity-preview__cover')).toHaveCount(0);
});

test('discard restores the saved identity and artwork failures fall back without losing the selection', async t => {
  const page = await fixture(t, '', '#/progression/rewards');
  await page.getByRole('button', { name: 'Covers', exact: true }).click();
  await page.route('**/assets/progression/cover-constellation.webp', route => route.abort());
  await page.locator('.progression-reward-card').filter({ has: page.getByText('Constellation', { exact: true }) }).click();
  const cover = page.locator('.progression-identity-preview__cover');
  await expect(cover).toHaveAttribute('src', '/assets/progression/constellation.svg');
  await expect.poll(() => cover.evaluate(image => image.complete && image.naturalWidth > 0)).toBe(true);
  await page.getByRole('button', { name: 'Discard changes', exact: true }).click();
  await expect(cover).toHaveCount(0);
  assert.equal(await page.evaluate(() => window.progressionFixture.saved.length), 0);
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toHaveCount(0);
});

test('redesigned pages honor system and in-app reduced motion while artwork stays intact', async t => {
  const page = await fixture(t, '', '#/progression/rewards');
  await page.getByRole('button', { name: 'Covers', exact: true }).click();
  await page.locator('.progression-reward-card').filter({ has: page.getByText('Constellation', { exact: true }) }).click();
  await expect(page.locator('.progression-identity-preview__cover')).toHaveCSS('animation-name', 'none');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(page.locator('.progression-identity-preview__cover')).not.toHaveCSS('animation-name', 'none');
  await page.evaluate(() => document.documentElement.classList.add('reduced-motion'));
  await expect(page.locator('.progression-identity-preview__cover')).toHaveCSS('animation-name', 'none');
  await expect.poll(() => page.locator('.progression-identity-preview__cover').evaluate(image => image.complete && image.naturalWidth > 0)).toBe(true);
});

test('repeated tab changes need one in-app Back action and preserve the topic that opened progression', async t => {
  const page = await fixture(t, '?navigation', '#/topics/long-topic');
  await page.getByRole('button', { name: 'Open journey', exact: true }).click();
  const length = await page.evaluate(() => history.length);
  for (let i = 0; i < 4; i++) {
    for (const name of ['Rewards', 'XP history', 'Achievements', 'Journey']) {
      await page.locator('.progression-tabs').getByRole('button', { name, exact: true }).click();
    }
  }
  assert.equal(await page.evaluate(() => history.length), length);
  await page.locator('.discovery-header .discovery-icon-button').first().click();
  await expect(page.getByTestId('navigation-destination')).toContainText('long-topic');
  assert.equal(new URL(page.url()).hash, '#/topics/long-topic');
});

test('main navigation stays available and a direct progression link has a one-tap exit', async t => {
  const page = await fixture(t, '?navigation', '#/progression/rewards');
  await expect(page.locator('.discovery-nav')).toBeVisible();
  await page.locator('.discovery-nav').getByRole('button', { name: 'Topics', exact: true }).click();
  await expect(page.getByTestId('navigation-destination')).toContainText('topics');
  await page.goto(base + '/tests/progression-harness.html?navigation#/progression/achievements');
  await page.locator('.discovery-header .discovery-icon-button').first().click();
  await expect(page.locator('#my-profile-screen')).toBeVisible();
  assert.equal(new URL(page.url()).hash, '#/profile');
});

test('empty topic progress shows a useful next action and no irrelevant sort or archive controls', async t => {
  const page = await fixture(t, '?navigation&empty', '#/progression');
  const section = page.locator('.progression-topic-tracks');
  await expect(section.getByText('Your next topic starts here.', { exact: true })).toBeVisible();
  await expect(section.locator('select')).toHaveCount(0);
  await expect(section.locator('.progression-track-archive')).toHaveCount(0);
  await section.getByRole('button', { name: 'Explore topics', exact: true }).click();
  await expect(page.getByTestId('navigation-destination')).toContainText('topics');
});

test('friend profile shows permitted earned medals without requiring a collection click', async t => {
  const page = await fixture(t, '?public');
  await expect(page.locator('.progression-public-heading').getByRole('heading', { name: 'Achievements' })).toBeVisible();
  await expect(page.locator('.progression-public-medals button')).toHaveCount(3);
  await expect(page.getByText('3 achievements earned', { exact: true })).toBeVisible();
  await page.evaluate(() => { window.progressionFixture.publicCollections = false; window.progressionFixture.revokeVisibility(); });
  await expect(page.locator('.progression-public-medals')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'View collection', exact: true })).toHaveCount(0);
});

test('profile presents earned achievements directly and its customization action uses app navigation', async t => {
  const page = await fixture(t, '?profile', '#/profile');
  const section = page.locator('.profile-achievements');
  await expect(section.getByRole('heading', { name: 'Achievements', exact: true })).toBeVisible();
  await expect(section.locator('.profile-achievement')).toHaveCount(3);
  await section.locator('.profile-achievement').first().click();
  await expect(page.getByRole('dialog')).toContainText('What counts');
  await page.keyboard.press('Escape');
  await page.locator('.profile-hero__actions').getByRole('button', { name: 'Customize', exact: true }).click();
  await expect(page.locator('.progression-identity-editor')).toBeVisible();
  await page.locator('.discovery-header .discovery-icon-button').first().click();
  await expect(page.locator('#my-profile-screen')).toBeVisible();
  await expect(page.locator('.progression-profile-card')).toHaveCount(0);
});

test('zero-achievement profile still explains the first medal and exposes the collection', async t => {
  const page = await fixture(t, '?profile&empty', '#/profile');
  await expect(page.locator('.profile-first-achievement')).toContainText('First Steps');
  await expect(page.locator('.profile-achievements .profile-achievement')).toHaveCount(0);
  await page.locator('.profile-achievements-heading').getByRole('button', { name: 'View collection', exact: true }).click();
  await expect(page.locator('.xp-awards')).toBeVisible();
  await expect(page.getByText('0 of 30 awards earned', { exact: true })).toBeVisible();
});

test('saving remains reachable above the persistent main navigation on a narrow screen', async t => {
  const page = await fixture(t, '?navigation', '#/progression/rewards', 360);
  await page.getByRole('button', { name: /No title/ }).click();
  const save = page.getByRole('button', { name: 'Save', exact: true });
  await expect(save).toBeVisible();
  assert.equal(await save.evaluate(button => {
    const rect = button.getBoundingClientRect();
    return button.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2));
  }), true, 'Save is not covered by the bottom navigation');
  await save.click();
  await expect(page.getByText('Your identity is saved.', { exact: true })).toBeVisible();
});


test('match XP is an inline receipt for earned, pending and ineligible results, with a full-size return action', async t => {
  const page = await fixture(t, '?game&pending', '#/home', 320);
  await expect(page.locator('.match-xp')).toHaveAttribute('data-state', 'pending');
  await expect(page.locator('.match-xp__earned')).toHaveCount(0);
  await page.evaluate(() => window.progressionFixture.setReceiptStatus('applied'));
  await expect(page.locator('.match-xp__earned')).toHaveText('+112 XP');
  await expect(page.locator('.match-xp [role=progressbar]')).toHaveAttribute('aria-valuenow', '10');
  assert.equal(await page.locator('.match-xp__track').evaluate(track => {
    const bounds = track.getBoundingClientRect(), glint = track.querySelector('.progression-meter__glint').getBoundingClientRect();
    return glint.height <= bounds.height + 1 && glint.width <= bounds.width + 1 && glint.y >= bounds.y - 1 && glint.bottom <= bounds.bottom + 1;
  }), true, 'the SVG glint is confined to the XP fill, not the result screen');
  await expect(page.locator('.duel--results .progression-card')).toHaveCount(0);
  const back = page.locator('.duel-button--back');
  await back.scrollIntoViewIfNeeded();
  assert.ok((await back.boundingBox()).height >= 48);
  assert.ok((await back.boundingBox()).width >= 250);
  await page.evaluate(() => { window.progressionFixture.receipt.overall = undefined; window.progressionFixture.receipt.unlocks = []; window.progressionFixture.setReceiptStatus('ineligible'); });
  await expect(page.locator('.match-xp__earned')).toHaveText('0 XP');
  await expect(page.locator('.match-xp [role=progressbar]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Why no XP?', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
});

test('normal XP updates need no Retry and continue checking after thirty seconds without a socket hint', async t => {
  const page = await fixture(t, '?result&pending', '#/progression', 320, true);
  const status = page.locator('.progression-receipt-status');
  await expect(status).toContainText('Updating your XP…');
  await expect(status.getByRole('button')).toHaveCount(0);
  await page.clock.runFor(31000);
  await expect(status).toContainText('Your XP update is taking longer');
  await expect(status.getByRole('button', { name: 'Check again', exact: true })).toBeVisible();
  await page.evaluate(() => { window.progressionFixture.receipt.status = 'applied'; });
  await page.clock.runFor(16000);
  await expect(page.locator('.progression-xp')).toHaveText('+112 XP');
  await expect(status).toHaveCount(0);
  assert.equal(await overflow(page), false);
});

test('an initial receipt read failure and an unconfirmed result recover automatically', async t => {
  const page = await fixture(t, '?result&unconfirmed&receipt-error', '#/progression', 390, true);
  await expect(page.getByRole('alert')).toContainText('Couldn’t check your XP');
  await page.evaluate(() => { window.progressionFixture.failReceiptReads = false; });
  await page.clock.runFor(2100);
  await expect(page.locator('.progression-receipt-status')).toContainText('Confirming your result…');
  await page.evaluate(() => { window.progressionFixture.receipt.status = 'applied'; });
  await page.clock.runFor(4100);
  await expect(page.locator('.progression-xp')).toHaveText('+112 XP');
});

test('a manual XP check is disabled while in flight and never replays the match', async t => {
  const page = await fixture(t, '?result&receipt-error');
  const check = page.getByRole('button', { name: 'Check again', exact: true });
  await expect(check).toBeVisible();
  await page.evaluate(() => { window.progressionFixture.receiptDelayMs = 600; window.progressionFixture.failReceiptReads = false; });
  await check.click();
  await expect(page.getByRole('button', { name: 'Checking…', exact: true })).toBeDisabled();
  await expect(page.locator('.progression-xp')).toHaveText('+112 XP');
  assert.equal(await page.evaluate(() => window.progressionFixture.autoQueues), 0);
});

test('held results explain review instead of pretending that Retry will save them', async t => {
  const page = await fixture(t, '?game&pending&blocked', '#/progression', 320);
  await expect(page.locator('.match-xp')).toContainText('Your XP is under review');
  await expect(page.locator('.match-xp').getByRole('button')).toHaveCount(0);
  await expect(page.locator('.match-xp__earned')).toHaveCount(0);
  assert.equal(await overflow(page), false);
  await page.goto(base + '/tests/progression-harness.html?result&review');
  await expect(page.locator('.progression-receipt-status')).toContainText('Your XP is under review');
  await expect(page.locator('.progression-receipt-status').getByRole('button')).toHaveCount(0);
});

test('opening a collection after only collection access is revoked shows private instead of a spinner', async t => {
  const page = await fixture(t, '?public');
  await expect(page.locator('.progression-public-heading__count')).toBeVisible();
  await page.evaluate(() => { window.progressionFixture.publicCollections = false; });
  await page.getByRole('button', { name: 'View collection', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('Achievement collection is private');
  await expect(page.locator('.progression-achievement-card')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'View collection', exact: true })).toHaveCount(0);
});
