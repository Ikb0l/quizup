// Read-only local browser verification. Restriction fixtures are intercepted in
// this browser only; no settings or player penalties are changed on the server.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || '/tmp/ielts-playwright/node_modules/playwright/test.js');
const root = path.resolve(__dirname, '..');
const env = Object.fromEntries(fs.readFileSync(path.join(root, '.env.wsl'), 'utf8').split(/\r?\n/)
  .filter(line => /^[A-Z][A-Z0-9_]*=/.test(line)).map(line => { const index = line.indexOf('='); return [line.slice(0, index), line.slice(index + 1).replace(/^['"]|['"]$/g, '')]; }));
const evidence = path.join(root, 'logs/admin-conduct-ui'); fs.mkdirSync(evidence, { recursive: true });
const player = JSON.parse(fs.readFileSync(path.join(root, 'logs/ranked-conduct-runtime-proof.json'))).players[0];
const passed = [];
async function checkWidth(page) {
  const size = await page.evaluate(() => ({ width: innerWidth, document: document.documentElement.scrollWidth }));
  assert.ok(size.document <= size.width + 1, JSON.stringify(size));
}
async function main() {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/home/ikbol/.cache/ms-playwright/chromium-1223/chrome-linux64/chrome' });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(10000);
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    let writes = 0;
    await page.route('**/v2/rpc/admin_update_game_settings**', route => { writes++; return route.abort(); });
    await page.route('**/v2/rpc/admin_lift_ranked_restriction**', route => { writes++; return route.abort(); });
    await page.goto('http://127.0.0.1:3001');
    await page.evaluate(async ({ id, token }) => {
      const { useAdminAuthStore } = await import('/src/stores/authStore.ts');
      await useAdminAuthStore.getState().loginWithToken(Number(id), token);
    }, { id: env.ADMIN_TELEGRAM_IDS.split(',')[0], token: env.ADMIN_LOGIN_TOKEN });
    for (const viewport of [{ width: 1440, height: 1000 }, { width: 390, height: 844 }, { width: 320, height: 640 }]) {
      await page.setViewportSize(viewport);
      await page.goto('http://127.0.0.1:3001/game-settings');
      await page.getByRole('link', { name: 'Ranked conduct', exact: true }).click();
      const settings = page.locator('#settings-conduct'), bar = page.locator('.settings-savebar');
      await expect(settings.getByRole('heading', { name: 'Reconnection', exact: true })).toBeVisible();
      await expect(bar.getByRole('button', { name: 'Save Settings', exact: true })).toBeVisible();
      await checkWidth(page);
      const rect = await bar.boundingBox();
      assert.ok(rect.y >= 0 && rect.y + rect.height <= viewport.height, 'Save bar must stay within the viewport');
      const thirdUnit = settings.getByRole('combobox', { name: '3rd incident unit', exact: true });
      assert.equal(await thirdUnit.inputValue(), 'hours');
      await page.screenshot({ path: path.join(evidence, `settings-${viewport.width}.png`) });
      await settings.getByLabel('Reconnect window (seconds)', { exact: true }).fill('120');
      await settings.getByLabel('Total disconnect allowance (seconds)', { exact: true }).fill('30');
      await expect(settings.getByText(/total allowance must be at least/)).toBeVisible();
      await expect(bar.getByRole('button', { name: 'Save Settings', exact: true })).toBeDisabled();
      await bar.getByRole('button', { name: 'Reset Changes', exact: true }).click();
      await expect(settings.locator('[aria-invalid="true"]')).toHaveCount(0);
      const thirdDuration = settings.getByRole('spinbutton', { name: '3rd incident', exact: true });
      await thirdDuration.fill('');
      await thirdDuration.pressSequentially('1.5');
      await expect(thirdDuration).toHaveValue('1.5');
      await expect(settings.getByText('1 hour 30 minutes', { exact: true })).toBeVisible();
      await expect(bar.getByRole('button', { name: 'Save Settings', exact: true })).toBeEnabled();
      await bar.getByRole('button', { name: 'Reset Changes', exact: true }).click();
      passed.push(`Settings: ${viewport.width}px, readable units, visible save controls, inline validation and reset`);
      await page.goto('http://127.0.0.1:3001/users/' + player);
      const panel = page.getByRole('region', { name: 'Ranked conduct', exact: true });
      await expect(panel.getByText('Left match', { exact: true })).toBeVisible();
      await panel.scrollIntoViewIfNeeded(); await checkWidth(page);
      const matchDetails = panel.locator('details').filter({ has: page.locator('summary', { hasText: /^Match details$/ }) }).first();
      await expect(matchDetails).not.toHaveAttribute('open');
      await matchDetails.locator('summary').click();
      await expect(matchDetails.locator('dd').first()).toBeVisible();
      await checkWidth(page); await matchDetails.locator('summary').click();
      await page.screenshot({ path: path.join(evidence, `player-${viewport.width}.png`) });
      passed.push(`Player: ${viewport.width}px, readable incident history, expandable IDs, no horizontal overflow`);
    }
    let duration = 300000, revision = 1;
    await page.route('**/v2/rpc/admin_get_ranked_conduct**', route => {
      const now = Date.now() + 86400000;
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ payload: JSON.stringify({
        serverTimeMs: now, cooldownUntil: now + duration, revision, reviewRequired: true,
        history: [{ matchId: 'browser-fixture', at: Date.now(), reason: 'afk' }], reviewEvents: [], lifts: [],
      }) }) });
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    const panel = page.getByRole('region', { name: 'Ranked conduct', exact: true });
    await expect(panel.getByText('Ranked restricted', { exact: true })).toBeVisible();
    await expect(panel.getByLabel('Restriction time remaining')).toHaveText(/[45]m.*remaining/);
    await panel.getByRole('button', { name: 'Lift restriction', exact: true }).click();
    await expect(panel.getByRole('textbox')).toBeFocused();
    await expect(panel.getByRole('button', { name: 'Lift ranked restriction', exact: true })).toBeDisabled();
    await panel.getByRole('textbox').fill('Reviewed connection issue');
    await expect(panel.getByRole('button', { name: 'Lift ranked restriction', exact: true })).toBeEnabled();
    revision++;
    await panel.getByRole('button', { name: 'Refresh conduct', exact: true }).click();
    await expect(panel.getByRole('button', { name: 'Lift ranked restriction', exact: true })).toBeDisabled();
    await panel.getByRole('button', { name: 'Use reviewed restriction', exact: true }).click();
    await expect(panel.getByRole('button', { name: 'Lift ranked restriction', exact: true })).toBeEnabled();
    await checkWidth(page);
    await panel.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(panel.getByRole('textbox')).toHaveCount(0);
    await panel.scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(evidence, 'player-restricted-mobile.png') });
    passed.push('Restriction status uses server time; lifting requires a reason, renewed review after changes, and can be cancelled');
    duration = 2000;
    await panel.getByRole('button', { name: 'Refresh conduct', exact: true }).click();
    await expect(panel.getByText('Ranked available', { exact: true })).toBeVisible({ timeout: 8000 });
    await expect(panel.getByRole('button', { name: 'Lift restriction', exact: true })).toHaveCount(0);
    passed.push('Countdown expires without a reload and removes the obsolete lift action');
    assert.equal(writes, 0, 'Review must not change real settings or restrictions');
    assert.deepEqual(errors, []);
    fs.writeFileSync(path.join(evidence, 'results.json'), JSON.stringify({ passed, writes, browserErrors: errors, at: new Date().toISOString() }, null, 2));
    passed.forEach(item => console.log('PASS ' + item));
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
