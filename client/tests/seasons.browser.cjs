const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const path = require('node:path');
const fs = require('node:fs');
const base = process.env.CLIENT_TEST_URL || 'http://localhost:5299';
async function fixture(t, query = '', hash = '#/season', width = 390) {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) }); t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width, height: 844 }, reducedMotion: 'reduce' });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(base + '/tests/seasons-harness.html' + query + hash); await page.waitForFunction(() => window.seasonFixture); await page.evaluate(() => document.fonts.ready);
  t.after(() => assert.deepEqual(errors, [], 'No uncaught browser errors')); return page;
}
async function screenshot(page, name) {
  if (!process.env.SEASON_SCREENSHOT_DIR) return;
  await page.evaluate(async () => Promise.all([...document.querySelectorAll('img')].filter(img => { const rect = img.getBoundingClientRect(); return rect.bottom > 0 && rect.top < innerHeight && img.loading !== 'lazy'; }).map(img => img.decode().catch(() => {}))));
  fs.mkdirSync(process.env.SEASON_SCREENSHOT_DIR, { recursive: true }); await page.screenshot({ path: path.join(process.env.SEASON_SCREENSHOT_DIR, name + '.png'), fullPage: true });
}
const overflow = page => page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1 || [...document.querySelectorAll('.season-content,.season-personal,.season-reward,.season-standing')].some(element => element.scrollWidth > element.clientWidth + 2));
test('finished seasons without participation show a clear result instead of stale pause warnings or unfinished goals', async t => {
  const page = await fixture(t, '?state=archived&paused&new&no-event');
  for (const [language,title,action] of [['en','You didn’t play this season','View final standings'],['uz','Bu mavsumda o‘ynamagansiz','Yakuniy reytingni ko‘rish']]) {
    for (const state of ['archived','finalized']) {
      await page.goto(base + '/tests/seasons-harness.html?state='+state+'&paused&new&no-event&lang='+language+'#/season');
      await expect(page.getByRole('heading',{name:title,exact:true})).toBeVisible();
      await expect(page.locator('.season-notice,.season-status-message,.season-qualification,.season-personal__rating,.season-personal__place,.season-milestones')).toHaveCount(0);
      assert.doesNotMatch(await page.locator('#season-screen').innerText(),/season\.[A-Za-z]|admissions are paused|Build your standing|Next rewards|more game|Start with an eligible|Explore the final standings and rewards/);
      for (const width of [320,390,768,1280]) { await page.setViewportSize({width,height:844}); assert.equal(await overflow(page),false); }
      await page.setViewportSize({width:390,height:844});await screenshot(page,state+'-no-participation-'+language);
      await page.getByRole('button',{name:action,exact:true}).click();await expect(page.locator('#season-tab-standings')).toHaveAttribute('aria-selected','true');
    }
  }
});
test('settling rewards remain provisional and never report a final empty outcome', async t => {
  const page = await fixture(t, '?state=settling&no-event');
  await expect(page.locator('.season-milestones .season-reward')).toHaveCount(2);
  await expect(page.getByText('No rewards were earned this season.', {exact:true})).toHaveCount(0);
  for (const [language, message] of [['en','Rewards will be confirmed after results are checked.'],['uz','Mukofotlar natijalar tekshirilgandan keyin tasdiqlanadi.']]) {
    await page.goto(base+'/tests/seasons-harness.html?state=settling&no-rewards&no-event&lang='+language+'#/season');
    await page.evaluate(() => { window.seasonFixture.rewards.length = 0; window.dispatchEvent(new Event('season:changed')); });
    await expect(page.getByText(message,{exact:true})).toBeVisible();
    await page.goto(base+'/tests/seasons-harness.html?state=settling&no-rewards&no-event&lang='+language+'#/season?tab=rewards');
    await page.evaluate(() => { window.seasonFixture.rewards.length = 0; window.dispatchEvent(new Event('season:changed')); });
    await expect(page.getByText(message,{exact:true})).toBeVisible();
  }
});
test('finished participant records show saved totals and earned rewards without suggesting more season play', async t => {
  const page = await fixture(t, '?state=archived&paused&unqualified&no-rewards&no-event');
  await expect(page.locator('.season-final-stats')).toContainText('15');await expect(page.locator('.season-final-stats')).toContainText('4');
  await expect(page.getByText('Leaderboard requirements not met',{exact:true})).toBeVisible();
  await expect(page.locator('.season-qualification,.season-rank-next,.season-status-message')).toHaveCount(0);
  await expect(page.getByText('No rewards were earned this season.',{exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'View final standings',exact:true})).toBeVisible();
  await screenshot(page,'archived-unqualified-390');
  await page.goto(base+'/tests/seasons-harness.html?state=archived&paused&no-event#/season');
  await expect(page.getByRole('heading',{name:'Your season rewards',exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Open Collection',exact:true})).toBeVisible();
  await expect(page.locator('.season-final-stats')).toContainText('24');
  await expect(page.locator('.season-personal__place')).toContainText('#2');await screenshot(page,'archived-qualified-390');
});
test('an active pause is one localized status message and ordinary ranked play stays available', async t => {
  const page = await fixture(t,'?paused&no-event');
  for (const [language,title] of [['en','Season scoring paused'],['uz','Mavsum hisobi vaqtincha to‘xtatilgan']]) {
    await page.goto(base+'/tests/seasons-harness.html?paused&no-event&lang='+language+'#/season');
    await expect(page.locator('.season-status-message')).toHaveCount(1);await expect(page.locator('.season-notice')).toHaveCount(0);
    await expect(page.getByRole('heading',{name:title,exact:true})).toBeVisible();await expect(page.locator('.season-qualification')).toBeVisible();
    await page.locator('.season-personal > button').click();assert.deepEqual(await page.evaluate(()=>window.seasonFixture.plays),[undefined]);
    await screenshot(page,'active-paused-'+language);assert.equal(await overflow(page),false);
  }
});
test('qualifying player sees separate requirements, no invented place, real previews and eligible topic play', async t => {
  const page = await fixture(t);
  await expect(page.getByRole('heading', { name: 'The Learning Season', exact: true })).toBeVisible();
  await expect(page.getByText('15 / 20', { exact: true })).toBeVisible(); await expect(page.getByText('4 / 5', { exact: true })).toBeVisible();
  await expect(page.getByText('To enter the standings', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Rules', exact: true }).click();
  await expect(page.getByRole('dialog').getByText('Official place follows leaderboard eligibility')).toBeVisible();
  await expect(page.getByRole('dialog').getByText('Season rating · MMR and XP are separate.')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Play ranked', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Vocabulary', exact: true }).click();
  assert.deepEqual(await page.evaluate(() => window.seasonFixture.plays), ['vocabulary']);
  await screenshot(page, 'active-qualifying-390'); assert.equal(await overflow(page), false);
  await page.evaluate(async () => { window.seasonFixture.overview.qualification.games = 20; await window.seasonFixture.refresh(); });
  await expect(page.locator('.season-qualification')).toContainText('20 / 20'); await expect(page.locator('.season-qualification')).toContainText('4 / 5');
  await page.evaluate(async () => { window.seasonFixture.overview.qualification.games = 19; window.seasonFixture.overview.qualification.opponents = 5; await window.seasonFixture.refresh(); });
  await expect(page.locator('.season-qualification')).toContainText('19 / 20'); await expect(page.locator('.season-qualification')).toContainText('5 / 5');
});
test('rules use the published configuration, dialog traps focus and returns it; tabs support arrow keys', async t => {
  const page = await fixture(t); const rules = page.getByRole('button', { name: 'Rules', exact: true }); await rules.click();
  const dialog = page.getByRole('dialog'); await expect(dialog).toContainText('Win +30, loss −30, draw 0'); await expect(dialog).toContainText('20 naturally completed games and 5 distinct opponents'); await expect(dialog).toContainText('UTC');
  await page.keyboard.press('Tab'); assert.equal(await page.evaluate(() => !!document.activeElement.closest('[role=dialog]')), true);
  await page.keyboard.press('Escape'); await expect(rules).toBeFocused();
  await page.getByRole('tab', { name: 'Overview', exact: true }).focus(); await page.keyboard.press('ArrowRight'); await expect(page.getByRole('tab', { name: 'Standings', exact: true })).toBeFocused();
  await expect(page.getByRole('tab', { name: 'Standings', exact: true })).toHaveAttribute('aria-selected', 'true');
});
test('qualified standings preserve shared places, nearby view and a single board snapshot across paging', async t => {
  const page = await fixture(t, '?qualified', '#/season?tab=standings'); await expect(page.locator('.season-standing')).toHaveCount(30);
  assert.deepEqual(await page.locator('.season-standing').first().evaluateAll(() => [...document.querySelectorAll('.season-standing')].slice(0, 3).map(row => row.dataset.place)), ['1', '2', '2']);
  await page.getByRole('button', { name: 'Load more players', exact: true }).click(); await expect(page.locator('.season-standing')).toHaveCount(39);
  await page.getByRole('button', { name: 'Near me', exact: true }).click(); await expect(page.locator('.season-standing')).toHaveCount(4); await expect(page.locator('.season-standing.is-self')).toHaveCount(1);
  await screenshot(page, 'qualified-nearby-390');
});
test('expired paging keeps readable rows until a replacement is ready and refresh retains scroll', async t => {
  const page = await fixture(t, '?qualified', '#/season?tab=standings'); await expect(page.locator('.season-standing')).toHaveCount(30);
  await page.evaluate(() => { window.seasonFixture.expired = true; }); await page.getByRole('button', { name: 'Load more players', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('These standings expired'); await expect(page.locator('.season-standing')).toHaveCount(30);
  await page.evaluate(() => { window.seasonFixture.expired = false; window.seasonFixture.delay = 200; document.querySelector('#season-screen').scrollTop = 300; });
  const before = await page.locator('#season-screen').evaluate(element => element.scrollTop);
  // Trigger refresh without Playwright first scrolling the button into view.
  await page.locator('.season-section-heading').getByRole('button', { name: 'Refresh', exact: true }).dispatchEvent('click');
  await expect(page.locator('.season-standing')).toHaveCount(30); await expect(page.locator('.season-section-heading').getByRole('button', { name: 'Refresh', exact: true })).toBeEnabled();
  assert.equal(await page.locator('#season-screen').evaluate(element => element.scrollTop), before);
});
test('scheduled, delayed, paused, settling and cancelled seasons describe the real action and keep dates', async t => {
  const page = await fixture(t, '?state=scheduled'); await expect(page.getByText('Season progress starts when the competition opens.', { exact: false })).toBeVisible();
  for (const [query, text] of [['?state=scheduled&delayed', 'The season has not opened yet.'], ['?paused', 'Your progress is saved.'], ['?state=settling', 'Play has ended. Results are being checked.'], ['?state=cancelled', 'This competition was cancelled.']]) {
    await page.goto(base + '/tests/seasons-harness.html' + query + '#/season'); await expect(page.getByText(text, { exact: false })).toBeVisible(); await expect(page.getByRole('button', { name: 'Play ranked', exact: true })).toBeEnabled();
  }
});
test('final outcomes show automatic pending or owned grants, correction revision and permanent Collection equipment', async t => {
  const page = await fixture(t, '?state=finalized&corrected&xp-off', '#/season?tab=rewards');
  await expect(page.getByText('Results were corrected', { exact: true })).toBeVisible(); await expect(page.getByText('Owned', { exact: true })).toHaveCount(3); await expect(page.locator('.season-reward--frame .progression-portrait__frame img')).toHaveAttribute('src', /^\/assets\/frames-v2\/laurel-[a-f0-9]+\.svg$/);
  await expect.poll(() => page.locator('.season-reward--frame img').evaluate(img => img.complete && img.naturalWidth > 0)).toBe(true);
  assert.equal(await page.locator('.season-reward--frame .progression-portrait').evaluate(el => el.querySelector('.social-portrait').getBoundingClientRect().width <= el.getBoundingClientRect().width + 1), true, 'the portrait fits its frame rather than covering adjacent text');
  await expect.poll(() => page.locator('.season-reward--cover img').evaluate(img => img.complete && img.naturalWidth > 0)).toBe(true);
  await page.locator('.season-reward--frame').scrollIntoViewIfNeeded(); await screenshot(page, 'final-rewards-390'); await page.getByRole('button', { name: 'Open Collection', exact: true }).first().click();
  await expect(page.getByRole('button', { name: 'Frames', exact: true })).toBeVisible(); await page.getByRole('button', { name: 'Frames', exact: true }).click();
  await page.locator('.progression-reward-card').filter({ has: page.getByText('Season Laurel', { exact: true }) }).click();
  await expect(page.locator('.progression-identity-preview__portrait .progression-portrait__frame img')).toHaveAttribute('src', /^\/assets\/frames-v2\/laurel-[a-f0-9]+\.svg$/);
  await page.getByRole('button', { name: 'Covers', exact: true }).click(); await page.locator('.progression-reward-card').filter({ has: page.getByText('Season Library', { exact: true }) }).click();
  await expect(page.locator('.progression-identity-preview__cover')).toHaveAttribute('src', '/assets/progression/cover-open-library.webp');
  await page.getByRole('button', { name: 'Save', exact: true }).click(); await expect(page.getByText('Your identity is saved.', { exact: true })).toBeVisible();
  const saved = await page.evaluate(() => window.seasonFixture.saved[0]); assert.match(saved.frameId, /^season:/); assert.match(saved.coverId, /^season:/); assert.match(saved.titleId, /^season:/);
  assert.equal(await overflow(page), false);
  await page.evaluate(() => window.seasonFixture.rolloverProgression());
  await expect(page.locator('.progression-identity-preview__portrait .progression-portrait__frame img')).toHaveAttribute('src', /^\/assets\/frames-v2\/laurel-[a-f0-9]+\.svg$/);
  await expect(page.locator('.progression-identity-preview__cover')).toHaveAttribute('src', '/assets/progression/cover-open-library.webp');
  assert.equal(await page.getByText('Level 1', { exact: true }).count(), 0, 'XP disabled collection does not pretend to enable the XP journey');
  await page.evaluate(() => window.seasonFixture.forgetCollectionPage());
  await expect(page.locator('.progression-identity-preview__portrait .progression-portrait__frame img')).toHaveAttribute('src', /^\/assets\/frames-v2\/laurel-[a-f0-9]+\.svg$/);
  await expect(page.locator('.progression-identity-preview__cover')).toHaveAttribute('src', '/assets/progression/cover-open-library.webp');
  assert.equal(await page.evaluate(() => window.seasonFixture.calls.some(call => call.id === 'get_player_progression')), true, 'equipped permanent art resolves from identity even outside the loaded Collection page');
  await screenshot(page, 'permanent-collection-xp-off-390');
  await page.goto(base + '/tests/seasons-harness.html?state=finalized&award-pending#/season?tab=rewards'); await expect(page.getByText('Award pending', { exact: true })).toHaveCount(3); assert.equal(await page.getByRole('button', { name: /Claim/i }).count(), 0);
});
test('history deep links retain explicit past season identity and browser Back returns to history', async t => {
  const page = await fixture(t); await page.getByRole('button', { name: 'Past seasons', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Past seasons', exact: true })).toBeVisible(); await page.getByRole('button', { name: /The Previous Season/ }).click();
  await expect(page.getByRole('heading', { name: 'The Previous Season', exact: true })).toBeVisible(); assert.match(new URL(page.url()).hash, /33333333-3333-4333-8333-333333333333/);
  await page.goBack(); await expect(page.getByRole('heading', { name: 'Past seasons', exact: true })).toBeVisible();
});

test('archived cancellations show their reason and never request nonexistent outcomes', async t => {
  const page = await fixture(t, '?state=archived&cancelled');
  await expect(page.getByText('This competition was cancelled.', { exact: false })).toBeVisible();
  await expect(page.getByText('The published competition was cancelled after a service interruption.')).toBeVisible();
  assert.equal(await page.getByText('Final season rating', { exact: true }).count(), 0);
  await page.getByRole('tab', { name: 'Standings', exact: true }).click();
  await expect(page.locator('.season-standing')).toHaveCount(30);
  await page.evaluate(() => window.dispatchEvent(new Event('season:changed')));
  await expect.poll(() => page.evaluate(() => window.seasonFixture.calls.filter(call => call.id === 'get_season_overview_v2').length)).toBeGreaterThan(1);
  assert.equal(await page.evaluate(() => window.seasonFixture.calls.some(call => call.id === 'get_season_outcome_v2')), false);
  assert.equal(await page.getByRole('alert').count(), 0);
});

test('earned rewards held for delivery review remain distinguishable from unearned rewards', async t => {
  const page = await fixture(t, '?state=finalized&award-review', '#/season?tab=rewards');
  await expect(page.getByText('Delivery under review', { exact: true })).toHaveCount(3);
  assert.equal(await page.getByText('Not awarded', { exact: true }).count(), 0);
  await page.goto(base + '/tests/seasons-harness.html?state=finalized&award-review&lang=uz#/season?tab=rewards');
  await expect(page.getByText('Mukofotni hisobga qo‘shish tekshirilmoqda', { exact: true })).toHaveCount(3);
});
test('first-load failure differs from empty/no-season, and loaded progress survives offline refresh', async t => {
  const page = await fixture(t, '?error'); await expect(page.getByRole('alert')).toContainText('Season data could not be loaded'); assert.equal(await page.getByText('No season is scheduled', { exact: true }).count(), 0);
  await page.evaluate(() => { window.seasonFixture.fail = false; }); await page.getByRole('button', { name: 'Retry', exact: true }).click(); await expect(page.getByRole('heading', { name: 'The Learning Season', exact: true })).toBeVisible();
  await page.evaluate(() => { window.seasonFixture.fail = true; window.seasonFixture.refresh(); }); await expect(page.getByRole('alert')).toContainText('Could not refresh'); await expect(page.getByText('15 / 20', { exact: true })).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('offline'))); await expect(page.getByText('You are offline. Showing your last loaded progress.')).toBeVisible();
  await page.goto(base + '/tests/seasons-harness.html?empty#/season'); await expect(page.getByRole('heading', { name: 'No active season', exact: true })).toBeVisible();
});
test('English and Uzbek layouts fit 320/390/430 phones, landscape, desktop and large text', async t => {
  const page = await fixture(t, '?qualified&lang=uz', '#/season?tab=rewards', 320);
  await expect(page.getByRole('heading', { name: 'Bilim sari mavsum', exact: true })).toBeVisible();
  for (const [width, height] of [[320, 844], [390, 844], [430, 844], [844, 390], [1280, 900]]) {
    await page.setViewportSize({ width, height }); assert.equal(await overflow(page), false, width + 'px layout has no overflow');
  }
  await page.setViewportSize({ width: 320, height: 844 }); await page.addStyleTag({ content: 'html { font-size: 20px !important; }' }); assert.equal(await overflow(page), false, 'Large text retains layout');
  await screenshot(page, 'uzbek-large-text-320');
});
test('season admission is visible before play and an applied season receipt cannot replay victory effects or change the game result', async t => {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) }); t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'no-preference' });
  const now = Date.now();
  await page.clock.install({ time: now - 60_000 });
  await page.clock.pauseAt(now);
  await page.goto(base + '/tests/match-sequence-harness.html');
  await expect.poll(() => page.evaluate(() => !!window.matchSequenceFixture)).toBe(true);
  await page.clock.runFor(50);
  await page.evaluate(() => {
    const f = window.matchSequenceFixture;
    const admission = { seasonId: 'season-local', admissionId: 'admission-local', name: { en: 'Learning Season', uz: 'Bilim mavsumi' }, seasonNumber: 1, rated: false, exclusionReason: 'pair_cap', rulesRevision: 1, rulesHash: 'fixture', completionDeadlineMs: Date.now() + 3600000, scoringMagnitude: 30, qualificationGames: 20, qualificationOpponents: 5, minimumQuestions: 3, answerCompletionBps: 8000 };
    f.game.setState({ matchSeason: admission });
  });
  await expect(page.locator('.match-season-admission')).toContainText('Today’s season limit with this opponent is reached');
  await page.evaluate(() => {
    const f = window.matchSequenceFixture, admission = { ...f.game.getState().matchSeason, rated: true, exclusionReason: null };
    f.game.setState({ matchSeason: admission }); f.results('win');
    f.seasonReceipt = { seasonId: admission.seasonId, admissionId: admission.admissionId, matchId: 'sequence-fixture', name: admission.name, seasonNumber: 1, status: 'pending', rated: true, exclusionReason: null, oldRating: null, newRating: null, delta: null, qualificationCredit: null, qualifyingGames: null, distinctOpponents: null, qualified: null, receiptId: null };
    f.game.setState(state => ({ matchResult: { ...state.matchResult, season: structuredClone(f.seasonReceipt) } }));
    f.originalResult = f.game.getState().matchResult;
    const rpc = f.nakama.rpc.bind(f.nakama); f.nakama.rpc = async (id, payload) => id === 'get_season_match_result_v2' ? { season: structuredClone(f.seasonReceipt) } : rpc(id, payload);
  });
  await expect(page.locator('.match-season-result')).toContainText('Season progress updating'); await expect(page.locator('.duel-celebration')).toHaveCount(1);
  await page.evaluate(() => { window.seasonCelebration = document.querySelector('.duel-celebration'); window.seasonSparks = [...document.querySelectorAll('.duel-celebration i')]; });
  await page.clock.runFor(500);
  await page.evaluate(() => { const f = window.matchSequenceFixture; Object.assign(f.seasonReceipt, { status: 'applied', oldRating: 1000, newRating: 1030, delta: 30, qualificationCredit: true, qualifyingGames: 20, distinctOpponents: 5, qualified: true, receiptId: 'saved-season-receipt' }); window.dispatchEvent(new CustomEvent('season:changed')); });
  await expect(page.locator('.match-season-result')).toContainText('Season rating +30'); await expect(page.locator('.match-season-result')).toContainText('Leaderboard requirements met');
  assert.equal(await page.evaluate(() => window.matchSequenceFixture.game.getState().matchResult === window.matchSequenceFixture.originalResult), true, 'Season polling preserves the exact accepted game result object');
  assert.equal(await page.evaluate(() => document.querySelector('.duel-celebration') === window.seasonCelebration && [...document.querySelectorAll('.duel-celebration i')].every((node, index) => node === window.seasonSparks[index])), true, 'The active victory burst and all particles keep their DOM identities');
  await page.evaluate(() => window.matchSequenceFixture.auth.setState({ user: null }));
  await expect(page.locator('.match-season-result')).toHaveCount(0);
  await page.evaluate(() => window.matchSequenceFixture.auth.setState({ user: { userId: 'different-account', username: 'next' } }));
  await expect(page.locator('.match-season-result')).toHaveCount(0);
});

test('a normal new account has zero participation and no invented rating or earned tier; an empty board has no sample players', async t => {
  const page = await fixture(t, '?new'); await expect(page.getByRole('heading', { name: 'Start your season', exact: true })).toBeVisible(); await expect(page.getByText('0 / 20', { exact: true })).toBeVisible(); await expect(page.getByText('0 / 5', { exact: true })).toBeVisible(); await expect(page.locator('.season-personal__rating,.season-personal__place')).toHaveCount(0); await expect(page.getByRole('button', { name: 'Play ranked', exact: true })).toBeEnabled();
  await screenshot(page, 'new-account-390');
  await page.goto(base + '/tests/seasons-harness.html?admission-closed#/season'); await expect(page.getByText('New matches cannot receive season credit right now.', { exact: false })).toBeVisible(); await page.getByRole('button', { name: 'Play ranked', exact: true }).click(); assert.deepEqual(await page.evaluate(() => window.seasonFixture.plays), [undefined]); assert.equal(await page.getByRole('dialog').count(), 0);
  await page.goto(base + '/tests/seasons-harness.html?empty-board#/season?tab=standings'); await expect(page.getByText('No qualified players yet', { exact: true })).toBeVisible(); await expect(page.locator('.season-standing')).toHaveCount(0);
  await page.goto(base + '/tests/seasons-harness.html?qualified&review#/season?tab=standings&view=nearby'); await expect(page.getByText('Nearby standings are available when your qualification and eligibility are confirmed.')).toBeVisible(); await expect(page.locator('.season-standing')).toHaveCount(0);
});

test('background refresh preserves expanded standings and a rival can move my overview place', async t => {
  const page = await fixture(t, '?qualified', '#/season?tab=standings');
  await page.getByRole('button', { name: 'Load more players', exact: true }).click();
  await expect(page.locator('.season-standing')).toHaveCount(39);
  const calls = () => page.evaluate(() => window.seasonFixture.calls.filter(call => call.id === 'list_season_standings_v2').length);
  const before = await calls();
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect.poll(calls).toBeGreaterThan(before);
  await expect(page.locator('.season-standing')).toHaveCount(39);
  await page.locator('#season-tab-overview').click();
  await expect(page.locator('.season-personal__place strong')).toHaveText('#2');
  await page.evaluate(() => {
    const overview = window.seasonFixture.overview;
    overview.boardSnapshotId = 'new-board';
    overview.ownStanding = { ...overview.ownStanding, place: 3 };
    return window.seasonFixture.refresh();
  });
  await expect(page.locator('.season-personal__place strong')).toHaveText('#3');
});
