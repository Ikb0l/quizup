const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.CLIENT_TEST_URL || 'http://localhost:5301';

async function setup(t, hash = '#/home', lang = 'en') {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 320, height: 800 }, reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.goto(base + '/tests/community-harness.html?navigation&lang=' + lang + hash);
  return page;
}

test('Activity owns the community feed; the top bell owns unread counts and restores feed position', async t => {
  const page = await setup(t);
  const activity = page.locator('.discovery-nav').getByRole('button', { name: 'Activity', exact: true });
  await activity.click();
  await expect(page).toHaveURL(/#\/activity$/);
  await expect(activity).toHaveAttribute('aria-current', 'page');
  await expect(activity.locator('small')).toHaveCount(0);
  await expect(page.locator('.community-post')).toHaveCount(20);
  await page.getByRole('button', { name: 'Discover', exact: true }).click();
  await expect(page).toHaveURL(/#\/activity\/discover$/);
  const historyLength = await page.evaluate(() => history.length);
  await page.getByRole('button', { name: 'Following', exact: true }).click();
  assert.equal(await page.evaluate(() => history.length), historyLength);
  await page.evaluate(() => document.fonts.ready);
  await page.locator('.community-post').nth(4).scrollIntoViewIfNeeded();
  const scroll = await page.locator('.community-page').evaluate(el => el.scrollTop);
  await expect.poll(() => page.evaluate(() => history.state?.screenScroll?.['community:/activity'])).toBe(scroll);
  // Activate without scrolling the non-sticky header into view.
  await page.getByRole('button', { name: 'Notifications, 2 unread', exact: true }).evaluate(el => el.click());
  await expect(page).toHaveURL(/#\/notifications$/);
  await expect(page.getByRole('heading', { name: 'Notifications', exact: true })).toBeVisible();
  await expect(page.locator('.activity-item')).toHaveCount(2);
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.locator('.community-post')).toHaveCount(20);
  await expect.poll(() => page.locator('.community-page').evaluate(el => el.scrollTop)).toBe(scroll);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
});

test('notification destinations return to the inbox and marking read updates only the bell', async t => {
  const page = await setup(t, '#/activity');
  await page.getByRole('button', { name: 'Notifications, 2 unread' }).click();
  await page.getByRole('button', { name: /^View discussion:/ }).click();
  await expect(page.locator('.community-post--detail')).toBeVisible();
  await expect(page).toHaveURL(/#\/activity\/posts\/44444444-/);
  await expect(page.locator('.discovery-nav [aria-current="page"]')).toHaveText('Activity');
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page).toHaveURL(/#\/notifications$/);
  await page.getByRole('button', { name: 'Mark all as read', exact: true }).click();
  await expect(page.locator('.activity-item[data-unread="true"]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Notifications', exact: true })).toBeVisible();
  await expect(page.locator('.discovery-unread')).toHaveCount(0);
});

test('home bell, inbox settings and reload retain their return destination', async t => {
  const page = await setup(t);
  await page.getByRole('button', { name: 'Notifications, 2 unread' }).click();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Notifications', exact: true })).toBeVisible();
  await page.locator('.activity-footer button').click();
  await expect(page).toHaveURL(/#\/settings$/);
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page).toHaveURL(/#\/notifications$/);
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page).toHaveURL(/#\/home$/);
});

test('a direct inbox link has a safe Activity fallback in Uzbek at 320px', async t => {
  const page = await setup(t, '#/notifications', 'uz');
  await expect(page.locator('.activity-item')).toHaveCount(2);
  await page.getByRole('button', { name: /^Muhokamani ko‘rish:/ }).click();
  await expect(page.locator('.community-post--detail')).toBeVisible();
  await page.locator('.discovery-header__identity button').click();
  await expect(page).toHaveURL(/#\/notifications$/);
  await page.locator('.discovery-header__identity button').click();
  await expect(page).toHaveURL(/#\/activity$/);
  await expect(page.locator('.community-post')).toHaveCount(20);
  await expect(page.locator('.discovery-nav [aria-current="page"]')).toHaveText('Faollik');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
});

test('legacy community links remain valid, select Activity and fall back to its feed', async t => {
  const page = await setup(t, '#/community/posts/44444444-4444-4444-8444-444444444444');
  await expect(page.locator('.community-post--detail')).toBeVisible();
  await expect(page.locator('.discovery-nav [aria-current="page"]')).toHaveText('Activity');
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page).toHaveURL(/#\/activity$/);
  await expect(page.locator('.community-post')).toHaveCount(20);
});

test('Activity announcements retain their route, reading state and Back destinations', async t => {
  const page = await setup(t, '#/activity');
  await page.getByRole('button', { name: 'Announcements', exact: true }).click();
  await expect(page).toHaveURL(/#\/announcements$/);
  await page.getByRole('button', { name: /Explore a new topic/ }).click();
  await expect(page).toHaveURL(/#\/announcements\/55555555-5555-4555-8555-555555555555$/);
  await expect(page.getByRole('heading', { name: 'Explore a new topic' })).toBeVisible();
  await page.getByRole('button', { name: 'Explore Science' }).click();
  await expect(page).toHaveURL(/#\/topics\/science$/);
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Explore a new topic' })).toBeVisible();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page).toHaveURL(/#\/announcements$/);
  await expect(page.locator('.announcement-list__unread')).toHaveCount(0);
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page).toHaveURL(/#\/activity$/);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
});

test('a direct announcement in Uzbek falls back to its list and Activity without leaving the app', async t => {
  const page = await setup(t, '#/announcements/55555555-5555-4555-8555-555555555555', 'uz');
  await expect(page.getByRole('heading', { name: 'Yangi mavzuni o‘rganing' })).toBeVisible();
  await page.getByRole('button', { name: 'Orqaga', exact: true }).click();
  await expect(page).toHaveURL(/#\/announcements$/);
  await page.getByRole('button', { name: 'Orqaga', exact: true }).click();
  await expect(page).toHaveURL(/#\/activity$/);
  await expect(page.getByRole('button', { name: 'E’lonlar', exact: true })).toBeVisible();
  await page.getByRole('button', { name: /^Bildirishnomalar/ }).click();
  await page.getByRole('button', { name: 'E’lonlar', exact: true }).click();
  await page.getByRole('button', { name: 'Orqaga', exact: true }).click();
  await expect(page).toHaveURL(/#\/notifications$/);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
});

test('immediate navigation saves the final feed position before the scroll batch runs', async t => {
  const page = await setup(t, '#/activity');
  await expect(page.locator('.community-post')).toHaveCount(20);
  await page.evaluate(() => document.fonts.ready);
  const top = await page.evaluate(() => {
    const feed = document.querySelector('.community-page');
    feed.scrollTop = 430;
    const top = feed.scrollTop;
    // Same task: no scroll event or deferred history write has happened yet.
    document.querySelector('[aria-label="Notifications, 2 unread"]').click();
    return top;
  });
  assert.ok(top > 0);
  await expect(page).toHaveURL(/#\/notifications$/);
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.locator('.community-post')).toHaveCount(20);
  await expect.poll(() => page.locator('.community-page').evaluate(el => el.scrollTop)).toBe(top);
  await page.reload();
  await expect(page.locator('.community-post')).toHaveCount(20);
  await expect.poll(() => page.locator('.community-page').evaluate(el => el.scrollTop)).toBe(top);
});
