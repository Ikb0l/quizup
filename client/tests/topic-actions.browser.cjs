const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');

const base = process.env.CLIENT_TEST_URL || 'http://127.0.0.1:5200';
const browserOptions = process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {};

test('topic description, rules and next steps stay readable across English and Uzbek layouts', async (t) => {
  const browser = await chromium.launch({ headless: true, ...browserOptions });
  t.after(() => browser.close());
  for (const viewport of [{ width: 320, height: 568 }, { width: 390, height: 844 }, { width: 520, height: 800 }, { width: 1024, height: 768 }]) {
    for (const lang of ['en', 'uz']) {
      const page = await browser.newPage({ viewport, hasTouch: viewport.width < 700, reducedMotion: 'reduce' });
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(`${base}/tests/client-polish-harness.html?screen=topic&long=1&lang=${lang}`);
      const about = page.locator('.topic-about');
      const actions = page.locator('.topic-options > .topic-option');
      await expect(about).toBeVisible();
      await expect(actions).toHaveCount(2);
      await page.evaluate(() => document.fonts.ready);
      await expect(about.locator('h2')).toHaveText(lang === 'uz' ? 'Mavzu haqida' : 'About this topic');
      await expect(about.locator('p')).toContainText('Study careful language choices');
      await expect(about.locator('.topic-rules span')).toHaveCount(2);
      await expect(about.locator('.topic-rules span').first()).toContainText('15');
      await expect(about.locator('.topic-rules span').last()).toContainText('15');
      const layout = await page.evaluate(() => {
        const main = document.querySelector('main');
        const group = document.querySelector('.topic-options');
        const buttons = [...group.querySelectorAll('button')];
        return {
          documentWidth: document.documentElement.scrollWidth,
          mainWidth: main.scrollWidth,
          mainClient: main.clientWidth,
          columns: getComputedStyle(group).gridTemplateColumns.split(' ').length,
          groupWidth: group.getBoundingClientRect().width,
          groupScrollWidth: group.scrollWidth,
          hasArrowGlyph: group.textContent.includes('↗'),
          buttons: buttons.map((button) => {
            const icon = button.querySelector('.topic-option-icon');
            const copy = button.querySelector('.topic-option-copy');
            return {
              height: button.getBoundingClientRect().height,
              children: button.children.length,
              iconSvg: !!icon?.querySelector('svg'),
              copyGap: copy.getBoundingClientRect().left - icon.getBoundingClientRect().right,
              copyFits: copy.scrollWidth <= copy.clientWidth + 1,
            };
          }),
        };
      });
      const context = `${viewport.width}x${viewport.height} ${lang}`;
      assert.deepEqual(errors, [], context);
      assert.ok(layout.documentWidth <= viewport.width + 1 && layout.mainWidth <= layout.mainClient + 1, `${context}: horizontal overflow`);
      assert.ok(layout.groupScrollWidth <= layout.groupWidth + 1, `${context}: action band overflow`);
      assert.equal(layout.columns, viewport.width >= 720 ? 2 : 1, `${context}: action layout`);
      assert.equal(layout.hasArrowGlyph, false, `${context}: obsolete arrow glyph remains`);
      assert.ok(layout.buttons.every((button) => button.height >= 64 && button.children === 2 && button.iconSvg && button.copyGap >= 10 && button.copyGap <= 22 && button.copyFits), `${context}: actions are not readable/touchable: ${JSON.stringify(layout.buttons)}`);
      await page.close();
    }
  }
});

test('topic next steps keep their practice and friends actions, focus outline and reduced motion', async (t) => {
  const browser = await chromium.launch({ headless: true, ...browserOptions });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 320, height: 568 }, hasTouch: true, reducedMotion: 'reduce' });
  await page.goto(`${base}/tests/client-polish-harness.html?screen=topic&long=1&lang=en`);
  const actions = page.locator('.topic-options > .topic-option');
  await expect(actions).toHaveCount(2);
  for (const action of await actions.all()) {
    await action.scrollIntoViewIfNeeded();
    assert.equal(await action.evaluate((button) => {
      const r = button.getBoundingClientRect();
      return button.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
    }), true, 'action is covered by the bottom navigation');
    await action.click();
  }
  assert.deepEqual(await page.evaluate(() => window.topicActionCalls), [{ id: 'grammar', mode: 'practice' }, 'friends']);
  await page.keyboard.press('Tab');
  await actions.first().focus();
  const style = await actions.first().evaluate((button) => ({ focusVisible: button.matches(':focus-visible'), outline: getComputedStyle(button).outlineWidth, transition: getComputedStyle(button).transitionDuration }));
  assert.equal(style.focusVisible, true);
  assert.ok(parseFloat(style.outline) >= 2, 'keyboard focus outline is missing');
  assert.equal(style.transition, '0s', 'OS reduced-motion preference was ignored');
});
