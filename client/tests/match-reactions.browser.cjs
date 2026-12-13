const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.CLIENT_TEST_URL || 'http://localhost:5200';
async function setup(t, viewport = { width: 390, height: 844 }, query = '') {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport, reducedMotion: 'no-preference' });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.clock.install();
  await page.goto(base + '/tests/match-sequence-harness.html?round' + query);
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

test('equipped frames preserve the photo diameter across solo, duel and landscape scoreboards', async t => {
  for (const [width, height, query, image] of [
    [320, 568, '', false], [361, 812, '', false], [375, 812, '', false],
    [380, 812, '', false], [390, 844, '', false], [524, 827, '&practice', false],
    [667, 375, '', false], [844, 525, '', false], [1440, 900, '', false],
    [667, 375, '', true],
  ]) {
    const page = await setup(t, { width, height }, query);
    await page.evaluate(() => window.matchSequenceFixture.cosmetics('laurel_crest', 'open_library'));
    await open(page, { mine: 12340, theirs: 12345 });
    if (image) {
      await page.evaluate(() => { window.matchSequenceFixture.image(); window.matchSequenceFixture.release(); });
      await page.clock.runFor(2200);
      await expect(page.locator('.question-image img')).toBeVisible();
    }
    const framed = await page.locator('.duel-portrait').evaluateAll(nodes => nodes.map(node => {
      const face = node.querySelector('.duel-avatar').getBoundingClientRect();
      const art = node.querySelector('.profile-frame-artwork').getBoundingClientRect();
      const image = node.querySelector('.duel-avatar img')?.getBoundingClientRect();
      const player = node.closest('.duel-scoreboard__player');
      const bounds = player.getBoundingClientRect();
      const score = player.querySelector('.duel-score-value').getBoundingClientRect();
      const overlaps = selector => {
        const other = player.querySelector(selector)?.getBoundingClientRect();
        return other && Math.min(face.right, other.right) > Math.max(face.left, other.left) + 1
          && Math.min(face.bottom, other.bottom) > Math.max(face.top, other.top) + 1;
      };
      return { width: face.width, height: face.height,
        centered: Math.abs(art.x + art.width / 2 - face.x - face.width / 2) < 1
          && Math.abs(art.y + art.height / 2 - face.y - face.height / 2) < 1,
        imageFills: !image || Math.abs(image.width - face.width) < 1 && Math.abs(image.height - face.height) < 1,
        overlapsCopy: overlaps('.duel-scoreboard__name') || overlaps('.duel-score-value'),
        scoreFits: score.left >= bounds.left - 1 && score.right <= bounds.right + 1,
        visible: face.left >= 0 && face.right <= innerWidth && face.top >= 0 && face.bottom <= innerHeight,
      };
    }));
    await page.evaluate(() => window.matchSequenceFixture.hideIdentity());
    await page.clock.runFor(32);
    const plain = await page.locator('.duel-avatar').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().width));
    assert.ok(framed.every((face, index) => Math.abs(face.width - plain[index]) < 1
      && Math.abs(face.width - face.height) < 1 && face.centered && face.imageFills && !face.overlapsCopy && face.scoreFits && face.visible),
    JSON.stringify({ width, height, query, image, framed, plain }));
    await page.close();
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

test('confirmed gains animate only crossed divisions; the confirmed leader alone receives a new rim', async t => {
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
      ignition: document.querySelectorAll('.duel-portrait[data-lead-enter] .portrait-ignition').length,
    };
  });
  assert.deepEqual(actual.tickAnimations, [2, 0, 0]);
  assert.ok(Math.abs(actual.gainHeight - actual.expectedGainHeight) < 1);
  assert.equal(actual.portraitDelay, actual.scoreDelay);
  assert.equal(actual.outsideAnswer, true); assert.equal(actual.goldSweep, 1); assert.equal(actual.outgoing, 1); assert.equal(actual.ignition, 1);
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
