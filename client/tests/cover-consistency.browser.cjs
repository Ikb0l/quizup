const test=require('node:test'),assert=require('node:assert/strict');
const {chromium,expect}=require(process.env.PLAYWRIGHT_MODULE||'playwright/test');
const base=process.env.CLIENT_TEST_URL||'http://localhost:5200';
test('all 35 covers fill matching 5:2 banners without narrower letterboxed artwork',async t=>{
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());const page=await browser.newPage({reducedMotion:'reduce'});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 const check=async locator=>{
  const result=await locator.evaluateAll(nodes=>nodes.map(node=>{const image=node.tagName==='IMG'?node:node.querySelector('img'),box=node.getBoundingClientRect(),ib=image.getBoundingClientRect();return{ratio:box.width/box.height,width:box.width,height:box.height,fill:getComputedStyle(image).objectFit,imageFills:Math.abs(ib.width-box.width)<1&&Math.abs(ib.height-box.height)<1};}));
  assert.ok(result.every(r=>Math.abs(r.ratio-2.5)<.02&&r.fill==='cover'&&r.imageFills),JSON.stringify(result));
  assert.ok(result.every(r=>Math.abs(r.width-result[0].width)<1&&Math.abs(r.height-result[0].height)<1),JSON.stringify(result));
 };
 for(const width of [320,390,768,1440]){
  await page.setViewportSize({width,height:1000});await page.goto(base+'/tests/progression-harness.html?all-rewards#/progression/rewards');await page.locator('.progression-reward-tabs button').nth(2).click();
  const standard=page.locator('.progression-reward-grid--cover .progression-cover-art');await expect(standard).toHaveCount(15);await check(standard);
  await page.goto(base+'/tests/season-cosmetics-harness.html');const seasonal=page.locator('.relic-item.is-cover .progression-cover-art');await expect(seasonal).toHaveCount(20);await check(seasonal);
  await page.goto(base+'/tests/seasons-harness.html?fantasy&state=finalized#/season?tab=rewards');const cover=page.locator('.season-reward--cover .progression-cover-art');await expect(cover).toBeVisible();await check(cover);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 }
 assert.deepEqual(errors,[]);
});
