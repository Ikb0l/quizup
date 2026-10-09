const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.CLIENT_TEST_URL || 'http://localhost:5200';
async function setup(t, viewport = { width: 390, height: 844 }) {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport, reducedMotion: 'no-preference' });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.clock.install();
  await page.goto(base + '/tests/match-sequence-harness.html?round');
  await page.waitForFunction(() => window.matchSequenceFixture);
  await page.evaluate(() => document.fonts.ready);
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
  return page;
}
async function open(page, options = {}) {
  await page.evaluate(options => {
    const f = window.matchSequenceFixture;
    f.start(options); f.release(); f.game.getState().consumePendingQuestion();
  }, options);
  await page.clock.runFor(2050);
}
const targets = page => page.locator('.duel-answer').evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect().toJSON()));

test('portrait, frame, fire, halo and crown share an anchor in portrait and landscape', async t => {
  for (const [width, height] of [[320, 568], [390, 844], [667, 375], [1440, 900]]) {
    const page = await setup(t, { width, height });
    await open(page);
    await expect(page.locator('.duel-portrait__frame')).toHaveCount(2);
    const aligned = await page.locator('.duel-portrait').evaluateAll(nodes => nodes.every(node => {
      const avatar = node.querySelector('.duel-avatar').getBoundingClientRect();
      return [...node.querySelectorAll('.duel-portrait__frame,.duel-scoreboard__leader-glow,.duel-scoreboard__halo,.duel-scoreboard__leader-crown')].every(part => {
        const r = part.getBoundingClientRect();
        return Math.abs(r.x + r.width / 2 - avatar.x - avatar.width / 2) < 1 &&
          (part.classList.contains('duel-scoreboard__leader-crown') || Math.abs(r.y + r.height / 2 - avatar.y - avatar.height / 2) < 1);
      });
    }));
    assert.equal(aligned, true, `${width}×${height}`);
    await page.evaluate(() => window.matchSequenceFixture.hideIdentity());
    await expect(page.locator('.duel-portrait__frame')).toHaveCount(0);
    await expect(page.locator('.duel-avatar')).toHaveCount(2);
    await expect(page.locator('.duel-answer').first()).toBeEnabled();
  }
});

test('press ripple keeps the hit target fixed; receipt rings wait for acknowledgement and do not replay', async t => {
  const page = await setup(t);
  await open(page);
  const before = await targets(page);
  const answer = await page.locator('.duel-answer').first().boundingBox();
  await page.mouse.move(answer.x + 25, answer.y + 20);
  await page.mouse.down();
  assert.equal(await page.locator('.duel-answer__press').first().evaluate(el => el.getAnimations().length), 1);
  assert.deepEqual(await targets(page), before);
  assert.equal(await page.evaluate(() => window.matchSequenceFixture.submitted), 0);
  await page.mouse.up();
  assert.equal(await page.evaluate(() => window.matchSequenceFixture.submitted), 1);
  assert.deepEqual(await targets(page), before);
  await page.evaluate(() => {
    window.receiptCalls = 0;
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      if (this.classList.contains('duel-portrait__receipt')) window.receiptCalls++;
      return animate.apply(this, args);
    };
  });
  await page.evaluate(() => window.matchSequenceFixture.acknowledge());
  await expect.poll(() => page.evaluate(() => window.receiptCalls)).toBe(1);
  await expect(page.locator('.duel-portrait[data-result]')).toHaveCount(0);
  await page.evaluate(() => window.matchSequenceFixture.acknowledge());
  assert.equal(await page.evaluate(() => window.receiptCalls), 1);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    window.matchSequenceFixture.acknowledge(true);
  });
  await expect(page.locator('main')).toHaveAttribute('data-motion', 'reduced');
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  assert.equal(await page.evaluate(() => window.receiptCalls), 1);
});

test('confirmed gains animate only crossed divisions; portrait reactions and lead exit share the reveal budget', async t => {
  const page = await setup(t);
  // 7 questions × 210 points gives a first division at 367.5.
  await open(page, { mine: 350, theirs: 370 });
  const before = await targets(page);
  await page.evaluate(() => window.matchSequenceFixture.reveal({ streak: 5 }));
  await page.clock.runFor(32);
  assert.deepEqual(await targets(page), before);
  await expect(page.locator('.duel-score-value').first()).toHaveAttribute('aria-label', '515');
  await expect(page.locator('.duel-portrait').first()).toHaveAttribute('data-result', 'correct');
  await expect(page.locator('.duel-portrait').last()).toHaveAttribute('data-result', 'wrong');
  await expect(page.getByRole('img', { name: 'In the lead', exact: true })).toHaveCount(1);
  await expect(page.locator('.duel-portrait__leader[data-outgoing] animate')).toHaveCount(0);
  const actual = await page.evaluate(() => {
    const rail = document.querySelector('.duel-score-rail');
    const gain = rail.querySelector('.duel-score-rail__gain');
    const r = rail.getBoundingClientRect();
    const tickAnimations = [...rail.querySelectorAll('[data-threshold]')].map(tick => [...tick.querySelectorAll('b')].filter(b => b.getAnimations().length).length);
    const portrait = document.querySelector('.duel-portrait__body').getAnimations()[0];
    const score = document.querySelector('.duel-score-value').getAnimations()[0];
    const outline = document.querySelector('.duel-answer-burst__outline');
    const outlineAnimation = outline.getAnimations()[0];
    outlineAnimation.pause(); outlineAnimation.currentTime = 350;
    const edge = outline.getBoundingClientRect();
    const answer = document.querySelector('.duel-answer--correct').getBoundingClientRect();
    return {
      tickAnimations, gainHeight: gain.getBoundingClientRect().height, expectedGainHeight: (r.height - 4) * 165 / 1470,
      portraitDelay: portrait.effect.getTiming().delay, scoreDelay: score.effect.getTiming().delay,
      outsideAnswer: edge.left < answer.left && edge.right > answer.right,
      goldSweep: rail.querySelector('.duel-score-rail__streak > b').getAnimations().length,
      outgoing: document.querySelector('.duel-portrait__leader[data-outgoing]').getAnimations().length,
    };
  });
  assert.deepEqual(actual.tickAnimations, [2, 0, 0]);
  assert.ok(Math.abs(actual.gainHeight - actual.expectedGainHeight) < 1);
  assert.equal(actual.portraitDelay, actual.scoreDelay);
  assert.equal(actual.outsideAnswer, true); assert.equal(actual.goldSweep, 1); assert.equal(actual.outgoing, 1);
  await page.evaluate(() => window.matchSequenceFixture.read(false, 6));
  await expect(page.locator('.duel-answer-burst')).toHaveCount(0);
  await expect(page.locator('.duel-portrait__leader[data-outgoing]')).toHaveCount(0);
});

test('reduced motion retains frames and results without portrait, press or bar decorations', async t => {
  const page = await setup(t);
  await open(page);
  await page.evaluate(() => window.matchSequenceFixture.reducedMotion());
  const button = await page.locator('.duel-answer').first().boundingBox();
  await page.mouse.move(button.x + 20, button.y + 20); await page.mouse.down();
  assert.equal(await page.locator('.duel-answer__press').first().evaluate(el => el.getAnimations().length), 0);
  await page.mouse.up();
  await page.evaluate(() => { window.matchSequenceFixture.acknowledge(); window.matchSequenceFixture.reveal({ streak: 5 }); });
  await expect(page.locator('.duel-portrait__frame')).toHaveCount(2);
  await expect(page.locator('.duel-score-value').first()).toHaveText('395');
  await expect(page.locator('.duel-score-awards')).toHaveCount(0);
  assert.equal(await page.locator('.duel-portrait').evaluateAll(nodes => nodes.reduce((sum, n) => sum + n.getAnimations({ subtree: true }).length, 0)), 0);
});
