const test=require('node:test');
const assert=require('node:assert/strict');
const {chromium,expect}=require(process.env.PLAYWRIGHT_MODULE||'playwright/test');
const rendererUrls=new WeakMap();
const base=process.env.CLIENT_TEST_URL||'http://localhost:5200';
async function open(t,options={}) {
 const browser=await chromium.launch({headless:true,args:['--enable-unsafe-swiftshader']});t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:1440,height:1000},reducedMotion:'no-preference',...options});
 page.on('request',request=>{if(new URL(request.url()).pathname==='/src/components/progression/awardRenderer.ts')rendererUrls.set(page,request.url());});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));t.after(()=>assert.deepEqual(errors,[]));return page;
}
async function stats(page){
 const url=rendererUrls.get(page);assert.ok(url,'renderer request must be observed before measuring GPU state');
 return page.evaluate(async url=>(await import(url)).awardRendererStats(),url);
}
const pixels=node=>node.evaluate(c=>c.toDataURL());

test('sculptures animate with one GPU context, stop when hidden or reduced, and release scene resources',async t=>{
 const page=await open(t);await page.goto(base+'/tests/progression-harness.html?all-awards#/progression/achievements');
 const first=page.locator('.xp-medal-card .award-sculpture').first(),canvas=first.locator('canvas');
 await expect(first).toHaveAttribute('data-renderer','webgl');await expect(first).toHaveAttribute('data-motion','active');
 assert.equal((await stats(page)).contexts,1);const initial=await pixels(canvas);await expect.poll(()=>pixels(canvas)).not.toBe(initial);
 await page.emulateMedia({reducedMotion:'reduce'});await expect(first).toHaveAttribute('data-motion','still');await expect.poll(async()=>(await stats(page)).scheduled).toBe(false);
 const still=await pixels(canvas);await page.waitForTimeout(250);assert.equal(await pixels(canvas),still);
 await page.emulateMedia({reducedMotion:'no-preference'});await expect(first).toHaveAttribute('data-motion','active');
 await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));});
 await expect(first).toHaveAttribute('data-motion','still');await expect.poll(async()=>(await stats(page)).active).toBe(0);
 await page.evaluate(()=>{delete document.hidden;document.dispatchEvent(new Event('visibilitychange'));});
 await expect(first).toHaveAttribute('data-motion','active');
 await page.locator('.xp-medal-card').last().scrollIntoViewIfNeeded();await expect(first).toHaveAttribute('data-motion','still');
 await page.evaluate(()=>{location.hash='#/progression/rewards';});await expect(page.locator('.progression-reward-tabs')).toBeVisible();
 await expect.poll(async()=>(await stats(page)).entries).toBe(0);assert.equal((await stats(page)).scheduled,false);
});

test('all ten families render visible distinct moving sculptures and tier changes preserve their identity',async t=>{
 const page=await open(t,{reducedMotion:'reduce'});await page.goto(base+'/tests/award-artwork-harness.html');
 const families=page.locator('.family');await expect(families).toHaveCount(10);const signatures=[];
 for(const family of await families.all()) {
  const art=family.locator('.study-award>.art .award-sculpture').last();await art.scrollIntoViewIfNeeded();await expect(art).toHaveAttribute('data-renderer','webgl');
  const canvas=art.locator('canvas');const filled=await canvas.evaluate(c=>{const p=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let count=0;for(let i=3;i<p.length;i+=4)count+=p[i]>10;return count/(c.width*c.height)});
  assert.ok(filled>.08&&filled<.8,'complete sculpture with transparent surrounding space');signatures.push(await pixels(canvas));
  await page.emulateMedia({reducedMotion:'no-preference'});await expect(art).toHaveAttribute('data-motion','active');const before=await pixels(canvas);await expect.poll(()=>pixels(canvas)).not.toBe(before);await page.emulateMedia({reducedMotion:'reduce'});
 }
 assert.equal(new Set(signatures).size,10);
});

test('unavailable WebGL keeps every achievement visible using its matching rendered poster',async t=>{
 const page=await open(t);await page.addInitScript(()=>{const get=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(kind,...args){return /webgl/.test(kind)?null:get.call(this,kind,...args)}});
 await page.goto(base+'/tests/progression-harness.html?all-awards#/progression/achievements');
 const art=page.locator('.xp-medal-card .award-sculpture');await expect(art).toHaveCount(10);
 for(const node of await art.all()){await node.scrollIntoViewIfNeeded();await expect(node).toHaveAttribute('data-renderer','poster');await expect.poll(()=>node.locator('img').evaluate(i=>i.complete&&i.naturalWidth===512)).toBe(true);}
});

test('3D ceremonies settle and replay without creating extra GPU contexts',async t=>{
 const page=await open(t,{viewport:{width:390,height:844}});await page.goto(base+'/tests/progression-harness.html?result&award=completed_sessions_500');
 const art=page.locator('.award-stage .award-sculpture');await expect(art).toHaveAttribute('data-motion','active');await expect(art).toHaveAttribute('data-motion','still',{timeout:11000});
 await page.getByRole('button',{name:'Replay the moment',exact:true}).click();await expect(art).toHaveAttribute('data-motion','active');assert.equal((await stats(page)).contexts,1);
 await page.keyboard.press('Escape');await expect(page.getByRole('dialog')).toHaveCount(0);await expect.poll(async()=>(await stats(page)).active).toBe(0);
});

test('all seasonal rewards use the new artwork in collection and profile previews',async t=>{
 const page=await open(t,{reducedMotion:'reduce'});await page.goto(base+'/tests/season-cosmetics-harness.html');
 const tiles=page.locator('[data-cosmetic]');await expect(tiles).toHaveCount(70);
 const urls=await tiles.locator('img').evaluateAll(images=>images.map(i=>i.getAttribute('src')).filter(url=>url.includes('/assets/')));
 assert.equal(urls.filter(url=>url.startsWith('/assets/season-rewards-v2/')).length,50);assert.equal(urls.filter(url=>url.startsWith('/assets/worlds/')).length,20);
 const decoded=await page.evaluate(async urls=>{const unique=[...new Set(urls)];return Promise.all(unique.map(async src=>{const image=new Image();image.src=src;await image.decode();return image.naturalWidth>0;}));},urls);assert.ok(decoded.every(Boolean));
 for(const theme of ['solar','atlas','tide','grove','cosmic','prism','ember','summit','oasis','nocturne']){
  await page.getByLabel('Profile theme').selectOption(theme);
  await expect(page.locator('.relic-profile .profile-frame-artwork img')).toHaveAttribute('src',`/assets/season-rewards-v2/season_${theme}_crest-640.webp`);
  await expect(page.locator('.relic-profile .progression-identity-preview__cover img')).toHaveAttribute('src',`/assets/worlds/season_${theme}_realm-1536.webp`);
 }
});

test('every generated seasonal frame leaves the actual portrait pixels unobstructed',async t=>{
 const page=await open(t,{reducedMotion:'reduce'});await page.goto(base+'/tests/frame-gallery.html');
 const tiles=page.locator('[data-frame-tile^="season_"]');await expect(tiles).toHaveCount(20);
 for(const tile of await tiles.all()){
  await tile.scrollIntoViewIfNeeded();const frame=tile.locator('.profile-frame-artwork'),face=tile.locator('.progression-portrait__aperture');
  await expect.poll(()=>frame.locator('img').evaluate(i=>i.complete&&i.naturalWidth>0&&i.currentSrc.includes('/season-rewards-v2/'))).toBe(true);
  const decorated=(await face.screenshot()).toString('base64');await frame.evaluate(e=>e.style.visibility='hidden');
  const plain=(await face.screenshot()).toString('base64');await frame.evaluate(e=>e.style.visibility='');
  const same=await page.evaluate(async({plain,decorated})=>{
   const read=async value=>{const image=new Image();image.src='data:image/png;base64,'+value;await image.decode();const canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height;const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0);return {width:image.width,height:image.height,pixels:ctx.getImageData(0,0,image.width,image.height).data};};
   const a=await read(plain),b=await read(decorated);const r=Math.min(a.width,a.height)*.47;
   for(let y=0;y<a.height;y++)for(let x=0;x<a.width;x++)if((x-a.width/2)**2+(y-a.height/2)**2<r*r){const k=(y*a.width+x)*4;for(let c=0;c<4;c++)if(a.pixels[k+c]!==b.pixels[k+c])return false;}return true;
  },{plain,decorated});assert.equal(same,true,await tile.getAttribute('data-frame-tile'));
 }
});

test('a default 300 by 150 canvas becomes square when the requested backing width is already 300', async t => {
 const page=await open(t,{deviceScaleFactor:2,reducedMotion:'reduce'});
 await page.goto(base+'/tests/progression-harness.html?empty#/progression/rewards');
 const result=await page.evaluate(async()=>{
  const {mountAward}=await import('/src/components/progression/awardRenderer.ts');
  const canvas=document.createElement('canvas');canvas.style.width='150px';canvas.style.height='150px';document.body.append(canvas);
  const initial=[canvas.width,canvas.height];let ready,fail;
  const painted=new Promise((resolve,reject)=>{ready=resolve;fail=reject;});
  const entry=mountAward(canvas,'completed_sessions',1,ready,()=>fail(new Error('Renderer failed')));
  // ResizeObserver must run while invisible, before the first render can resize the default canvas.
  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  entry.configure(true,false);await painted;
  const dimensions=[canvas.width,canvas.height];entry.dispose();canvas.remove();return {initial,dimensions};
 });
 assert.deepEqual(result.initial,[300,150]);assert.deepEqual(result.dimensions,[300,300]);
});
