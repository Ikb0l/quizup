const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.CLIENT_TEST_URL || 'http://127.0.0.1:5343';
async function setup(t, query = '') {
 const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
 t.after(() => browser.close());
 const page = await browser.newPage({ viewport: { width: 320, height: 800 }, reducedMotion: 'reduce' });
 const errors=[];page.on('pageerror',e=>errors.push(e.message));t.after(()=>assert.deepEqual(errors,[]));
 await page.goto(base + '/tests/notifications-harness.html?' + query);
 return page;
}
test('inbox stays bounded, refreshes only the current page and offers the latest updates',async t=>{
 const page=await setup(t);await expect(page.locator('.activity-item')).toHaveCount(20);
 await page.getByRole('button',{name:'Next',exact:true}).click();
 await expect(page.locator('.list-pager')).toContainText('Page 2');
 await expect(page.locator('.activity-item__title').first()).toHaveText('Update 21');
 const before=await page.evaluate(()=>notificationFixture.calls.length);
 await page.evaluate(()=>notificationFixture.burst());
 await expect(page.getByRole('button',{name:'New updates · Go to latest'})).toBeVisible();
 await expect.poll(()=>page.evaluate(()=>notificationFixture.calls.length)).toBe(before+1);
 await expect(page.locator('.activity-item')).toHaveCount(20);
 await expect(page.locator('.activity-item__title').first()).toHaveText('Update 21');
 await page.getByRole('button',{name:'Next',exact:true}).click();await expect(page.locator('.activity-item')).toHaveCount(5);
 await expect(page.getByRole('button',{name:'Next',exact:true})).toBeDisabled();
 await page.getByRole('button',{name:'Previous',exact:true}).click();await expect(page.locator('.activity-item')).toHaveCount(20);
 await page.getByRole('button',{name:'New updates · Go to latest'}).click();
 await expect(page.locator('.activity-item__title').first()).toHaveText('Newest update');
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
});
test('page failures keep the current content and retry the intended page',async t=>{
 const page=await setup(t);await expect(page.locator('.activity-item')).toHaveCount(20);
 await page.evaluate(()=>notificationFixture.failPage=true);await page.getByRole('button',{name:'Next',exact:true}).click();
 await expect(page.getByRole('alert')).toBeVisible();await expect(page.locator('.activity-item__title').first()).toHaveText('Update 1');
 await page.evaluate(()=>notificationFixture.failPage=false);await page.getByRole('button',{name:'Retry',exact:true}).click();
 await expect(page.locator('.list-pager')).toContainText('Page 2');await expect(page.locator('.activity-item__title').first()).toHaveText('Update 21');
});
test('full row taps open destinations and a match notification loads the exact saved summary',async t=>{
 const page=await setup(t);await expect(page.locator('.activity-item')).toHaveCount(20);
 await page.locator('.activity-item__copy').nth(1).click();
 await expect(page.getByTestId('destination')).toHaveText(JSON.stringify({kind:'people',tab:'requests'}));
 await page.getByRole('button',{name:'Return to inbox'}).click();
 await expect(page.locator('.activity-item').nth(1)).toHaveAttribute('data-unread','false');
 await page.locator('.activity-item__title').nth(4).click();
 await expect(page.getByRole('dialog')).toBeVisible();await expect(page.getByRole('dialog')).toContainText('900 : 500');
 const payload=await page.evaluate(()=>notificationFixture.calls.find(c=>c.rpc==='get_match_review').payload);
 assert.equal(payload.matchId,'11111111-1111-4111-8111-111111111111.nakama');
 await page.getByRole('button',{name:'Close',exact:true}).click();await expect(page.getByRole('dialog')).toHaveCount(0);
});
test('read failures retain unread state, retry correctly, and mark-all clears unread view',async t=>{
 const page=await setup(t);await expect(page.locator('.activity-item')).toHaveCount(20);
 await page.evaluate(()=>notificationFixture.failRead=true);await page.locator('.activity-item__read').first().click();
 await expect(page.getByRole('alert')).toBeVisible();await expect(page.locator('.activity-item').first()).toHaveAttribute('data-unread','true');
 await page.evaluate(()=>notificationFixture.failRead=false);await page.getByRole('button',{name:'Retry',exact:true}).click();
 await expect(page.locator('.activity-item').first()).toHaveAttribute('data-unread','false');
 await page.getByRole('button',{name:/^Unread/}).click();await expect(page.locator('.activity-item')).toHaveCount(20);
 await page.getByRole('button',{name:'Mark all as read',exact:true}).click();
 await expect(page.locator('.activity-item')).toHaveCount(0);await expect(page.locator('.activity-empty')).toBeVisible();
});
test('toast bursts stay at three and tapping the message body navigates',async t=>{
 const page=await setup(t);await expect(page.locator('.activity-item')).toHaveCount(20);
 await page.evaluate(()=>notificationFixture.toasts());
 const toast=page.getByRole('button',{name:/^View topic: Topic/});await expect(toast).toHaveCount(3);
 await toast.last().click();await expect(page.getByTestId('destination')).toHaveText(JSON.stringify({kind:'topic',id:'science9'}));
});
test('People ignores unowned history and searches belonging to another account',async t=>{
 const page=await setup(t,'friends#/people');
 await expect(page.locator('.social-search input')).toBeVisible();
 for (const ownerId of [undefined,'other']) {
  await page.evaluate(ownerId=>history.replaceState({peopleView:{ownerId,tab:'add',query:'Private lookup',direction:'sent'}},''),ownerId);
  await page.reload();
  await expect(page.locator('.social-tabs button').first()).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('.social-search input')).toHaveValue('');
  await page.waitForTimeout(350);
  assert.equal(await page.evaluate(()=>notificationFixture.calls.some(c=>c.rpc==='search_users')),false);
  await page.locator('.social-tabs button').nth(2).click();
  await expect(page.locator('.social-segment button').first()).toHaveAttribute('aria-pressed','true');
  assert.equal(await page.evaluate(()=>history.state.peopleView.ownerId),'11111111-1111-4111-8111-111111111111');
 }
});
test('people retries the failed search page and keeps Sent selected across the profile round trip',async t=>{
 const page=await setup(t,'friends#/people');
 await expect(page.locator('.people-list > button')).toHaveCount(10);
 await page.locator('.social-search input').fill('  @FRIEND_3  ');
 await expect(page.locator('.people-feature h2')).toHaveText('Friend 3');
 await page.locator('.social-tabs button').nth(1).click();
 await page.evaluate(()=>notificationFixture.failSearch=true);
 await page.locator('.social-search input').fill('Friend');
 await expect(page.getByRole('alert')).toBeVisible();
 await expect(page.getByText('No players found')).toHaveCount(0);
 await page.evaluate(()=>notificationFixture.failSearch=false);
 await page.getByRole('button',{name:'Retry',exact:true}).click();
 await expect(page.locator('.people-feature h2')).toHaveText('Friend 1');
 await page.evaluate(()=>notificationFixture.failSearch=true);
 await page.getByRole('button',{name:'Load more'}).click();
 await expect(page.getByRole('alert')).toBeVisible();
 await page.evaluate(()=>notificationFixture.failSearch=false);
 await page.getByRole('button',{name:'Retry',exact:true}).click();
 await expect(page.locator('.people-list > button')).toHaveCount(2);
 assert.deepEqual(await page.evaluate(()=>notificationFixture.calls.filter(c=>c.rpc==='search_users').map(c=>c.payload.cursor||null)),[null,null,'more','more']);
 await page.locator('.social-tabs button').nth(2).click();
 await page.getByRole('button',{name:'Sent (1)'}).click();
 await page.locator('.social-person-link').click();
 await page.getByRole('button',{name:'Return to inbox'}).click();
 await expect(page.getByRole('button',{name:'Sent (1)'})).toHaveAttribute('aria-pressed','true');
 await expect(page.locator('.social-person-link')).toContainText('Sent player');
});
test('friends, activity, requests and blocked lists are bounded and activity errors can be retried',async t=>{
 const page=await setup(t,'friends');await expect(page.locator('.people-list > button')).toHaveCount(10);
 await expect(page.locator('.social-activity > button')).toHaveCount(5);
 await expect(page.locator('.social-activity')).not.toContainText('Blocked fixture');
 const firstDate=await page.locator('.social-activity time').first().getAttribute('datetime');
 await page.getByRole('navigation',{name:'Friend activity'}).getByRole('button',{name:'Next'}).click();
 await expect(page.locator('.social-activity time').first()).not.toHaveAttribute('datetime',firstDate);
 await page.evaluate(()=>notificationFixture.failActivity=true);await page.getByRole('button',{name:'Refresh friend activity'}).click();
 await expect(page.getByRole('alert')).toBeVisible();await expect(page.locator('.social-activity > button')).toHaveCount(5);
 await page.evaluate(()=>notificationFixture.failActivity=false);await page.getByRole('button',{name:'Retry',exact:true}).click();await expect(page.getByRole('alert')).toHaveCount(0);
 await page.getByRole('button',{name:/^Requests/}).first().click();await expect(page.locator('.social-requests > article')).toHaveCount(10);
 await page.getByRole('navigation').getByRole('button',{name:'Next'}).click();await page.getByRole('navigation').getByRole('button',{name:'Next'}).click();await expect(page.locator('.social-requests > article')).toHaveCount(2);
 await page.getByRole('button',{name:'Blocked',exact:true}).click();await expect(page.locator('.social-requests > article')).toHaveCount(10);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
});
test('Uzbek mobile pagination has translated labels and no overflow',async t=>{
 const page=await setup(t,'lang=uz');await expect(page.locator('.activity-item')).toHaveCount(20);
 await expect(page.getByRole('button',{name:'Keyingi',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Keyingi',exact:true}).click();await expect(page.locator('.list-pager')).toContainText('2-sahifa');
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
});

test('ratings-style activity rows keep aligned dividers and fit phones, tablets, desktops and long names',async t=>{
 const page=await setup(t,'friends&long&lang=uz');await expect(page.locator('.social-activity > button')).toHaveCount(5);
 for(const [width,height] of [[320,568],[390,844],[768,1024],[1024,768],[1440,900],[844,390]]){
  await page.setViewportSize({width,height});
  const geometry=await page.locator('.social-list-section--activity').evaluate(section=>{
   const rect=section.getBoundingClientRect();const rows=[...section.querySelectorAll('.social-activity>button')];
   return {section:{left:rect.left,right:rect.right,width:rect.width},overflow:document.documentElement.scrollWidth>innerWidth,
    rows:rows.map(row=>{const r=row.getBoundingClientRect();const name=row.querySelector('strong').getBoundingClientRect();const time=row.querySelector('time').getBoundingClientRect();return {left:r.left,right:r.right,width:r.width,height:r.height,nameRight:name.right,timeLeft:time.left,overflow:row.scrollWidth>row.clientWidth};})};
  });
  assert.equal(geometry.overflow,false);assert.ok(geometry.section.left>=0 && geometry.section.right<=width);
  assert.ok(geometry.rows.every(row=>!row.overflow && row.height>=72 && row.width<=760 && row.left===geometry.rows[0].left && row.nameRight<=row.timeLeft+1),JSON.stringify(geometry));
 }
});

test('championship invitations and reserve promotions use contextual Uzbek and open Finals', async t => {
 const page = await setup(t, 'lang=uz'); await expect(page.locator('.activity-item')).toHaveCount(20);
 await expect(page.getByText('Jonli finalga taklif', {exact:true})).toBeVisible();
 await expect(page.getByText('Jonli finalda siz uchun joy bo‘shadi', {exact:true})).toBeVisible();
 await expect(page.getByText('Zaxira ro‘yxatidan finalga taklif qilindingiz.', {exact:false})).toBeVisible();
 await page.getByText('Jonli finalga taklif', {exact:true}).click();
 await expect(page.getByTestId('destination')).toHaveText(JSON.stringify({kind:'season',id:'11111111-1111-4111-8111-111111111111',tab:'championship'}));
});

test('season start, final result and permanent reward inbox messages use the selected language', async t => {
 for (const [lang,titles] of [['en',['The season has started','Season results published','Season reward received']],['uz',['Mavsum boshlandi','Mavsum natijalari e’lon qilindi','Mavsum mukofoti olindi']]]) {
  const page=await setup(t,'lang='+lang);await expect(page.locator('.activity-item')).toHaveCount(20);
  for (const title of titles) await expect(page.getByText(title,{exact:true})).toBeVisible();
  await page.getByText(titles[2],{exact:true}).click();
  await expect(page.getByTestId('destination')).toHaveText(JSON.stringify({kind:'season',id:'11111111-1111-4111-8111-111111111111'}));
 }
});
