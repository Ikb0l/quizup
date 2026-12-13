const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.CLIENT_TEST_URL || 'http://localhost:5200';
async function fixture(t, mode) {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = []; page.on('pageerror', error => errors.push(error.message)); t.after(() => assert.deepEqual(errors, []));
  await page.goto(`${base}/tests/match-recovery-harness.html?mode=${mode}`);
  await page.waitForFunction(() => window.matchRecoveryFixture?.checks > 0);
  return page;
}
for (const mode of ['missing', 'finished']) test(`${mode} saved game never prompts again after reload or sign-in`, async t => {
  const page = await fixture(t, mode);
  await expect.poll(() => page.evaluate(() => localStorage.getItem('iqb:active_match'))).toBeNull();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.reload(); await page.waitForFunction(() => !!window.matchRecoveryFixture);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.evaluate(() => { const f = window.matchRecoveryFixture; f.logout(); f.login(); });
  await expect(page.getByRole('dialog')).toHaveCount(0);
  assert.equal(await page.evaluate(() => window.matchRecoveryFixture.joins), 0);
});
test('a day-old genuinely active match remains resumable', async t => {
  const page = await fixture(t, 'active');
  await expect(page.getByRole('heading', { name: 'Resume Match?' })).toBeVisible();
  await page.getByRole('button', { name: 'Rejoin Match' }).click();
  await expect(page.getByTestId('phase')).toHaveText('matched');
  assert.equal(await page.evaluate(() => window.matchRecoveryFixture.joins), 1);
});
test('a committed assignment delivered after Home mounts offers rejoin without a reload', async t => {
  const page = await fixture(t, 'missing');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('iqb:active_match'))).toBeNull();
  await page.evaluate(() => {
    const f = window.matchRecoveryFixture;
    f.mode('active');
    const matchId = 'late.match', userId = '11111111-1111-4111-8111-111111111111';
    localStorage.setItem('iqb:active_match', JSON.stringify({ matchId, userId, savedAt: Date.now() }));
    f.game.setState({lastMatchId:matchId, lastMatchUserId:userId, leftIntentionally:false});
  });
  await expect(page.getByRole('heading', { name: 'Resume Match?' })).toBeVisible();
  await page.getByRole('button', { name: 'Rejoin Match' }).click();
  await expect(page.getByTestId('phase')).toHaveText('matched');
  assert.equal(await page.evaluate(() => window.matchRecoveryFixture.joins), 1);
});
test('unknown recovery shows a check action and pending results never join a missing runtime', async t => {
  const page = await fixture(t, 'network');
  await expect(page.getByRole('heading', { name: 'Check your previous game' })).toBeVisible();
  assert.ok(await page.evaluate(() => localStorage.getItem('iqb:active_match')));
  await page.evaluate(() => window.matchRecoveryFixture.mode('pending'));
  await page.getByRole('button', { name: 'Check again' }).click();
  await expect(page.getByRole('heading', { name: 'Your result is being saved' })).toBeVisible();
  await page.getByRole('button', { name: 'Check result' }).click();
  assert.equal(await page.evaluate(() => window.matchRecoveryFixture.joins), 0);
  await page.evaluate(() => window.matchRecoveryFixture.mode('finished'));
  await page.getByRole('button', { name: 'Check result' }).click();
  await expect(page.getByTestId('phase')).toHaveText('ended');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('iqb:active_match'))).toBeNull();
});
test('delayed old-account checks cannot remove the replacement account recovery', async t => {
  const page = await fixture(t, 'delayed');
  await page.evaluate(() => {
    const f = window.matchRecoveryFixture;
    f.logout(); f.login('33333333-3333-4333-8333-333333333333');
    localStorage.setItem('iqb:active_match', JSON.stringify({ matchId: 'new-game', userId: '33333333-3333-4333-8333-333333333333', savedAt: 2 }));
    f.resolve({ accepted: false, pending: false, active: false, result: null });
  });
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('iqb:active_match')).matchId)).toBe('new-game');
  await expect(page.getByRole('heading', { name: 'Resume Match?' })).toHaveCount(0);
});
