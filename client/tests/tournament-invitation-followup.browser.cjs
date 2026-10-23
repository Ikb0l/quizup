const test=require('node:test');
const assert=require('node:assert/strict');
const {chromium,expect}=require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base=process.env.CLIENT_TEST_URL || 'http://127.0.0.1:5343';
async function fixture(t,lang='en') {
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:390,height:844},reducedMotion:'reduce'});
 const errors=[];page.on('pageerror',error=>errors.push(error.message));t.after(()=>assert.deepEqual(errors,[]));
 await page.goto(base+'/tests/tournament-motion-harness.html?lang='+lang);
 await expect(page.locator('#tournament-detail-screen')).toBeVisible({timeout:20000});
 return page;
}
test('invitation responses use concise localized labels and still lead to a separate check-in action',async t=>{
 for(const lang of ['en','uz']) {
  const page=await fixture(t,lang);
  await page.evaluate(()=>window.tournamentMotionFixture.invitation());
  const panel=page.getByRole('region',{name:lang==='en'?'Your invitation':'Sizning taklifingiz'});
  await expect(panel.getByRole('button',{name:lang==='en'?'Decline':'Rad etish',exact:true})).toBeVisible();
  await panel.getByRole('button',{name:lang==='en'?'Accept':'Qabul qilish',exact:true}).click();
  await expect(panel.getByRole('button',{name:lang==='en'?'Check in':'Qatnashishni tasdiqlash',exact:true})).toBeVisible();
  const writes=await page.evaluate(()=>window.tournamentMotionFixture.calls.filter(c=>c.id==='respond_tournament_invitation'));
  assert.deepEqual(writes.map(c=>c.payload.action),['accept']);
 }
});
test('live and ended selected/mixed panels hide pending actions and keep closed copy localized',async t=>{
 for(const lang of ['en','uz']) {
  const page=await fixture(t,lang);
  for(const mode of ['selected','mixed'])for(const status of ['in_progress','paused','completed','cancelled']) {
   await page.evaluate(async({mode,status})=>{
    window.tournamentMotionFixture.invitation('invited',mode);
    const {useTournamentStore}=await import('/src/stores/tournamentStore.ts');
    useTournamentStore.setState(state=>({currentTournament:{...state.currentTournament,tournament:{...state.currentTournament.tournament,status}}}));
   },{mode,status});
   const panel=page.locator('.tournament-invitation');
   await expect(panel.locator('.tournament-invitation-heading p')).toHaveText(lang==='en'?'Entry is closed. You can still follow the tournament.':'Qatnashish yopilgan. Turnirni kuzatishingiz mumkin.');
   await expect(panel.locator('.tournament-invitation-actions button')).toHaveCount(0);
   await expect(panel.locator(':scope > .tournament-invitation-deadlines')).toHaveCount(0);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  }
  assert.equal(await page.evaluate(()=>window.tournamentMotionFixture.calls.filter(c=>c.id==='respond_tournament_invitation').length),0);
 }
});
test('mixed public entry remains withdrawable after declined, revoked and expired invitations',async t=>{
 const page=await fixture(t);
 for(const status of ['declined','revoked','expired']) {
  await page.evaluate(async status=>{
   window.tournamentMotionFixture.invitation(status,'mixed');
   const {useTournamentStore}=await import('/src/stores/tournamentStore.ts');
   useTournamentStore.setState(state=>({currentTournament:{...state.currentTournament,isRegistered:true,userParticipant:{id:'p1',status:'registered'},tournament:{...state.currentTournament.tournament,isRegistered:true}}}));
  },status);
  await page.getByRole('button',{name:'Withdraw',exact:true}).click();
  const dialog=page.getByRole('dialog');await expect(dialog).toBeVisible();
  await dialog.getByRole('button',{name:'Yes, withdraw',exact:true}).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Join tournament',exact:true})).toBeVisible();
 }
 assert.equal(await page.evaluate(()=>window.tournamentMotionFixture.calls.filter(c=>c.id==='withdraw_from_tournament').length),3);
});
