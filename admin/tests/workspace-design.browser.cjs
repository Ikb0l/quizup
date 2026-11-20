const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {chromium,expect} = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.ADMIN_TEST_URL || 'http://127.0.0.1:5361';
const evidence = process.env.ADMIN_DESIGN_EVIDENCE || '/tmp/admin-workspace-design';
fs.mkdirSync(evidence,{recursive:true});

async function setup(t,width=1280,query='') {
  const browser = await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
  t.after(()=>browser.close());
  const page = await browser.newPage({viewport:{width,height:900},reducedMotion:'reduce'});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  t.after(()=>assert.deepEqual(errors,[]));
  await page.goto(`${base}/tests/workspace-design-harness.html?${query}`);
  await page.getByRole('heading',{name:query.includes('login')?'Welcome back':query.includes('unavailable')?'Dashboard':'Operations center',exact:true}).waitFor();
  await page.evaluate(()=>document.fonts.ready);
  return page;
}
test('dashboard fits narrow phones and desktop while preserving values and destinations',async t=>{
  for(const width of [320,390,1280,1600]) {
    const page=await setup(t,width);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await expect(page.getByRole('img',{name:'Matches per day over the last seven days'})).toBeVisible();
    await page.getByText('View daily counts',{exact:true}).click();
    await expect(page.getByRole('table').first().getByRole('cell',{name:'39',exact:true})).toBeVisible();
    await page.getByText('View daily counts',{exact:true}).click();
    await page.screenshot({path:`${evidence}/dashboard-${width}.png`,fullPage:true});
    await page.locator('a[href="/matches/match-1"]').click();
    await expect(page.getByRole('heading',{name:'Fixture destination: /matches/match-1'})).toBeVisible();
  }
});
test('mobile navigation and command search retain keyboard focus and permission filtering',async t=>{
  const page=await setup(t,390);
  const open=page.getByRole('button',{name:'Open navigation',exact:true});
  await open.click();
  const dialog=page.getByRole('dialog',{name:'Admin navigation'});
  await expect(dialog.getByRole('link',{name:'Dashboard',exact:true})).toHaveAttribute('aria-current','page');
  await page.screenshot({path:`${evidence}/navigation-mobile.png`,fullPage:true});
  await page.keyboard.press('Escape');
  await expect(open).toBeFocused();
  const command=page.getByRole('button',{name:'Open command palette'});
  await command.click();
  await page.getByRole('textbox',{name:'Search pages and admin actions'}).fill('questions');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading',{name:/Fixture destination: \/questions/})).toBeVisible();
  const restricted=await setup(t,1280,'restricted');
  await expect(restricted.locator('.admin-sidebar').getByRole('link',{name:'Dashboard',exact:true})).toBeVisible();
  await expect(restricted.locator('.admin-sidebar').getByRole('link',{name:'Questions',exact:true})).toHaveCount(0);
});
test('dashboard keeps stale data and distinguishes missing health from healthy status',async t=>{
  const page=await setup(t);
  await page.evaluate(()=>{window.adminDesignFixture.failRefresh=true;});
  await page.getByRole('button',{name:'Refresh snapshot'}).click();
  await expect(page.getByRole('status')).toContainText('Showing the last update.');
  await expect(page.locator('.admin-stat').first()).toContainText('487');
  const empty=await setup(t,390,'empty');
  await expect(empty.getByText('Health unavailable',{exact:true})).toBeVisible();
  await expect(empty.getByText('No activity data available',{exact:true})).toBeVisible();
  await expect(empty.getByText('No active notices',{exact:true})).toBeVisible();
  const failed=await setup(t,390,'unavailable');
  await expect(failed.getByText('Dashboard snapshot unavailable',{exact:true})).toBeVisible();
  await expect(failed.getByRole('button',{name:'Retry'})).toBeEnabled();
});
test('login remains usable at all sizes and token visibility never submits the form',async t=>{
  for(const width of [320,390,1280]) {
    const page=await setup(t,width,'login');
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await page.getByLabel('Telegram ID',{exact:true}).fill('123456789');
    const token=page.getByLabel('Admin token',{exact:true});
    await token.fill('fixture-only-token');
    await expect(token).toHaveAttribute('type','password');
    await page.getByRole('button',{name:'Show admin token'}).click();
    await expect(token).toHaveAttribute('type','text');
    assert.deepEqual(await page.evaluate(()=>window.adminDesignFixture.loginCalls),[]);
    await page.getByRole('button',{name:'Hide admin token'}).click();
    await page.screenshot({path:`${evidence}/login-${width}.png`,fullPage:true});
    await page.getByRole('button',{name:'Telegram',exact:true}).click();
    await expect(page.getByLabel('Telegram sign-in data',{exact:true})).toBeVisible();
    await page.getByRole('button',{name:'Admin token',exact:true}).click();
    await expect(token).toHaveValue('fixture-only-token');
    await page.getByRole('button',{name:'Sign in with token',exact:true}).click();
    await expect(page.getByRole('heading',{name:'Operations center',exact:true})).toBeVisible();
    assert.deepEqual(await page.evaluate(()=>window.adminDesignFixture.loginCalls),['token']);
  }
});

test('a rejected admin sign-in keeps the form and distinguishes an outage from invalid credentials', async t => {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  let status = 503;
  await page.route('**/v2/account/authenticate/custom*', route => route.fulfill({
    status, json: { message: status === 503 ? 'GoError: upstream failed (SQLSTATE 08006)' : 'Invalid credentials' },
  }));
  await page.goto(base + '/login');
  await page.getByLabel('Telegram ID', { exact: true }).fill('123456');
  const token = page.getByLabel('Admin token', { exact: true });
  await token.fill('fixture_token');
  const submit = page.getByRole('button', { name: 'Sign in with token' });
  await submit.click();
  await expect(page.getByRole('alert')).toHaveText('The service is temporarily unavailable. Try again shortly.');
  await expect(token).toHaveValue('fixture_token');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.screenshot({ path: evidence + '/sign-in-service-unavailable.png' });
  status = 401;
  await submit.click();
  await expect(page.getByRole('alert')).toHaveText('Check your Telegram ID and admin token.');
});

test('Telegram can retry a service failure and only reports an access problem after a denial', async t => {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.addInitScript(() => {
    window.Telegram = { WebApp: { initData: new URLSearchParams({ user: JSON.stringify({ id: 123456 }) }).toString() } };
  });
  let attempts = 0;
  await page.route('**/v2/account/authenticate/device*', route => {
    attempts++;
    return route.fulfill({ status: attempts === 1 ? 503 : 403, json: {} });
  });
  await page.goto(base + '/login');
  await expect(page.getByRole('alert')).toHaveText('The service is temporarily unavailable. Try again shortly.');
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText('This account needs admin access. Contact a super admin.');
  assert.equal(attempts, 2);
});
