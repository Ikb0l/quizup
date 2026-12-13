const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.CLIENT_TEST_URL || 'http://127.0.0.1:5200';
const browserOptions = process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {};

for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
  test(`ranked cooldown and practice choice at ${viewport.width}px`, async () => {
    const browser = await chromium.launch(browserOptions);
    try {
      const page = await browser.newPage({ viewport, reducedMotion: 'reduce' });
      page.setDefaultTimeout(5000);
      const errors = []; page.on('pageerror', error => errors.push(error.message));
      await page.goto(`${base}/tests/topic-picker-harness.html?selected=4&children=3&levels&conduct=300`);
      await page.getByRole('button', { name: 'Open play', exact: true }).click();
      await expect(page.getByText(/Ranked unlocks in/)).toBeVisible();
      await expect(page.getByRole('button', { name: /^Play ranked/ })).toBeDisabled();
      const notice = await page.getByText(/Ranked unlocks in/).textContent();
      assert.match(notice, /[45]:[0-5][0-9]/, 'server clock skew must not extend the restriction by a day');
      await expect(page.getByRole('button', { name: 'Practice solo', exact: true })).toBeEnabled();
      await page.locator('.play-action--practice').click();
      assert.equal(await page.evaluate(()=>window.topicPickerFixture.calls[0].mode),'practice');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      assert.deepEqual(errors, []);
    } finally { await browser.close(); }
  });
}
test('recovery shows the remaining total allowance and preserves the dialog on failed leave', async () => {
  const browser = await chromium.launch(browserOptions);
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
    await page.goto(`${base}/tests/match-sequence-harness.html?conduct`);
    await page.waitForFunction(() => !!window.matchSequenceFixture);
    await page.evaluate(() => {
      const f = window.matchSequenceFixture;
      f.start(); f.release();
      const snapshot = { matchId: 'sequence-fixture', rated: true, serverTimeMs: Date.now(), connected: false,
        reconnectRemainingMs: 18000, afkWarning: false, nextCooldownSeconds: 900, phase: 'question' };
      f.nakama.matchControl = async () => snapshot;
      f.nakama.surrender = async () => { throw new Error('Offline'); };
      f.game.setState({ connectionState: 'disconnected', lastDisconnectAt: Date.now() });
      f.game.getState().handleMatchConduct(snapshot);
    });
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.locator('.duel-recovery-time strong')).toHaveText(/0:1[0-8]/);
    await expect(page.getByText(/restricts ranked play for 15 minutes/)).toBeVisible();
    await page.getByRole('button', { name: 'Surrender', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText(/was not confirmed/i);
    await expect(page.getByRole('button', { name: 'Reconnect', exact: true })).toBeEnabled();
    const rect = await page.getByRole('dialog').boundingBox();
    assert.ok(rect.x >= 0 && rect.y >= 0 && rect.x + rect.width <= 391 && rect.y + rect.height <= 845);
    await page.screenshot({ path: require('node:path').resolve(__dirname, '../../logs/ranked-conduct-reconnect-mobile.png') });
  } finally { await browser.close(); }
});
test('AFK warning remains nonblocking and disappears after a confirmed answer', async () => {
  const browser = await chromium.launch(browserOptions);
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.goto(`${base}/tests/match-sequence-harness.html?conduct`);
    await page.waitForFunction(() => !!window.matchSequenceFixture);
    await page.evaluate(() => {
      const f = window.matchSequenceFixture; f.start(); f.release();
      f.game.getState().handleMatchConduct({ matchId: 'sequence-fixture', rated: true, serverTimeMs: Date.now(), connected: true,
        reconnectRemainingMs: 60000, afkWarning: true, nextCooldownSeconds: 300, phase: 'question' });
    });
    await expect(page.getByRole('alert')).toBeVisible();
    assert.equal(await page.locator('.ranked-afk-warning').evaluate(node => getComputedStyle(node).pointerEvents), 'none');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.evaluate(() => {
      const f = window.matchSequenceFixture;
      f.game.getState().handleMatchConduct({ ...f.game.getState().matchConduct, afkWarning: false, serverTimeMs: Date.now() + 1 });
    });
    await expect(page.getByRole('alert')).toHaveCount(0);
  } finally { await browser.close(); }
});

test('penalized results show the cooldown and suppress automatic ranked requeue', async () => {
  const browser = await chromium.launch(browserOptions);
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.goto(`${base}/tests/match-sequence-harness.html?conduct`);
    await page.waitForFunction(() => !!window.matchSequenceFixture);
    await page.evaluate(() => {
      const f = window.matchSequenceFixture;
      f.nakama.rpc = async () => ({ serverTimeMs: Date.now(), cooldownUntil: Date.now() + 300000,
        incidents: 1, reason: 'afk', nextCooldownSeconds: 900 });
      f.settings({ autoQueue: true }); f.richResults('loss');
      window.conductRequeues = 0;
      f.game.setState(state => ({ matchResult: { ...state.matchResult, reason: 'afk' },
        playAgain: () => { window.conductRequeues++; } }));
    });
    await expect(page.getByText(/Ranked unlocks in/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Another opponent', exact: true })).toBeDisabled();
    await page.clock.install();
    await page.clock.fastForward(6000);
    assert.equal(await page.evaluate(() => window.conductRequeues), 0);
  } finally { await browser.close(); }
});
