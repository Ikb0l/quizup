// Run from the repository root against the local app. Reads existing events only.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || '/tmp/ielts-playwright/node_modules/playwright');
const env = {};
for (const line of fs.readFileSync('.env.wsl', 'utf8').split(/\r?\n/)) {
  const match = line.match(/^([A-Z][A-Z0-9_]*)=(.*)$/);
  if (match) env[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2');
}
(async () => {
  const browser = await chromium.launch({ headless: true,
    executablePath: process.env.CHROMIUM_PATH || '/home/ikbol/.cache/ms-playwright/chromium-1234/chrome-linux64/chrome',
    args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('http://127.0.0.1:3001/login');
    await page.getByRole('button', { name: 'Admin Token', exact: true }).click();
    await page.locator('#adminTelegramId').fill(env.ADMIN_TELEGRAM_IDS.split(',')[0]);
    await page.locator('#adminToken').fill(env.ADMIN_LOGIN_TOKEN);
    await page.getByRole('button', { name: 'Login with Token', exact: true }).click();
    await page.waitForURL('**/dashboard', { timeout: 20000 });
    await page.goto('http://127.0.0.1:3001/tournaments');
    await page.getByRole('heading', { name: 'Tournaments', exact: true }).waitFor();
    await page.getByRole('link', { name: 'View', exact: true }).first().waitFor({ timeout: 20000 });
    console.log('PASS: real admin login and tournament list rendered');
    await page.getByRole('link', { name: 'View', exact: true }).first().click();
    await page.waitForURL(/\/tournaments\/[0-9a-f-]+$/);
    await page.getByText('Participants', { exact: true }).first().waitFor({ timeout: 20000 });
    assert.deepEqual(errors, []);
    console.log('PASS: real tournament detail rendered without browser exceptions');
    await page.screenshot({ path: path.join(__dirname, 'admin-live-detail.png'), fullPage: true });
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
