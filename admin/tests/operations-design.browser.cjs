const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.ADMIN_TEST_URL || 'http://127.0.0.1:5361';
const output = process.env.OPERATIONS_SCREENSHOTS || '../logs/admin-redesign-20261020/operations';
const fixture = `${base}/tests/operations-design-harness.html#`;
fs.mkdirSync(output, { recursive: true });
async function setup(t) {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 1280, height: 960 }, reducedMotion: 'reduce' });
  await context.route('**/v2/**', route => route.abort());
  const page = await context.newPage(); const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  t.after(() => assert.deepEqual(errors, [], 'Browser console must stay clean'));
  return page;
}
const routes = [
  ['/analytics', 'Analytics'], ['/users', 'Players'], ['/users/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Madina Saidova'],
  ['/matches', 'Match History'], ['/matches/match-1', 'Match Details'], ['/progression', 'Player progression'],
  ['/referral-codes', 'Referral Codes'], ['/reports?status=all', 'Reports'], ['/reports/report-0', 'Report #report-0'],
  ['/reports/reasons', 'Report reasons'], ['/community', 'Community'], ['/community/post/post-1', 'Community content review'],
  ['/bans', 'Account restrictions'], ['/fair-play', 'Fair play'], ['/fair-play/cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'Fair-play review'],
  ['/game-settings', 'Game Settings'], ['/rank-tiers', 'Rank Tiers'], ['/jobs', 'Jobs Center'], ['/audit-log', 'Audit Log'], ['/donations', 'Donations'],
];
test('all operations pages render contract-valid populated fixtures on desktop and mobile', async t => {
  const page = await setup(t); const failures = []; const measurements = [];
  for (const width of [1280, 390]) for (const [route, title] of routes) {
    await page.setViewportSize({ width, height: 960 }); await page.goto(fixture + route);
    try {
      await expect(page.locator('main').getByRole('heading', { name: title, exact: true }).first()).toBeVisible();
      await expect(page.locator('main')).not.toContainText(/Loading (?:reports|reasons|community|review queue|progression)/);
      await expect(page.locator('main')).not.toContainText(/snapshot unavailable|Failed to load|No analytics data/);
      await page.waitForTimeout(120);
      const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      measurements.push({ route, width, scrollWidth });
      assert.ok(scrollWidth <= width + 1, `${route}: ${scrollWidth}px overflows ${width}px`);
      const alerts = await page.locator('main [role="alert"]').allTextContents();
      assert.deepEqual(alerts, [], `${route} has an unexpected data error`);
      await page.screenshot({ path: `${output}/${route.replace(/[^a-z0-9]/gi, '-').replace(/^-/, '')}-${width}.png`, fullPage: true });
    } catch (error) { failures.push({ route, width, error: error.message }); await page.screenshot({ path: `${output}/failure-${measurements.length}.png`, fullPage: true }); }
  }
  fs.writeFileSync(`${output}/measurements.json`, JSON.stringify({ measurements, failures }, null, 2)); assert.deepEqual(failures, []);
});
test('report and job filters preserve URL state and support browser back', async t => {
  const page = await setup(t); await page.goto(fixture + '/reports?kind=question');
  await page.getByRole('navigation', { name: 'Report status' }).getByRole('button', { name: 'Under review', exact: true }).click();
  await expect(page).toHaveURL(/kind=question&status=reviewing$/); await expect(page.locator('main')).toContainText('1 of 1 reports');
  await page.goBack(); await expect(page.getByRole('button', { name: 'Received', exact: true })).toHaveAttribute('aria-current', 'page');
  await page.goto(fixture + '/reports/reasons');
  await page.getByRole('navigation', { name: 'Report reason types' }).getByRole('button', { name: 'Player', exact: true }).click(); await expect(page).toHaveURL(/kind=player$/);
  await page.getByRole('button', { name: 'Add reason', exact: true }).click(); await expect(page.getByRole('dialog').getByLabel('Report type')).toHaveValue('player');
  await page.keyboard.press('Escape'); await page.goBack();
  await expect(page.getByRole('navigation', { name: 'Report reason types' }).getByRole('button', { name: 'Question', exact: true })).toHaveAttribute('aria-current', 'page');
  await page.goto(fixture + '/jobs?source=fixture');
  await page.getByRole('navigation', { name: 'Recent job status' }).getByRole('button', { name: 'Needs review', exact: true }).click();
  await expect(page).toHaveURL(/source=fixture&status=attention$/); await expect(page.locator('.operations-record-list > a')).toHaveCount(1);
  await page.goBack(); await expect(page.locator('.operations-record-list > a')).toHaveCount(3);
});
test('audit fields, current draft timing and dense 320px details stay usable without writes', async t => {
  const page = await setup(t); await page.goto(fixture + '/audit-log'); await page.locator('main button.operations-row-link').first().click();
  const dialog = page.getByRole('dialog', { name: 'Audit log details' }); await expect(dialog).toBeVisible();
  await expect(dialog.locator('.operations-audit-fields')).toHaveCount(3); await expect(dialog).toContainText('time Per Question');
  await expect(dialog.locator('pre').first()).toBeHidden(); await dialog.getByText('Raw record', { exact: true }).first().click();
  await expect(dialog.locator('pre').first()).toContainText('"timePerQuestion": 10'); await page.keyboard.press('Escape');
  await expect(page.locator('main button.operations-row-link').first()).toBeFocused();
  for (const route of ['/users/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', '/reports/report-0', '/community/post/post-1', '/matches/match-1', '/game-settings']) {
    await page.setViewportSize({ width: 320, height: 800 }); await page.goto(fixture + route); await expect(page.locator('main .page-shell')).toBeVisible(); await page.waitForTimeout(120);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${route} overflows 320px`);
    await page.screenshot({ path: `${output}/dense-${route.replace(/[^a-z0-9]/gi, '-')}-320.png`, fullPage: true });
  }
  const timing = page.getByLabel('Match round timing preview'); await expect(timing).toContainText('15s'); await page.locator('#settings-match input').nth(4).fill('20');
  await expect(timing).toContainText('20s'); await expect(page.getByLabel('Save game settings')).toContainText('Unsaved changes');
  const calls = await page.evaluate(() => window.operationsFixture.rpcCalls);
  assert.equal(calls.some(name => /^(?:admin_(?:update|save|write|create|delete|start|continue|review|ban|unban|toggle)|confirm_)|_(?:write|review)$/.test(name)), false);
});
test('analytics, progression, community and every settings section fit both responsive layouts', async t => {
  const page = await setup(t);
  const subviews = ['/analytics?tab=engagement', '/analytics?tab=questions', '/analytics?tab=tournaments', '/analytics?tab=retention', '/progression?tab=rules', '/progression?tab=players&userId=bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', '/progression?tab=recovery', '/progression?tab=diagnostics', '/community?tab=policy', '/community?tab=restrictions'];
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 960 });
    for (const route of subviews) {
      await page.goto(fixture + route); await expect(page.locator('main .page-shell')).toBeVisible(); await page.waitForTimeout(100);
      assert.deepEqual(await page.locator('main [role="alert"]').allTextContents(), [], route);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${route} overflows ${width}px`);
      await page.screenshot({ path: `${output}/section-${route.replace(/[^a-z0-9]/gi, '-')}-${width}.png`, fullPage: true });
    }
    await page.goto(fixture + '/game-settings'); await expect(page.getByLabel('Save game settings')).toBeVisible();
    const sections = await page.locator('.workspace-navigation__mobile option').evaluateAll(options => options.map(option => ({ id: option.value, label: option.textContent })));
    for (const section of sections) {
      if (width === 1280) await page.getByRole('tab', { name: section.label, exact: true }).click();
      else await page.getByRole('combobox', { name: 'Settings section', exact: true }).selectOption(section.id);
      await expect(page.getByRole('tabpanel', { name: section.label, exact: true })).toBeVisible();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${section.label} overflows ${width}px`);
      await page.screenshot({ path: `${output}/${section.id}-${width}.png`, fullPage: true });
    }
  }
});
test('match preview keeps the streak and each score amount readable on a small phone', async t => {
  const page = await setup(t);
  await page.setViewportSize({ width: 320, height: 800 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto(fixture + '/game-settings');
  await page.getByRole('combobox', { name: 'Settings section' }).selectOption('settings-feedback');
  await page.getByRole('combobox', { name: 'Presentation preset' }).selectOption('energetic');
  await page.getByRole('spinbutton', { name: 'Streak', exact: true }).fill('15');
  const scene = page.locator('.feedback-preview-viewport');
  await expect(scene.locator('[data-perfect="true"] .feedback-wings')).toHaveCount(1);
  const badge = scene.locator('.feedback-streak-badge b');
  await expect(badge).toHaveText('15');
  assert.ok(await badge.evaluate(el => el.offsetHeight <= Math.ceil(parseFloat(getComputedStyle(el).lineHeight))));
  // Freeze once all three bonuses have launched along the same curve.
  await page.getByRole('button', { name: 'Replay animation' }).click();
  const amounts = await scene.evaluate(root => {
    const bounds = root.getBoundingClientRect();
    return [...root.querySelectorAll('.duel-score-flight--points')].map(node => {
      const [flight] = node.getAnimations();
      flight.pause();
      flight.currentTime = 400;
      const rect = node.getBoundingClientRect();
      return { left: rect.left - bounds.left, right: rect.right - bounds.left, width: bounds.width,
        start: node.style.left, top: rect.top, bottom: rect.bottom, opacity: Number(getComputedStyle(node).opacity) };
    });
  });
  assert.equal(amounts.length, 3);
  assert.equal(new Set(amounts.map(item => item.start)).size, 1);
  amounts.forEach(({ left, right, width, opacity, top }, index) => {
    assert.ok(opacity > .9 && left >= 0 && right <= width, 'Each amount should be visible inside the preview');
    if (index) assert.ok(top >= amounts[index - 1].bottom, 'Score amounts must stay separate');
  });
});
