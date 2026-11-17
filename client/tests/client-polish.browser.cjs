const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');

const base = process.env.CLIENT_TEST_URL || 'http://127.0.0.1:5200';
const screens = ['home', 'topics', 'topic', 'settings', 'people', 'rankings', 'tournaments', 'tournament'];
const viewports = [{ width: 320, height: 568 }, { width: 390, height: 844 }, { width: 667, height: 375 }];
const browserOptions = process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {};

async function open(page, screen, lang = 'en') {
  await page.goto(`${base}/tests/client-polish-harness.html?screen=${screen}&long=1&lang=${lang}`);
  await expect(page.locator('main')).toBeVisible();
  await expect(page.locator('main .discovery-header')).toBeVisible();
}

test('client screens fit narrow portrait and short landscape with long English and Uzbek labels', async (t) => {
  const browser = await chromium.launch({ headless: true, ...browserOptions });
  t.after(() => browser.close());
  for (const viewport of viewports) {
    for (const lang of ['en', 'uz']) {
      for (const screen of screens) {
        const page = await browser.newPage({ viewport, hasTouch: true, reducedMotion: 'reduce' });
        const errors = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await open(page, screen, lang);
        const layout = await page.evaluate(() => {
          const main = document.querySelector('main');
          const wrap = main.querySelector('.discovery-wrap');
          const nav = document.querySelector('.discovery-nav');
          const grid = main.querySelector('.topic-grid');
          const topicActions = main.querySelector('.topic-hero__actions');
          const tabs = main.querySelector('.social-tabs');
          const tabButtons = tabs ? [...tabs.querySelectorAll('button')].map((button) => {
            const bounds = button.getBoundingClientRect();
            return { width: bounds.width, height: bounds.height };
          }) : [];
          main.scrollTop = main.scrollHeight;
          return {
            documentWidth: document.documentElement.scrollWidth,
            mainWidth: main.scrollWidth,
            mainClient: main.clientWidth,
            maxScroll: main.scrollHeight - main.clientHeight,
            scrollTop: main.scrollTop,
            wrapBottom: wrap.getBoundingClientRect().bottom,
            navTop: nav?.getBoundingClientRect().top ?? innerHeight,
            navBottom: nav?.getBoundingClientRect().bottom ?? null,
            gridColumns: grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').length : null,
            topicCards: [...main.querySelectorAll('.topic-grid .topic-card, .topic-shelf .topic-card')].map(card => ({
              width: card.getBoundingClientRect().width,
              height: card.getBoundingClientRect().height,
              artWidth: card.querySelector('.topic-art').getBoundingClientRect().width,
            })),
            actionWidth: topicActions?.scrollWidth,
            actionClient: topicActions?.clientWidth,
            tabButtons,
          };
        });
        const context = `${screen}, ${lang}, ${viewport.width}x${viewport.height}`;
        assert.deepEqual(errors, [], context);
        assert.ok(layout.documentWidth <= viewport.width + 1, `${context}: document overflow ${layout.documentWidth}`);
        assert.ok(layout.mainWidth <= layout.mainClient + 1, `${context}: main overflow ${layout.mainWidth}/${layout.mainClient}`);
        assert.ok(layout.scrollTop >= layout.maxScroll - 1, `${context}: lower content cannot be reached`);
        assert.ok(layout.wrapBottom <= layout.navTop + 1, `${context}: lower content under navigation`);
        if (layout.navBottom !== null) assert.ok(Math.abs(layout.navBottom - viewport.height) <= 1, `${context}: navigation detached from bottom`);
        if (layout.actionWidth !== undefined) assert.ok(layout.actionWidth <= layout.actionClient + 1, `${context}: topic actions overflow`);
        if (screen === 'people') assert.ok(layout.tabButtons.every(({ width, height }) => width >= 82 && height >= 44), `${context}: people tabs too small`);
        if (['home', 'topic'].includes(screen) && viewport.width <= 390) assert.equal(layout.gridColumns, viewport.width < 360 ? 3 : 4, `${context}: topic grid is not compact`);
        for (const card of layout.topicCards) {
          assert.ok(card.width >= 44 && card.height >= 44, `${context}: topic touch target is too small`);
          assert.ok(card.artWidth <= (viewport.width < 600 ? 80 : 96) + 1, `${context}: topic artwork is oversized`);
        }
        await page.close();
      }
    }
  }
});

test('phone topic, people and rankings controls remain readable and touchable', async (t) => {
  const browser = await chromium.launch({ headless: true, ...browserOptions });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 320, height: 568 }, hasTouch: true });

  await open(page, 'topics');
  await page.getByRole('button', { name: 'All topics', exact: true }).click();
  await expect(page.locator('.topics-catalog .topic-card')).toHaveCount(13);
  const cardWidth = await page.locator('.topics-catalog .topic-card').first().evaluate((el) => el.getBoundingClientRect().width);
  assert.ok(cardWidth >= 80 && cardWidth <= 100, `compact topic card is ${cardWidth}px wide`);

  await open(page, 'topic');
  const heading = await page.locator('.discovery-header').evaluate((el) => el.getBoundingClientRect().height);
  assert.ok(heading <= 90, `the duplicate topic title expanded the header to ${heading}px`);
  const actions = page.locator('.topic-hero__actions .discovery-button');
  assert.equal(await actions.count(), 3);
  for (const button of await actions.all()) {
    const height = await button.evaluate((el) => el.getBoundingClientRect().height);
    assert.ok(height >= 44, `topic action is only ${height}px tall`);
    await button.scrollIntoViewIfNeeded();
    assert.equal(await button.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
    }), true, 'topic action is covered by another control');
  }

  await open(page, 'people', 'uz');
  const tabs = page.locator('#people-screen .social-tabs button');
  await tabs.last().click();
  await expect(tabs.last()).toHaveAttribute('aria-pressed', 'true');

  await open(page, 'rankings');
  const name = page.locator('#rankings-screen .competition-podium__player--0 > strong');
  await expect(name).toContainText('thoughtful long display name');
  const nameLayout = await name.evaluate((el) => ({ height: el.getBoundingClientRect().height, lineHeight: parseFloat(getComputedStyle(el).lineHeight), whiteSpace: getComputedStyle(el).whiteSpace, clamp: getComputedStyle(el).webkitLineClamp }));
  assert.equal(nameLayout.whiteSpace, 'normal');
  assert.equal(nameLayout.clamp, '3');
  assert.ok(nameLayout.height <= nameLayout.lineHeight * 3 + 1, 'podium name displaces the score');
  await expect(page.locator('#rankings-screen .competition-podium__player--0')).toHaveAccessibleName(/thoughtful long display name/);
});
