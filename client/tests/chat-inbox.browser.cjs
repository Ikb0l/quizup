const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
async function fixture(t, width = 390) {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: true });
  await page.goto((process.env.CLIENT_TEST_URL || 'http://localhost:5200') + '/tests/chat-inbox-harness.html');
  const row = page.locator('.chat-inbox__row');
  await expect(row).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const touch = await page.context().newCDPSession(page);
  const box = await row.boundingBox(), x = box.x + box.width - 40, y = box.y + box.height / 2;
  return { page, row,
    start: () => touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] }),
    move: (dx, dy = 0) => touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + dx, y: y + dy }] }),
    end: () => touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }),
  };
}
test('holding an inbox row opens actions without opening the conversation on release', async t => {
  const { page, row, start, end } = await fixture(t);
  await expect(page.locator('.chat-inbox__options')).toHaveCount(0);
  await start();
  await expect(page.getByRole('dialog', { name: 'Learning friend', exact: true })).toBeVisible();
  await end();
  await expect(page.getByRole('button', { name: 'Pin chat', exact: true })).toBeVisible();
  assert.equal(new URL(page.url()).hash, '', 'Finger release must not navigate');
  await page.keyboard.press('Escape');
  await expect(row).toBeFocused();
  await page.keyboard.press('Shift+F10');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await row.click();
  assert.equal(new URL(page.url()).hash, '#/messages/friend', 'A regular tap must still open the chat');
});
test('swiping reveals archive and confirmed delete; vertical scrolling never opens a chat', async t => {
  const { page, row, start, move, end } = await fixture(t, 320);
  await start(); await move(0, -20); await move(0, -45); await end();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(row).toHaveAttribute('aria-expanded', 'false');
  assert.equal(new URL(page.url()).hash, '');

  await start(); await move(-20); await move(-70); await move(-160); await end();
  await expect(row).toHaveAttribute('aria-expanded', 'true');
  await page.getByRole('button', { name: 'Archive chat', exact: true }).click();
  await expect(row).toHaveAttribute('aria-expanded', 'false');
  await expect(row).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 0, 0)');
  await start(); await move(-20); await move(-70); await move(-160); await end();
  await expect(page.getByRole('button', { name: 'Unarchive chat', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Delete chat', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('Delete');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(row).toBeVisible();
  assert.equal(new URL(page.url()).hash, '', 'Swipes and cancelled deletion must not navigate');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
});
