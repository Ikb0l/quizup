const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.CLIENT_TEST_URL || 'http://localhost:5201';

async function setup(t) {
  const browser = await chromium.launch(); t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'no-preference' });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await page.addInitScript(() => {
    window.interactionRenders = {};
    let previousRoot = null;
    window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = { supportsFiber: true, renderers: new Map(), inject(renderer) { this.renderers.set(1, renderer); return 1; }, onCommitFiberUnmount() {},
      onCommitFiberRoot(_id, root) {
        function walk(fiber, previous) {
          // Bailouts reuse the previous child fibers, including stale work flags.
          if (!fiber || fiber === previous) return;
          const name = fiber.type?.name || '';
          if (/^(ReconnectLeaveOverlay|ReconnectLeaveDialog|ActiveMatchPopup|ResumeMatchPopup|ResultsScreen)\d*$/.test(name) && (fiber.flags & 1)) window.interactionRenders[name] = (window.interactionRenders[name] || 0) + 1;
          walk(fiber.child, previous?.child); walk(fiber.sibling, previous?.sibling);
        }
        walk(root.current, previousRoot); previousRoot = root.current;
      } };
  });
  await page.goto(base + '/tests/match-sequence-harness.html?app');
  await page.waitForFunction(() => window.matchSequenceFixture);
  await page.evaluate(() => { const f = window.matchSequenceFixture; f.start({ limit: 60000 }); f.release(); });
  await expect(page.locator('.duel-answer').first()).toBeVisible();
  return page;
}

test('closed dialogs and an open surrender dialog ignore unrelated store updates', async t => {
  const page = await setup(t);
  async function update() {
    return page.evaluate(async () => {
      window.interactionRenders = {};
      for (let i = 0; i < 20; i++) {
        window.matchSequenceFixture.game.setState({ searchRecoveryAttempts: i });
        await new Promise(requestAnimationFrame);
      }
      return window.interactionRenders;
    });
  }
  assert.deepEqual(await update(), {});
  await page.locator('.duel-header .duel-icon-button').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  assert.deepEqual(await update(), {});
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.evaluate(() => window.matchSequenceFixture.game.setState({ connectionState: 'disconnected', lastDisconnectAt: Date.now() }));
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reconnect', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.evaluate(() => window.matchSequenceFixture.game.setState({ connectionState: 'connected' }));
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('hover has no repeated light sweep and press/reveal effects stay clipped while badges remain visible', async t => {
  const page = await setup(t);
  for (const row of await page.locator('.duel-answer').all()) {
    await row.hover();
    assert.equal(await row.evaluate(el => el.getAnimations({ subtree: true }).some(animation => animation.animationName === 'match-row-light')), false);
    assert.equal(await row.locator('.duel-answer__effects').evaluate(el => getComputedStyle(el).overflow), 'hidden');
  }
  await page.locator('.duel-answer').first().click();
  await page.evaluate(() => window.matchSequenceFixture.reveal({ correct: true }));
  const layer = page.locator('.duel-answer__effects').first();
  await expect(layer.locator('.duel-answer__sheen')).toHaveCount(1);
  assert.equal(await layer.evaluate(el => getComputedStyle(el).overflow), 'hidden');
  assert.equal(await page.locator('.duel-answer').first().evaluate(el => getComputedStyle(el).overflow), 'visible');
  for (const width of [320, 768]) {
    await page.setViewportSize({ width, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
  }
});

for (const order of ['socket-first', 'http-first', 'http-failure-after-socket']) test(`${order} surrender never mounts Results, including a delayed HTTP reply`, async t => {
  const page = await setup(t);
  await page.evaluate(async () => {
    const f = window.matchSequenceFixture;
    f.nakama.surrender = () => new Promise((resolve, reject) => { window.leaveAck = resolve; window.leaveReject = reject; });
    f.nakama.leaveMatch = async () => {}; f.nakama.cancelMatchmaking = async () => null;
    window.observedPhases = [];
    f.game.subscribe(state => window.observedPhases.push(state.phase));
    window.interactionRenders = {};
    window.resultsMounted = false;
    new MutationObserver(records => { for (const record of records) for (const node of record.addedNodes) if (node.nodeType === 1 && (node.matches('.duel--results') || node.querySelector('.duel--results'))) window.resultsMounted = true; }).observe(document.body, { childList: true, subtree: true });
    window.sendLeaveResult = () => {
      const state = f.game.getState(), me = '11111111-1111-4111-8111-111111111111', peer = '22222222-2222-4222-8222-222222222222';
      state.handleMatchEnd({ matchId: 'sequence-fixture', winnerId: peer, finalScores: { [me]: 0, [peer]: 100 }, mmrChanges: {}, playerStats: {}, reason: 'surrender', mode: 'ranked', resultRevision: 1 });
    };
  });
  await page.locator('.duel-header .duel-icon-button').click();
  await page.getByRole('button', { name: 'Surrender', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Surrender', exact: true })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeVisible();
  if (order === 'http-first') await page.evaluate(() => window.leaveAck());
  else await page.evaluate(() => window.sendLeaveResult());
  await expect(page.locator('#home-screen')).toBeVisible();
  await page.waitForTimeout(350);
  await page.evaluate(order => order === 'http-first' ? window.sendLeaveResult() : order === 'socket-first' ? window.leaveAck() : window.leaveReject(Error('Lost response')), order);
  await page.waitForTimeout(250);
  const result = await page.evaluate(() => ({ phase: window.matchSequenceFixture.game.getState().phase, ended: window.observedPhases.includes('ended'), mounted: window.resultsMounted,
    resultsRenders: Object.entries(window.interactionRenders).filter(([name]) => name.startsWith('ResultsScreen')).reduce((sum, [, count]) => sum + count, 0) }));
  assert.deepEqual(result, { phase: 'idle', ended: false, mounted: false, resultsRenders: 0 });
});
