const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const base = process.env.CLIENT_TEST_URL || 'http://localhost:5299';
async function fixture(t, query = '', hash = '#/season?tab=championship', width = 390) {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) }); t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width, height: 844 }, reducedMotion: 'reduce' });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(base + '/tests/seasons-harness.html' + query + hash); await page.waitForFunction(() => window.seasonFixture); await page.evaluate(() => document.fonts.ready);
  t.after(() => assert.deepEqual(errors, [], 'No uncaught browser errors')); return page;
}
async function shot(page, name) { if (!process.env.SEASON_SCREENSHOT_DIR) return; fs.mkdirSync(process.env.SEASON_SCREENSHOT_DIR, { recursive: true }); await page.screenshot({ path: path.join(process.env.SEASON_SCREENSHOT_DIR, name + '.png') }); }
const overflow = page => page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1 || [...document.querySelectorAll('.season-content,.championship-status,.championship-honors,.championship-event,.championship-profile-honors')].some(e => e.scrollWidth > e.clientWidth + 2));

test('monthly navigation is visible early and progress gives non-placement rewards without invented earnings', async t => {
  const page = await fixture(t, '', '#/season');
  await expect(page.getByRole('tab', { name: 'Finals', exact: true })).toBeVisible(); assert.ok((await page.getByRole('tablist').boundingBox()).y < 350);
  await expect(page.locator('.season-milestones .season-reward')).toHaveCount(2); await expect(page.locator('.season-milestones')).toContainText('Title'); await expect(page.locator('.season-milestones')).toContainText('Profile frame');
  await expect(page.locator('.season-milestones').getByText('Owned', { exact: true })).toHaveCount(0);
  await expect(page.locator('.season-reward__progress').first()).toContainText('15 / 10');
  await page.getByRole('tab', { name: 'Finals', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Qualify for the final', exact: true })).toBeVisible(); await expect(page.getByText('Provisional', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Accept', exact: true })).toHaveCount(0);
  await page.locator('.championship-qualification-details > summary').click();
  await page.locator('.championship-details').first().getByText('How cutoff ties are resolved', { exact: true }).click(); await expect(page.getByText('Season standings keep their shared places.', { exact: false })).toBeVisible();
  await shot(page, 'championship-provisional-390'); assert.equal(await overflow(page), false);
});
test('an invited player accepts once using their exact candidate revision and receives authoritative confirmation', async t => {
  const page = await fixture(t, '?state=finalized&invitation=invited');
  await expect(page.getByRole('heading', { name: 'You’re invited', exact: true })).toBeVisible(); await shot(page, 'championship-invited-390');
  await page.evaluate(() => { window.seasonFixture.delay = 150; });
  const accept = page.getByRole('button', { name: 'Accept', exact: true }); await accept.click();
  await expect(page.getByRole('button', { name: 'Saving…', exact: true })).toBeDisabled();
  await expect(page.getByRole('heading', { name: 'Place confirmed', exact: true })).toBeVisible();
  const writes = await page.evaluate(() => window.seasonFixture.calls.filter(call => call.id === 'respond_season_championship_v1'));
  assert.equal(writes.length, 1); assert.equal(writes[0].payload.expectedRevision, 1); assert.equal(writes[0].payload.response, 'accept'); assert.match(writes[0].payload.operationId, /^[0-9a-f-]{36}$/); assert.equal(writes[0].payload.userId, undefined);
  await expect(page.getByText('Respond by', { exact: false })).toHaveCount(0); await shot(page, 'championship-accepted-390');
});
test('decline explains irreversible seat release and focus returns when dismissed', async t => {
  const page = await fixture(t, '?state=finalized&invitation=invited'); const decline = page.getByRole('button', { name: 'Decline', exact: true }); await decline.click();
  await expect(page.getByRole('dialog')).toContainText('Your reserved place will be offered to the next eligible player.');
  await page.getByRole('button', { name: 'Keep invitation', exact: true }).click(); await expect(decline).toBeFocused();
  assert.equal(await page.evaluate(() => window.seasonFixture.calls.filter(call => call.id === 'respond_season_championship_v1').length), 0);
  await decline.click(); await page.getByRole('dialog').getByRole('button', { name: 'Decline', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Invitation declined', exact: true })).toBeVisible(); await expect(page.getByRole('button', { name: 'Accept', exact: true })).toHaveCount(0);
});
test('an uncertain response keeps one retry choice and reuses the exact operation', async t => {
  const page = await fixture(t, '?state=finalized&invitation=invited'); await page.evaluate(() => { window.seasonFixture.responseFail = true; });
  await page.getByRole('button', { name: 'Accept', exact: true }).click(); await expect(page.getByRole('alert')).toContainText('We could not confirm your response');
  await expect(page.getByRole('button', { name: 'Decline', exact: true })).toHaveCount(0);
  await page.evaluate(() => { window.seasonFixture.responseFail = false; }); await page.getByRole('button', { name: 'Retry response', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Place confirmed', exact: true })).toBeVisible();
  const writes = await page.evaluate(() => window.seasonFixture.calls.filter(call => call.id === 'respond_season_championship_v1').map(call => call.payload)); assert.deepEqual(writes[0], writes[1]);
});
test('review, waitlist, expiry, attendance, disqualification and cancellation never fabricate a seat', async t => {
  const page = await fixture(t, '?invitation=review_pending');
  for (const [query, title] of [['?invitation=review_pending', 'Qualification under review'], ['?invitation=waitlisted', 'On the waitlist'], ['?invitation=expired', 'Invitation expired'], ['?invitation=checked_in&check-in', 'Attendance confirmed'], ['?invitation=disqualified', 'Not eligible for this event'], ['?invitation=invited&event-cancelled', 'Event cancelled']]) {
    await page.goto(base + '/tests/seasons-harness.html' + query + '#/season?tab=championship'); await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible(); await expect(page.getByRole('button', { name: 'Accept', exact: true })).toHaveCount(0);
    if (query.includes('waitlisted')) { await expect(page.getByText('Waitlist position #5', { exact: true })).toBeVisible(); await shot(page, 'championship-waitlist-390'); }
  }
});
test('published final results paginate separately from season standings and earned medals use delivered assets', async t => {
  const page = await fixture(t, '?state=archived&invitation=checked_in&completed');
  await expect(page.locator('.championship-honors .is-earned')).toHaveCount(3);
  for (const img of await page.locator('.championship-honors img').all()) await expect.poll(() => img.evaluate(e => e.complete && e.naturalWidth === 512)).toBe(true);
  await page.locator('.championship-honors').scrollIntoViewIfNeeded(); await shot(page, 'championship-earned-medals-390');
  await expect(page.locator('.championship-view .season-standing')).toHaveCount(30); await page.getByRole('button', { name: 'Load more players', exact: true }).click(); await expect(page.locator('.championship-view .season-standing')).toHaveCount(33);
  await expect(page.locator('.championship-result-medal')).toHaveCount(1); await page.locator('.championship-view .season-standing').first().click(); assert.equal((await page.evaluate(() => window.seasonFixture.opened)).length, 1);
});
test('offline responses are disabled, missing events stay distinct from failures, and cached status survives refresh failure', async t => {
  const page = await fixture(t, '?invitation=invited');
  const accept = page.getByRole('button', { name: 'Accept', exact: true });
  // The fixture object exists before React mounts. A synthetic early event
  // neither changes navigator.onLine nor represents a persistent network loss.
  await expect(accept).toBeVisible();
  await page.context().setOffline(true);
  assert.equal(await page.evaluate(() => navigator.onLine), false);
  await expect(accept).toBeDisabled();
  assert.equal(await page.evaluate(() => window.seasonFixture.calls.filter(call => call.id === 'respond_season_championship_v1').length), 0);
  await page.evaluate(() => { window.seasonFixture.eventFail = true; });
  await page.context().setOffline(false);
  await expect(accept).toBeEnabled();
  await page.locator('.championship-view .season-section-heading').first().getByRole('button', { name: 'Refresh', exact: true }).click(); await expect(page.getByRole('alert')).toContainText('Could not refresh'); await expect(page.getByRole('heading', { name: 'You’re invited', exact: true })).toBeVisible();
  await page.goto(base + '/tests/seasons-harness.html?no-event#/season?tab=championship'); await expect(page.getByRole('heading', { name: 'Finals details are not published yet', exact: true })).toBeVisible(); await shot(page, 'championship-not-published-390');
});
test('earned profile honors survive monthly rollover and open their archived season finals', async t => {
  const page = await fixture(t, '?screen=honors&invitation=checked_in&completed', '#/profile');
  await expect(page.locator('.championship-profile-honors__grid > button')).toHaveCount(3); await shot(page, 'profile-permanent-honors-390');
  await page.locator('.championship-profile-honors__grid > button').first().click(); await expect(page).toHaveURL(/#\/season\/33333333-3333-4333-8333-333333333333\?tab=championship$/); await expect(page.getByRole('heading', { name: 'The Previous Season', exact: true })).toBeVisible();
  await page.goto(base + '/tests/seasons-harness.html?screen=honors&no-honors#/profile'); await expect(page.locator('.championship-profile-honors')).toHaveCount(0);
});
test('finals support 320px Uzbek, landscape, desktop, large text and reduced motion without overflow', async t => {
  const page = await fixture(t, '?state=finalized&invitation=invited&lang=uz', '#/season?tab=championship', 320);
  await expect(page.getByRole('heading', { name: 'Siz taklif qilindingiz', exact: true })).toBeVisible();
  for (const [width, height] of [[320, 844], [390, 844], [430, 844], [844, 390], [1280, 900]]) { await page.setViewportSize({ width, height }); assert.equal(await overflow(page), false, width + 'px finals fit'); }
  await shot(page, 'championship-uz-desktop'); await page.setViewportSize({ width: 320, height: 844 }); await page.addStyleTag({ content: 'html { font-size: 20px !important; }' }); assert.equal(await overflow(page), false, 'Large text fits'); await shot(page, 'championship-uz-large-320');
  await expect(page.getByRole('button', { name: 'Qabul qilish', exact: true })).toBeVisible(); await page.getByRole('tab', { name: 'Final', exact: true }).focus(); await page.keyboard.press('Home'); await expect(page.getByRole('tab', { name: 'Asosiy', exact: true })).toBeFocused();
});

test('corrected source visibly pauses responses and definitive stale revisions refresh instead of retrying forever', async t => {
  const page = await fixture(t, '?state=finalized&invitation=invited&source-changed');
  await expect(page.getByText('Season results were corrected after event qualification.', {exact:false})).toBeVisible(); await expect(page.getByRole('button', { name: 'Accept', exact:true })).toHaveCount(0);
  await page.goto(base + '/tests/seasons-harness.html?state=finalized&invitation=invited#/season?tab=championship'); await expect(page.getByRole('button', { name: 'Accept', exact:true })).toBeVisible();
  await page.evaluate(() => { window.seasonFixture.responseConflict = true; }); await page.getByRole('button', { name: 'Accept', exact:true }).click(); await expect(page.getByRole('alert')).toContainText('Your invitation changed'); await expect(page.getByRole('button', { name: 'Retry response', exact:true })).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.seasonFixture.calls.filter(call => call.id === 'get_season_championship_v1').length)).toBeGreaterThan(1);
});
test('championship first-load failure is distinct from no published event and recovers without losing season progress', async t => {
  const page = await fixture(t, '?event-error'); await expect(page.getByRole('heading', { name:'Championship could not be loaded', exact:true })).toBeVisible(); await expect(page.getByText('Finals details are not published yet', {exact:true})).toHaveCount(0);
  await page.evaluate(() => { window.seasonFixture.eventFail = false; }); await page.getByRole('button', {name:'Retry', exact:true}).click(); await expect(page.getByRole('heading', {name:'Qualify for the final', exact:true})).toBeVisible();
  await page.getByRole('tab', {name:'Overview', exact:true}).click(); await expect(page.getByText('15 / 20', {exact:true})).toBeVisible();
});

test('online finals show the scheduled stage, rules and working tournament entry in English and Uzbek', async t => {
  const page = await fixture(t, '?online&state=finalized&invitation=accepted');
  await expect(page.getByRole('heading', { name: 'Final scheduled', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Open tournament', exact: true }).click();
  assert.deepEqual(await page.evaluate(() => window.seasonFixture.opened), ['66666666-6666-4666-8666-666666666666']);
  await expect(page.getByText('Knowledge Hall', { exact: true })).toHaveCount(0);
  for (const lang of ['en', 'uz']) {
    await page.goto(base + '/tests/seasons-harness.html?online&state=finalized&invitation=accepted&lang=' + lang + '#/season?tab=championship');
    await expect(page.locator('.championship-online')).toBeVisible();
    for (const width of [320,390,768,1440]) { await page.setViewportSize({ width, height: 960 }); assert.equal(await overflow(page), false, lang + ' online final fits ' + width); }
    assert.doesNotMatch(await page.locator('.championship-online').innerText(), /championship\./);
    await page.setViewportSize({ width: 390, height: 844 }); await shot(page, 'online-final-' + lang + '-390');
  }
});
test('cutoff tiers follow the configured size and reduced motion disables the elite pulse', async t => {
  const page = await fixture(t, '?online&qualified', '#/season?tab=standings');
  await expect(page.locator('.season-standing')).toHaveCount(30);
  await page.getByRole('button', { name: 'Load more players', exact: true }).click(); await expect(page.locator('.season-standing')).toHaveCount(132);
  await expect(page.locator('.season-standing.is-final-top8')).toHaveCount(8);
  await expect(page.locator('.season-standing.is-final-top32')).toHaveCount(24);
  await expect(page.locator('.season-standing.is-final-selected')).toHaveCount(96);
  assert.equal(await page.locator('.season-standing.is-final-top8 .season-final-tier').first().evaluate(e => getComputedStyle(e).animationName), 'none');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  assert.equal(await page.locator('.season-standing.is-final-top8 .season-final-tier').first().evaluate(e => getComputedStyle(e).animationName), 'season-elite-glow');
  await shot(page, 'online-cutoff-128-390');
  await page.goto(base + '/tests/seasons-harness.html?online&qualified&capacity=16#/season?tab=standings');
  await expect(page.locator('.season-standing.is-final-top8')).toHaveCount(8); await expect(page.locator('.season-standing.is-final-top32')).toHaveCount(8); await expect(page.locator('.season-standing.is-final-selected')).toHaveCount(0);
  await expect(page.locator('.season-final-legend')).toContainText('Top 16');
  for (const width of [320,390,768,1440]) { await page.setViewportSize({width,height:844}); assert.equal(await overflow(page),false); }
});

test('automatic publication pending is translated and never invents organizer review or a new game', async t => {
  const page = await fixture(t, '?online&state=finalized&invitation=accepted&stage=results_pending');
  for (const [lang,title] of [['en','Final results pending'],['uz','Yakuniy natijalar kutilmoqda']]) {
    await page.goto(base + '/tests/seasons-harness.html?online&state=finalized&invitation=accepted&stage=results_pending&lang='+lang+'#/season?tab=championship');
    await expect(page.getByRole('heading',{name:title,exact:true})).toBeVisible();
    assert.doesNotMatch(await page.locator('.championship-online').innerText(),/championship\./);
    await page.setViewportSize({width:320,height:844});assert.equal(await overflow(page),false);
  }
});

test('published medals stay visible after a later source correction while unresolved finals stay paused', async t => {
  const page = await fixture(t, '?state=archived&invitation=checked_in&completed&source-changed');
  await expect(page.locator('.championship-status h3')).toHaveText('Champion');
  await expect(page.locator('.championship-honors .is-earned')).toHaveCount(3);
  await expect(page.locator('.championship-view > .season-notice')).toHaveCount(0);
  await page.goto(base + '/tests/seasons-harness.html?state=finalized&invitation=invited&source-changed#/season?tab=championship');
  await expect(page.locator('.championship-view > .season-notice')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Accept', exact: true })).toHaveCount(0);
});
