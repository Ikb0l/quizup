const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium,expect} = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.CLIENT_TEST_URL || 'http://localhost:5299';
const {loadTs} = require('./load-ts.cjs');
const {SEASON_COSMETICS} = loadTs(require.resolve('../../server/src/shared/season-cosmetics.ts'));
async function fixture(t,width=1440,query='') {
  const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width,height:1000},reducedMotion:'no-preference'});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));t.after(()=>assert.deepEqual(errors,[]));
  await page.goto(base+'/tests/season-cosmetics-harness.html'+query);
  await expect(page.locator('[data-cosmetic]')).toHaveCount(70);
  return page;
}
async function shot(page,name) { if(!process.env.COSMETIC_SCREENSHOT_DIR)return;fs.mkdirSync(process.env.COSMETIC_SCREENSHOT_DIR,{recursive:true});await page.screenshot({path:path.join(process.env.COSMETIC_SCREENSHOT_DIR,name+'.png'),fullPage:true}); }

test('all 70 fallback SVGs decode and generated artwork stays consistent in profile previews',async t=>{
  const page=await fixture(t);
  const result=await page.evaluate(async items=>{
    const failures=[];
    for(const item of items){
      const img=new Image();img.src=item.asset;await img.decode();
      if(img.naturalWidth!==(item.kind==='cover'?1200:320))failures.push(item.id+': dimensions');
      if(item.kind==='frame'){
        const c=document.createElement('canvas');c.width=c.height=320;const ctx=c.getContext('2d');ctx.drawImage(img,0,0);
        for(const [x,y] of [[160,160],[110,160],[210,160],[160,110],[160,210]])if(ctx.getImageData(x,y,1,1).data[3]!==0)failures.push(item.id+': avatar obscured');
      }
    }
    return failures;
  },SEASON_COSMETICS);
  assert.deepEqual(result,[]);
  for(const theme of ['solar','atlas','tide','grove','cosmic','prism','ember','summit','oasis','nocturne']){
    await page.getByLabel('Profile theme').selectOption(theme);
    await expect(page.locator('.relic-profile [data-artwork="season_'+theme+'_crest"] img')).toBeVisible();
    await expect(page.locator('.relic-profile [data-artwork="season_'+theme+'_realm"] img')).toBeVisible();
    for (const [tier,suffix] of [['apprentice','title'],['scholar','scholar'],['luminary','luminary']]) {
      await page.getByLabel('Profile emblem tier').selectOption(tier);
      await expect(page.locator('.relic-profile .season-title-emblem img')).toHaveAttribute('src','/assets/season-rewards-v2/season_'+theme+'_'+suffix+'-640.webp');
    }
  }
});

test('generated artwork responds to pointer and keyboard and stops for both reduced-motion settings',async t=>{
  const page=await fixture(t),tile=page.locator('[data-cosmetic="season_cosmic_vista"]');
  await tile.scrollIntoViewIfNeeded();await expect(tile.locator('[data-motion]')).toHaveAttribute('data-motion','still');
  await tile.focus();await expect(tile.locator('[data-motion]')).toHaveAttribute('data-motion','active');
  await expect.poll(()=>tile.locator('img').evaluate(image=>image.complete && image.naturalWidth>0 && image.src.includes('/assets/worlds/'))).toBe(true);
  const first=await tile.screenshot();await page.waitForTimeout(700);assert.equal(first.equals(await tile.screenshot()),false,'generated world image visibly animates');
  await tile.evaluate(e=>e.blur());await page.mouse.move(0,0);await expect(tile.locator('[data-motion]')).toHaveAttribute('data-motion','still');
  await tile.hover();await expect(tile.locator('[data-motion]')).toHaveAttribute('data-motion','active');
  await tile.focus();
  await page.emulateMedia({reducedMotion:'reduce'});await expect(tile.locator('[data-motion]')).toHaveAttribute('data-motion','still');
  await page.emulateMedia({reducedMotion:'no-preference'});await page.getByRole('button',{name:'Reduced motion off'}).click();
  await tile.focus();await expect(tile.locator('[data-motion]')).toHaveAttribute('data-motion','still');
  await page.getByRole('button',{name:'Reduced motion on'}).click();await tile.focus();await expect(tile.locator('[data-motion]')).toHaveAttribute('data-motion','active');
  await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));});
  await expect(tile.locator('[data-motion]')).toHaveAttribute('data-motion','still');
  await page.evaluate(()=>{delete document.hidden;document.dispatchEvent(new Event('visibilitychange'));});
  await page.goto(base+'/assets/seasons/season_cosmic_vista.svg#motion');
  const timing=await page.evaluate(()=>document.getAnimations().map(a=>a.effect.getTiming()));
  assert.ok(timing.length);assert.ok(timing.every(value=>Number.isFinite(value.iterations)&&Number(value.duration)*value.iterations<=10000));
  await page.emulateMedia({reducedMotion:'reduce'});assert.equal(await page.evaluate(()=>document.getAnimations().length),0);
});

test('mobile layouts fit 320–768 pixels and all themes remain inspectable with a static fallback',async t=>{
  const page=await fixture(t,390,'?lang=uz');await page.emulateMedia({reducedMotion:'reduce'});
  for(const width of [320,390,768,1440]){
    await page.setViewportSize({width,height:1000});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'no overflow at '+width);
  }
  await page.setViewportSize({width:390,height:844});await page.getByLabel('Explore a world').selectOption('nocturne');await shot(page,'midnight-mobile');
  await page.route('**/assets/season-rewards-v2/season_nocturne_title-*.webp',route=>route.abort());await page.route('**/assets/seasons/season_nocturne_title.svg',route=>route.abort());await page.reload();await page.getByLabel('Explore a world').selectOption('nocturne');
  await expect(page.locator('[data-cosmetic="season_nocturne_title"] .season-cosmetic-art__fallback')).toBeVisible();
  await expect(page.locator('[data-cosmetic="season_nocturne_title"]')).toContainText('Midnight Scholar');
});

test('season previews and collection equip preserve seasonal ownership IDs, including after an XP reset',async t=>{
  const page=await fixture(t,390);
  await page.goto(base+'/tests/seasons-harness.html?fantasy&state=finalized&xp-off#/season?tab=rewards');
  await page.waitForFunction(()=>window.seasonFixture);
  await expect(page.locator('.season-reward [data-artwork]')).toHaveCount(3);
  await page.getByRole('button',{name:'Open Collection',exact:true}).first().click();
  await expect(page.locator('.progression-title-art[data-artwork="season_nocturne_title"]')).toBeVisible();
  await page.getByRole('button',{name:'Frames',exact:true}).click();
  await page.locator('.progression-reward-card').filter({hasText:'Moonlit Quill'}).click();
  await page.getByRole('button',{name:'Covers',exact:true}).click();
  await page.locator('.progression-reward-card').filter({hasText:'Flying Library'}).click();
  await page.getByRole('button',{name:'Save',exact:true}).click();
  await expect(page.getByText('Your identity is saved.',{exact:true})).toBeVisible();
  const saved=await page.evaluate(()=>window.seasonFixture.saved.at(-1));
  assert.match(saved.titleId,/^season:.*:season_nocturne_title:v1$/);assert.match(saved.frameId,/^season:.*:season_nocturne_frame:v1$/);assert.match(saved.coverId,/^season:.*:season_nocturne_vista:v1$/);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await shot(page,'collection-equipped');
});
