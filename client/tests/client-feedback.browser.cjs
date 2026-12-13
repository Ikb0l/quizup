const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const root = (process.env.CLIENT_TEST_URL || 'http://127.0.0.1:5200') + '/tests/';

async function launch(t) {
  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  t.after(() => browser.close());
  return browser;
}
async function open(page, name) {
  await page.goto(root + name);
  await page.waitForSelector('main, .chat-thread');
  await page.evaluate(() => document.fonts.ready);
}
async function y(target) {
  return Math.round((await target.boundingBox()).y);
}
for (const [width, height, lang] of [[320,568,'en'], [320,568,'uz'], [390,844,'en'], [390,844,'uz'], [1280,850,'en']]) {
  test('stable actions and repeat Ready tap at ' + width + ' in ' + lang, async t => {
    const browser = await launch(t);
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: true, reducedMotion: 'reduce' });
    const goto = (name, query = '') => open(page, name + '-harness.html?lang=' + lang + '&' + query);
    await goto('client-polish','screen=home&quick');
    const play = page.locator('.home-lobby__action-row').first();
    const playY = await y(play);
    await page.evaluate(() => window.pageCacheFixture.tournaments.setState({ currentTournamentAction: {
      kind: 'ready_up', tournamentId: 'event', matchId: 'next', opponentName: 'Aziza',
      tournamentName: 'WeekendKnowledgeChampionshipForCuriousLearners', label: 'Ready up',
    } }));
    await expect(page.locator('.discovery-live-card button')).toBeVisible();
    assert.equal(await y(play), playY, 'Play must stay put when the live action arrives');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

    await goto('client-polish','screen=topics');
    const input = page.getByRole('searchbox');
    await input.focus();
    await expect(page.locator('.topics-browse-banner')).toHaveCount(0);
    const fieldY = await y(input);
    await input.fill('Gramm');
    await expect(page.locator('.topic-match').first()).toHaveText(/gramm/i);
    assert.equal(await y(input), fieldY);
    await page.locator('.discovery-search button').click();
    await expect(input).toBeFocused();
    assert.equal(await y(input), fieldY);
    await input.press('Escape');
    await expect(page.locator('.topics-browse-banner')).toBeVisible();

    await goto('play-entry','discovery');
    await page.locator('.discovery-nav__play').click();
    await page.locator('.play-picker__topic-choice').filter({hasText:'Geografiya'}).first().click();
    const practice = page.locator('.play-action--practice');
    await expect(practice).toBeInViewport();
    const modeY = await y(practice);
    await page.locator('.play-picker__topic-choice').filter({hasText:'Geografiya'}).first().click();
    await expect(practice).toHaveCount(0);
    await page.locator('.play-picker__topic-choice').filter({hasText:'Geografiya'}).first().click();
    await expect(practice).toBeInViewport();
    assert.equal(await y(practice), modeY, 'Reopening the same topic must preserve action positions');

    await goto('tournament-motion');
    await page.evaluate(() => window.tournamentMotionFixture.ready());
    const ready = page.locator('.tournament-ready__button:not(.tournament-ready__button--quiet)');
    await ready.scrollIntoViewIfNeeded();
    const cancel = page.locator('.tournament-ready__button--quiet');
    const cancelY = await y(cancel);
    const box = await ready.boundingBox();
    const tap = () => page.touchscreen.tap(box.x + box.width * .5, box.y + box.height * .78);
    await tap();
    await expect(page.locator('.tournament-ready__confirmed')).toBeVisible();
    assert.equal(await y(cancel), cancelY);
    await tap();
    await page.keyboard.press('Enter');
    await expect(page.locator('.tournament-ready__confirmed')).toBeVisible();
    await cancel.click();
    await expect(page.locator('.tournament-ready')).toHaveCount(0);
  });
}

test('a podium promotion never contradicts the personal score, even for one frame', async t => {
  const page = await (await launch(t)).newPage();
  await open(page, 'client-polish-harness.html?screen=rankings');
  const readings = await page.evaluate(async () => {
    const board = window.pageCacheFixture.rankings, key = 'global:all:';
    const data = board.getState().leaderboardsByKey[key];
    const tick = () => new Promise(resolve => requestAnimationFrame(resolve));
    board.setState({ leaderboardsByKey: { [key]: { ...data, userRank: data.records[3] } } });
    await tick();
    const me = { ...data.records[3], score: 1940, rank: 3 };
    const records = [...data.records.slice(0,2), me, { ...data.records[2], rank: 4 }];
    board.setState({ leaderboardsByKey: { [key]: { ...data, records, userRank: me } } });
    const visible = [];
    for (let i = 0; i < 18; i++) {
      await tick();
      const podium = document.querySelector('.competition-podium__player:has(.competition-you) .competition-podium__rating');
      if (podium) visible.push([podium.innerText.split(/\s/)[0], document.querySelector('.competition-personal .standing-row__score strong').innerText]);
    }
    return visible;
  });
  assert.ok(readings.length && readings.every(([a,b]) => a === b && b === '1,940'), JSON.stringify(readings));
});

test('chat animates only a fresh arrival at the live edge', async t => {
  const page = await (await launch(t)).newPage({ viewport:{ width:390, height:844 } });
  await page.addInitScript(() => {
    window.entrances = [];
    const animate = Element.prototype.animate;
    Element.prototype.animate = function(...args) {
      if (this.matches('.chat-message')) window.entrances.push(this.dataset.sequence);
      return animate.apply(this, args);
    };
    document.addEventListener('animationstart', event => {
      if (event.animationName === 'chat-arrive') window.entrances.push(event.target.dataset.sequence);
    }, true);
  });
  await open(page,'chat-harness.html?presentation');
  await expect(page.locator('.chat-message')).toHaveCount(30);
  await page.evaluate(() => { window.chatFixture.allowOlder = true; });
  await page.getByRole('button',{name:'Earlier messages'}).click();
  await expect(page.locator('.chat-message')).toHaveCount(60);
  const arrive = value => page.evaluate(async n => { window.chatFixture.latest = n; await window.chatFixture.sync(); }, value);
  await arrive(61);
  await expect(page.locator('[data-sequence="61"]')).toHaveCount(1);
  assert.deepEqual(await page.evaluate(() => window.entrances), []);
  await page.locator('.chat-thread__latest').click();
  await expect(page.locator('.chat-thread__latest')).toHaveCount(0);
  await arrive(62);
  await expect.poll(() => page.evaluate(() => window.entrances)).toEqual(['62']);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await arrive(63);
  await expect(page.locator('[data-sequence="63"]')).toHaveCount(1);
  assert.deepEqual(await page.evaluate(() => window.entrances), ['62']);
});

test('an arriving discussion waits for the reader, and revealing it restores the feed top', async t => {
  const page = await (await launch(t)).newPage({ viewport:{ width:390,height:844 } });
  await open(page,'community-harness.html#/community');
  const row = page.locator('[data-post="post-5"]');
  await row.scrollIntoViewIfNeeded();
  const before = await y(row);
  await page.evaluate(() => window.communityFixture.prepend());
  const show = page.locator('.community-fresh button');
  await expect(show).toContainText('1 new post');
  assert.equal(await y(row), before);
  await expect(page.locator('[data-post="fresh"]')).toHaveCount(0);
  await show.click();
  await expect(page.locator('[data-post="fresh"]')).toBeInViewport();
  await expect(show).toHaveCount(0);
});

test('only confirmed applied season progress can complete qualification', async t => {
  const page = await (await launch(t)).newPage({ viewport:{ width:320,height:568 } });
  await open(page,'seasons-harness.html?state=active#/season');
  const hint = page.locator('.season-qualification__hint');
  await expect(hint).toContainText('5 more qualifying games');
  await expect(hint).toContainText('1 more distinct opponent');
  await page.evaluate(async () => {
    const f = window.seasonFixture;
    Object.assign(f.overview.qualification, { games:16, opponents:5 });
    await f.refresh();
  });
  await expect(hint).toContainText('4 more qualifying games');
  await expect(hint).not.toContainText('distinct opponent');
  await expect(page.locator('.season-personal__place')).toHaveCount(0);
});

test('a schedule update displays both local windows for the same match', async t => {
  const page = await (await launch(t)).newPage({ timezoneId:'UTC' });
  await page.clock.install();
  await open(page, 'tournament-operations-harness.html?personal');
  await expect(page.locator('.t-ops-clock')).toBeVisible();
  await page.evaluate(() => {
    const a = window.operationsFixture.data.matches[0].admission;
    a.opensAt = '2026-12-20T12:00:00Z';
    a.closesAt = '2026-12-20T16:00:00Z';
  });
  await page.clock.runFor(16000);
  const change = page.locator('.t-ops-clock__change');
  await expect(change).toContainText('11:00');
  await expect(change).toContainText('16:00');
  await expect(change).toContainText('UTC');
});

test('a pending invoice is rechecked by id without creating a second invoice', async t => {
  const page = await (await launch(t)).newPage();
  await page.goto(root + 'client-confirmation-harness.html?status=pending');
  await page.getByRole('button', { name:/Donate 500 Stars/ }).click();
  await expect(page.getByText(/Waiting for confirmation of 500/)).toBeVisible();
  await page.getByRole('button', { name:/Check payment/ }).click();
  await expect(page.getByRole('heading', {name:/Thank you/i})).toHaveCount(0);
  await page.evaluate(() => { window.checks.success = true; });
  await page.getByRole('button', { name:/Check payment/ }).click();
  await expect(page.getByRole('heading', {name:/Thank you for 500 Stars/})).toBeVisible();
  const calls = await page.evaluate(() => window.checks.calls);
  assert.equal(calls.filter(name => name === 'create_stars_invoice').length, 1);
  assert.equal(calls.filter(name => name === 'confirm_stars_payment').length, 2);
  assert.equal(calls.filter(name => name === 'success').length, 1);
  await page.goto(root + 'client-confirmation-harness.html?disabled');
  await expect(page.getByRole('button',{name:/not available yet/})).toBeDisabled();
});

test('music samples stop during page hide and never resume by themselves', async t => {
  const page = await (await launch(t)).newPage();
  await page.goto(root + 'client-confirmation-harness.html?settings');
  await page.getByRole('button', {name:'Preview music'}).click();
  await expect(page.getByRole('button', {name:'Stop preview'})).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')));
  await expect(page.getByRole('button', {name:'Preview music'})).toHaveAttribute('aria-pressed','false');
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow')));
  await expect(page.getByRole('button', {name:'Preview music'})).toHaveAttribute('aria-pressed','false');
});
