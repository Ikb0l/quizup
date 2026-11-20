const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.CLIENT_TEST_URL || 'http://127.0.0.1:5343';
const out = process.env.OPERATIONS_SCREENSHOTS || '/tmp/tournament-operations-browser';
fs.mkdirSync(out, { recursive: true });
async function pageFor(t, lang = 'en') {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 900 }, reducedMotion: 'reduce' });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.goto(base + '/tests/tournament-operations-harness.html?longnames&lang=' + lang);
  await expect(page.locator('.t-ops-match')).toBeVisible();
  return page;
}
async function help(page, section) {
  await page.getByText('Help & options', { exact: true }).click();
  await page.getByText(section, { exact: true }).click();
}

test('compact match and check-in remain accessible in English and Uzbek at mobile widths', async t => {
  for (const lang of ['en', 'uz']) {
    const page = await pageFor(t, lang);
    for (const width of [390, 320, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1 && [...document.querySelectorAll('.t-ops-match,.t-ops-player,.t-ops-clock')].every(el => el.scrollWidth <= el.clientWidth + 1)));
      await page.screenshot({ path: out + '/player-' + lang + '-' + width + '.png', fullPage: true });
    }
    await expect(page.locator('.t-ops > details[open]')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /download|yuklab/i })).toHaveCount(0);
    await page.getByRole('button', { name: lang === 'en' ? 'Check in' : 'Qatnashaman', exact: true }).click();
    await expect(page.locator('.t-ops-confirmed')).toHaveText(lang === 'en' ? '✓ Checked in' : '✓ Tasdiqlangan');
    await expect(page.getByRole('button', { name: lang === 'en' ? 'Check in' : 'Qatnashaman', exact: true })).toHaveCount(0);
    const call = await page.evaluate(() => operationsFixture.calls.find(c => c.input.action === 'checkin'));
    assert.match(call.input.operationId, /^[0-9a-f-]{36}$/);
    assert.match(call.input.data.date, /^\d{4}-\d{2}-\d{2}$/);
  }
});

test('support keeps failed drafts and retries with the same operation identity', async t => {
  const page = await pageFor(t);
  await help(page, 'Contact organizer');
  await page.getByLabel('Request type', { exact: true }).selectOption('reschedule');
  const draft = page.getByRole('textbox', { name: 'Your message', exact: true });
  await draft.fill('I can play tomorrow at 15:00 after my exam');
  await page.getByLabel('Evidence links', { exact: false }).fill('https://example.com/evidence');
  await page.clock.install();
  await page.evaluate(() => operationsFixture.fail = true);
  await page.getByRole('button', { name: 'Send request', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Check “My requests” before sending again.');
  await page.clock.fastForward(16000);
  await expect(draft.locator('xpath=ancestor::details[1]').getByRole('alert')).toContainText('Check “My requests”');
  await expect(draft).toHaveValue('I can play tomorrow at 15:00 after my exam');
  await page.evaluate(() => operationsFixture.fail = false);
  await page.getByRole('button', { name: 'Send request', exact: true }).click();
  await page.getByText('My requests', { exact: true }).click();
  await expect(page.getByText('Schedule change · Under review', { exact: true })).toBeVisible();
  const calls = await page.evaluate(() => operationsFixture.calls.filter(c => c.input.action === 'open_case'));
  assert.equal(calls.length, 2);
  assert.equal(calls[0].input.operationId, calls[1].input.operationId);
  assert.equal(calls[1].input.data.kind, 'reschedule');
});

test('player availability stays editable under Help without a calendar download control', async t => {
  const page = await pageFor(t);
  await help(page, 'Available times');
  await page.getByLabel('Available from', { exact: true }).fill('2026-12-20T15:00');
  await page.getByLabel('Until', { exact: true }).fill('2026-12-20T18:00');
  await page.getByRole('button', { name: 'Add available time', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Remove', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Remove', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /download/i })).toHaveCount(0);
});

test('checking in preserves an unrelated support draft', async t => {
  const page = await pageFor(t);
  await help(page, 'Contact organizer');
  const draft = page.getByRole('textbox', { name: 'Your message', exact: true });
  await draft.fill('Please review my connection before the match');
  await page.getByRole('button', { name: 'Check in', exact: true }).click();
  await expect(page.locator('.t-ops-confirmed')).toHaveText('✓ Checked in');
  await expect(draft).toHaveValue('Please review my connection before the match');
});

test('the calendar uses the individually rescheduled window; inactive players cannot check in', async t => {
  const page = await pageFor(t);
  await page.goto(base + '/tests/tournament-operations-harness.html?personal');
  await page.locator('.t-ops-calendar > summary').click();
  await expect(page.getByText('Your match', { exact: true })).toBeVisible();
  await expect(page.locator('.t-ops-calendar time')).toHaveAttribute('datetime', '2026-12-20T11:00:00.000Z');
  await expect(page.locator('.t-ops-clock__date')).toContainText('Dec 20');
  await page.goto(base + '/tests/tournament-operations-harness.html?inactive');
  await expect(page.locator('.t-ops-match')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Check in', exact: true })).toHaveCount(0);
  await expect(page.getByText('Available times', { exact: true })).toHaveCount(0);
});

test('the match countdown follows server time and reaching zero never authorizes play', async t => {
  const page = await pageFor(t);
  await page.clock.install();
  await page.goto(base + '/tests/tournament-operations-harness.html?clock');
  const timer = page.getByRole('timer');
  await expect(timer).toHaveText('00:01:00');
  await page.clock.runFor(2000);
  await expect(timer).toHaveText('00:00:58');
  // Stop refresh responses from moving the authoritative clock back to the fixture's initial snapshot.
  await page.evaluate(() => { operationsFixture.data.serverNow = new Date(Date.parse(operationsFixture.data.serverNow) + 61000).toISOString(); });
  await page.clock.runFor(15000);
  await expect(page.getByRole('timer')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /ready up|play match|resume match/i })).toHaveCount(0);
  await expect(page.locator('.t-ops-match__state')).toHaveText('Match scheduled');
});

test('an Uzbek schedule failure keeps database details private and refresh restores the match', async t => {
  const page = await pageFor(t, 'uz');
  await page.goto(base + '/tests/tournament-operations-harness.html?lang=uz&failLoad');
  await expect(page.getByRole('alert')).toHaveText('Jadval yuklanmadi. Uchrashuv vaqtlarini ko‘rish uchun yangilang.');
  await page.getByRole('button', { name: 'Yangilash', exact: true }).click();
  await expect(page.locator('.t-ops-match')).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
});
