// Run against local Vite with API fixtures. No real account is created or authenticated.
// PLAYWRIGHT_MODULE may point to an existing playwright/test installation.
const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const baseUrl = process.env.AUTH_TEST_URL || process.env.CLIENT_TEST_URL || 'http://localhost:5200';

async function fixture(t) {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const token = 'fixture.' + Buffer.from(JSON.stringify({uid:'00000000-0000-4000-8000-000000000001',usn:'anonymous-fixture',exp:Math.floor(Date.now()/1000)+3600})).toString('base64url') + '.fixture';
  await page.route('**/v2/account/authenticate/device*', route => route.fulfill({ json: { token, refresh_token: token, created: false } }));
  await page.addInitScript(() => localStorage.setItem('beneficial-knowledge-settings', JSON.stringify({ state: { settings: { language: 'en' } }, version: 0 })));
  await page.goto(baseUrl + '/#/topics/tenses');
  return page;
}

test('failed login preserves the form, password and intended destination; repeated submit sends one request', async t => {
  const page = await fixture(t);
  let release, requests = 0;
  await page.route('**/v2/rpc/web_login*', async route => {
    requests++;
    await new Promise(resolve => { release = resolve; });
    await route.fulfill({ status: 400, json: { error: 'Invalid nickname or password', message: 'Invalid nickname or password', code: 3 } });
  });
  await page.getByLabel('Nickname', { exact: true }).fill('keep_this_name');
  await page.getByLabel('Password', { exact: true }).fill('deliberately_wrong');
  await page.locator('form').evaluate(form => { form.requestSubmit(); form.requestSubmit(); });
  await expect.poll(() => requests).toBe(1);
  await expect(page.getByLabel('Nickname', { exact: true })).toHaveValue('keep_this_name');
  await expect(page.getByLabel('Password', { exact: true })).toBeDisabled();
  release();
  await expect(page.getByText('Check your nickname and password.', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Nickname', { exact: true })).toHaveValue('keep_this_name');
  await expect(page.getByLabel('Password', { exact: true })).toHaveValue('deliberately_wrong');
  assert.equal(new URL(page.url()).hash, '#/topics/tenses');
});

test('a delayed referral result cannot validate edited code or leak across modes', async t => {
  const page = await fixture(t);
  const pending = [];
  await page.route('**/v2/rpc/validate_referral_code*', async route => {
    await new Promise(resolve => pending.push(resolve));
    await route.fulfill({ json: { payload: JSON.stringify({ valid: true }) } });
  });
  await page.getByRole('button', { name: 'Register', exact: true }).click();
  await page.getByLabel(/^Referral code$/i).fill('FIRSTCODE');
  await page.getByRole('button', { name: 'Check', exact: true }).click();
  await expect.poll(() => pending.length).toBe(1);
  await page.getByLabel(/^Referral code$/i).fill('SECONDCODE');
  pending[0]();
  await expect(page.getByRole('button', { name: 'Check', exact: true })).toBeEnabled();
  await expect(page.getByRole('button', { name: /^Create account$/i })).toBeDisabled();
  await page.getByRole('button', { name: 'Check', exact: true }).click();
  await expect.poll(() => pending.length).toBe(2);
  await page.getByRole('button', { name: 'Login', exact: true }).first().click();
  pending[1]();
  await page.getByRole('button', { name: 'Register', exact: true }).click();
  await expect(page.getByRole('button', { name: /^Create account$/i })).toBeDisabled();
});

test('registration validates each field and preserves input after a duplicate-name response', async t => {
  const page = await fixture(t);
  let registrations = 0;
  await page.route('**/v2/rpc/validate_referral_code*', route => route.fulfill({ json: { payload: JSON.stringify({ valid: true }) } }));
  await page.route('**/v2/rpc/web_register*', route => { registrations++; return route.fulfill({ status: 400, json: { error: 'Nickname is already taken', message: 'Nickname is already taken', code: 3 } }); });
  await page.getByRole('button', { name: 'Register', exact: true }).click();
  await page.getByLabel('Nickname', { exact: true }).fill('ab');
  await page.getByLabel('Password', { exact: true }).fill('123');
  await page.getByLabel('Confirm password', { exact: true }).fill('124');
  await page.getByLabel('Referral code', { exact: true }).fill('VALIDCODE');
  await page.getByRole('button', { name: 'Check', exact: true }).click();
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await expect(page.getByLabel('Nickname', { exact: true })).toBeFocused();
  for (const label of ['Nickname', 'Password', 'Confirm password']) await expect(page.getByLabel(label, { exact: true })).toHaveAttribute('aria-invalid', 'true');
  assert.equal(registrations, 0);
  await page.getByLabel('Nickname', { exact: true }).fill('available_name');
  await page.getByLabel('Password', { exact: true }).fill('long_enough');
  await page.getByLabel('Confirm password', { exact: true }).fill('long_enough');
  await page.locator('form').evaluate(form => { form.requestSubmit(); form.requestSubmit(); });
  await expect(page.getByText('This nickname is already taken. Try another.', { exact: true })).toBeVisible();
  assert.equal(registrations, 1);
  await expect(page.getByLabel('Nickname', { exact: true })).toHaveValue('available_name');
  await expect(page.getByLabel('Password', { exact: true })).toHaveValue('long_enough');
  await expect(page.getByLabel('Referral code', { exact: true })).toHaveValue('VALIDCODE');
});

test('sign-in distinguishes a rate limit from a service outage and preserves the nickname', async t => {
  const page = await fixture(t);
  let rateLimited = true;
  await page.route('**/v2/rpc/web_login*', route => rateLimited
    ? route.fulfill({ status: 429, json: { message: 'Please wait for 1 second.' } })
    : route.fulfill({ status: 503, contentType: 'text/html', body: '<html>upstream unavailable</html>' }));
  await page.getByLabel('Nickname', { exact: true }).fill('sample_player');
  await page.getByLabel('Password', { exact: true }).fill('fixture_password');
  await page.locator('button[type="submit"]').click();
  await expect(page.getByRole('alert')).toHaveText('Try again in 1 second.');
  rateLimited = false;
  await page.locator('button[type="submit"]').click();
  await expect(page.getByRole('alert')).toHaveText('The game service is temporarily unavailable. Try again shortly.');
  await expect(page.getByLabel('Nickname', { exact: true })).toHaveValue('sample_player');
});

test('an Uzbek confirmation uses localized actions and Enter respects the focused cancel button', async t => {
  const page = await fixture(t);
  await page.getByRole('combobox').selectOption('uz');
  await expect(page.locator('html')).toHaveAttribute('lang', 'uz');
  await page.locator('#auth-nickname').focus();
  await page.evaluate(async () => {
    const { showConfirmDialog } = await import('/src/lib/dialogs.ts');
    window.confirmation = showConfirmDialog('Amalni davom ettirasizmi?');
  });
  await expect(page.getByRole('dialog', { name: 'Amalni tasdiqlash' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Bekor qilish' })).toBeFocused();
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => window.confirmation), false);
  await expect(page.locator('#auth-nickname')).toBeFocused();
});
