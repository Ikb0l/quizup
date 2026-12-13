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
    const {useTournamentStore}=window.tournamentMotionFixture;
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
   const {useTournamentStore}=window.tournamentMotionFixture;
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

test('Discover and My tournaments follow an invitation through acceptance and check-in', async t => {
  const page = await fixture(t);
  await page.evaluate(() => {
    window.tournamentMotionFixture.invitation('invited');
    window.tournamentMotionFixture.openList();
  });
  const row = page.locator('.tournament-row');
  await expect(row).toHaveCount(1);
  await expect(row.locator('.tournament-row__hint')).toContainText('You’re invited.');
  const mine = page.getByRole('tab', { name: /My tournaments/ });
  await mine.click();
  await row.getByRole('button', { name: 'View invitation' }).click();
  await page.getByRole('button', { name: 'Accept', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Check in', exact: true })).toBeVisible();
  await page.evaluate(() => window.tournamentMotionFixture.openList());
  await mine.click();
  await expect(row.locator('.tournament-row__hint')).toContainText('Invitation accepted.');
  await row.getByRole('button', { name: 'Check in', exact: true }).click({ timeout: 5000 });
  await expect(row.getByRole('button', { name: 'Withdraw', exact: true })).toBeVisible();
  await expect(row.getByRole('button', { name: 'Check in', exact: true })).toHaveCount(0);
});

test('a registered player can check in before the bracket starts without unlocking in-game controls', async t => {
  const page = await fixture(t);
  await page.evaluate(async () => {
    const { default: nakama } = await import('/src/shared/lib/nakama.ts');
    const { useTournamentStore } = window.tournamentMotionFixture;
    const detail = structuredClone(useTournamentStore.getState().currentTournament);
    Object.assign(detail.tournament, { operationsEnabled: true, status: 'registration', participantStatus: 'registered',
      tournamentStart: '2026-12-20T10:00:00Z', registrationEnd: '2026-12-20T09:30:00Z' });
    detail.matches = [];
    detail.participants[0].status = 'registered';
    const operations = {
      enabled: true, serverNow: '2026-12-20T09:45:00Z', checkins: [], cases: [], availability: [], matches: [], publications: [],
      policy: { timezone: 'Asia/Tashkent', checkinMinutes: 30 },
      windows: [{ id: 'one', bracketType: 'winners', roundNumber: 1, opensAt: '2026-12-20T10:00:00Z',
        checkinAt: '2026-12-20T09:30:00Z', closesAt: '2026-12-20T12:00:00Z' }],
    };
    const rpc = nakama.rpc;
    nakama.rpc = async (id, payload) => {
      if (id === 'get_tournament_details') return structuredClone(detail);
      if (id === 'get_tournament_operations') return structuredClone(operations);
      if (id === 'tournament_operations_action' && payload.action === 'checkin') {
        operations.checkins.push(payload.data.date); return { success: true };
      }
      return rpc(id, payload);
    };
    useTournamentStore.setState({ currentTournament: detail });
  });
  await page.locator('.t-ops').getByRole('button', { name: 'Check in', exact: true }).click({ timeout: 5000 });
  await expect(page.locator('.t-ops-confirmed')).toHaveText('✓ Checked in');
  await expect(page.locator('.t-ops-match,.t-ops-form')).toHaveCount(0);
});
