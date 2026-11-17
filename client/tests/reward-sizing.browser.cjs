const test = require('node:test');
const assert = require('node:assert/strict');
const {chromium,expect} = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.CLIENT_TEST_URL || 'http://localhost:5200';
async function open(t) {
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:390,height:1000},reducedMotion:'reduce'});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));t.after(()=>assert.deepEqual(errors,[]));return page;
}
const widthOf=locator=>locator.evaluate(e=>e.getBoundingClientRect().width);
async function fits(page) {
 return page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1 && [...document.querySelectorAll('.season-content,.progression-body,.progression-editor-collection,.xp-awards')].every(e=>e.scrollWidth<=e.clientWidth+1));
}
for(const lang of ['en','uz'])test('season, cosmetic and achievement browsing uses one artwork scale in '+lang,async t=>{
 const page=await open(t);
 for(const width of [320,390,768,1440]){
  await page.setViewportSize({width,height:1000});
  await page.goto(base+'/tests/seasons-harness.html?fantasy&state=finalized&lang='+lang+'#/season?tab=rewards');
  const title=page.locator('.season-reward--title .reward-artwork--browse'),frame=page.locator('.season-reward--frame .reward-artwork--browse');
  await expect(frame).toBeVisible();const size=await widthOf(frame);assert.ok(size>=128,'large season frame at '+width);assert.ok(Math.abs(await widthOf(title)-size)<1,'title matches frame');
  const cover=page.locator('.season-reward--cover .progression-cover-art');assert.ok(await widthOf(cover)>=Math.min(288,width-32),'cover stays legible');assert.equal(await fits(page),true,'season fits '+width);
  await page.goto(base+'/tests/seasons-harness.html?fantasy&state=finalized&lang='+lang+'#/progression/rewards');
  const collectionTitle=page.locator('.progression-reward-grid--title .reward-artwork--browse');await expect(collectionTitle).toBeVisible();assert.ok(Math.abs(await widthOf(collectionTitle)-size)<1,'same emblem size in Customize');
  await page.locator('.progression-reward-tabs button').nth(1).click();const collectionFrame=page.locator('.progression-reward-grid--frame .reward-artwork--browse').first();await expect(collectionFrame).toBeVisible();assert.ok(Math.abs(await widthOf(collectionFrame)-size)<1,'same frame size in Customize');assert.equal(await fits(page),true,'collection fits '+width);
  await page.goto(base+'/tests/progression-harness.html?all-rewards&lang='+lang+'#/progression/achievements');
  const medal=page.locator('.xp-medal-card .progression-medal').first();await expect(medal).toBeVisible();assert.ok(Math.abs(await widthOf(medal)-size)<1,'achievement matches browsing scale');assert.equal(await fits(page),true,'achievements fit '+width);
 }
});
test('journey reward art stays large and fits narrow milestones and goals',async t=>{
 const page=await open(t);
 for(const width of [320,390,768,1440]){
  await page.setViewportSize({width,height:1000});await page.goto(base+'/tests/progression-harness.html?all-rewards#/progression/journey');await expect(page.locator('.progression-goal').first()).toBeVisible();
  const layout=await page.locator('.progression-goal,.progression-milestones ul li').evaluateAll(rows=>rows.map(row=>({overflow:row.scrollWidth>row.clientWidth+1,art:row.querySelector('.reward-artwork--browse:not(.progression-cover-art),[data-artwork-size=browse]')?.getBoundingClientRect().width})));
  assert.ok(layout.every(r=>!r.overflow),JSON.stringify({width,layout}));assert.ok(layout.filter(r=>r.art).every(r=>r.art>=128),JSON.stringify({width,layout}));assert.equal(await fits(page),true);
 }
});

test('achievement details show readable rewards and tier artwork without overflowing the dialog',async t=>{
 const page=await open(t);
 for(const width of [320,390,768,1440]){
  await page.setViewportSize({width,height:900});await page.goto(base+'/tests/progression-harness.html?all-awards#/progression/achievements');
  await page.locator('.xp-medal-card:has([data-family="tournament_champion"])').click();
  const dialog=page.getByRole('dialog');await expect(dialog).toBeVisible();await dialog.locator('.xp-award-tiers button').first().click();
  const detail=dialog.locator('[data-artwork-size=detail]');assert.ok(await widthOf(detail)>=208,'large detail at '+width);
  const reward=dialog.locator('.xp-award-rewards__item .reward-artwork--browse');await expect(reward).toBeAttached();assert.ok(await widthOf(reward)>=128,'readable achievement reward');
  assert.ok(await widthOf(dialog.locator('.xp-award-tiers .progression-medal').first())>=128,'readable tier artwork');
  assert.equal(await dialog.evaluate(e=>e.scrollWidth<=e.clientWidth+1),true,'dialog fits '+width);
  await page.keyboard.press('Escape');await expect(dialog).toHaveCount(0);
 }
});
