const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
async function fixture(t, suffix = '') {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  await page.route('**/v2/**', route => route.abort());
  await page.goto((process.env.CLIENT_TEST_URL || 'http://localhost:5200') + '/tests/chat-harness.html' + suffix);
  await expect(page.getByRole('textbox')).toBeEnabled();
  await expect(page.locator('.chat-message')).toHaveCount(30);
  return page;
}
test('direct conversation waits for the restored account and a failed older-page retry preserves the reading position', async t => {
  const page = await fixture(t);
  await page.locator('.chat-thread__scroll').evaluate(el => { el.scrollTop = 0; });
  await page.getByRole('button', { name: 'Earlier messages' }).click();
  await expect(page.getByRole('alert')).toContainText('Earlier messages could not be loaded');
  const anchor = page.locator('[data-message-id="message-31"]');
  const before = await anchor.evaluate(el => el.getBoundingClientRect().top);
  await page.evaluate(() => { window.chatFixture.allowOlder = true; });
  await page.getByRole('button', { name: 'Earlier messages' }).click();
  await expect(page.locator('.chat-message')).toHaveCount(60);
  const after = await anchor.evaluate(el => el.getBoundingClientRect().top);
  assert.ok(Math.abs(before - after) < 3, `reading position moved from ${before} to ${after}`);
});
test('a visible conversation retries a failed read acknowledgement after successful catch-up', async t => {
  const page = await fixture(t, '?failRead=1');
  await expect(page.getByRole('alert')).toContainText('Your read status could not be saved.');
  await page.evaluate(async () => { window.chatFixture.allowRead = true; window.chatFixture.latest = 61; await window.chatFixture.sync(); });
  await expect.poll(() => page.evaluate(() => window.chatFixture.read)).toBe(61);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('Retry read does not acknowledge earlier messages skipped while the request was failing', async t => {
  const page = await fixture(t, '?failRead=gap');
  await expect(page.getByRole('alert')).toContainText('Your read status could not be saved.');
  await page.locator('.chat-thread__scroll').evaluate(el => { el.scrollTop = el.scrollHeight; });
  await page.evaluate(() => { window.chatFixture.allowRead = true; });
  await page.getByRole('alert').getByRole('button', { name: 'Retry', exact: true }).click();
  assert.equal(await page.evaluate(() => window.chatFixture.read), 30, 'unseen messages 31 onward stay unread');
  await page.locator('.chat-thread__scroll').evaluate(el => { el.scrollTop = 0; });
  await page.getByRole('alert').getByRole('button', { name: 'Retry', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.chatFixture.read)).toBeGreaterThan(30);
});

test('active chat announces new incoming messages without reading history or moving composer focus', async t => {
  const page = await fixture(t);
  const announcer = page.locator('[data-chat-announcer]');
  await expect(announcer).toHaveAttribute('aria-live', 'polite');
  await expect(announcer).toBeEmpty();
  await page.evaluate(() => { window.chatFixture.allowOlder = true; });
  await page.locator('.chat-thread__scroll').evaluate(el => { el.scrollTop = 0; });
  await page.getByRole('button', { name: 'Earlier messages' }).click();
  await expect(page.locator('.chat-message')).toHaveCount(60);
  await expect(announcer).toBeEmpty();
  await page.getByRole('textbox').focus();
  await page.evaluate(async () => { window.chatFixture.latest = 61; await window.chatFixture.sync(); });
  await expect(announcer).toHaveText('Learning friend: Original message 61');
  await expect(page.getByRole('textbox')).toBeFocused();
  await page.evaluate(async () => { await window.chatFixture.sync(); });
  await expect(announcer).toHaveText('Learning friend: Original message 61');
  await page.evaluate(async () => { window.chatFixture.ownSequences.push(62); window.chatFixture.latest = 62; await window.chatFixture.sync(); });
  await expect(announcer).toHaveText('Learning friend: Original message 61');
  await expect(page.getByRole('textbox')).toBeFocused();
});
