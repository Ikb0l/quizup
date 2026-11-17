const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.CLIENT_TEST_URL || 'http://localhost:5299';
async function fixture(t, query = '') {
 const browser = await chromium.launch({headless:true}); t.after(()=>browser.close());
 const page = await browser.newPage({viewport:{width:390,height:844},reducedMotion:'reduce'});
 const errors=[]; page.on('pageerror',e=>errors.push(e.message)); t.after(()=>assert.deepEqual(errors,[]));
 await page.goto(base+'/tests/seasons-harness.html?state=finalized&fantasy&reveal&xp-off&'+query+'#/season?tab=rewards'); await page.waitForFunction(()=>window.seasonFixture); return page;
}
const dialog = page => page.locator('.social-dialog--award');
const ackCount = page => page.evaluate(()=>window.seasonFixture.calls.filter(c=>c.id==='ack_season_receipt_v2').length);
test('season title emblem, frame and cover receive the earned presentation and equip with XP disabled', async t=>{
 const page=await fixture(t); await expect(dialog(page)).toBeVisible(); await expect(dialog(page)).toBeInViewport();
 for(const kind of ['title','frame','cover']) {
  if(kind!=='title') { const label=await page.evaluate(kind=>window.seasonFixture.inventory.find(i=>i.kind===kind).name.en,kind); await dialog(page).getByRole('button',{name:label,exact:true}).click(); }
  await expect(dialog(page).locator('.award-reveal')).toHaveAttribute('data-kind',kind);
  await expect(dialog(page).locator('.award-stage :is(.season-cosmetic-art,.profile-frame-artwork)')).toBeVisible();
  await expect(dialog(page).locator('.award-stage')).toHaveAttribute('data-motion','reduced');
  assert.equal(await dialog(page).locator('.award-stage').evaluate(n=>n.getAnimations({subtree:true}).length),0);
  if(kind!=='title') { await dialog(page).getByRole('button',{name:'Use on my profile',exact:true}).click(); await expect(dialog(page).locator('.award-equipped')).toBeVisible(); }
  await dialog(page).getByRole('button',{name:'Replay the moment',exact:true}).click(); assert.equal(await ackCount(page),0);
 }
 await page.screenshot({path:path.resolve(__dirname,'../../logs/season-cosmetics-20261008/screenshots/season-earned-reveal.png'),fullPage:true});
 await dialog(page).getByRole('button',{name:'Continue',exact:true}).click(); await expect(dialog(page)).toHaveCount(0);
 await expect.poll(()=>ackCount(page)).toBe(3); await page.evaluate(()=>window.seasonFixture.refreshReveals()); await expect(dialog(page)).toHaveCount(0);
 const selected=await page.evaluate(()=>window.seasonFixture.profile.selections); assert.ok(selected.frameId.startsWith('season:')); assert.ok(selected.coverId.startsWith('season:'));
});
test('gameplay and another modal defer the presentation without acknowledging', async t=>{
 const page=await fixture(t,'in-game'); await page.waitForTimeout(1200); await expect(dialog(page)).toHaveCount(0);
 await page.evaluate(()=>{const node=document.createElement('dialog'); node.id='native-modal-fixture'; node.textContent='Native community sheet'; document.body.append(node); node.showModal(); window.seasonFixture.phase('idle');});
 await page.waitForTimeout(1000); await expect(dialog(page)).toHaveCount(0);
 await page.evaluate(()=>{window.seasonFixture.phase('question'); document.getElementById('native-modal-fixture').remove();});
 await page.getByRole('button',{name:'Rules',exact:true}).click(); await page.evaluate(()=>window.seasonFixture.phase('idle')); await page.waitForTimeout(1000); await expect(dialog(page)).toHaveCount(0);
 await page.keyboard.press('Escape'); await expect(dialog(page)).toBeVisible(); assert.equal(await ackCount(page),0);
 await page.evaluate(()=>window.seasonFixture.phase('question')); await expect(dialog(page)).toHaveCount(0); assert.equal(await ackCount(page),0);
 await page.evaluate(()=>window.seasonFixture.phase('idle')); await expect(dialog(page)).toBeVisible();
 await page.evaluate(()=>window.seasonFixture.logout()); await expect(dialog(page)).toHaveCount(0);
});
test('disabled celebrations still allow manual earned replay, pending rewards do not', async t=>{
 const page=await fixture(t,'no-celebrations'); await page.waitForTimeout(1100); await expect(dialog(page)).toHaveCount(0);
 await page.getByRole('button',{name:'View reward',exact:true}).first().click(); await expect(dialog(page)).toContainText('Your award');
 await page.keyboard.press('Escape'); await expect(dialog(page)).toHaveCount(0);
 await page.goto(base+'/tests/seasons-harness.html?state=finalized&fantasy&reveal&award-pending#/season?tab=rewards'); await page.waitForTimeout(1100); await expect(dialog(page)).toHaveCount(0); await expect(page.getByRole('button',{name:'View reward',exact:true})).toHaveCount(0);
});
test('revocation closes a revealed grant and offline dismissal retries without another popup', async t=>{
 const page=await fixture(t); await expect(dialog(page)).toBeVisible(); await page.evaluate(()=>window.seasonFixture.revoke()); await expect(dialog(page)).toHaveCount(0); assert.equal(await ackCount(page),0);
 await page.reload(); await expect(dialog(page)).toBeVisible(); await page.evaluate(()=>{window.seasonFixture.ackFail=true;}); await page.keyboard.press('Escape'); await expect(dialog(page)).toHaveCount(0);
 await page.evaluate(()=>window.seasonFixture.refreshReveals()); await expect(dialog(page)).toHaveCount(0);
 await page.evaluate(()=>{window.seasonFixture.ackFail=false; return window.seasonFixture.refreshReveals();});
 assert.equal(await page.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith('season-reveal-ack-v1:')).length),0);
 await expect(dialog(page)).toHaveCount(0);
});

test('each seasonal family uses a finite animated entrance and replay, with a static companion preview', async t=>{
 const page=await fixture(t); await expect(dialog(page)).toBeVisible(); await page.emulateMedia({reducedMotion:'no-preference'});
 for(const kind of ['title','frame','cover']) {
  if(kind!=='title') { const name=await page.evaluate(kind=>window.seasonFixture.inventory.find(i=>i.kind===kind).name.en,kind); await dialog(page).getByRole('button',{name,exact:true}).click(); }
  const stage=dialog(page).locator('.award-stage');
  await expect(stage).toHaveAttribute('data-motion','allowed');
  await expect(stage.locator(':is(.season-cosmetic-art,.profile-frame-artwork)')).toHaveAttribute('data-motion','active');
  assert.match(await stage.locator(':is(.season-cosmetic-art,.profile-frame-artwork) img').getAttribute('src'), /^\/assets\/(worlds|season-rewards-v2)\//);
  const companions=await dialog(page).locator('.award-companion :is(.season-cosmetic-art,.profile-frame-artwork) img').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('src'))); assert.ok(companions.every(src=>!src.includes('#motion')));
  await dialog(page).getByRole('button',{name:'Replay the moment',exact:true}).click();
  await expect.poll(()=>stage.evaluate(node=>node.getAnimations({subtree:true}).filter(a=>a.playState==='running').length)).toBeGreaterThan(0);
  assert.equal(await stage.evaluate(node=>node.getAnimations({subtree:true}).every(a=>Number.isFinite(a.effect.getTiming().iterations))),true);
  await expect.poll(()=>stage.evaluate(node=>node.getAnimations({subtree:true}).length),{timeout:11000}).toBe(0);
  await page.screenshot({path:path.resolve(__dirname,'../../logs/season-cosmetics-20261008/screenshots/season-earned-'+kind+'.png')});
 }
 assert.equal(await ackCount(page),0);
});

test('season presentations fit compact phones, landscape and desktop in English and Uzbek', async t=>{
 const page=await fixture(t); await expect(dialog(page)).toBeVisible();
 for(const language of ['en','uz']) {
  if(language==='uz') { await page.goto(base+'/tests/seasons-harness.html?state=finalized&fantasy&reveal&xp-off&lang=uz#/season?tab=rewards'); await expect(dialog(page)).toBeVisible(); }
  for(const [width,height] of [[320,568],[844,390],[1440,1000]]) {
   await page.setViewportSize({width,height});
   await expect(dialog(page)).toBeInViewport(); await expect(dialog(page).locator('.award-continue')).toBeInViewport();
   const bounds=await dialog(page).boundingBox(); assert.ok(bounds.x>=-1 && bounds.y>=-1 && bounds.x+bounds.width<=width+1 && bounds.y+bounds.height<=height+1);
   const overflow=await dialog(page).locator('.duel-dialog__body').evaluate(n=>n.scrollWidth>n.clientWidth+1); assert.equal(overflow,false);
   assert.doesNotMatch(await dialog(page).innerText(),/progression\.reveal\.|season\.viewReward/);
  }
 }
});
