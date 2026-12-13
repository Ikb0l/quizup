const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
async function fixture(t, viewport = { width: 320, height: 568 }) {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport, hasTouch: true, reducedMotion: 'no-preference' });
  await page.goto((process.env.CLIENT_TEST_URL || 'http://localhost:5200') + '/tests/chat-harness.html?presentation=1');
  await expect(page.getByRole('textbox', { name: 'Write a message…' })).toBeEnabled();
  await expect(page.locator('.chat-message')).toHaveCount(30);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(350);
  return page;
}

test('sticker taps send once, preserve the draft and reopen the last pack without a preview step', async t => {
  const page = await fixture(t);
  await page.getByRole('textbox', { name: 'Write a message…' }).fill('Keep this draft');
  await page.getByRole('button', { name: 'Choose emoji', exact: true }).click();
  await page.getByRole('button', { name: 'Stickers', exact: true }).click();
  await page.getByRole('button', { name: 'Study & celebrate', exact: true }).click();
  await expect(page.locator('.chat-expression select')).toHaveCount(0);
  assert.equal(await page.evaluate(() => ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)), false, 'opening stickers must not summon the keyboard');
  const sticker = page.locator('.chat-sticker-grid button').first();
  await expect(sticker).toBeVisible();
  await sticker.click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Write a message…' })).toHaveValue('Keep this draft');
  assert.equal(await page.evaluate(() => window.chatFixture.sends), 1);
  const sent = page.locator('.chat-message--own .chat-sticker-art').last();
  await expect(sent).toBeVisible();
  const size = await sent.boundingBox();
  assert.ok(size.width >= 104 && size.width <= 144 && size.height <= 144, JSON.stringify(size));
  assert.equal(await sent.evaluate(el => el.getAnimations({ subtree: true }).length), 0, 'sent sticker must already be at its final size');
  await page.getByRole('button', { name: 'Choose emoji', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Stickers', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Study & celebrate', exact: true })).toHaveAttribute('aria-pressed', 'true');
});

test('holding a sticker opens a bounded preview without sending and restores focus on Back', async t => {
  const page = await fixture(t, { width: 667, height: 375 });
  await page.getByRole('button', { name: 'Choose emoji', exact: true }).click();
  await page.getByRole('button', { name: 'Stickers', exact: true }).click();
  const sticker = page.locator('.chat-sticker-grid button').first();
  await sticker.dispatchEvent('pointerdown', { pointerType: 'touch', clientX: 50, clientY: 150 });
  await page.waitForTimeout(550);
  await expect(page.getByRole('button', { name: 'Send sticker', exact: true })).toBeVisible();
  assert.equal(await page.evaluate(() => window.chatFixture.sends), 0);
  await expect(page.getByRole('button', { name: 'Send sticker', exact: true })).toBeInViewport();
  await page.getByRole('button', { name: 'Back to stickers', exact: true }).click();
  await expect(page.locator('.chat-sticker-grid button').first()).toBeFocused();
});

test('reactions update in place while saving and show compact participant portraits', async t => {
  const page = await fixture(t, { width: 390, height: 844 });
  const row = page.locator('[data-message-id="message-60"]');
  const chip = row.getByRole('button', { name: '👍 · 1 reaction', exact: true });
  const scrollBefore = await page.locator('.chat-thread__scroll').boundingBox();
  const bubbleBefore = await row.locator('.chat-message__bubble').boundingBox();
  const stickerBefore = await page.locator('[data-message-id="message-59"] .chat-sticker-art').boundingBox();
  await chip.click();
  const pending = row.getByRole('button', { name: '👍 · 2 reactions', exact: true });
  await expect(pending).toHaveAttribute('aria-pressed', 'true');
  await expect(pending.locator('.social-portrait')).toHaveCount(2);
  const pill = await pending.locator('.chat-reaction__pill').boundingBox();
  assert.ok(pill.height <= 34 && pill.width <= 90, JSON.stringify(pill));
  const scrollAfter = await page.locator('.chat-thread__scroll').boundingBox();
  assert.equal(scrollAfter.y, scrollBefore.y); assert.equal(scrollAfter.height, scrollBefore.height);
  assert.deepEqual(await row.locator('.chat-message__bubble').boundingBox(), bubbleBefore, 'reaction changes must not resize or move the bubble');
  assert.deepEqual(await page.locator('[data-message-id="message-59"] .chat-sticker-art').boundingBox(), stickerBefore, 'reaction changes must not move nearby stickers');
  await page.evaluate(() => window.chatFixture.releaseReaction());
  await expect(pending).toBeEnabled();
  await pending.click({ button: 'right' });
  await expect(page.getByRole('dialog', { name: 'Reactions', exact: true })).toBeVisible();
  await expect(page.locator('.chat-reaction-people > li')).toHaveCount(2);
});

test('search has one rounded focus highlight and the emoji grid fits a short phone viewport', async t => {
  const page = await fixture(t);
  await page.getByRole('button', { name: 'Search messages', exact: true }).click();
  const search = page.getByRole('searchbox', { name: 'Search messages', exact: true });
  await expect(search).toBeFocused();
  assert.equal(await search.evaluate(el => getComputedStyle(el).outlineStyle), 'none');
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: 'Choose emoji', exact: true }).click();
  await page.evaluate(() => {
    Object.defineProperty(window.visualViewport, 'height', { configurable: true, value: 240 });
    visualViewport.dispatchEvent(new Event('resize'));
  });
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--tg-viewport-height'))).toBe('240px');
  await page.getByRole('searchbox', { name: 'Search emoji', exact: true }).fill('red heart');
  const heart = page.getByRole('button', { name: 'red heart', exact: true });
  await expect(heart).toBeAttached();
  assert.equal(await heart.evaluate(el => { const r = el.getBoundingClientRect(); return r.bottom <= 240 && el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); }), true, 'emoji search results must receive taps above the keyboard');
  await heart.click();
  await expect(page.getByRole('textbox', { name: 'Write a message…' })).toHaveValue('❤️');
});

test('adding the first sticker reaction leaves its size, position and following messages unchanged', async t => {
  const page = await fixture(t, { width: 390, height: 844 });
  const sticker = page.locator('[data-message-id="message-59"]');
  const next = page.locator('[data-message-id="message-60"]');
  const before = { sticker: await sticker.boundingBox(), image: await sticker.locator('.chat-sticker-art').boundingBox(), next: await next.boundingBox() };
  await sticker.locator('.chat-message__options').click();
  await page.getByRole('button', { name: 'Thumbs up', exact: true }).click();
  await expect(sticker.getByRole('button', { name: '👍 · 1 reaction', exact: true })).toBeVisible();
  const after = { sticker: await sticker.boundingBox(), image: await sticker.locator('.chat-sticker-art').boundingBox(), next: await next.boundingBox() };
  assert.deepEqual(after, before);
  await page.evaluate(() => window.chatFixture.releaseReaction());
  const chip = sticker.getByRole('button', { name: '👍 · 1 reaction', exact: true });
  await expect(chip).toBeEnabled();
  await chip.click();
  await expect(chip).toHaveCount(0);
  assert.deepEqual({ sticker: await sticker.boundingBox(), image: await sticker.locator('.chat-sticker-art').boundingBox(), next: await next.boundingBox() }, before);
  await page.evaluate(() => window.chatFixture.releaseReaction());
});

test('message search keeps matching rows across surrounding whitespace and clears on a new term', async t => {
  const page = await fixture(t);
  await page.getByRole('button', { name: 'Search messages', exact: true }).click();
  const search = page.getByRole('searchbox', { name: 'Search messages', exact: true });
  const results = page.locator('.chat-message-search__results li');
  await search.fill('Original message 57');
  await expect(results).toHaveCount(1);
  await search.fill('  Original message 57 ');
  await expect(results).toHaveCount(1);
  await search.fill('different term');
  await expect(results).toHaveCount(0);
  await search.fill('   ');
  await expect(page.locator('.chat-message-search__results [role="alert"]')).toHaveCount(0);
});
