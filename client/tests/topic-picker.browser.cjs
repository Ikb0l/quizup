const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');

const base = process.env.CLIENT_TEST_URL || 'http://127.0.0.1:5303';
const browserOptions = process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {};
const evidenceDir = process.env.TOPIC_PICKER_EVIDENCE_DIR;
if (evidenceDir) fs.mkdirSync(evidenceDir, { recursive: true });
const artwork = ['Matematika', 'Kimyo', 'Biologiya', 'Fizika'].map(name => {
  const file = path.resolve(__dirname, `../../output/category-images-uz-20260927/upload/${name}.jpg`);
  return fs.existsSync(file) ? `data:image/jpeg;base64,${fs.readFileSync(file).toString('base64')}` : '';
});

async function openPicker(browser, viewport, params = '') {
  const page = await browser.newPage({ viewport, hasTouch: viewport.width < 700, reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(covers => { window.topicPickerArtwork = covers; }, artwork);
  await page.goto(`${base}/tests/topic-picker-harness.html?${params}`);
  await page.getByRole('button', { name: 'Open play', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await expect.poll(() => page.locator('.play-picker-backdrop').evaluate(backdrop => getComputedStyle(backdrop).opacity)).toBe('1');
  return { page, errors };
}

async function layout(page) {
  return page.evaluate(() => {
    const dialog = document.querySelector('.play-picker');
    const header = document.querySelector('.play-picker__header');
    const body = document.querySelector('.play-picker__body');
    const cards = [...document.querySelectorAll('.play-picker__topic-choice')];
    const rect = element => ({ top: element.getBoundingClientRect().top, bottom: element.getBoundingClientRect().bottom, width: element.getBoundingClientRect().width, height: element.getBoundingClientRect().height });
    return {
      dialog: rect(dialog), header: rect(header), body: rect(body),
      scrollHeight: body.scrollHeight, clientHeight: body.clientHeight,
      columns: getComputedStyle(document.querySelector('.play-picker__topics')).gridTemplateColumns.split(' ').length,
      documentWidth: document.documentElement.scrollWidth,
      bodyOverflow: body.scrollWidth > body.clientWidth + 1,
      cards: cards.map(card => ({ ...rect(card), textFits: card.querySelector('strong').scrollWidth <= card.querySelector('strong').clientWidth + 1, fullNameVisible: card.querySelector('strong').scrollHeight <= card.querySelector('strong').clientHeight + 1, artwork: rect(card.querySelector('.topic-art')), radius: getComputedStyle(card).borderRadius })),
    };
  });
}

test('cached topics remain usable during refresh or a transient catalogue failure', async t => {
  const browser = await chromium.launch({ headless: true, ...browserOptions });
  t.after(() => browser.close());
  for (const state of ['refreshing', 'error']) {
    const { page, errors } = await openPicker(browser, { width: 390, height: 844 }, `selected=4&cached&${state}`);
    const start = page.getByRole('button', { name: 'Find opponent', exact: true });
    await expect(start).toBeEnabled(); await start.click();
    assert.equal(await page.evaluate(() => window.topicPickerFixture.calls.length), 1);
    assert.deepEqual(errors, []); await page.close();
  }
});

test('topic cards stay compact and the picker stays bounded as the catalogue grows', async t => {
  const browser = await chromium.launch({ headless: true, ...browserOptions });
  t.after(() => browser.close());
  const metrics = [];
  for (const viewport of [{ width: 320, height: 568 }, { width: 340, height: 568 }, { width: 390, height: 844 }, { width: 520, height: 800 }, { width: 844, height: 390 }, { width: 1280, height: 800 }]) {
    for (const count of [9, 40]) {
      const { page, errors } = await openPicker(browser, viewport, `count=${count}`);
      await expect(page.locator('.play-picker__topic-choice')).toHaveCount(4);
      await page.getByRole('button', { name: 'All topics', exact: true }).click();
      await expect(page.locator('.play-picker__topic-choice')).toHaveCount(count);
      const actual = await layout(page);
      const context = `${viewport.width}x${viewport.height}, ${count} topics`;
      assert.deepEqual(errors, [], context);
      assert.ok(actual.dialog.top >= 12 && actual.dialog.bottom <= viewport.height + 1 && actual.dialog.height <= 600, `${context}: dialog outside its bounds: ${JSON.stringify(actual.dialog)}`);
      assert.equal(actual.columns, viewport.width < 340 ? 1 : 2, `${context}: responsive card columns`);
      assert.ok(actual.documentWidth <= viewport.width + 1 && !actual.bodyOverflow, `${context}: horizontal overflow`);
      assert.ok(actual.cards.every(card => card.height >= 44 && card.height <= 78 && card.textFits && card.artwork.width === 44 && card.artwork.height === 44 && parseFloat(card.radius) >= 10), `${context}: cards lost their readable compact layout`);
      if (count === 9) assert.ok(actual.cards.every(card => card.fullNameVisible), `${context}: actual topic names were truncated`);
      await expect(page.getByRole('button', { name: 'Close', exact: true })).toBeInViewport();
      if (count === 40) {
        assert.ok(actual.scrollHeight > actual.clientHeight, `${context}: growing topic list must scroll internally`);
        await page.locator('.play-picker__body').evaluate(body => { body.scrollTop = body.scrollHeight; });
        await expect(page.locator('.play-picker__topic-choice').last()).toBeInViewport();
        assert.deepEqual((await layout(page)).header, actual.header, `${context}: header scrolled with the list`);
      }
      metrics.push({ viewport, count, dialog: actual.dialog, columns: actual.columns, contentHeight: actual.scrollHeight, scrollAreaHeight: actual.clientHeight });
      if (evidenceDir && count === 9 && [320, 390, 1280].includes(viewport.width)) await page.screenshot({ path: path.join(evidenceDir, `topic-picker-${viewport.width}x${viewport.height}.png`) });
      await page.close();
    }
  }
  if (evidenceDir) fs.writeFileSync(path.join(evidenceDir, 'layout-metrics.json'), JSON.stringify(metrics, null, 2));
});

test('selected topics are revealed on Change, keyboard focus stays visible, and selection confirms once', async t => {
  const browser = await chromium.launch({ headless: true, ...browserOptions });
  t.after(() => browser.close());
  const { page, errors } = await openPicker(browser, { width: 390, height: 844 }, 'count=40&selected=32');
  await page.getByRole('button', { name: 'Change', exact: true }).click();
  const selected = page.locator('.play-picker__topic-choice[aria-pressed="true"]');
  await expect(selected.locator('strong')).toHaveText('Practice topic 33');
  await expect(selected).toBeFocused();
  await expect(selected).toBeInViewport();
  assert.ok(await page.locator('.play-picker__body').evaluate(body => body.scrollTop > 0), 'selected topic was not revealed');
  const appearance = await selected.evaluate(card => ({ background: getComputedStyle(card).backgroundColor, border: getComputedStyle(card).borderColor }));
  const unselected = await page.locator('.play-picker__topic-choice[aria-pressed="false"]').first().evaluate(card => ({ background: getComputedStyle(card).backgroundColor, border: getComputedStyle(card).borderColor }));
  assert.notDeepEqual(appearance, unselected, 'selected topic has no visual distinction');
  await page.getByRole('button', { name: 'Close', exact: true }).focus();
  await page.keyboard.press('Shift+Tab');
  const last = page.locator('.play-picker__topic-choice').last();
  await expect(last).toBeFocused();
  await expect(last).toBeInViewport();
  assert.equal(await last.evaluate(card => card.matches(':focus-visible') && parseFloat(getComputedStyle(card).outlineWidth) >= 2), true, 'keyboard focus is not visible');
  await page.keyboard.press('Enter');
  await expect(page.locator('.play-picker__topic-identity > strong')).toHaveText('Practice topic 40');
  await expect(page.getByRole('button', { name: 'Change', exact: true })).toBeFocused();
  assert.equal(await page.locator('.play-picker__body').evaluate(body => body.scrollTop), 0, 'new setup opened scrolled past its topic');
  await page.getByRole('button', { name: 'Practice', exact: true }).click();
  await page.getByRole('button', { name: 'Start practice', exact: true }).dblclick();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  assert.deepEqual(await page.evaluate(() => window.topicPickerFixture.calls), [{ parentCategory: 'topic-39', subcategories: [], allInCategory: true, mode: 'practice' }]);
  await expect(page.getByRole('button', { name: 'Open play', exact: true })).toBeFocused();
  assert.deepEqual(errors, []);
});

test('long translated topics, shrinking visual viewports, and expanded setup keep controls accessible', async t => {
  const browser = await chromium.launch({ headless: true, ...browserOptions });
  t.after(() => browser.close());
  const { page, errors } = await openPicker(browser, { width: 340, height: 568 }, 'count=40&long=1&lang=uz');
  await expect(page.getByRole('dialog')).toHaveAccessibleName('Mavzu tanlang');
  await page.getByRole('button', { name: 'Barcha mavzular', exact: true }).click();
  const actual = await layout(page);
  assert.ok(actual.cards.every(card => card.textFits && card.height <= 78), 'long names expanded cards');
  await page.evaluate(() => {
    Object.defineProperty(window.visualViewport, 'height', { configurable: true, value: 300 });
    visualViewport.dispatchEvent(new Event('resize'));
  });
  await expect.poll(() => page.locator('.play-picker').evaluate(dialog => dialog.getBoundingClientRect().bottom)).toBeLessThanOrEqual(301);
  await expect(page.locator('.play-picker__close')).toBeInViewport();
  await page.locator('.play-picker__body').evaluate(body => { body.scrollTop = body.scrollHeight; });
  await expect(page.locator('.play-picker__topic-choice').last()).toBeInViewport();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Open play', exact: true })).toBeFocused();
  await page.close();

  const setup = await openPicker(browser, { width: 667, height: 375 }, 'selected=4');
  await setup.page.getByRole('button', {name:'Change subtopics',exact:true}).click();
  await expect(setup.page.locator('.play-subtopics-browser__option')).toHaveCount(25);
  await expect(setup.page.getByRole('button',{name:'Done',exact:true})).toBeInViewport();
  await expect(setup.page.getByRole('button',{name:'Back',exact:true})).toBeInViewport();
  await setup.page.locator('.play-picker__body').evaluate(list => { list.scrollTop = list.scrollHeight; });
  await setup.page.locator('.play-subtopics-browser__option').last().click();
  await setup.page.getByRole('button',{name:'Done',exact:true}).click();
  await expect(setup.page.locator('.play-subtopics-summary strong')).toHaveText('Practice chapter 24');
  await setup.page.locator('.play-picker__start').click();
  assert.deepEqual(await setup.page.evaluate(() => window.topicPickerFixture.calls), [{ parentCategory: 'topic-4', subcategories: ['child-23'], allInCategory: false, mode: 'ranked', ratingMode: 'global' }]);
  assert.deepEqual([...errors, ...setup.errors], []);
});

test('mixed policies require an explicit rating choice and disclose the filtered topic count', async t => {
  const browser = await chromium.launch({ headless: true, ...browserOptions });
  t.after(() => browser.close());
  for (const viewport of [{ width: 320, height: 568 }, { width: 1280, height: 800 }]) {
    const { page, errors } = await openPicker(browser, viewport, 'selected=4&mixed=1');
    const start = page.getByRole('button', { name: 'Find opponent', exact: true });
    await expect(start).toBeDisabled();
    const choice = page.locator('.play-picker__rating-choice select');
    await expect(choice).toHaveValue('');
    await choice.selectOption('topic');
    await expect(start).toBeEnabled();
    await expect(page.locator('.play-picker__rating-choice small')).toContainText('8');
    await expect(start).toBeInViewport();
    await expect(page.locator('.play-picker__close')).toBeInViewport();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'rating choices overflow the viewport');
    await start.click();
    assert.deepEqual(await page.evaluate(() => window.topicPickerFixture.calls), [{ parentCategory: 'topic-4', subcategories: [], allInCategory: true, mode: 'ranked', ratingMode: 'topic' }]);
    assert.deepEqual(errors, []);
    await page.close();
  }
});

test('explicit mixed subtopics send only the advertised rating selection', async t => {
  const browser = await chromium.launch({ headless: true, ...browserOptions });
  t.after(() => browser.close());
  const { page, errors } = await openPicker(browser, { width: 320, height: 568 }, 'selected=4&mixed=1');
  await page.getByRole('button',{name:'Change subtopics',exact:true}).click();
  for (const number of [1, 2, 3]) await page.getByRole('checkbox', { name: `Practice chapter ${number}`, exact: true }).click();
  await page.getByRole('button',{name:'Done',exact:true}).click();
  await page.locator('.play-picker__rating-choice select').selectOption('topic');
  await expect(page.locator('.play-picker__rating-choice small')).toContainText('1');
  await page.getByRole('button', { name: 'Find opponent', exact: true }).click();
  assert.deepEqual(await page.evaluate(() => window.topicPickerFixture.calls), [{ parentCategory: 'topic-4', subcategories: ['child-1'], allInCategory: false, mode: 'ranked', ratingMode: 'topic' }]);
  assert.deepEqual(errors, []);
});

test('empty, loading and failed topic states stay bounded and can close or retry', async t => {
  const browser = await chromium.launch({ headless: true, ...browserOptions });
  t.after(() => browser.close());
  for (const params of ['count=0', 'loading=1', 'error=1']) {
    const { page, errors } = await openPicker(browser, { width: 320, height: 568 }, params);
    await expect(page.locator('.play-picker__notice')).toBeVisible();
    await expect(page.locator('.play-picker__start')).toHaveCount(0);
    if (params === 'error=1') {
      await page.getByRole('button', { name: 'Retry', exact: true }).click();
      assert.deepEqual(await page.evaluate(() => window.topicPickerFixture.calls), ['retry']);
    }
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Open play', exact: true })).toBeFocused();
    assert.deepEqual(errors, [], params);
    await page.close();
  }
});

test('four quick choices rank live families with a global topic first and open the same setup', async t => {
  const browser = await chromium.launch({ headless: true, ...browserOptions });
  t.after(() => browser.close());
  for (const viewport of [{width:320,height:568},{width:390,height:844},{width:1280,height:800}]) {
    const { page, errors } = await openPicker(browser, viewport, 'active=1&featured=1');
    const cards = page.locator('.play-picker__topic-choice');
    await expect(cards).toHaveCount(4);
    await expect(cards.first().locator('strong')).toHaveText('Quiz');
    assert.deepEqual(await cards.locator('strong').allTextContents(), ['Quiz','English Grammar','Kimyo','Fizika']);
    await expect(cards.first().locator('small')).toHaveText('Global MMR');
    await expect(page.getByRole('searchbox')).toHaveCount(0);
    await expect(page.locator('.play-picker__eyebrow, .play-picker__live')).toHaveCount(0);
    for (const card of await cards.all()) await expect(card).toBeInViewport();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
    await cards.last().click();
    await expect(page.locator('.play-picker__topic-identity > strong')).toHaveText('Fizika');
    await page.getByRole('button',{name:'Practice',exact:true}).click();
    await page.getByRole('button',{name:'Start practice',exact:true}).click();
    assert.equal(await page.evaluate(()=>window.topicPickerFixture.calls[0].parentCategory),'topic-3');
    assert.deepEqual(errors,[]);await page.close();
  }
});

test('browse, search and return preserve play when activity is empty, unavailable or sampled', async t => {
  const browser = await chromium.launch({ headless:true, ...browserOptions });t.after(()=>browser.close());
  for (const query of ['', 'activityError=1', 'active=1&sampled=1']) {
    const {page,errors}=await openPicker(browser,{width:390,height:844},query);
    await expect(page.locator('.play-picker__topic-choice')).toHaveCount(4);
    await expect(page.locator('.play-picker__live-empty')).toHaveCount(0);
    await page.getByRole('button',{name:'All topics',exact:true}).click();
    await expect(page.getByRole('heading', { name: 'All topics', exact: true })).toBeFocused();
    await expect(page.getByRole('searchbox')).not.toBeFocused();
    await page.getByRole('searchbox').click();
    await expect(page.getByRole('searchbox')).toBeFocused();
    await page.getByRole('searchbox').fill('kim');
    await expect(page.locator('.play-picker__topic-choice')).toHaveCount(1);
    await expect(page.locator('.play-picker__topic-choice strong')).toHaveText('Kimyo');
    await page.getByRole('searchbox').fill('does not exist');
    await expect(page.locator('.play-picker__catalogue [role="status"]')).toHaveText('No topics match your search.');
    await page.getByRole('button',{name:'Back',exact:true}).click();
    await expect(page.locator('.play-picker__topic-choice')).toHaveCount(4);
    await expect(page.getByRole('button',{name:'All topics',exact:true})).toBeFocused();
    await page.locator('.play-picker__topic-choice').first().click();
    await expect(page.locator('.play-picker__start')).toBeEnabled();
    assert.deepEqual(errors,[]);await page.close();
  }
});

test('a small catalogue stays honest without filler cards or an unnecessary browse action', async t => {
  const browser = await chromium.launch({headless:true,...browserOptions});t.after(()=>browser.close());
  const {page,errors}=await openPicker(browser,{width:320,height:568},'count=3');
  await expect(page.locator('.play-picker__topic-choice')).toHaveCount(3);
  await expect(page.getByRole('button',{name:'All topics',exact:true})).toHaveCount(0);
  await expect(page.getByRole('searchbox')).toHaveCount(0);
  await expect(page.locator('.play-picker__topic-choice').last()).toBeInViewport();
  assert.deepEqual(errors,[]);
});

test('zero and single subtopics need no selection control and keep valid default match scope', async t => {
  const browser = await chromium.launch({headless:true,...browserOptions});t.after(()=>browser.close());
  for (const children of [0,1]) {
    const {page,errors}=await openPicker(browser,{width:320,height:568},`selected=4&children=${children}&levels=1`);
    await expect(page.locator('.play-subtopics, .play-subtopics-summary, details, input[type="checkbox"]')).toHaveCount(0);
    await expect(page.locator('.play-picker__topic-identity > strong')).toHaveText('English Grammar');
    if (children) await expect(page.locator('.play-picker__topic-identity > span')).toHaveText('Beginner');
    await page.getByRole('button',{name:'Find opponent',exact:true}).click();
    assert.deepEqual(await page.evaluate(()=>window.topicPickerFixture.calls),[{parentCategory:'topic-4',subcategories:[],allInCategory:true,mode:'ranked',ratingMode:'global'}]);
    assert.deepEqual(errors,[]);await page.close();
  }
});

test('small subtopic sets open from the whole summary and use large accessible checkbox rows', async t => {
  const browser = await chromium.launch({headless:true,...browserOptions});t.after(()=>browser.close());
  for (const [children, width] of [[2,320],[3,390],[5,320],[3,1280]]) {
    const {page,errors}=await openPicker(browser,{width,height:width===1280?800:568},`selected=4&children=${children}&levels=1`);
    const change = page.getByRole('button',{name:'Change subtopics',exact:true});
    await expect(page.getByRole('checkbox')).toHaveCount(0);
    await expect(page.locator('.play-subtopics-summary strong')).toHaveText('All subtopics');
    await page.locator('.play-picker__topic > .topic-art img').evaluate(img=>img.decode());
    const artwork = await page.locator('.play-picker__topic > .topic-art img').getAttribute('src');
    const entry = await change.boundingBox();
    assert.ok(entry.height>=64 && entry.width>=260, 'summary is not a large target');
    await change.click({position:{x:12,y:12}}); // Far from the Change text.
    await expect(page.getByRole('dialog')).toHaveAccessibleName('Choose subtopics');
    await expect(page.getByRole('searchbox')).toHaveCount(0);
    await expect(page.getByText('Select one or more.',{exact:true})).toBeVisible();
    const choices = page.getByRole('group',{name:'Subtopics',exact:true});
    const all = choices.getByRole('checkbox',{name:'All subtopics',exact:true});
    const beginner = choices.getByRole('checkbox',{name:'Beginner',exact:true});
    const intermediate = choices.getByRole('checkbox',{name:'Intermediate',exact:true});
    await expect(all).toBeChecked();
    await expect(choices.getByRole('checkbox')).toHaveCount(children+1);
    const rows = await page.locator('.play-subtopics-browser__option').evaluateAll(rows=>rows.map(row=>({height:row.getBoundingClientRect().height,width:row.getBoundingClientRect().width})));
    assert.ok(rows.every(row=>row.height>=56 && row.width>=260), 'checkbox rows are too small');
    // Clicking the text and blank space works, not only the checkbox itself.
    await page.locator('.play-subtopics-browser__name').getByText('Beginner',{exact:true}).click();
    await intermediate.focus(); await page.keyboard.press('Space');
    await expect(beginner).toBeChecked(); await expect(intermediate).toBeChecked();
    await expect(all).not.toBeChecked();
    await expect(page.getByRole('button',{name:'Done',exact:true})).toBeInViewport();
    await page.getByRole('button',{name:'Done',exact:true}).click();
    await expect(change).toBeFocused();
    await expect(page.locator('.play-subtopics-summary strong')).toHaveText('Beginner + Intermediate');
    await expect(page.locator('.play-picker__topic-identity > strong')).toHaveText('English Grammar');
    await expect(page.locator('.play-picker__topic > .topic-art img')).toHaveAttribute('src',artwork);
    assert.deepEqual(await page.evaluate(()=>window.topicPickerFixture.calls),[]);
    await change.click();
    await expect(beginner).toBeChecked(); await expect(intermediate).toBeChecked();
    await beginner.click(); await intermediate.click();
    await expect(all).toBeChecked();
    const beginnerRow = page.locator('.play-subtopics-browser__option').filter({has:page.getByRole('checkbox',{name:'Beginner',exact:true})});
    const rowBox = await beginnerRow.boundingBox();
    await beginnerRow.click({position:{x:rowBox.width-12,y:28}});
    await expect(beginner).toBeChecked();
    await page.getByRole('button',{name:'Done',exact:true}).click();
    await page.getByRole('button',{name:'Practice',exact:true}).click();
    await expect(page.locator('.play-subtopics-summary strong')).toHaveText('Beginner');
    await expect(page.locator('.play-picker__start')).toBeInViewport();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await page.getByRole('button',{name:'Start practice',exact:true}).click();
    assert.deepEqual(await page.evaluate(()=>window.topicPickerFixture.calls),[{parentCategory:'topic-4',subcategories:['child-0'],allInCategory:false,mode:'practice'}]);
    assert.deepEqual(errors,[]);await page.close();
  }
});

test('large subtopic search preserves hidden selections and returns focus without starting a match', async t => {
  const browser = await chromium.launch({headless:true,...browserOptions});t.after(()=>browser.close());
  for (const viewport of [{width:320,height:568},{width:1280,height:800}]) {
    const {page,errors}=await openPicker(browser,viewport,'selected=4&children=60');
    const change = page.getByRole('button',{name:'Change subtopics',exact:true});
    await change.click();
    await expect(page.getByRole('dialog')).toHaveAccessibleName('Choose subtopics');
    await expect(page.getByRole('button',{name:'Back',exact:true})).toBeFocused();
    await page.getByRole('searchbox').fill('chapter 1');
    await page.getByRole('checkbox',{name:'Practice chapter 1',exact:true}).click();
    await page.getByRole('searchbox').fill('chapter 24');
    await page.getByRole('checkbox',{name:'Practice chapter 24',exact:true}).click();
    await expect(page.locator('.play-subtopics-browser__selection')).toHaveText('2 selected');
    await page.getByRole('searchbox').fill('missing');
    await expect(page.getByText('No subtopics match your search.',{exact:true})).toBeVisible();
    await page.getByRole('button',{name:'Done',exact:true}).click();
    await expect(change).toBeFocused();
    await expect(page.locator('.play-subtopics-summary strong')).toHaveText('Practice chapter 1 + Practice chapter 24');
    assert.deepEqual(await page.evaluate(()=>window.topicPickerFixture.calls),[]);
    await change.click();
    await expect(page.getByRole('searchbox')).toHaveValue('');
    await expect(page.getByRole('checkbox',{name:'Practice chapter 1',exact:true})).toBeChecked();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveAccessibleName('Play');
    await expect(change).toBeFocused();
    await change.click();
    await page.getByRole('checkbox',{name:'All subtopics',exact:true}).click();
    await page.getByRole('button',{name:'Back',exact:true}).click();
    await expect(page.locator('.play-subtopics-summary strong')).toHaveText('All subtopics');
    await page.getByRole('button',{name:'Find opponent',exact:true}).click();
    assert.deepEqual(await page.evaluate(()=>window.topicPickerFixture.calls),[{parentCategory:'topic-4',subcategories:[],allInCategory:true,mode:'ranked',ratingMode:'global'}]);
    assert.deepEqual(errors,[]);await page.close();
  }
});
