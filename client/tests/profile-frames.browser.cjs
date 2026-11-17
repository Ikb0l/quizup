const test = require('node:test');
const assert = require('node:assert/strict');
const {chromium,expect} = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const {frameArtworkSource}=require('./load-ts.cjs').loadTs(require.resolve('../src/components/progression/frameArtworkAssets.ts'));
const base = process.env.CLIENT_TEST_URL || 'http://localhost:5200';
async function open(t,width=1440) {
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width,height:1000},reducedMotion:'no-preference'});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));t.after(()=>assert.deepEqual(errors,[]));
 await page.goto(base+'/tests/frame-gallery.html');await expect(page.locator('[data-frame-tile]')).toHaveCount(36);return page;
}
test('all 36 frames decode, preserve the face opening, fit their canvas and use identical portrait proportions',async t=>{
 const page=await open(t);const {FRAME_DESIGNS}=await import('../../scripts/profile-frame-art.mjs');
 const failures=await page.evaluate(async frames=>{
  const errors=[];
  for(const frame of frames){
   const image=new Image();image.src=frame.asset;await image.decode();
   if(image.naturalWidth!==320||image.naturalHeight!==320)errors.push(frame.id+': dimensions');
   const canvas=document.createElement('canvas');canvas.width=canvas.height=320;const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0);const pixels=ctx.getImageData(0,0,320,320).data;
   let painted=0;
   for(let y=0;y<320;y++)for(let x=0;x<320;x++){
    const alpha=pixels[(y*320+x)*4+3];
    if(alpha&&(x-160)**2+(y-160)**2<82**2){errors.push(frame.id+': face obscured');y=320;break;}
    if(alpha>16){painted++;if(x<4||x>315||y<4||y>315){errors.push(frame.id+': clipped ornament');y=320;break;}}
   }
   if(painted<6000)errors.push(frame.id+': missing decoration');
  }
  return errors;
 },FRAME_DESIGNS.map(frame=>({...frame,asset:frameArtworkSource(frame.asset)})));assert.deepEqual(failures,[]);
 for(const width of [320,390,768,1440]){
  await page.setViewportSize({width,height:1000});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'overflow at '+width);
  const frames=await page.locator('[data-frame-tile]').evaluateAll(tiles=>tiles.map(tile=>{
   const art=tile.querySelector('.profile-frame-artwork').getBoundingClientRect(),face=tile.querySelector('.social-portrait').getBoundingClientRect(),box=tile.getBoundingClientRect();
   return {ratio:art.width/face.width,aligned:Math.abs(art.x+art.width/2-face.x-face.width/2)<.5,fits:art.left>=box.left-.5&&art.right<=box.right+.5};
  }));assert.ok(frames.every(f=>Math.abs(f.ratio-320/170)<.02&&f.aligned&&f.fits),JSON.stringify({width,frames}));
 }
});
test('frame motion responds to focus, pointer, app preference, OS preference, offscreen and hidden tabs',async t=>{
 const page=await open(t,390),tile=page.locator('[data-frame-tile="silver_quill"]'),art=tile.locator('.profile-frame-artwork');
 await tile.scrollIntoViewIfNeeded();await expect(art).toHaveAttribute('data-motion','still');
 await tile.focus();await expect(art).toHaveAttribute('data-motion','active');await expect(art.locator('img')).toHaveAttribute('src',/#motion$/);
 const first=await tile.screenshot();await page.waitForTimeout(750);assert.equal(first.equals(await tile.screenshot()),false,'frame SVG visibly animates');
 await tile.evaluate(e=>e.blur());await page.mouse.move(0,0);await expect(art).toHaveAttribute('data-motion','still');
 await tile.hover();await expect(art).toHaveAttribute('data-motion','active');
 await page.emulateMedia({reducedMotion:'reduce'});await expect(art).toHaveAttribute('data-motion','still');
 await page.emulateMedia({reducedMotion:'no-preference'});await expect(art).toHaveAttribute('data-motion','active');
 await page.getByRole('button',{name:'Motion on',exact:true}).click();await tile.focus();await expect(art).toHaveAttribute('data-motion','still');
 await page.getByRole('button',{name:'Motion off',exact:true}).click();await tile.focus();await expect(art).toHaveAttribute('data-motion','active');
 await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));});await expect(art).toHaveAttribute('data-motion','still');
 await page.evaluate(()=>{delete document.hidden;document.dispatchEvent(new Event('visibilitychange'));});await expect(art).toHaveAttribute('data-motion','active');
 await page.locator('.frame-gallery__heading').scrollIntoViewIfNeeded();await expect(art).toHaveAttribute('data-motion','still');
});
test('gallery selection and background controls work, and missing art keeps the portrait visible',async t=>{
 const page=await open(t,390);
 await page.locator('[data-frame-tile="season_nocturne_crest"]').click();await expect(page.locator('.frame-gallery__intro h2')).toHaveText('Dreamkeeper');
 await page.getByRole('button',{name:'Dark background',exact:true}).click();await expect(page.locator('.frame-gallery')).toHaveClass(/is-dark/);
 await page.getByRole('button',{name:/^Seasons\s*20$/,exact:true}).click();await expect(page.locator('[data-frame-tile]')).toHaveCount(20);
 await page.route('**/assets/frames-v2/silver_quill-*.svg*',route=>route.abort());await page.route('**/art/avatars/owl.svg',route=>route.abort());await page.reload();
 const tile=page.locator('[data-frame-tile="silver_quill"]');await tile.scrollIntoViewIfNeeded();await expect(tile.locator('.profile-frame-artwork > svg')).toBeVisible();await expect(tile.locator('.social-portrait')).toBeVisible();
 const center = await tile.locator('.social-portrait').evaluate(face => { const a=face.getBoundingClientRect(),b=face.querySelector('.social-portrait__fallback').getBoundingClientRect();return {x:Math.abs(a.x+a.width/2-b.x-b.width/2),y:Math.abs(a.y+a.height/2-b.y-b.height/2)}; });assert.ok(center.x<1&&center.y<1,JSON.stringify(center));
});
