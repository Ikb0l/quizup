const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.CLIENT_TEST_URL || 'http://localhost:5200';

async function setup(t, path = 'match-sequence-harness.html?app') {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.goto(base + '/tests/' + path);
  return page;
}

test('a timed match hides ready notices, then restores notifications and immediate reporting over review', async t => {
  const page = await setup(t);
  await expect(page.locator('.match-sequence-intro')).toBeVisible();
  await page.evaluate(async () => {
    const useNotificationStore = window.matchSequenceFixture.notifications;
    useNotificationStore.getState().addToast({type:'tournament_match_ready',title:'Your tournament is ready',duration:60000});
  });
  await expect(page.locator('.notification-toast')).toHaveCount(0);
  await page.evaluate(() => {
    const f = window.matchSequenceFixture;
    const original = f.nakama.rpc;
    f.nakama.rpc = (name, args) => name === 'get_report_reasons'
      ? Promise.resolve({ reasons: [{code:'unclear',labelEn:'Unclear question',labelUz:'Savol tushunarsiz'}] })
      : original(name, args);
    f.richResults('win');
    f.game.setState(state => ({
      phase:'ended', matchResult:{...state.matchResult,rematchAvailable:false},
      questionHistory:state.questionHistory.map(row=>({...row,myAnswerIndex:null,myTimeMs:25000})),
    }));
  });
  await expect(page.locator('.notification-toast')).toContainText('Your tournament is ready');
  await page.locator('.notification-toast__close').click();
  await expect(page.getByText('Challenge your opponent to a rematch.')).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Rematch',exact:true})).toHaveCount(0);
  await page.getByRole('button',{name:'Review Answers',exact:true}).click();
  await expect(page.locator('.duel-review-card')).toContainText('No answer');
  await expect(page.locator('.duel-review-card')).not.toContainText('You answered in');
  await page.getByRole('checkbox').check();
  const explanation = page.locator('.duel-explanation');
  await explanation.locator('summary').click();
  const trigger = page.getByRole('button',{name:'Report question'});
  await trigger.scrollIntoViewIfNeeded();
  const scrollBeforeReport = await page.locator('.duel-review .duel-dialog__body').evaluate(node => node.scrollTop);
  await trigger.click();
  const report = page.getByRole('dialog',{name:'Report question'});
  await expect(report).toBeVisible();
  await report.getByRole('radio',{name:'Unclear question'}).check();
  await expect(report.getByRole('button',{name:'Send report'})).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(report).toHaveCount(0);
  await expect(page.getByRole('dialog',{name:'Review Answers'})).toBeVisible();
  await expect(page.getByRole('checkbox')).toBeChecked();
  await expect(explanation).toHaveJSProperty('open', true);
  await expect(trigger).toBeFocused();
  assert.equal(await page.locator('.duel-review .duel-dialog__body').evaluate(node => node.scrollTop), scrollBeforeReport);
});

test('an assigned friend match drops the previous public-search clock and rating promise', async t => {
  const page = await setup(t, 'matchmaking-search-harness.html?elapsed=70');
  await expect(page.getByRole('timer')).toBeVisible();
  await page.evaluate(async () => {
    const useGameStore = window.matchmakingSearchFixture.game;
    useGameStore.setState({phase:'matched',matchMode:'challenge',queueRatingMode:'global'});
  });
  await expect(page.getByText('No MMR',{exact:true})).toBeVisible();
  await expect(page.getByText('Waiting for opponent...')).toBeVisible();
  await expect(page.getByRole('timer')).toHaveCount(0);
  await expect(page.getByRole('button',{name:/bot/i})).toHaveCount(0);
});

test('retry on the unconfirmed cancellation screen retries cancellation only',async t=>{
  const page = await setup(t,'matchmaking-search-harness.html?screen=error');
  await expect(page.getByRole('alert')).toBeVisible();
  await page.evaluate(async()=>{
    const useGameStore=window.matchmakingSearchFixture.game;
    useGameStore.setState({cancellationPending:true,error:'Failed to fetch'});
  });
  await expect(page.getByRole('alert')).toContainText('confirm that the search ended');
  await expect(page.getByRole('button',{name:/practice/i})).toHaveCount(0);
  await page.getByRole('button',{name:'Retry',exact:true}).click();
  assert.deepEqual(await page.evaluate(()=>window.matchmakingSearchFixture.calls),['cancel']);
});

test('a live invite waits until a saved attempt releases its answer controls', async t => {
  const page = await setup(t, 'saved-challenge-harness.html?state=question&liveInvite');
  const answer = page.getByRole('button', {name:/I have visited Samarkand twice/});
  await expect(answer).toBeVisible();
  await page.evaluate(async()=>{
    const useFriendsStore=window.savedChallengeFixture.friends;
    useFriendsStore.setState({pendingChallenge:{challengeId:'live',fromDisplayName:'Guest',category:'grammar',expiresAt:Date.now()+60000}});
  });
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await answer.click();
  await expect(page.locator('.duel-answer--correct')).toBeVisible();
  await page.getByRole('button',{name:'Leave',exact:true}).click();
  await page.getByRole('button',{name:'Leave attempt',exact:true}).click();
  await expect(page.getByRole('dialog',{name:'Incoming challenge'})).toBeVisible();
});

test('the live mode countdown renders seconds and unlocks without a stale error', async t => {
  const page = await setup(t,'saved-challenge-harness.html?screen=people&online');
  await page.getByRole('button',{name:'Play',exact:true}).first().click();
  await expect(page.getByRole('button',{name:/Play live/})).toBeVisible();
  await page.evaluate(async()=>{
    const useFriendsStore=window.savedChallengeFixture.friends;
    useFriendsStore.setState({cooldownTargetId:useFriendsStore.getState().friends[0].id,cooldownRemainingSeconds:13});
  });
  const live = page.getByRole('button',{name:/Play live/});
  await expect(live).toContainText('Wait 13s');
  await expect(live).toBeDisabled();
  await page.evaluate(async()=>{
    const useFriendsStore=window.savedChallengeFixture.friends;
    useFriendsStore.setState({cooldownRemainingSeconds:null,cooldownTargetId:null});
  });
  await expect(live).toBeEnabled();
  await expect(live).not.toContainText('Wait');
});

test('the picker asks for confirmation on the played topic after an unrated friend game', async t => {
  const page = await setup(t);
  await expect(page.locator('.match-sequence-intro')).toBeVisible();
  await page.evaluate(async()=>{
    const f=window.matchSequenceFixture;
    f.game.setState({queueParentCategory:'canceled-topic',queueRatingMode:'learning'});
    f.nakama.cancelMatchmaking=async()=>({});
    f.nakama.leaveMatch=async()=>{};
    f.game.getState().handleMatchEnd({matchId:'sequence-fixture',mode:'challenge',category:'english',
      reason:'surrender',winnerId:f.auth.getState().user.userId,finalScores:{},mmrChanges:{},playerStats:{}});
  });
  await page.getByRole('button',{name:'Another opponent'}).click();
  await expect(page.getByRole('dialog')).toContainText('English vocabulary');
  await expect(page.getByRole('button',{name:/^Play ranked/})).toBeVisible();
  assert.equal(await page.evaluate(()=>window.matchSequenceFixture.game.getState().phase),'idle');
});

test('a bot result never advertises an expired player rematch', async t => {
  const page = await setup(t);
  await expect(page.locator('.match-sequence-intro')).toBeVisible();
  await page.evaluate(() => {
    const f = window.matchSequenceFixture;
    f.richResults('win');
    f.game.setState(state => ({ phase: 'ended', matchResult: { ...state.matchResult, mode: 'bot', rematchAvailable: false } }));
  });
  await expect(page.getByRole('button', { name: 'Another opponent' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Rematch', exact: true })).toHaveCount(0);
  await expect(page.getByText(/rematch is no longer available/i)).toHaveCount(0);
});
