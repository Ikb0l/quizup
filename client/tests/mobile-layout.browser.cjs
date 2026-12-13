const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
test('a friend challenge stays above the mobile navigation and sends the chosen topic', async t => {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 320, height: 568 }, reducedMotion: 'no-preference', hasTouch: true });
  await page.goto((process.env.CLIENT_TEST_URL || 'http://localhost:5200') + '/tests/mobile-layout-harness.html');
  await page.getByRole('button', { name: 'Challenge', exact: true }).click();
  await page.getByRole('button', { name: /Play live/ }).click();
  await page.getByRole('button', { name: 'Practice topic 1', exact: true }).click();
  const send = page.getByRole('button', { name: 'Send challenge', exact: true });
  await expect(send).toBeEnabled();
  assert.equal(await send.evaluate(button => {
    const r = button.getBoundingClientRect(), top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return !!top && button.contains(top);
  }), true, 'The send action must receive touch input above the page and bottom navigation');
  await send.click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByLabel('Sent challenge')).toHaveText('topic-0');
  await expect(page.getByRole('button', { name: 'Challenge', exact: true })).toBeFocused();
});

test('the player menu opens block confirmation and stays above Friends', async t => {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 320, height: 568 }, reducedMotion: 'no-preference', hasTouch: true });
  await page.goto((process.env.CLIENT_TEST_URL || 'http://localhost:5200') + '/tests/mobile-layout-harness.html');
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('button', { name: 'Block player', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('Block Another player');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'More', exact: true })).toBeFocused();
});

test('phone gameplay keeps every answer on screen and steady through the reveal', async t => {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  for (const viewport of [{ width: 320, height: 568 }, { width: 360, height: 640 }, { width: 390, height: 844 }, { width: 667, height: 375 }, { width: 568, height: 320 }, { width: 768, height: 1024 }, { width: 1440, height: 900 }]) {
    const page = await browser.newPage({ viewport, reducedMotion: 'no-preference', hasTouch: true });
    await page.goto((process.env.CLIENT_TEST_URL || 'http://localhost:5200') + '/tests/mobile-layout-harness.html?scenario=game');
    await expect(page.locator('.duel-answer')).toHaveCount(4);
    await page.waitForTimeout(450);
    const before = await page.locator('.duel-answer').evaluateAll(buttons => buttons.map(button => {
      const r = button.getBoundingClientRect();
      return { y: r.y, bottom: r.bottom, height: r.height };
    }));
    assert.ok(before.every(r => r.y >= 0 && r.bottom <= viewport.height && r.height >= 44 && r.height <= 80), JSON.stringify({ viewport, before }));
    const question = await page.locator('.duel-question-copy').boundingBox();
    assert.ok(before[0].y - question.y - question.height <= 20, 'the question and answers must form one compact group');
    await expect(page.locator('.duel-answer__letter, .duel-feedback')).toHaveCount(0);
    await page.locator('.duel-answer').first().click();
    for (const button of await page.locator('.duel-answer').all()) await expect(button).toBeDisabled();
    await expect(page.locator('.duel-answer').first()).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.duel-player-waiting')).toHaveCount(0);
    await page.evaluate(() => window.dispatchEvent(new Event('mobile-qa-reveal')));
    await expect(page.locator('.duel--reveal')).toBeVisible();
    await page.waitForTimeout(450);
    const after = await page.locator('.duel-answer').evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect().y));
    assert.ok(after.every((y, i) => Math.abs(y - before[i].y) <= 1), JSON.stringify({ viewport, before, after }));
    await expect(page.locator('.duel-answer__letter, .duel-feedback, .duel-round-results')).toHaveCount(0);
    assert.equal(await page.locator('main').evaluate(el => el.scrollHeight <= el.clientHeight + 1), true, 'The game should not need whole-page scrolling');
    await page.close();
  }
});

test('review answers use the available width and wrap without live score bars', async t => {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 320, height: 568 } });
  await page.goto((process.env.CLIENT_TEST_URL || 'http://localhost:5200') + '/tests/mobile-layout-harness.html?scenario=review');
  await expect(page.getByRole('dialog')).toBeVisible();
  const width = await page.locator('.duel-answer__body').first().evaluate(el => el.getBoundingClientRect().width);
  assert.ok(width >= 170, `review text must use the row, actual width ${width}`);
  await expect(page.locator('.duel-score-rail')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Back to results' })).toBeInViewport();
});

test('an interrupted round always renders a loading surface with a leave action', async t => {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 320, height: 568 } });
  for (const scenario of ['missing-question', 'missing-reveal']) {
    await page.goto((process.env.CLIENT_TEST_URL || 'http://localhost:5200') + '/tests/mobile-layout-harness.html?scenario=' + scenario);
    await expect(page.getByRole('main')).toBeVisible({ timeout: 2000 });
    await expect(page.getByRole('button', { name: 'Leave', exact: true })).toBeVisible();
    await expect(page.getByRole('status')).toContainText('Loading');
  }
});

test('a challenge cannot submit a hidden topic after the search changes', async t => {
  const browser = await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH ? { executablePath:process.env.CHROMIUM_PATH } : {})});
  t.after(()=>browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.goto((process.env.CLIENT_TEST_URL || 'http://localhost:5200') + '/tests/mobile-layout-harness.html');
  await page.getByRole('button',{name:'Challenge',exact:true}).click();
  await page.getByRole('button',{name:'Practice topic 1',exact:true}).click();
  const start = page.getByRole('button',{name:'Start challenge',exact:true});
  await expect(start).toBeEnabled();
  await page.getByRole('searchbox').fill('Practice topic 9');
  await expect(start).toBeDisabled();
  await page.getByRole('button',{name:'Practice topic 9',exact:true}).click();
  await expect(start).toBeEnabled();
  await page.getByRole('button',{name:/Play live/}).click();
  await page.getByRole('searchbox').fill('not in the list');
  await expect(page.getByRole('button',{name:'Send challenge',exact:true})).toBeDisabled();
  await expect(page.getByLabel('Sent challenge')).toBeEmpty();
});
