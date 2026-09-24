const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');

const base = (process.env.CLIENT_TEST_URL || 'http://localhost:5200') + '/tests/client-polish-harness.html';
const logDir = path.resolve(__dirname, '../../logs/client-polish-20260924');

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
  const a = luminance(foreground), b = luminance(background);
  return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
}

async function colors(page) {
  return page.evaluate(() => {
    const color = selector => getComputedStyle(document.querySelector(selector)).color;
    return {
      heading: color('.progression-topic-card h2'),
      level: color('.progression-topic-card .progression-level strong'),
      max: color('.progression-topic-card .progression-level__labels span'),
      captions: [...document.querySelectorAll('.progression-topic-card .progression-level__labels small')].map(element => getComputedStyle(element).color),
      link: color('.progression-topic-card .duel-text-button'),
      hero: document.querySelector('.topic-hero h1') ? color('.topic-hero h1') : null,
      tabs: [...document.querySelectorAll('.topic-community-tabs button')].map(element => ({ name: element.textContent.trim(), active: element.getAttribute('aria-current') === 'page', color: getComputedStyle(element).color })),
      meter: getComputedStyle(document.querySelector('.progression-topic-card .progression-meter')).backgroundColor,
      background: getComputedStyle(document.querySelector('main')).backgroundColor,
    };
  });
}

test('topic stage keeps its progress and navigation text readable on narrow phones in both OS schemes', async t => {
  fs.mkdirSync(logDir, { recursive: true });
  const browser = await launch(t);
  const evidence = [];
  for (const colorScheme of ['light', 'dark']) for (const width of [390, 320]) {
    const page = await browser.newPage({ viewport: { width, height: width === 320 ? 568 : 844 }, colorScheme, reducedMotion: 'reduce' });
    await page.goto(base + '?screen=topic&progress=1');
    const card = page.locator('#topic-detail .progression-topic-card');
    await expect(card.getByRole('heading', { name: 'Your topic progress' })).toBeVisible();
    await expect(card.getByText('Topic level 50')).toBeVisible();
    await expect(card.getByText('41,160 total XP')).toBeVisible();
    await expect(page.locator('.topic-community-tabs button')).toHaveCount(3);
    const actual = await colors(page);
    // The topic background includes a lighter radial gradient at the top.
    for (const [name, value] of Object.entries({ heading: actual.heading, level: actual.level, max: actual.max, hero: actual.hero, link: actual.link })) {
      assert.ok(contrast(value, 'rgb(52, 64, 76)') >= 4.5, `${colorScheme} ${width}: ${name} contrast on the lightest topic background`);
    }
    for (const [index, value] of actual.captions.entries()) assert.ok(contrast(value, 'rgb(52, 64, 76)') >= 4.5, `${colorScheme} ${width}: caption ${index} contrast`);
    for (const tab of actual.tabs) assert.ok(contrast(tab.color, 'rgb(52, 64, 76)') >= 4.5, `${colorScheme} ${width}: ${tab.name} tab contrast`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${colorScheme} ${width}: no horizontal overflow`);
    const nav = page.locator('.topic-community-tabs');
    const navBounds = await nav.boundingBox(), cardBounds = await card.boundingBox();
    assert.ok(navBounds && cardBounds && cardBounds.y >= navBounds.y + navBounds.height - 1, `${colorScheme} ${width}: progress remains below tabs`);
    if (colorScheme === 'light') {
      if (width === 320) await card.scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(logDir, `topic-progress-after-${width}x${width === 320 ? 568 : 844}.png`) });
    }
    evidence.push({ colorScheme, width, colors: actual, contrastAgainstGradient: {
      heading: contrast(actual.heading, 'rgb(52, 64, 76)'),
      level: contrast(actual.level, 'rgb(52, 64, 76)'),
      max: contrast(actual.max, 'rgb(52, 64, 76)'),
      captions: actual.captions.map(value => contrast(value, 'rgb(52, 64, 76)')),
      link: contrast(actual.link, 'rgb(52, 64, 76)'),
      tabs: actual.tabs.map(tab => ({ name: tab.name, ratio: contrast(tab.color, 'rgb(52, 64, 76)') })),
    } });
    await page.close();
  }
  fs.writeFileSync(path.join(logDir, 'topic-progress-contrast.json'), JSON.stringify(evidence, null, 2));
});

test('the same progress card retains its paper palette on light progression screens', async t => {
  const browser = await launch(t);
  for (const colorScheme of ['light', 'dark']) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, colorScheme, reducedMotion: 'reduce' });
    await page.goto(base + '?screen=topic-progress-light&progress=1');
    await expect(page.locator('.progression-topic-card .progression-level')).toBeVisible();
    const actual = await colors(page);
    for (const [name, value] of Object.entries({ heading: actual.heading, level: actual.level, max: actual.max, link: actual.link })) {
      assert.ok(contrast(value, actual.background) >= 4.5, `${colorScheme}: ${name} contrast on paper`);
    }
    for (const [index, value] of actual.captions.entries()) assert.ok(contrast(value, actual.background) >= 4.5, `${colorScheme}: caption ${index} contrast on paper`);
    assert.equal(actual.meter, 'rgb(232, 225, 220)', `${colorScheme}: paper meter remains light`);
    await page.close();
  }
});
