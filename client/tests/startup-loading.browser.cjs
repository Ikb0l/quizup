const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.CLIENT_TEST_URL || 'http://localhost:5200';
async function pageFixture(t, language='en') {
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:390,height:844}});
 await page.addInitScript(language=>localStorage.setItem('beneficial-knowledge-settings',JSON.stringify({state:{settings:{language,reducedMotion:true}},version:0})),language);
 await page.route('**/v2/**',r=>r.abort());
 return page;
}
const localeRequest=(url,language)=>url.includes('/@quizup-locales/'+language+'.json')||new RegExp('/assets/locale-'+language+'-[^/]+\\.json').test(url);

test('sign-in downloads one language, defers authenticated screens and switches both languages without losing form input',async t=>{
 const page=await pageFixture(t);const requests=[];const errors=[];
 page.on('request',r=>requests.push(r.url()));page.on('pageerror',e=>errors.push(e.message));
 await page.goto(base+'/#/topics/tenses');await expect(page.getByLabel('Nickname',{exact:true})).toBeVisible();
 await page.evaluate(()=>document.fonts.ready);
 assert.ok(await page.evaluate(()=>[...document.fonts].some(font=>font.family==='Plus Jakarta Sans'&&font.status==='loaded')), 'retain the original sign-in font');
 assert.ok(requests.some(url=>localeRequest(url,'en')));
 assert.equal(requests.some(url=>localeRequest(url,'uz')),false);
 assert.equal(requests.some(url=>url.includes('/AppContent')),false);
 await expect(page.locator('html')).toHaveClass(/reduced-motion/);
 await page.getByLabel('Nickname',{exact:true}).fill('keep_my_name');
 await page.locator('.auth-language select').selectOption('uz');
 await expect(page.locator('html')).toHaveAttribute('lang','uz');
 await expect(page.locator('#auth-nickname')).toHaveValue('keep_my_name');
 await page.locator('.auth-language select').selectOption('en');
 await expect(page.getByLabel('Nickname',{exact:true})).toHaveValue('keep_my_name');
 assert.equal(requests.filter(url=>localeRequest(url,'uz')).length,1);
 assert.equal(new URL(page.url()).hash,'#/topics/tenses');assert.deepEqual(errors,[]);
});

test('an initial translation download failure shows localized recovery and Retry can recover',async t=>{
 const page=await pageFixture(t);let fail=true;
 await page.route('**/*',route=>localeRequest(route.request().url(),'en')&&fail?route.abort():route.fallback());
 await page.goto(base+'/');
 await expect(page.getByRole('button',{name:'Retry',exact:true})).toBeVisible();
 fail=false;await page.getByRole('button',{name:'Retry',exact:true}).click();
 await expect(page.getByLabel('Nickname',{exact:true})).toBeVisible();
});

test('a failed language switch keeps the current screen readable and can retry',async t=>{
 const page=await pageFixture(t);let fail=true;
 await page.route('**/*',route=>localeRequest(route.request().url(),'uz')&&fail?route.abort():route.fallback());
 await page.goto(base+'/');await expect(page.getByLabel('Nickname',{exact:true})).toBeVisible();
 await page.locator('.auth-language select').selectOption('uz');
 await page.waitForTimeout(150);
 await expect(page.getByLabel('Nickname',{exact:true})).toBeVisible();
 await expect(page.locator('html')).toHaveAttribute('lang','en');
 fail=false;await page.locator('.auth-language select').selectOption('uz');
 await expect(page.locator('html')).toHaveAttribute('lang','uz');
 await expect(page.locator('#auth-nickname')).toBeVisible();
});
