const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.CLIENT_TEST_URL || 'http://localhost:5200';

test('a failed speculative People download cannot poison the later navigation import', async t => {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [], requests = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route(/\/src\/components\/FriendsScreen\.tsx(?:\?|$)/, route => {
    requests.push(route.request().resourceType());
    return requests.length === 1 ? route.abort() : route.continue();
  });
  await page.goto(base + '/tests/match-sequence-harness.html?app');
  await page.waitForFunction(() => window.matchSequenceFixture);
  await page.evaluate(() => window.matchSequenceFixture.game.setState({ phase: 'idle' }));
  await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeVisible();
  await expect.poll(() => requests.length).toBe(1);
  assert.equal(requests[0], 'fetch', 'warmup must not execute an import or poison the module map');
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('button', { name: 'People', exact: true }).click();
  await expect(page.locator('#people-screen')).toBeVisible();
  assert.ok(requests.includes('script'), 'navigation still executes the real screen module');
  assert.deepEqual(errors, []);
});

test('background social and settings updates do not rerender the app; real navigation and challenges still update', async t => {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.addInitScript(() => {
    window.appRenders = 0;
    // Count committed renders in React's real tree, independently of stores.
    window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
      supportsFiber: true, renderers: new Map(),
      inject(renderer) { this.renderers.set(1, renderer); return 1; },
      onCommitFiberUnmount() {},
      onCommitFiberRoot(_id, root) {
        const walk = fiber => {
          if (!fiber) return;
          if (/^AppContent\d*$/.test(fiber.type?.name || '') && (fiber.flags & 1)) window.appRenders++;
          walk(fiber.child); walk(fiber.sibling);
        };
        walk(root.current);
      },
    };
  });
  await page.goto(base + '/tests/match-sequence-harness.html?app');
  await page.waitForFunction(() => window.appRenders > 0);
  await page.waitForTimeout(200);
  const renders = await page.evaluate(async () => {
    const { useFriendsStore } = await import('/src/stores/friendsStore.ts');
    const { useNotificationStore } = await import('/src/stores/notificationStore.ts');
    const { useSettingsStore } = await import('/src/stores/settingsStore.ts');
    window.appRenders = 0;
    for (let i = 0; i < 20; i++) {
      useFriendsStore.setState({ searchQuery: 'background-' + i });
      useNotificationStore.setState({ unreadCount: i });
      useSettingsStore.setState({ notificationRequestId: 100 + i });
      await new Promise(requestAnimationFrame);
    }
    return window.appRenders;
  });
  assert.equal(renders, 0, 'hidden search, inbox and preference bookkeeping should stay outside the app render');
  await page.evaluate(() => window.matchSequenceFixture.game.setState({ phase: 'idle' }));
  await expect.poll(() => page.evaluate(() => window.appRenders)).toBeGreaterThan(0);
  await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeVisible();
  await page.evaluate(async () => {
    const { useFriendsStore } = await import('/src/stores/friendsStore.ts');
    useFriendsStore.setState({ pendingChallenge: { challengeId: 'fixture-challenge', fromUserId: 'fixture-peer',
      fromDisplayName: 'Visible challenger', fromUsername: 'challenger', category: 'english', expiresAt: Date.now() + 30000 } });
  });
  await expect(page.getByRole('dialog')).toContainText('Visible challenger');
});
