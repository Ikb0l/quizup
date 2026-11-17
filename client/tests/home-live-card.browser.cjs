const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');

const base = (process.env.CLIENT_TEST_URL || 'http://localhost:5200') + '/tests/client-polish-harness.html?screen=home&action=live';

async function launch(t) {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  return browser;
}

function luminance(color) {
  const rgb = color.match(/[\d.]+/g)?.slice(0, 3).map(Number);
  assert.ok(rgb?.length === 3, `Expected an RGB color, got ${color}`);
  const [red, green, blue] = rgb.map(channel => {
    const value = channel / 255;
    return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
  });
  return .2126 * red + .7152 * green + .0722 * blue;
}

function contrast(foreground, background) {
  const a = luminance(foreground);
  const b = luminance(background);
  return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
}

test('active tournament text, action and neighboring shortcut remain readable in either color scheme', async t => {
  const browser = await launch(t);
  for (const colorScheme of ['light', 'dark']) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, colorScheme, reducedMotion: 'reduce' });
    await page.goto(base);
    const card = page.locator('#home-screen .discovery-live-card');
    await expect(card.locator(':scope > div > strong')).toHaveText('Testing');
    const colors = await card.evaluate(el => {
      const read = element => ({ color: getComputedStyle(element).color, background: getComputedStyle(element).backgroundColor });
      const shortcut = el.parentElement.querySelector('.home-lobby__tournament');
      return {
        stage: read(el.parentElement),
        title: read(el.querySelector(':scope > div > strong')),
        subtitle: read(el.querySelector(':scope > div > span')),
        action: read(el.querySelector(':scope > button')),
        shortcutTitle: read(shortcut.querySelector('.home-lobby__tournament-copy > strong')),
        shortcutAction: read(shortcut.querySelector('.home-lobby__tournament-action')),
      };
    });
    assert.ok(contrast(colors.title.color, colors.stage.background) >= 7, `${colorScheme}: tournament name contrast`);
    assert.ok(contrast(colors.subtitle.color, colors.stage.background) >= 4.5, `${colorScheme}: subtitle contrast`);
    assert.ok(contrast(colors.action.color, colors.action.background) >= 4.5, `${colorScheme}: live action contrast`);
    assert.ok(contrast(colors.shortcutTitle.color, colors.stage.background) >= 4.5, `${colorScheme}: shortcut name contrast`);
    assert.ok(contrast(colors.shortcutAction.color, colors.shortcutAction.background) >= 4.5, `${colorScheme}: shortcut action contrast`);
    await page.close();
  }
});

test('long live tournament name wraps without hiding its action on a narrow phone', async t => {
  const browser = await launch(t);
  for (const colorScheme of ['light', 'dark']) {
    const page = await browser.newPage({ viewport: { width: 320, height: 568 }, colorScheme, reducedMotion: 'reduce' });
    await page.goto(base + '&long=1');
    const card = page.locator('#home-screen .discovery-live-card');
    const title = card.locator(':scope > div > strong');
    const action = card.getByRole('button', { name: 'View tournament' });
    await expect(title).toHaveText('The international learning championship for curious minds');
    const bounds = await Promise.all([card.boundingBox(), title.boundingBox(), action.boundingBox()]);
    assert.ok(bounds.every(Boolean), `${colorScheme}: all live card elements have bounds`);
    assert.ok(bounds[1].x + bounds[1].width <= bounds[0].x + bounds[0].width + 1, `${colorScheme}: title stays within card`);
    assert.ok(bounds[2].x + bounds[2].width <= bounds[0].x + bounds[0].width + 1, `${colorScheme}: action stays within card`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${colorScheme}: no horizontal overflow`);
    await action.click();
    await expect(action).toBeEnabled();
    await page.close();
  }
});

test('Challenges stays immediately after configured Play, using the Rankings row styling', async t => {
  const browser = await launch(t);
  for (const query of ['&quick=1', '&quick=1&long=1']) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
    await page.goto(base + query);
    const entry = page.locator('.home-lobby__challenges');
    await expect(entry).toHaveCount(1);
    await expect(entry).toHaveText('Challenges');
    assert.equal(await entry.evaluate(node => node.previousElementSibling?.textContent.trim()), 'Play');
    await expect(page.locator('.home-lobby__stage .home-lobby__challenges, .saved-entry')).toHaveCount(0);
    const styles = await page.locator('.home-lobby__action-row').filter({ hasText: /^(Challenges|Rankings)$/ }).evaluateAll(nodes => nodes.map(node => {
      const label = getComputedStyle(node.querySelector('strong'));
      return { color: label.color, font: label.fontFamily, size: label.fontSize, border: getComputedStyle(node).borderTopColor };
    }));
    assert.equal(styles.length, 2); assert.deepEqual(styles[0], styles[1]);
    await page.close();
  }
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  await page.goto(base);
  await expect(page.locator('.home-lobby__challenges')).toHaveCount(0);
  await page.close();
});

test('a malformed announcement response cannot take down configured Home content', async t => {
  const browser = await launch(t);
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(base + '&bad-announcements=1');
  await expect(page.locator('#home-screen .discovery-live-card')).toContainText('Testing');
  assert.deepEqual(errors, []);
  await page.close();
});
