const test=require('node:test'),assert=require('node:assert/strict');
const {chromium,expect}=require(process.env.PLAYWRIGHT_MODULE||'playwright/test');
const base=process.env.CLIENT_TEST_URL||'http://127.0.0.1:5343';
async function setup(t,params='') {const browser=await chromium.launch({headless:true});t.after(()=>browser.close());const page=await browser.newPage({viewport:{width:390,height:844},reducedMotion:'reduce'});const errors=[];page.on('pageerror',error=>errors.push(error.message));t.after(()=>assert.deepEqual(errors,[]));if(params.includes('clock'))await page.clock.install();await page.goto(base+'/tests/announcements-harness.html?'+params);await expect(page.locator('.announcement-home')).toBeVisible();return page;}
test('Home shows one compact notice; detail formats safe text and Activity reopens it after dismiss',async t=>{
 const page=await setup(t);await page.locator('.announcement-home__notice').click();await expect(page.getByRole('dialog')).toBeVisible();await expect(page.locator('.announcement-copy strong')).toHaveText('Today’s tip');assert.equal(await page.evaluate(()=>window.injected),undefined);
 await page.getByRole('button',{name:'Close',exact:true}).click();await page.getByRole('button',{name:'All announcements'}).click();await page.locator('.announcement-list__row').click();await expect(page.locator('.announcement-detail__title')).toHaveText('A small step, every day');await page.getByRole('button',{name:'Back',exact:true}).click();await expect(page.locator('.announcement-list__row')).toBeVisible();
});
test('optional popup is claimed once and yields immediately to matchmaking',async t=>{
 const page=await setup(t,'popup');await expect(page.getByRole('dialog')).toBeVisible({timeout:5000});await page.evaluate(()=>window.announcementFixture.game('searching'));await expect(page.getByRole('dialog')).toHaveCount(0);await page.evaluate(()=>window.announcementFixture.game('idle'));await page.waitForTimeout(2100);assert.equal((await page.evaluate(()=>window.announcementFixture.calls.filter(call=>call.payload.operation==='popup'))).length,1);
});
test('ready checks and existing dialogs prevent automatic announcements',async t=>{
 const page=await setup(t,'popup');await page.evaluate(()=>{window.announcementFixture.ready();const modal=document.createElement('div');modal.setAttribute('role','dialog');modal.setAttribute('aria-modal','true');document.body.appendChild(modal);});await page.waitForTimeout(2100);assert.equal((await page.evaluate(()=>window.announcementFixture.calls.filter(call=>call.payload.operation==='popup'))).length,0);
});
test('deferred CTA completion cannot navigate after account switching',async t=>{
 const page=await setup(t);await page.locator('.announcement-home__notice').click();await expect(page.locator('.announcement-actions button')).toBeVisible();await page.evaluate(()=>window.announcementFixture.delayClick=600);await page.getByRole('button',{name:'Explore topics'}).click();await page.evaluate(()=>window.announcementFixture.switchAccount());await expect(page.locator('.announcement-home')).toHaveCount(0);await page.waitForTimeout(750);assert.deepEqual(await page.evaluate(()=>window.announcementFixture.clicked),[]);
});
test('an edited announcement button requires reviewing its new destination before navigating', async t => {
 const page = await setup(t, 'clock');
 await page.locator('.announcement-home__notice').click();
 await expect(page.getByRole('button', { name: 'Explore topics' })).toBeVisible();
 await page.evaluate(() => {
   window.announcementFixture.item.document.actions[0] = { kind: 'screen', target: 'tournaments', label: { en: 'Explore tournaments', uz: 'Turnirlarni ko‘rish' } };
 });
 await page.getByRole('button', { name: 'Explore topics' }).click();
 await expect(page.getByRole('alert')).toContainText('This announcement changed');
 await expect(page.getByRole('button', { name: 'Explore tournaments' })).toBeVisible();
 assert.deepEqual(await page.evaluate(() => window.announcementFixture.clicked), []);
 await page.getByRole('button', { name: 'Explore tournaments' }).click();
 assert.equal(await page.evaluate(() => window.announcementFixture.clicked[0]?.target), 'tournaments');
});
test('a missing action response cannot fall back to an outdated destination', async t => {
 const page = await setup(t, 'clock');
 await page.locator('.announcement-home__notice').click();
 await expect(page.getByRole('button', { name: 'Explore topics' })).toBeVisible();
 await page.evaluate(() => { window.announcementFixture.item.document.actions = []; });
 await page.getByRole('button', { name: 'Explore topics' }).click();
 await expect(page.getByRole('alert')).toContainText('This destination is no longer available');
 assert.deepEqual(await page.evaluate(() => window.announcementFixture.clicked), []);
});
test('clearing the last Home notice forgets its open popup even when detail refresh is offline', async t => {
 const page = await setup(t, 'clock');
 await page.locator('.announcement-home__notice').click();
 await expect(page.locator('.announcement-detail__title')).toBeVisible();
 await page.evaluate(() => {
   const fixture = window.announcementFixture;
   fixture.failDetail = true;
   fixture.withdrawn.push(fixture.item.id);
   window.dispatchEvent(new Event('focus'));
 });
 await page.clock.fastForward(1100);
 await expect(page.locator('.announcement-home')).toHaveCount(0);
 await expect(page.getByRole('dialog')).toHaveCount(0);
 await page.evaluate(() => {
   const fixture = window.announcementFixture;
   fixture.failDetail = false;
   fixture.withdrawn = [];
   fixture.item.document.title.en = 'Published again';
   window.dispatchEvent(new Event('focus'));
 });
 await page.clock.fastForward(1100);
 await expect(page.locator('.announcement-home__notice strong')).toHaveText('Published again');
 await expect(page.getByRole('dialog')).toHaveCount(0);
});
test('foreground refresh removes expired notices and exposes updated text without reload',async t=>{
 const page=await setup(t);await page.evaluate(()=>{window.announcementFixture.item.document.title.en='Fresh update';window.dispatchEvent(new Event('focus'));});await expect(page.locator('.announcement-home__notice strong')).toHaveText('Fresh update');await page.evaluate(()=>{window.announcementFixture.item.document.endsAt=new Date(Date.now()-1000).toISOString();window.dispatchEvent(new Event('online'));});await expect(page.locator('.announcement-home')).toHaveCount(0);
});
test('Uzbek announcement detail fits 320px and supports keyboard close',async t=>{
 const page=await setup(t,'lang=uz');await page.setViewportSize({width:320,height:760});await page.locator('.announcement-home__notice').click();await expect(page.locator('.announcement-detail__title')).toHaveText('Har kuni kichik qadam');assert.doesNotMatch(await page.locator('.announcement-meta time').innerText(), /M\d{1,2}/);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await page.keyboard.press('Escape');await expect(page.getByRole('dialog')).toHaveCount(0);await expect(page.locator('.announcement-home__notice')).toBeFocused();
});
test('thumbnail/detail media requests deduplicate, cache is bounded and late images reject an account switch',async t=>{
 const page=await setup(t,'images');await expect(page.locator('.announcement-home__image img')).toBeVisible();await page.locator('.announcement-home__notice').click();await expect(page.locator('.announcement-detail__gallery img')).toBeVisible();assert.equal(await page.evaluate(()=>window.announcementFixture.calls.filter(c=>c.name==='announcement_media').length),1);
 await page.evaluate(async()=>{for(let i=0;i<25;i++)await window.announcementFixture.readImage('fixture-'+i);await window.announcementFixture.readImage('fixture-0');});assert.equal(await page.evaluate(()=>window.announcementFixture.calls.filter(c=>c.name==='announcement_media'&&c.payload.id==='fixture-0').length),2);
 const result=await page.evaluate(async()=>{window.announcementFixture.imageDelay=300;const pending=window.announcementFixture.readImage('pending-private').then(()=> 'exposed',()=> 'rejected');window.announcementFixture.switchAccount();return pending;});assert.equal(result,'rejected');await expect(page.locator('.announcement-detail__gallery img')).toHaveCount(0);
});
test('a long visible Home session refreshes schedules without a focus event',async t=>{
 const page=await setup(t,'clock');await page.evaluate(()=>{window.announcementFixture.item.document.endsAt=new Date(Date.now()+1000).toISOString();});await page.clock.fastForward(31000);await expect(page.locator('.announcement-home')).toHaveCount(0);
});
test('withdrawal closes an open Home announcement even when another Home notice remains',async t=>{
 const page=await setup(t,'clock');await page.evaluate(()=>{const other=structuredClone(window.announcementFixture.item);other.id='55555555-5555-4555-8555-555555555555';other.document.title.en='Another announcement';window.announcementFixture.items.push(other);});await page.locator('.announcement-home__notice').click();await expect(page.getByRole('dialog')).toBeVisible();await expect(page.locator('.announcement-detail__title')).toBeVisible();
 await page.evaluate(()=>{window.announcementFixture.withdrawn.push(window.announcementFixture.item.id);for(let i=0;i<5;i++){window.dispatchEvent(new Event('focus'));window.dispatchEvent(new Event('online'));}});await page.clock.fastForward(1100);await expect(page.getByRole('dialog')).toHaveCount(0);await expect(page.locator('.announcement-home__notice strong')).toHaveText('Another announcement');
});
test('open Activity detail and list retain offline content but remove definitively withdrawn announcements',async t=>{
 const page=await setup(t,'clock');await page.evaluate(()=>{const other=structuredClone(window.announcementFixture.item);other.id='55555555-5555-4555-8555-555555555555';other.document.title.en='Another announcement';window.announcementFixture.items.push(other);});await page.getByRole('button',{name:'All announcements'}).click();await expect(page.locator('.announcement-list__row')).toHaveCount(2);await page.locator('.announcement-list__row').first().click();await expect(page.locator('.announcement-detail__title')).toHaveText('A small step, every day');
 await page.evaluate(()=>{window.announcementFixture.withdrawn.push(window.announcementFixture.item.id);window.announcementFixture.failDetail=true;window.dispatchEvent(new Event('online'));});await page.clock.fastForward(1100);await expect(page.locator('.announcement-detail__title')).toBeVisible();await expect(page.getByRole('status')).toContainText('try again');
 await page.evaluate(()=>{window.announcementFixture.failDetail=false;window.dispatchEvent(new Event('focus'));});await page.clock.fastForward(1100);await expect(page.locator('.announcement-detail__title')).toHaveCount(0);await expect(page.getByRole('alert')).toContainText('no longer available');
 await page.getByRole('button',{name:'Back',exact:true}).click();await expect(page.locator('.announcement-list__row')).toHaveCount(1);await page.evaluate(()=>{window.announcementFixture.failActivity=true;window.announcementFixture.withdrawn.push('55555555-5555-4555-8555-555555555555');window.dispatchEvent(new Event('online'));});await page.clock.fastForward(1100);await expect(page.locator('.announcement-list__row')).toHaveCount(1);
 await page.evaluate(()=>{window.announcementFixture.failActivity=false;window.dispatchEvent(new Event('online'));});await page.clock.fastForward(1100);await expect(page.locator('.announcement-list__row')).toHaveCount(0);await expect(page.getByText('You’re all caught up')).toBeVisible();
});
test('known expiry removes an open Activity CTA immediately and closes an expired Home popup',async t=>{
 const page=await setup(t,'clock');await page.evaluate(()=>{window.announcementFixture.item.document.endsAt=new Date(Date.now()+3000).toISOString();});await page.getByRole('button',{name:'All announcements'}).click();await page.locator('.announcement-list__row').click();await expect(page.getByRole('button',{name:'Explore topics'})).toBeVisible();await page.clock.fastForward(3100);await expect(page.getByRole('button',{name:'Explore topics'})).toHaveCount(0);await expect(page.getByText('This announcement has ended.')).toBeVisible();await expect(page.locator('.announcement-detail__title')).toBeVisible();
 await page.getByRole('button',{name:'Back',exact:true}).click();await page.getByRole('button',{name:'Back',exact:true}).click();await page.evaluate(()=>{window.announcementFixture.item.document.endsAt=new Date(Date.now()+3000).toISOString();window.dispatchEvent(new Event('focus'));});await page.clock.fastForward(1100);await expect(page.locator('.announcement-home__notice')).toBeVisible();await page.locator('.announcement-home__notice').click();await expect(page.locator('.announcement-detail__title')).toBeVisible();await page.clock.fastForward(3100);await expect(page.getByRole('dialog')).toHaveCount(0);
});
test('Activity refresh stops while hidden and coalesces foreground event bursts',async t=>{
 const page=await setup(t,'clock');await page.getByRole('button',{name:'All announcements'}).click();await expect(page.locator('.announcement-list__row')).toHaveCount(1);const before=await page.evaluate(()=>window.announcementFixture.calls.filter(c=>c.payload.view==='activity').length);
 await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});document.dispatchEvent(new Event('visibilitychange'));});await page.clock.fastForward(95000);assert.equal(await page.evaluate(()=>window.announcementFixture.calls.filter(c=>c.payload.view==='activity').length),before);
 await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,get:()=>false});for(let i=0;i<5;i++){document.dispatchEvent(new Event('visibilitychange'));window.dispatchEvent(new Event('online'));window.dispatchEvent(new Event('focus'));}});await page.clock.fastForward(1100);assert.equal(await page.evaluate(()=>window.announcementFixture.calls.filter(c=>c.payload.view==='activity').length),before+1);
});
test('a definitive unavailable action response clears the open detail before the next poll',async t=>{
 const page=await setup(t,'clock');await page.getByRole('button',{name:'All announcements'}).click();await page.locator('.announcement-list__row').click();await expect(page.getByRole('button',{name:'Explore topics'})).toBeVisible();await page.evaluate(()=>window.announcementFixture.withdrawn.push(window.announcementFixture.item.id));await page.getByRole('button',{name:'Explore topics'}).click();await expect(page.locator('.announcement-detail__title')).toHaveCount(0);await expect(page.getByRole('alert')).toContainText('no longer available');
});
test('large archives use one request per next page and bounded refreshes while preserving the loaded cursor',async t=>{
 const page=await setup(t,'clock');await page.evaluate(()=>{const f=window.announcementFixture;for(let i=1;i<330;i++){const item=structuredClone(f.item);item.id=`00000000-0000-4000-8000-${String(i).padStart(12,'0')}`;item.publishedAt=new Date(Date.now()-i*1000).toISOString();item.document.title.en=`Archive ${i}`;f.items.push(item);}});await page.getByRole('button',{name:'All announcements'}).click();await expect(page.locator('.announcement-list__row')).toHaveCount(30);
 for(let i=2;i<=10;i++){await page.getByRole('button',{name:'Load more',exact:true}).click();await expect(page.locator('.announcement-list__row')).toHaveCount(i*30);}
 assert.equal(await page.evaluate(()=>window.announcementFixture.calls.filter(c=>c.payload.view==='activity').length),10,'ten pages require ten reads, not55');
 const before=await page.evaluate(()=>window.announcementFixture.calls.length);await page.evaluate(()=>{const f=window.announcementFixture;const added=structuredClone(f.item);added.id='99999999-9999-4999-8999-999999999999';added.publishedAt=new Date(Date.now()+1000).toISOString();added.document.title.en='Newest announcement';f.items.unshift(added);window.dispatchEvent(new Event('focus'));});await page.clock.fastForward(1100);await expect(page.locator('.announcement-list__row')).toHaveCount(301);assert.ok(await page.evaluate(()=>window.announcementFixture.calls.length)-before<=2);
 await page.getByRole('button',{name:'Load more',exact:true}).click();await expect(page.locator('.announcement-list__row')).toHaveCount(331);const calls=await page.evaluate(()=>window.announcementFixture.calls.filter(c=>c.payload.view==='activity'));assert.equal(calls.at(-1).payload.cursor,'00000000-0000-4000-8000-000000000299','head refresh retains the last loaded cursor');
 await page.clock.fastForward(31000);const target=page.locator('[data-announcement-id="00000000-0000-4000-8000-000000000100"]');await page.evaluate(()=>window.announcementFixture.withdrawn.push('00000000-0000-4000-8000-000000000100'));await target.scrollIntoViewIfNeeded();await page.locator('main').dispatchEvent('scroll');await page.clock.fastForward(3300);await expect(target).toHaveCount(0);
});
