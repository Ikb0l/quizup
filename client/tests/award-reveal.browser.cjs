const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.CLIENT_TEST_URL || 'http://localhost:5341';
async function fixture(t, query = 'result&award=correct_answers_250', hash = '#/progression', width = 390, clock = false) {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width, height: 844 }, reducedMotion: 'reduce' });
  if (clock) await page.clock.install();
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error' && /<path>|<svg>|Invalid DOM/.test(message.text())) errors.push(message.text()); });
  t.after(() => assert.deepEqual(errors, []));
  await page.goto(base + '/tests/progression-harness.html?' + query + hash);
  await page.waitForFunction(() => window.progressionFixture);
  return page;
}
const selections = page => page.evaluate(() => structuredClone(window.progressionFixture.profile.selections));
const mutations = page => page.evaluate(() => window.progressionFixture.calls.filter(call => call.id === 'update_progression_profile').length);

test('all thirty real artwork tiers render with isolated SVG definitions and valid compact instances', async t => {
  const page = await fixture(t);
  await page.goto(base + '/tests/award-artwork-harness.html');
  await expect(page.locator('.study-award')).toHaveCount(30);
  await expect(page.locator('.study-award .award-art')).toHaveCount(120);
  const result = await page.evaluate(() => {
    const ids = [...document.querySelectorAll('svg [id]')].map(node => node.id);
    const references = [...document.querySelectorAll('svg [fill]')].map(node => node.getAttribute('fill')).filter(value => value.startsWith('url(#')).map(value => value.slice(5, -1));
    return { unique: new Set(ids).size === ids.length, valid: references.every(id => !!document.getElementById(id)), overflow: document.documentElement.scrollWidth > innerWidth };
  });
  assert.deepEqual(result, { unique: true, valid: true, overflow: false });
});

test('tier two remains tier two in the editor and preview, and the next journey goal uses tier three', async t => {
  const page = await fixture(t, '', '#/progression/rewards');
  await page.locator('.progression-showcase-editor select').selectOption('completed_sessions_50');
  await expect(page.locator('.progression-showcase-editor li').nth(1).locator('.award-art')).toHaveAttribute('data-tier', '2');
  await expect(page.locator('.progression-identity-preview__showcase .award-art').nth(1)).toHaveAttribute('data-tier', '2');
  await page.locator('.progression-tabs').getByRole('button', { name: 'Journey', exact: true }).click();
  await expect(page.locator('.progression-goal .award-art[data-family=completed_sessions]')).toHaveAttribute('data-tier', '3');
  assert.equal(await mutations(page), 0);
});

test('a confirmed award reveals inline and can be featured without changing other profile selections', async t => {
  const page = await fixture(t, 'result&pending&award=correct_answers_250');
  await expect(page.locator('.reward-celebration')).toHaveCount(0);
  await page.evaluate(() => window.progressionFixture.setReceiptStatus('applied'));
  await expect(page.locator('.reward-celebration .award-art')).toHaveAttribute('data-tier', '2');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const before = await selections(page);
  await page.getByRole('button', { name: 'Feature on profile', exact: true }).click();
  await expect(page.locator('.award-equipped')).toContainText('On your profile');
  assert.deepEqual(await selections(page), { ...before, showcaseIds: [...before.showcaseIds, 'correct_answers_250'] });
});

test('a full showcase requires choosing the award to replace', async t => {
  const page = await fixture(t, 'result&full-showcase&award=correct_answers_250');
  const before = await selections(page);
  await page.getByRole('button', { name: 'Choose a place on my profile', exact: true }).click();
  assert.equal(await mutations(page), 0);
  await page.locator('.award-slot-picker').getByRole('button', { name: 'Regular Learner · 10', exact: true }).click();
  await expect(page.locator('.award-equipped')).toBeVisible();
  assert.deepEqual(await selections(page), { ...before, showcaseIds: ['first_completion_1', 'correct_answers_250', 'completed_sessions_50'] });
});

test('failed and stale quick saves retain ownership and require an explicit retry', async t => {
  const page = await fixture(t);
  const before = await selections(page);
  await page.evaluate(() => { window.progressionFixture.failSave = true; });
  await page.getByRole('button', { name: 'Feature on profile', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Changes could not be saved');
  assert.deepEqual(await selections(page), before);
  await page.evaluate(() => { window.progressionFixture.failSave = false; window.progressionFixture.profile.revision++; });
  await page.getByRole('button', { name: 'Feature on profile', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Your profile changed');
  assert.deepEqual(await selections(page), before);
  await page.getByRole('button', { name: 'Feature on profile', exact: true }).click();
  await expect(page.locator('.award-equipped')).toBeVisible();
});

test('frame, cover and topic title reveals equip through the same owned selection flow', async t => {
  const page = await fixture(t, 'result&cosmetic-receipt', '#/progression', 320);
  await page.getByRole('button', { name: 'Use on my profile', exact: true }).click();
  assert.equal((await selections(page)).frameId, 'coral_outline');
  await page.locator('.reward-celebration__open').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Constellation', exact: true }).click();
  await expect(page.getByRole('dialog').getByRole('heading', { name: 'Constellation', exact: true })).toBeFocused();
  await page.getByRole('dialog').getByRole('button', { name: 'Use on my profile', exact: true }).click();
  assert.equal((await selections(page)).coverId, 'constellation');
  await page.getByRole('dialog').getByRole('button', { name: /English grammar.*Explorer/ }).click();
  await expect(page.getByRole('dialog').locator('.award-reveal__name')).toBeFocused();
  await page.getByRole('dialog').getByRole('button', { name: 'Use on my profile', exact: true }).click();
  assert.match((await selections(page)).titleId, /^topic_explorer:/);
  assert.equal((await selections(page)).frameId, 'coral_outline');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
});

test('reveal motion is finite, can be replayed, and stops when reduced motion is enabled', async t => {
  const page = await fixture(t, 'result&award=topic_breadth_10');
  await page.locator('.reward-celebration__open').click();
  const stage = page.getByRole('dialog').locator('.award-stage');
  assert.equal(await stage.evaluate(node => node.getAnimations({ subtree: true }).length), 0);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect.poll(() => stage.evaluate(node => node.getAnimations({ subtree: true }).filter(animation => animation.playState === 'running').length)).toBeGreaterThan(0);
  assert.equal(await stage.evaluate(node => node.getAnimations({ subtree: true }).every(animation => animation.effect.getTiming().iterations === 1)), true);
  await page.evaluate(() => window.progressionFixture.setReducedMotion(true));
  await expect(stage).toHaveAttribute('data-motion', 'reduced');
  assert.equal(await stage.evaluate(node => node.getAnimations({ subtree: true }).length), 0);
  await page.getByRole('dialog').getByRole('button', { name: 'Replay the moment', exact: true }).click();
  assert.equal(await stage.evaluate(node => node.getAnimations({ subtree: true }).length), 0);
  await expect(stage.locator('.award-art')).toHaveAttribute('data-tier', '3');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'View XP breakdown', exact: true })).toBeFocused();
  assert.equal(await mutations(page), 0);
});

test('dismissed, acknowledged, corrected and disabled celebrations do not replay automatically', async t => {
  const page = await fixture(t);
  await page.getByRole('button', { name: 'Dismiss celebration', exact: true }).click();
  await expect(page.locator('.reward-celebration')).toHaveCount(0);
  await page.evaluate(() => window.progressionFixture.setReceiptStatus('applied'));
  await expect(page.locator('.reward-celebration')).toHaveCount(0);
  for (const mode of ['acknowledged', 'corrected', 'no-celebrations', 'review']) {
    await page.goto(base + '/tests/progression-harness.html?result&award=correct_answers_250&' + mode);
    await page.waitForFunction(() => window.progressionFixture);
    await expect(page.locator('.reward-celebration')).toHaveCount(0);
  }
});

test('revoked ownership cannot be equipped and account exit removes an open reveal', async t => {
  const page = await fixture(t, 'result&award=correct_answers_250&revoked-award');
  await expect(page.locator('.award-actions a')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Feature on profile', exact: true })).toHaveCount(0);
  assert.equal(await mutations(page), 0);
  await page.locator('.reward-celebration__open').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.evaluate(() => window.progressionFixture.signOut());
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.reward-celebration')).toHaveCount(0);
});

test('collection and historic receipts replay earned moments without changing ownership', async t => {
  const page = await fixture(t, '', '#/progression/achievements');
  await page.locator('.progression-achievement-card').first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Replay the moment', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('Your award');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Replay the moment', exact: true })).toBeFocused();
  assert.equal(await page.evaluate(() => window.progressionFixture.calls.filter(call => call.id === 'ack_progression_celebrations').length), 0);
  await page.keyboard.press('Escape');
  await page.goto(base + '/tests/progression-harness.html?result&acknowledged&award=correct_answers_250');
  await page.getByRole('button', { name: 'View XP breakdown', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Correct Thinking · 250', exact: true }).click();
  await expect(page.getByRole('dialog').locator('.award-art')).toHaveAttribute('data-tier', '2');
  assert.equal(await mutations(page), 0);
});

test('public replay stays read-only and revoking access closes both dialogs', async t => {
  const page = await fixture(t, 'public');
  await page.locator('.progression-public-medals').getByRole('button', { name: /First Steps/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Replay the moment', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('Earned award');
  await expect(page.getByRole('dialog').locator('.award-actions')).toHaveCount(0);
  assert.equal(await page.evaluate(() => window.progressionFixture.calls.filter(call => call.id === 'ack_progression_celebrations').length), 0);
  assert.equal(await mutations(page), 0);
  await page.evaluate(() => window.progressionFixture.revokeVisibility());
  await expect(page.locator('[role=dialog]')).toHaveCount(0);
});

test('automatic reward arrival keeps auto-queue, while opening a reveal cancels it', async t => {
  const page = await fixture(t, 'game&award=correct_answers_250', '#/progression', 390, true);
  await expect(page.locator('.reward-celebration')).toBeVisible();
  await page.clock.runFor(5500);
  assert.equal(await page.evaluate(() => window.progressionFixture.autoQueues), 1);
  await page.goto(base + '/tests/progression-harness.html?game&award=correct_answers_250');
  await page.locator('.reward-celebration__open').click();
  await page.clock.runFor(6000);
  assert.equal(await page.evaluate(() => window.progressionFixture.autoQueues), 0);
  await page.keyboard.press('Escape');
  await expect(page.locator('.duel-button--another')).toBeEnabled();
});

test('each family finishes its reveal with the same artwork geometry it started with', async t => {
  const page = await fixture(t);
  await page.goto(base + '/tests/award-artwork-harness.html');
  await page.locator('.animated').scrollIntoViewIfNeeded();
  await page.setViewportSize({ width: 1280, height: 900 });
  const stages = page.locator('.animated .award-stage');
  const boxes = () => stages.evaluateAll(nodes => nodes.map(node => {
    const art = node.querySelector('.award-art');
    return { family: art.dataset.family, bounds: [...art.querySelectorAll('.award-art__pages,.award-art__leaf,.award-art__needle,.award-art__door,.award-art__flame,.award-art__facets,.award-art__banner,.award-art__jewel')].map(element => { const b = element.getBoundingClientRect(); const parent = art.getBoundingClientRect(); return [b.x - parent.x, b.y - parent.y, b.width, b.height].map(value => Math.round(value)); }) };
  }));
  const before = await boxes();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect.poll(() => stages.evaluateAll(nodes => nodes.filter(node => node.getAnimations({ subtree: true }).some(animation => animation.playState === 'running')).length)).toBe(10);
  await expect.poll(() => stages.evaluateAll(nodes => nodes.reduce((count, node) => count + node.getAnimations({ subtree: true }).length, 0)), { timeout: 5000 }).toBe(0);
  assert.deepEqual(await boxes(), before);
});

test('exploring rewards exits results from the inline card, reveal and receipt replay', async t => {
  for (const entry of ['inline', 'reveal', 'receipt']) {
    const page = await fixture(t, 'game&award=correct_answers_250&revoked-award', '#/play', 390, true);
    assert.equal(await page.evaluate(() => window.progressionFixture.gamePhase()), 'ended');
    if (entry === 'reveal') await page.locator('.reward-celebration__open').click();
    if (entry === 'receipt') {
      await page.getByRole('button', { name: 'View XP breakdown', exact: true }).click();
      await page.getByRole('dialog').getByRole('button', { name: 'Correct Thinking · 250', exact: true }).click();
    }
    const scope = entry === 'inline' ? page.locator('.reward-celebration') : page.locator('.social-dialog--award');
    await scope.getByRole('button', { name: 'Explore rewards', exact: true }).click();
    await expect(page.locator('#progression-screen')).toBeVisible();
    await expect(page.getByLabel('Owned only')).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.locator('.duel--results')).toHaveCount(0);
    assert.equal(await page.evaluate(() => window.progressionFixture.gamePhase()), 'idle');
    assert.equal(new URL(page.url()).hash, '#/progression/rewards');
    await page.clock.runFor(6000);
    assert.equal(await page.evaluate(() => window.progressionFixture.autoQueues), 0);
    assert.equal(await mutations(page), 0);
  }
});

test('closing a new reveal acknowledges it once and returns focus to the receipt', async t => {
  for (const close of ['continue', 'escape', 'close']) {
    const page = await fixture(t);
    const acknowledgements = () => page.evaluate(() => window.progressionFixture.calls.filter(call => call.id === 'ack_progression_celebrations').length);
    await expect(page.locator('.reward-celebration')).toBeVisible();
    assert.equal(await acknowledgements(), 0);
    await page.locator('.reward-celebration__open').click();
    if (close === 'continue') {
      await page.getByRole('dialog').getByRole('button', { name: 'Feature on profile', exact: true }).click();
      await expect(page.getByRole('dialog').locator('.award-equipped')).toBeVisible();
    }
    assert.equal(await acknowledgements(), 0);
    if (close === 'escape') await page.keyboard.press('Escape');
    else await page.getByRole('dialog').getByRole('button', { name: close === 'continue' ? 'Continue' : 'Close', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.locator('.reward-celebration')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'View XP breakdown', exact: true })).toBeFocused();
    assert.equal(await acknowledgements(), 1);
    assert.equal(await page.evaluate(() => window.progressionFixture.receipt.acknowledged), true);
    assert.equal(await page.evaluate(() => window.progressionFixture.profile.unseenCount), 0);
    await page.evaluate(() => window.progressionFixture.setReceiptStatus('applied'));
    await expect(page.locator('.reward-celebration')).toHaveCount(0);
    assert.equal(await acknowledgements(), 1);
  }
});

test('a reward on a later page is resolved and equipped without replacing other selections', async t => {
  const page = await fixture(t, 'result&cosmetic-receipt&paged-rewards');
  const before = await selections(page);
  await page.locator('.reward-celebration__open').click();
  await page.getByRole('dialog').getByRole('button', { name: /English grammar.*Explorer/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Use on my profile', exact: true }).click();
  await expect(page.getByRole('dialog').locator('.award-equipped')).toBeVisible();
  assert.deepEqual(await selections(page), { ...before, titleId: 'topic_explorer:33333333-3333-4333-8333-333333333333' });
  assert.equal(await page.evaluate(() => window.progressionFixture.calls.some(call => call.id === 'list_my_rewards' && call.payload.cursor)), true);
});

test('a failed later page stops automatic reads and an explicit retry recovers ownership', async t => {
  const page = await fixture(t, 'result&cosmetic-receipt&paged-rewards&reward-page-error');
  await page.locator('.reward-celebration__open').click();
  await page.getByRole('dialog').getByRole('button', { name: /English grammar.*Explorer/ }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('Your collection could not be checked');
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Use on my profile', exact: true })).toHaveCount(0);
  const requests = () => page.evaluate(() => window.progressionFixture.calls.filter(call => call.id === 'list_my_rewards' && call.payload.cursor).length);
  assert.equal(await requests(), 1);
  await page.getByRole('dialog').getByRole('button', { name: 'Replay the moment', exact: true }).click();
  assert.equal(await requests(), 1);
  await page.evaluate(() => { window.progressionFixture.failRewardPage = false; });
  await page.getByRole('dialog').getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Use on my profile', exact: true })).toBeVisible();
  assert.equal(await mutations(page), 0);
});

test('a revoked reward on a later page stays unequippable', async t => {
  const page = await fixture(t, 'result&cosmetic-receipt&paged-rewards&revoked-title');
  await page.locator('.reward-celebration__open').click();
  await page.getByRole('dialog').getByRole('button', { name: /English grammar.*Explorer/ }).click();
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Explore rewards', exact: true })).toBeVisible();
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Use on my profile', exact: true })).toHaveCount(0);
  assert.equal(await mutations(page), 0);
});

test('a late reward page cannot restore the reveal after account exit', async t => {
  const page = await fixture(t, 'result&cosmetic-receipt&paged-rewards', '#/progression', 390, true);
  await page.evaluate(() => { window.progressionFixture.rewardPageDelayMs = 1000; });
  await page.locator('.reward-celebration__open').click();
  await page.getByRole('dialog').getByRole('button', { name: /English grammar.*Explorer/ }).click();
  const requests = () => page.evaluate(() => window.progressionFixture.calls.filter(call => call.id === 'list_my_rewards' && call.payload.cursor).length);
  await expect.poll(requests).toBe(1);
  await page.evaluate(() => window.progressionFixture.signOut());
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.clock.runFor(1500);
  await expect(page.locator('.reward-celebration')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Use on my profile', exact: true })).toHaveCount(0);
  assert.equal(await requests(), 1);
  assert.equal(await mutations(page), 0);
});
