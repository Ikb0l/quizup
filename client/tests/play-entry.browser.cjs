const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.CLIENT_TEST_URL || 'http://127.0.0.1:5200';

async function setup(t, query = '', viewport = { width: 390, height: 844 }) {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  // No test account or production writes. App data stays deliberately pending.
  await page.route('**/*', route => route.request().url().startsWith(base) ? route.continue() : route.abort());
  await page.goto(`${base}/tests/play-entry-harness.html?${query}`);
  await expect(page.locator('.discovery-nav__play')).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  return page;
}
async function close(page) {
  await page.locator('.play-picker__close').click();
  await expect(page.locator('.play-picker')).toHaveCount(0);
}
async function open(page) {
  await page.locator('.discovery-nav__play').click();
  await expect(page.getByRole('dialog')).toBeVisible();
}

test('real center Play paints before game warmup and reopens without waiting for background requests', async t => {
  const page = await setup(t, 'stale');
  const timings = [];
  for (let attempt = 0; attempt < 3; attempt++) {
    await open(page);
    await expect(page.locator('.play-picker__topic-choice')).toHaveCount(4);
    await expect.poll(() => page.evaluate(() => window.playEntryFixture.warmups.length)).toBe(attempt * 2 + 1);
    assert.ok(await page.evaluate(() => window.playEntryFixture.warmups.every(event => event.dialogVisible)), 'game preparation ran before the picker was visible');
    assert.equal(await page.evaluate(() => window.playEntryFixture.calls.filter(id => id === 'get_categories').length), 1, 'reopening duplicated the pending catalogue request');
    await close(page);
    // Measure the real handler through the first painted frame and completed entrance.
    timings.push(await page.evaluate(async () => {
      const started = performance.now();
      document.querySelector('.discovery-nav__play').click();
      let firstPaint = null;
      while (performance.now() - started < 1500) {
        await new Promise(requestAnimationFrame);
        const backdrop = document.querySelector('.play-picker-backdrop');
        const opacity = backdrop ? Number(getComputedStyle(backdrop).opacity) : 0;
        if (opacity > 0 && firstPaint === null) firstPaint = performance.now() - started;
        if (opacity === 1) return { firstPaint, settled: performance.now() - started };
      }
      return { firstPaint, settled: Infinity };
    }));
    await close(page);
  }
  assert.ok(timings.every(timing => timing.firstPaint !== null && timing.settled < 800), JSON.stringify(timings));
  t.diagnostic('Play open timings (local Chromium, ms): ' + JSON.stringify(timings));
});

test('Play refreshes recently cached match rules without blocking topic selection', async t => {
  const page = await setup(t);
  await open(page);
  await page.getByRole('button', { name: 'ELS Vocab', exact: true }).click();
  const rules = page.locator('.play-picker__rules');
  await expect(rules).toContainText('15 questions');
  await expect(page.getByRole('button', { name: /^Play ranked/ })).toBeEnabled();
  assert.equal(await page.evaluate(() => window.playEntryFixture.calls.filter(id => id === 'get_categories').length), 1);
  await page.evaluate(() => window.playEntryFixture.resolveCategories({ questionsPerMatch: 6, timePerQuestion: 11 }));
  await expect(rules).toContainText('6 questions');
  await expect(rules).toContainText('11s each');
});

test('a cold catalogue opens a closable loading sheet, then renders topics or supports retry', async t => {
  const page = await setup(t, 'cold');
  await open(page);
  await expect(page.locator('.play-picker__notice')).toBeVisible();
  await close(page);
  await open(page);
  assert.equal(await page.evaluate(() => window.playEntryFixture.calls.filter(id => id === 'get_categories').length), 1);
  await page.evaluate(() => window.playEntryFixture.rejectCategories());
  await expect(page.getByRole('alert')).toBeVisible();
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.playEntryFixture.calls.filter(id => id === 'get_categories').length)).toBe(2);
  await page.evaluate(() => window.playEntryFixture.resolveCategories());
  await expect(page.locator('.play-picker__topic-choice')).toHaveCount(4);
  await page.getByRole('button', { name: 'ELS Vocab', exact: true }).click();
  await expect(page.getByRole('button', { name: /^Play ranked/ })).toBeEnabled();
});

test('pending artwork never prevents choosing a topic and the last activity order survives reopening', async t => {
  const page = await setup(t, 'artwork');
  await open(page);
  await expect(page.locator('.play-picker__topic-choice')).toHaveCount(4);
  await expect(page.locator('.play-picker__topic-choice [data-artwork-state="loading"]')).toHaveCount(4);
  await page.evaluate(() => window.playEntryFixture.resolveActivity());
  await expect(page.locator('.play-picker__topic-choice strong').first()).toHaveText('IQ Test');
  await close(page);
  const firstNames = await page.evaluate(async () => {
    document.querySelector('.discovery-nav__play').click();
    await new Promise(requestAnimationFrame);
    return [...document.querySelectorAll('.play-picker__topic-choice strong')].map(node => node.textContent);
  });
  assert.equal(firstNames[0], 'IQ Test', 'cached choices jumped from their default order on reopen');
  await page.getByRole('button', { name: 'IQ Test', exact: true }).click();
  await expect(page.getByRole('button', { name: /^Play ranked/ })).toBeEnabled();
});

test('global play is labeled first, with searchable full-width rows on phones and desktop', async t => {
  for (const viewport of [{ width: 320, height: 568 }, { width: 390, height: 844 }, { width: 1280, height: 800 }]) {
    const page = await setup(t, 'featured', viewport);
    await open(page);
    const topics = page.locator('.play-picker__topic-choice');
    await expect(topics.first().locator('small')).toHaveText('Global MMR');
    await expect(page.getByRole('dialog').getByRole('searchbox')).toBeVisible();
    const boxes = await topics.evaluateAll(rows => rows.map(row => row.getBoundingClientRect().toJSON()));
    assert.ok(boxes.every((box, i) => box.width >= 260 && box.height >= 44 && (!i || box.top >= boxes[i-1].bottom - 1)));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await topics.first().click();
    await expect(page.locator('.play-action--match')).toContainText('Global + topic rating');
    await page.close();
  }
});

test('a disappearing parent, a changed rating and a retired child all require a new choice', async t => {
  for (const [label, removed, changed] of [['IQ Test','iq'], ['IQ Test',null,'iq'], ['ELS90','els90']]) {
    const page = await setup(t, 'discovery');
    await open(page);
    if (removed === 'els90') {
      await page.getByRole('searchbox').fill(label);
      await page.getByRole('button',{name:/ELS 90 · ELS Vocab/}).click();
      await expect(page.locator('.play-row.is-open strong')).toHaveText('ELS 90');
    } else {
      await page.getByRole('button',{name:label,exact:true}).click();
      await expect(page.locator('.play-action--match')).toContainText('Find opponent');
      await expect(page.locator('.play-action--match')).toContainText('Unrated');
    }
    await expect(page.locator('.play-action--match')).toBeEnabled();
    await page.evaluate(([remove,policy]) => window.playEntryFixture.refreshTopics(remove,policy),[removed,changed]);
    await expect(page.getByRole('alert')).toContainText('Please choose again');
    await expect(page.locator('.play-action--match')).toHaveCount(0);
    if (removed === 'els90') await page.getByRole('dialog').getByRole('searchbox').clear();
    await page.getByRole('button',{name:'Geografiya',exact:true}).click();
    await expect(page.locator('.play-action--match')).toBeEnabled();
    await expect(page.locator('.play-row.is-open strong')).toHaveText('Geografiya');
    await page.close();
  }
});

test('browser Back closes topic Play and a rankings round trip restores the exact search and filter', async t => {
  const page = await setup(t, 'discovery');
  await page.locator('#home-screen').getByRole('button',{name:'Search topics'}).click();
  await expect(page.getByRole('searchbox')).toBeFocused();
  await page.getByRole('button',{name:'All topics',exact:true}).click();
  await page.getByRole('searchbox').fill('ELS90');
  await page.locator('.topic-card').click();
  await page.locator('.topic-hero').getByRole('button',{name:'Play',exact:true}).click();
  await expect(page.locator('.play-row.is-open strong')).toHaveText('ELS 90');
  await page.goBack();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page).toHaveURL(/#\/topics\/els90$/);
  await page.locator('.topic-action--rankings').click();
  await expect(page.getByRole('button',{name:'Play ranked'})).toBeVisible();
  await page.getByRole('button',{name:'Back',exact:true}).click();
  await expect(page.locator('#topic-detail')).toBeVisible();
  await page.getByRole('button',{name:'Back',exact:true}).click();
  await expect(page.getByRole('searchbox')).toHaveValue('ELS90');
  await expect(page.getByRole('button',{name:'All topics',exact:true})).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('.topic-card')).toHaveCount(1);
});

test('the empty-board action only offers games that can count on that board', async t => {
  const page = await setup(t, 'discovery');
  await page.locator('.discovery-nav').getByRole('button',{name:'Topics'}).click();
  await page.getByRole('searchbox').fill('IQtest');
  await page.locator('.topic-card').click();
  await page.locator('.topic-action--rankings').click();
  await expect(page.getByText('This topic currently has no rated matches.')).toBeVisible();
  await expect(page.getByRole('button',{name:'Play ranked'})).toHaveCount(0);
  await page.getByRole('button',{name:'Everyone',exact:true}).click();
  await expect(page.getByText('No matches currently count toward the global rating.')).toBeVisible();
  await page.getByRole('button',{name:'Choose a rated topic'}).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('IQ Test',{exact:true})).toHaveCount(0);
  await expect(dialog.getByText('ELS Vocab',{exact:true})).toHaveCount(0);
  await dialog.getByRole('searchbox').fill('els90');
  await dialog.locator('.social-challenge-topics button').click();
  await page.getByRole('button',{name:'Play ranked'}).click();
  await expect(page.locator('.play-row.is-open strong')).toHaveText('ELS 90');
  await close(page);
  await page.locator('.competition-topic').click();
  await dialog.getByRole('searchbox').fill('ELS Vocab');
  await dialog.locator('.social-challenge-topics button').first().click();
  await expect(page.locator('.social-empty')).toContainText('Each subtopic has its own rankings');
  await page.getByRole('button',{name:'Choose a rated topic'}).click();
  await expect(dialog.locator('.social-challenge-topics button')).toHaveCount(6);
});

test('a genuinely empty catalog has working retry actions in Play and Topics', async t => {
  const page = await setup(t, 'cold');
  await open(page);
  await page.evaluate(() => window.playEntryFixture.emptyTopics());
  await expect(page.locator('.play-picker__notice')).toContainText('No playable topics');
  await page.getByRole('button',{name:'Retry',exact:true}).click();
  await expect.poll(()=>page.evaluate(()=>window.playEntryFixture.calls.filter(id=>id==='get_categories').length)).toBe(2);
  await page.evaluate(() => window.playEntryFixture.emptyTopics());
  await close(page);
  await page.locator('.discovery-nav').getByRole('button',{name:'Topics'}).click();
  await expect.poll(()=>page.evaluate(()=>window.playEntryFixture.calls.filter(id=>id==='get_categories').length)).toBe(3);
  await page.evaluate(() => window.playEntryFixture.emptyTopics());
  await expect(page.locator('#topics-screen')).toContainText('No playable topics');
  await page.getByRole('button',{name:'Retry',exact:true}).click();
  await expect.poll(()=>page.evaluate(()=>window.playEntryFixture.calls.filter(id=>id==='get_categories').length)).toBe(4);
  await page.evaluate(() => window.playEntryFixture.resolveCategories());
  await expect(page.locator('.topics-browse-banner')).toBeVisible();
});

test('opening Topics ignores a previous account’s search and filters', async t => {
  const page = await setup(t, 'discovery');
  await page.locator('#home-screen').getByRole('button', { name: 'Search topics' }).click();
  await expect(page.getByRole('searchbox')).toBeVisible();
  await page.evaluate(() => {
    const topicsView = { ownerId: 'previous-viewer', query: 'private query', filter: 'following' };
    history.replaceState({ ...history.state, topicsView }, '');
  });
  await page.reload();
  await expect(page.getByRole('searchbox')).toHaveValue('');
  await expect(page.getByRole('button', { name: 'Discover', exact: true })).toHaveAttribute('aria-pressed', 'true');
});

test('recent playable leaves appear once, earned levels stay on their own rows, and rankings preserve the exact topic', async t => {
  const page = await setup(t, 'discovery&recent');
  await open(page);
  await page.evaluate(() => window.playEntryFixture.progress());
  const recent = page.locator('.play-section').first();
  await expect(recent.locator('h2')).toHaveText('Recently played');
  await expect(recent.locator('.play-row__copy strong')).toHaveText(['ELS 90','Geografiya','ELS 120']);
  await expect(page.locator('.play-row__level')).toHaveText('Level 4');
  await expect(page.locator('[data-topic=geography]')).toHaveCount(1);
  await page.locator('[data-topic=els90]').click();
  await expect(page.locator('.play-actions button')).toHaveCount(4);
  await expect(page.locator('.play-picker__rules')).toContainText('25s each');
  await page.locator('.play-action--rankings').click();
  await expect(page).toHaveURL(/rankings.*topic=els90/);
  await expect(page.locator('.competition-topic')).toContainText('ELS 90');
  await page.goBack();
  await expect(page.locator('#home-screen')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('an empty challenge list opens player search from the topic in both languages', async t => {
  for (const [lang, label, placeholder] of [
    ['uz', 'O‘yinchi qidirish', 'Ism yoki foydalanuvchi nomi'],
    ['en', 'Find a player', 'Search name or username'],
  ]) {
    const page = await setup(t, 'discovery&recent&emptyFriends&lang=' + lang, { width: 320, height: 568 });
    await open(page);
    await page.locator('[data-topic=els90]').click();
    await page.locator('.play-action--challenge').click();
    const sheet = page.locator('.play-friends');
    await expect(sheet.locator('h2')).toHaveText('ELS 90');
    await expect(sheet.locator('.topic-art')).toBeVisible();
    const find = sheet.getByRole('button', { name: label, exact: true });
    await expect(find).toBeInViewport({ ratio: 1 });
    const box = await find.boundingBox();
    assert.ok(box.height >= 48 && box.width >= 270);
    await find.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.play-picker')).toHaveCount(0);
    await expect(page.locator('#people-screen').getByRole('searchbox', { name: placeholder })).toBeVisible();
    await page.goBack();
    await expect(page.locator('#home-screen')).toBeVisible();
    assert.equal(await page.evaluate(() => window.playEntryFixture.calls.includes('challenge_friend')), false);
  }
});

test('Back from Play player search restores the previous People tab on the same route', async t => {
  const page = await setup(t, 'discovery&recent#/people');
  const people = page.locator('#people-screen');
  const requests = people.locator('.social-tabs').getByRole('button', { name: /^Requests/ });
  await requests.click();
  await expect(requests).toHaveAttribute('aria-pressed', 'true');
  await open(page);
  await page.locator('[data-topic=els90]').click();
  await page.locator('.play-action--challenge').click();
  const sheet = page.locator('.play-friends');
  await sheet.getByRole('searchbox').fill('missing');
  await sheet.getByRole('button', { name: 'Find a player' }).click();
  await expect(people.getByRole('searchbox', { name: 'Search name or username' })).toBeVisible();
  await page.goBack();
  await expect(requests).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.play-picker')).toHaveCount(0);
});

test('the challenge distinguishes a slow or failed friends list from an empty one and allows retry', async t => {
  const page = await setup(t, 'discovery&recent&pendingFriends');
  await open(page);
  await page.locator('[data-topic=els90]').click();
  await page.locator('.play-action--challenge').click();
  const sheet = page.locator('.play-friends');
  await expect(sheet.getByRole('status')).toContainText('Loading');
  await expect(sheet.getByRole('button', { name: 'Find a player' })).toHaveCount(0);
  await page.evaluate(() => window.playEntryFixture.rejectFriends());
  await expect(sheet.getByRole('alert')).toBeVisible();
  await expect(sheet.getByText('Add a friend to start a challenge.')).toHaveCount(0);
  await sheet.getByRole('button', { name: 'Retry' }).click();
  await expect(sheet.locator('.play-friend')).toHaveCount(2);
  await expect(sheet.getByRole('alert')).toHaveCount(0);
  await expect(sheet.getByRole('button', { name: 'Find a player' })).toHaveCount(0);
});

test('a topic-first challenge keeps the set, respects offline friends and does not send on selection', async t => {
  const page = await setup(t, 'discovery&recent');
  await open(page);
  await page.locator('[data-topic=els90]').click();
  await page.locator('.play-action--challenge').click();
  const sheet = page.locator('.play-picker');
  await sheet.getByRole('searchbox').fill('@missing');
  await expect(sheet.getByRole('status')).toHaveText('No matching friends.');
  const find = sheet.getByRole('button', { name: 'Find a player' });
  await expect(find).toBeVisible();
  await sheet.getByRole('searchbox').fill('@lay');
  await expect(find).toHaveCount(0);
  await expect(sheet.locator('.play-friend')).toHaveCount(1);
  await sheet.locator('.play-friend').click();
  const invite = page.locator('.social-dialog--challenge');
  await expect(invite.locator('.challenge-topic-label')).toHaveText('ELS 90');
  await expect(invite.locator('.social-challenge-groups,.social-challenge-topics')).toHaveCount(0);
  await expect(invite.getByRole('button',{name:/Play live/})).toBeDisabled();
  await expect(invite.getByRole('button',{name:/Play anytime/})).toHaveAttribute('aria-pressed','true');
  await page.keyboard.press('Escape');
  await expect(invite).toHaveCount(0);
  await expect(sheet.getByRole('searchbox')).toHaveValue('@lay');
  await sheet.getByRole('button',{name:'Back'}).click();
  await expect(sheet.locator('.play-row.is-open strong')).toHaveText('ELS 90');
  assert.equal(await page.evaluate(()=>window.playEntryFixture.calls.includes('challenge_friend')),false);
});

test('a delayed live invitation cannot close the next Play menu after browser Back', async t => {
  const page = await setup(t, 'discovery&recent');
  await open(page);
  await page.locator('[data-topic=els90]').click();
  await page.locator('.play-action--challenge').click();
  await page.locator('.play-friend').filter({ hasText: 'Akmal' }).click();
  const invite = page.locator('.social-dialog--challenge');
  await invite.getByRole('button', { name: /Play live/ }).click();
  await invite.getByRole('button', { name: 'Send challenge' }).click();
  await expect.poll(() => page.evaluate(() => window.playEntryFixture.calls.includes('challenge_friend'))).toBe(true);
  await page.goBack();
  await expect(page.locator('.play-picker')).toHaveCount(0);
  await open(page);
  await page.locator('[data-topic=geography]').click();
  await page.evaluate(() => window.playEntryFixture.completeLiveInvite());
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await expect(page.locator('[data-topic=geography]')).toHaveAttribute('aria-expanded', 'true');
  await close(page);
  await expect.poll(() => page.evaluate(() => history.state?.playPicker)).toBeUndefined();
});

test('a catalogue change cannot broaden a custom mix while editing', async t => {
  const page = await setup(t, 'discovery');
  await open(page);
  await page.locator('[data-topic=els]').click();
  await page.locator('[data-topic=els90]').click();
  await page.getByRole('button',{name:'Mix subtopics'}).click();
  await page.getByRole('checkbox',{name:'ELS 120',exact:true}).check();
  await page.evaluate(()=>window.playEntryFixture.refreshTopics('els120'));
  await expect(page.getByRole('alert')).toContainText('choose again');
  await expect(page.locator('.play-actions, .play-picker__start')).toHaveCount(0);
  await page.getByRole('button',{name:'Mix subtopics'}).click();
  await expect(page.getByRole('checkbox',{name:'ELS 120'})).toHaveCount(0);
  await page.getByRole('checkbox',{name:'ELS 90',exact:true}).check();
  await page.getByRole('button',{name:'Done'}).click();
  await expect(page.locator('.play-row.is-open strong')).toHaveText('ELS 90');
});

test('Telegram Play preserves the picker history entry, consumes the launch once and closes with Back', async t => {
  const page = await setup(t, 'discovery&recent&startapp=o_live');
  await expect(page.locator('.play-picker')).toBeVisible();
  assert.equal(new URL(page.url()).searchParams.has('startapp'), false);
  await page.goBack();
  await expect(page.locator('.play-picker')).toHaveCount(0);
  await expect(page.locator('.discovery-nav__play')).toBeVisible();
  await open(page);
  await close(page);
});

test('Telegram shortcuts open their exact app destinations on a slow connection', async t => {
  const page = await setup(t, 'discovery&recent');
  for (const [route, selector] of Object.entries({
    bot_tournaments: '#tournaments-screen', bot_rankings: '#rankings-screen', bot_settings: '#settings-screen',
    bot_challenges: '#saved-challenges-screen', bot_season: '#season-screen', bot_people: '#people-screen',
    bot_practice: '.play-picker', bot_topics: '#topics-screen',
  })) {
    await page.goto(`${base}/tests/play-entry-harness.html?discovery&recent&startapp=${route}`);
    await expect(page.locator(selector)).toBeVisible();
    assert.equal(new URL(page.url()).searchParams.has('startapp'), false);
  }
});

test('players can undo a Telegram mute and edit Tashkent quiet hours on a narrow phone', async t => {
  const page = await setup(t, 'discovery&recent', { width: 320, height: 660 });
  await page.goto(`${base}/tests/play-entry-harness.html?discovery&recent&botMute&startapp=bot_settings`);
  const master = page.getByRole('switch', { name: 'Allow alerts', exact: true });
  await expect(master).toBeVisible();
  await expect(master).not.toBeChecked();
  await master.check();
  const times = page.locator('.settings-quiet-hours select');
  await expect(times).toHaveCount(2);
  await expect(times.first().locator('option:checked')).toHaveText('22:00');
  await expect(times.last().locator('option:checked')).toHaveText('07:00');
  await expect(times.first().locator('option[value="2"]')).toHaveJSProperty('disabled', true);
  await times.first().selectOption({label: '23:00'});
  await expect.poll(() => page.evaluate(() => window.playEntryFixture.botPreferences.quietHoursStart)).toBe(18);
  assert.ok(await times.last().evaluate(el => el.getBoundingClientRect().right <= innerWidth));
  await page.getByRole('switch', { name: 'Quiet hours', exact: true }).uncheck();
  await expect(times).toHaveCount(0);
});
