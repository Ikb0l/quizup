const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.CLIENT_TEST_URL || 'http://127.0.0.1:5343';
const browserOptions = process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {};

async function pageFor(t, route, width = 390) {
  const browser = await chromium.launch({ headless: true, ...browserOptions });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: true, reducedMotion: 'reduce' });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.goto(base + '/tests/' + route);
  await page.evaluate(() => document.fonts.ready);
  return page;
}

// Measure rendered CSS, including color-mix and translucent ancestor surfaces.
async function contrast(locator) {
  return locator.evaluateAll(nodes => nodes.map(node => {
    const ctx = document.createElement('canvas').getContext('2d');
    const rgb = value => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = value; ctx.fillRect(0, 0, 1, 1); return [...ctx.getImageData(0, 0, 1, 1).data]; };
    const over = (front, back) => {
      const a = front[3] / 255, b = back[3] / 255, alpha = a + b * (1 - a);
      return alpha ? [...front.slice(0, 3).map((v, i) => (v * a + back[i] * b * (1 - a)) / alpha), alpha * 255] : [0, 0, 0, 0];
    };
    let bg = [0, 0, 0, 0];
    for (let el = node; el && bg[3] < 254; el = el.parentElement) bg = over(bg, rgb(getComputedStyle(el).backgroundColor));
    bg = over(bg, [255, 255, 255, 255]);
    const fg = over(rgb(getComputedStyle(node).color), bg);
    const luminance = color => color.slice(0, 3).map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
    const a = luminance(fg), b = luminance(bg);
    return { text: node.textContent.trim(), ratio: (Math.max(a, b) + .05) / (Math.min(a, b) + .05) };
  }));
}

test('home challenge row and dark mode picker retain readable text in the production cascade', async t => {
  for (const width of [320, 390, 1280]) {
    const page = await pageFor(t, 'saved-challenge-harness.html?screen=home&lang=uz&long', width);
    await expect(page.locator('.home-lobby__challenges strong')).toHaveText('Bellashuvlar');
    const home = await contrast(page.locator('.home-lobby__challenges strong, .home-lobby__challenge-count'));
    assert.ok(home.every(item => item.ratio >= 4.5), JSON.stringify({ width, home }));
    await page.goto(base + '/tests/saved-challenge-harness.html?screen=mode&lang=uz&long');
    await expect(page.getByRole('button', { name: /Navbat bilan/ })).toHaveAttribute('aria-pressed', 'true');
    const mode = await contrast(page.locator('.saved-mode-picker strong, .saved-mode-picker small, .saved-mode-hint, .duel-dialog__footer > button'));
    assert.ok(mode.every(item => item.ratio >= 4.5), JSON.stringify({ width, mode }));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
    await page.close();
  }
});

test('search fields have one neutral edge while keyboard actions retain visible focus', async t => {
  const page = await pageFor(t, 'saved-challenge-harness.html?screen=mode');
  const search = page.getByRole('searchbox');
  await search.click();
  const fields = await page.locator('.social-search, .social-search input').evaluateAll(nodes => nodes.map(node => {
    const style = getComputedStyle(node); return { outline: style.outlineStyle, shadow: style.boxShadow, border: style.borderColor };
  }));
  assert.ok(fields.every(field => field.outline === 'none' && field.shadow === 'none'), JSON.stringify(fields));
  assert.equal(fields[0].border, 'rgb(123, 135, 149)');
  await page.getByRole('button', { name: 'Close', exact: true }).focus();
  await page.keyboard.press('Tab');
  const focus = await page.evaluate(() => ({ style: getComputedStyle(document.activeElement).outlineStyle, color: getComputedStyle(document.activeElement).outlineColor }));
  assert.equal(focus.style, 'solid'); assert.equal(focus.color, 'rgb(123, 135, 149)');
});

test('All topics keeps a touch keyboard closed until search is explicitly selected', async t => {
  const page = await pageFor(t, 'topic-picker-harness.html?lang=uz');
  await page.getByRole('button', { name: 'Open play', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Barcha mavzular', exact: true })).toBeVisible();
  await expect(page.locator('.play-picker__close')).toBeFocused();
  await expect(page.getByRole('searchbox')).not.toBeFocused();
  await page.getByRole('searchbox').click();
  await expect(page.getByRole('searchbox')).toBeFocused();
  assert.equal(await page.getByRole('searchbox').evaluate(node => getComputedStyle(node).outlineStyle), 'none');
  await page.getByRole('searchbox').fill('Kimyo');
  await expect(page.locator('.play-picker__topic-choice')).toHaveCount(1);
});

test('challenge details and results keep readable contrast with the full production styles', async t => {
  const page = await pageFor(t, 'saved-challenge-harness.html?state=pending&lang=uz', 390);
  for (const state of ['pending', 'draft', 'waiting', 'final', 'expired']) {
    await page.goto(base + '/tests/saved-challenge-harness.html?state=' + state + '&lang=uz');
    if (state === 'waiting' || state === 'final') {
      await expect(page.locator('.duel-result-stage')).toBeVisible();
      const controls = page.locator('.duel-result-actions .duel-button');
      for (const button of await controls.all()) {
        await button.hover();
        await button.focus();
        const colors = await contrast(button);
        assert.ok(colors.every(item => item.ratio >= 4.5), JSON.stringify({ state, interaction: 'hover/focus', colors }));
      }
      await page.getByRole('button', { name: "Javoblarni ko'rish", exact: true }).click();
      await expect(page.locator('.duel-review-card')).toHaveCount(3);
      continue;
    }
    await expect(page.locator('.saved-match-stage')).toBeVisible();
    const colors = await contrast(page.locator([
      '.saved-detail .duel-header__title', '.saved-heading h1', '.saved-heading p',
      '.saved-eyebrow', '.saved-topic strong', '.saved-topic small', '.saved-player .duel-player__name',
      '.saved-player .duel-player__score', '.saved-player__status', '.saved-player__accuracy', '.saved-score-hidden small',
      '.saved-comparison-note', '.saved-deadline', '.saved-attempt-note', '.saved-how summary',
      '.saved-primary', '.saved-decline', '.saved-review-action',
    ].join(', ')));
    assert.ok(colors.length >= 10);
    assert.ok(colors.every(item => item.ratio >= 4.5), JSON.stringify({state, colors}));
    await expect(page.locator('.saved-detail .duel-header__title')).toBeVisible();
    await expect(page.locator('.saved-player .duel-player__name')).toHaveCount(2);
  }
});

test('challenge lists, details and friend activity remain usable on small phones and landscape', async t => {
  const page = await pageFor(t, 'saved-challenge-harness.html?screen=hub&lang=uz&long', 320);
  for (const [width, height] of [[320, 568], [360, 640], [390, 844], [667, 375], [1280, 800]]) {
    await page.setViewportSize({ width, height });
    for (const query of ['screen=hub', 'state=pending', 'state=final', 'screen=friends-list&online']) {
      await page.goto(base + '/tests/saved-challenge-harness.html?' + query + '&lang=uz&long');
      await expect(page.locator('main')).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      const overflow = await page.locator('main').evaluate(node => ({ width: node.clientWidth, scroll: node.scrollWidth }));
      assert.ok(overflow.scroll <= overflow.width + 1, JSON.stringify({ width, height, query, overflow }));
      if (query === 'state=pending') {
        const decline = page.locator('.saved-decline');
        await decline.scrollIntoViewIfNeeded();
        await expect(decline).toBeInViewport({ ratio: 1 });
        await expect(decline).toBeEnabled();
        // The last rule is reachable above fixed actions, including a short 320px phone.
        await page.locator('.saved-how summary').click();
        const rule = page.locator('.saved-rules li').last();
        await rule.evaluate(node => node.scrollIntoView({ block: 'end' }));
        const boxes = await page.evaluate(() => ({
          rule: document.querySelector('.saved-rules li:last-child').getBoundingClientRect().toJSON(),
          footer: document.querySelector('.saved-start-action').getBoundingClientRect().toJSON(),
        }));
        assert.ok(boxes.rule.bottom <= boxes.footer.top + 1, JSON.stringify({ width, height, boxes }));
      }
      if (query.startsWith('screen=')) {
        const colors = await contrast(page.locator('.saved-row__copy > *, .saved-row__action, .social-list-copy strong, .social-list-copy small, .social-list-online'));
        assert.ok(colors.length >= 3);
        assert.ok(colors.every(item => item.ratio >= 4.5), JSON.stringify({ width, query, colors }));
        await expect(page.locator('main')).toHaveAttribute('data-motion', 'reduced');
      }
      if (query.startsWith('screen=friends')) {
        await expect(page.locator('.social-list-portrait__presence')).toHaveCount(1);
        const rows = page.locator('.people-list > button');
        await rows.last().click();
        await expect(rows.last()).toHaveAttribute('aria-pressed', 'true');
        await expect(page.locator('.people-feature__heading h2')).toHaveText('Aziz');
        const avatar = await page.locator('.people-list .social-list-portrait').first().evaluate(node => ({
          outer: node.getBoundingClientRect().width,
          inner: node.querySelector('.social-portrait').getBoundingClientRect().width,
        }));
        assert.ok(avatar.inner >= 40 && avatar.inner <= avatar.outer + 1, JSON.stringify(avatar));
        await expect(page.locator('.people-list .social-list-portrait__orbit').first()).toBeHidden();
      }
    }
  }
});

test('list motion responds to reduced motion without fabricating online presence', async t => {
  const page = await pageFor(t, 'saved-challenge-harness.html?screen=friends-list&online');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(page.locator('#people-screen')).toHaveAttribute('data-motion', 'running');
  await expect(page.locator('.social-list-portrait__presence')).toBeVisible();
  await expect(page.locator('.social-list-portrait__presence')).toHaveCSS('animation-name', 'none');
  await expect(page.locator('.people-list > button').first()).not.toHaveCSS('animation-name', 'none');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(page.locator('#people-screen')).toHaveAttribute('data-motion', 'reduced');
  await expect(page.locator('.people-list > button').first()).toHaveCSS('animation-name', 'none');
  await expect(page.locator('.social-list-portrait__presence')).toHaveCSS('animation-name', 'none');
  await page.goto(base + '/tests/saved-challenge-harness.html?screen=friends-list');
  await expect(page.locator('.social-list-portrait__presence')).toHaveCount(0);
});

test('the home row stays available and opens Challenges; People has no duplicate shortcut', async t => {
  const page = await pageFor(t, 'saved-challenge-harness.html?screen=home', 320);
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 740 });
    for (const state of ['pending', 'final']) {
      await page.goto(base + '/tests/saved-challenge-harness.html?screen=home&state=' + state + '&lang=uz');
      const entry = page.locator('.home-lobby__challenges');
      await expect(entry).toBeVisible();
      const colors = await contrast(entry.locator('strong, .home-lobby__challenge-count'));
      assert.ok(colors.length >= 1 && colors.every(item => item.ratio >= 4.5), JSON.stringify({ width, state, colors }));
      const bounds = await entry.boundingBox();
      assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width + 1);
      await entry.click();
      await expect(page.locator('#saved-challenges-screen')).toBeVisible();
      assert.equal(await page.evaluate(() => location.hash), '#/challenges');
    }
  }
  await page.goto(base + '/tests/saved-challenge-harness.html?screen=people');
  await expect(page.locator('#people-screen')).toBeVisible();
  await expect(page.locator('.saved-entry, .home-lobby__challenges')).toHaveCount(0);
  await expect(page.locator('.social-actions .duel-button--play')).toBeVisible();
});

test('privacy settings remain readable against the settings surface', async t => {
  for (const width of [320, 1280]) {
    const page = await pageFor(t, 'client-polish-harness.html?screen=settings&progress&lang=en', width);
    await expect(page.locator('.progression-preference')).toHaveCount(5);
    const colors = await contrast(page.locator('.progression-settings strong, .progression-settings small, .progression-settings select, .progression-settings .progression-muted, .progression-settings .duel-text-button'));
    assert.equal(colors.length, 12);
    assert.ok(colors.every(item => item.ratio >= 4.5), JSON.stringify({ width, colors }));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
  }
});

test('rematch stays readable on touch hover, invitation, waiting and reconnect', async t => {
  for (const lang of ['en', 'uz']) {
    const page = await pageFor(t, 'match-sequence-harness.html?results=win&rich&lang=' + lang, 320);
    const button = page.locator('.duel-button--rematch');
    await expect(button).toBeVisible();
    await page.evaluate(() => import('/src/styles/app-styles.css'));
    const readable = async () => {
      const [sample] = await contrast(button);
      assert.ok(sample.text && sample.ratio >= 4.5, JSON.stringify({ lang, sample }));
      assert.equal(await button.evaluate(el => el.scrollWidth > el.clientWidth + 1), false);
    };
    await readable();
    await button.hover();
    await readable();
    for (const update of [{ opponentRematchRequested: true }, { rematchRequested: true },
      { opponentRematchRequested: false, rematchRequested: false, connectionState: 'reconnecting' }]) {
      await page.evaluate(patch => window.matchSequenceFixture.game.setState(patch), update);
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      await readable();
    }
    await expect(button).toBeDisabled();
  }
});
