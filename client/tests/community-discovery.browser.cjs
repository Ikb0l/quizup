const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.CLIENT_TEST_URL || 'http://127.0.0.1:5301';
async function setup(t, hash = '#/activity', query = '') {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.goto(base + '/tests/community-harness.html?' + query + hash);
  await expect(page.locator('.community-page')).toBeVisible();
  return page;
}
const reads = page => page.evaluate(() => window.communityFixture.calls.filter(call => call.name === 'community_read' && call.payload.view === 'feed').length);

test('likes, saves and background refreshes keep the feed still and preserve its photos', async t => {
  const page = await setup(t, '#/activity', 'photos');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(page.locator('.community-post')).toHaveCount(20);
  await page.evaluate(() => document.fonts.ready);
  const post = page.locator('.community-post').first();
  await expect(post.locator('.community-gallery img').first()).toBeVisible();
  await page.evaluate(() => { window.communityFixture.feedDelayMs = 600; });
  for (const action of ['Like', 'Save']) {
    const button = post.locator(action === 'Like' ? '.community-like' : '.community-bookmark');
    await button.scrollIntoViewIfNeeded();
    const before = await post.boundingBox();
    const src = await post.locator('.community-gallery img').first().getAttribute('src');
    const count = await reads(page);
    await button.click();
    await expect(button).toBeEnabled();
    assert.equal(await reads(page), count, action + ' must not reload the feed');
    assert.equal(await page.locator('.community-pull').getAttribute('data-refreshing'), 'false', action + ' shows the page refresh indicator');
    assert.equal(await page.locator('.community-pull').evaluate(el => el.getBoundingClientRect().height), 0);
    const during = await post.boundingBox();
    assert.ok(Math.abs(during.y - before.y) < 1 && Math.abs(during.height - before.height) < 1, action + ' shifts the feed');
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    const after = await post.boundingBox();
    assert.ok(Math.abs(after.y - before.y) < 1 && Math.abs(after.height - before.height) < 1, action + ' shifts the refreshed post');
    assert.equal(await post.locator('.community-gallery img').first().getAttribute('src'), src, action + ' reloads the photo');
  }
  const count = await reads(page);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect.poll(() => reads(page)).toBeGreaterThan(count);
  await expect(page.locator('.community-pull')).toHaveAttribute('data-refreshing', 'false');
  await expect(page.locator('.community-pull')).toHaveCSS('height', '0px');
});
async function touch(page, points, finish = 'touchEnd') {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: points[0][0], y: points[0][1] }] });
  for (const [x, y] of points.slice(1)) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] });
  if (finish) await cdp.send('Input.dispatchTouchEvent', { type: finish, touchPoints: [] });
  return cdp;
}

test('pull-to-refresh needs a deliberate release, ignores cancelled and horizontal gestures, and runs once', async t => {
  const page = await setup(t);
  await expect(page.locator('.community-post')).toHaveCount(20);
  await page.evaluate(() => document.fonts.ready);
  const initial = await reads(page);
  // The empty gutter belongs to the scroll container, rather than an interactive control.
  await touch(page, [[3, 210], [3, 230], [3, 270]]);
  assert.equal(await reads(page), initial);
  await touch(page, [[3, 210], [80, 220], [100, 390]]);
  assert.equal(await reads(page), initial);
  await touch(page, [[3, 210], [3, 230], [3, 410]], 'touchCancel');
  assert.equal(await reads(page), initial);
  await page.evaluate(() => { window.communityFixture.feedDelayMs = 700; });
  const cdp = await touch(page, [[3, 210], [3, 230], [3, 410]], null);
  await expect(page.locator('.community-pull')).toHaveAttribute('data-armed', 'true');
  assert.equal(await reads(page), initial, 'No request before release');
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(page.locator('.community-pull')).toHaveAttribute('data-refreshing', 'true');
  await touch(page, [[3, 210], [3, 230], [3, 410]]);
  await expect.poll(() => reads(page)).toBe(initial + 1);
  await expect(page.locator('.community-pull')).toHaveAttribute('data-refreshing', 'false');
  const animation = await page.locator('.community-pull-ring').evaluate(el => getComputedStyle(el).animationName);
  assert.equal(animation, 'none');
  await page.locator('.community-page').evaluate(el => { el.scrollTop = 250; });
  await touch(page, [[3, 210], [3, 230], [3, 410]]);
  assert.equal(await reads(page), initial + 1, 'A gesture that starts mid-feed does not refresh');
});

test('refresh failure preserves posts and allows retry through the keyboard fallback', async t => {
  const page = await setup(t);
  await expect(page.locator('.community-post')).toHaveCount(20);
  await page.evaluate(() => { window.communityFixture.failFeedOnce = true; });
  const refresh = page.locator('.community-keyboard-refresh');
  await refresh.focus(); await expect(refresh).toBeVisible(); await refresh.press('Enter');
  await expect(page.getByRole('alert')).toContainText('Couldn’t confirm the request.');
  await expect(page.locator('.community-post')).toHaveCount(20);
  await page.getByRole('alert').getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('community menu traps focus, dismisses with Escape and navigates without remaining open', async t => {
  const page = await setup(t);
  const trigger = page.locator('button.community-settings-menu');
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: 'Your community' });
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Shift+Tab');
  assert.equal(await page.evaluate(() => !!document.activeElement.closest('dialog')), true);
  await page.keyboard.press('Escape'); await expect(dialog).toHaveCount(0); await expect(trigger).toBeFocused();
  await trigger.click(); await dialog.getByRole('button', { name: 'Interests', exact: true }).click();
  await expect(page).toHaveURL(/#\/activity\/interests$/);
  await expect(page.locator('.community-interest-grid')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('Discover puts compact topic artwork before posts and people between posts; empty search is quiet', async t => {
  const page = await setup(t, '#/activity/discover');
  await expect(page.locator('.community-topic-suggestion')).toHaveCount(1);
  await expect(page.getByText('Learn something together', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Suggestions come from real topic activity', { exact: false })).toHaveCount(0);
  const order = await page.locator('.community-feed').evaluate(el => [...el.children].filter(node => node.matches('.community-post,.community-people-suggestions')).slice(0, 3).map(node => node.classList.contains('community-post') ? 'post' : 'people'));
  assert.deepEqual(order, ['post', 'post', 'people']);
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(page.locator('.community-search-idle')).toBeVisible();
  await expect(page.locator('.community-discovery,.community-post')).toHaveCount(0);
  await page.getByRole('searchbox', { name: 'Search post titles and text' }).fill('Moon');
  await page.locator('.community-search').getByRole('button', { name: 'Search', exact: true }).click();
  await expect(page.locator('.community-post')).toHaveCount(1);
  await expect(page.locator('.community-discovery')).toHaveCount(0);
});

test('interest search retains hidden selections, saves private follows and keeps 320px controls inside the screen', async t => {
  const page = await setup(t, '#/activity/interests');
  await page.setViewportSize({ width: 320, height: 800 });
  await page.getByRole('checkbox', { name: 'Science', exact: true }).check();
  await page.getByRole('searchbox', { name: 'Find a topic' }).fill('Learning topic 2');
  await expect(page.locator('.community-interest-option')).toHaveCount(1);
  await page.getByRole('checkbox', { name: 'Learning topic 2', exact: true }).check();
  await page.getByRole('searchbox', { name: 'Find a topic' }).fill('');
  await expect(page.getByRole('checkbox', { name: 'Science', exact: true })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: /Show my interests/ })).not.toBeChecked();
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(page.getByText('Your preferences are saved.', { exact: true })).toBeVisible();
  const saved = await page.evaluate(() => window.communityFixture.preferences);
  assert.equal(saved.followedTopicIds.length, 2); assert.equal(saved.discoverable, false); assert.deepEqual(saved.publicTopicIds, []);
  await expect(page.locator('.community-preferences-save')).toBeVisible();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
});

test('language sheet applies the chosen feed filter and restores focus without a native dropdown', async t => {
  const page = await setup(t);
  await page.setViewportSize({ width: 320, height: 800 });
  await expect(page.locator('.community-post')).toHaveCount(20);
  const filter = page.locator('.community-language-filter');
  await filter.click();
  const dialog = page.getByRole('dialog', { name: 'Language', exact: true });
  await expect(dialog.getByRole('button', { name: 'All languages', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await dialog.getByRole('button', { name: 'O‘zbekcha', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(filter).toBeFocused();
  await expect(filter).toContainText('O‘zbekcha');
  await expect.poll(() => page.evaluate(() => window.communityFixture.calls.filter(call => call.payload.view === 'feed').at(-1).payload.language)).toBe('uz');
  await expect(page.locator('.community-feed-toolbar select')).toHaveCount(0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
});

test('editing existing public interests does not silently expose privately followed topics', async t => {
  const page = await setup(t);
  await expect(page.locator('.community-post')).toHaveCount(20);
  await page.evaluate(() => {
    Object.assign(window.communityFixture.preferences, { discoverable: true, publicTopicIds: ['topic-1'], followedTopicIds: ['topic-1', '33333333-3333-4333-8333-333333333333'] });
    window.communityFixture.refresh();
  });
  await page.locator('button.community-settings-menu').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Interests', exact: true }).click();
  await expect(page.getByRole('checkbox', { name: 'Learning topic 1', exact: true })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: 'Science', exact: true })).not.toBeChecked();
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(page.getByText('Your preferences are saved.', { exact: true })).toBeVisible();
  assert.deepEqual(await page.evaluate(() => window.communityFixture.preferences.publicTopicIds), ['topic-1']);
});

test('retired interests do not block notification changes or leak into an edited selection', async t => {
  const page = await setup(t);
  await expect(page.locator('.community-post')).toHaveCount(20);
  await page.evaluate(() => {
    window.communityFixture.config.topics[2].communityEnabled = false;
    Object.assign(window.communityFixture.preferences, { discoverable: true, publicTopicIds: ['topic-1', 'topic-2'] });
    window.communityFixture.refresh(true);
  });
  await page.locator('button.community-settings-menu').click();
  await page.getByRole('button', { name: 'Community settings', exact: true }).click();
  await expect(page.locator('.community-notice')).toContainText('Learning topic 2');
  await page.getByRole('checkbox', { name: 'Comments on my posts', exact: true }).uncheck();
  const save = page.getByRole('button', { name: 'Save changes', exact: true });
  await save.click();
  await expect(page.getByText('Your preferences are saved.', { exact: true })).toBeVisible();
  const lastWrite = () => page.evaluate(() => window.communityFixture.calls.filter(c => c.payload.operation === 'preferences').at(-1).payload);
  const first = await lastWrite();
  assert.equal(first.publicTopicIds, undefined);
  assert.equal(first.notifications.comments, false);
  await page.locator('.community-shared-topics summary').click();
  await page.getByRole('checkbox', { name: 'Learning topic 3', exact: true }).check();
  await save.click();
  await expect(page.getByText('Your preferences are saved.', { exact: true })).toBeVisible();
  assert.deepEqual((await lastWrite()).publicTopicIds, ['topic-1', 'topic-3']);
});

test('interest search includes vocabulary aliases and skips discussion-only topics', async t => {
  const page = await setup(t, '#/activity/interests');
  await page.evaluate(() => {
    const fixture = window.communityFixture;
    Object.assign(fixture.config.topics[0], { categoryType: 'vocabulary', followable: true });
    Object.assign(fixture.config.topics[1], { name: 'Reserved topic', followable: false });
    fixture.refresh();
  });
  const search = page.getByRole('searchbox', { name: 'Find a topic' });
  await search.fill('Lug‘at');
  await expect(page.getByRole('checkbox', { name: 'Science', exact: true })).toBeVisible();
  await search.fill('Reserved topic');
  await expect(page.locator('.community-interest-option')).toHaveCount(0);
  await page.evaluate(() => {
    window.communityFixture.calls.length = 0;
    window.location.hash = '#/topics/topic-1/community';
  });
  await expect(page.locator('.topic-hero h1')).toHaveText('Reserved topic');
  await expect(page.locator('.topic-hero button, .topic-action--rankings')).toHaveCount(0);
  await expect(page.locator('.community-feed')).toBeVisible();
  assert.equal(await page.evaluate(()=>window.communityFixture.calls.some(call=>call.name==='get_category_mmr')), false);
});
