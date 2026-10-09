const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.CLIENT_TEST_URL || 'http://localhost:5200';
async function setup(t, viewport = { width: 390, height: 844 }, language = 'en') {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport, reducedMotion: 'no-preference' });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.clock.install();
  await page.goto(base + '/tests/match-sequence-harness.html?round&lang=' + language);
  await page.waitForFunction(() => window.matchSequenceFixture);
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
  await page.evaluate(() => { const f = window.matchSequenceFixture; f.start({ number: 5, total: 15, mine: 400, theirs: 390 }); f.release(); f.game.getState().consumePendingQuestion(); });
  await page.clock.runFor(2100);
  return page;
}
async function reveal(page) {
  await page.evaluate(() => {
    const f = window.matchSequenceFixture; f.reveal({ streak: 5, points: 210 });
    f.game.setState(state => ({ lastReveal: { ...state.lastReveal, playerResults: Object.fromEntries(Object.entries(state.lastReveal.playerResults).map(([id, result], i) => [id, i ? result : { ...result, scoreBreakdown: { base: 100, speed: 50, streak: 60, total: 210 } }])) } }));
  });
  await page.clock.runFor(48);
}

test('base, speed and streak packets deposit separately into the exact total while the central streak holds', async t => {
  const page = await setup(t);
  const before = await page.locator('.duel-answer').evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect().toJSON()));
  await reveal(page);
  await expect(page.locator('.duel-score-value').first()).toHaveText('400');
  await expect(page.locator('.duel-score-value').first()).toHaveAttribute('aria-label', '610');
  assert.equal(await page.evaluate(() => window.matchSequenceFixture.game.getState().players[0].score), 610);
  const actual = await page.evaluate(() => {
    const flight = document.querySelector('.duel-score-flight--points'), counter = document.querySelector('.duel-score-value');
    const fly = flight.getAnimations()[0].effect.getTiming(), pulse = counter.getAnimations()[0].effect.getTiming();
    const packets = [...document.querySelectorAll('[data-tone="you"] [data-packet-points]')].map(n => { const t = n.querySelector('.duel-score-flight--points').getAnimations()[0].effect.getTiming(); return { points: Number(n.dataset.packetPoints), start: t.delay, arrival: t.delay + t.duration }; });
    const hero = document.querySelector('.feedback-headline-layer'), animation = hero.getAnimations()[0];
    const timing = animation.effect.getTiming(), frames = animation.effect.getKeyframes();
    const steady = frames.filter(f => f.opacity === '1' && f.transform === 'translate(-50%, -50%) scale(1)');
    animation.pause(); animation.currentTime = timing.delay + timing.duration / 2;
    const rect = hero.getBoundingClientRect();
    return { packets, flightSize: parseFloat(getComputedStyle(flight).fontSize), arrival: fly.duration + fly.delay, impact: pulse.delay,
      hold: (steady[1].computedOffset - steady[0].computedOffset) * timing.duration,
      center: Math.abs(rect.x + rect.width / 2 - innerWidth / 2), middle: Math.abs(rect.y + rect.height / 2 - innerHeight / 2),
      interactive: getComputedStyle(hero).pointerEvents, morphs: hero.querySelectorAll('svg animate[attributeName="d"]').length };
  });
  assert.deepEqual(actual.packets.map(p => p.points), [100, 50, 60]);
  assert.ok(actual.packets[0].arrival < actual.packets[1].arrival && actual.packets[1].arrival < actual.packets[2].arrival);
  assert.ok(actual.packets[0].start < actual.packets[1].start && actual.packets[1].start < actual.packets[2].start);
  assert.ok(actual.flightSize >= 48); assert.equal(actual.arrival, actual.impact);
  assert.ok(Math.abs(actual.hold - 2000) < 1); assert.ok(actual.center < 1 && actual.middle < 20, JSON.stringify(actual));
  assert.equal(actual.interactive, 'none'); assert.ok(actual.morphs > 0);
  await page.clock.runFor(720);
  assert.ok(Number(await page.locator('.duel-score-value').first().textContent()) > 400);
  assert.ok(Number(await page.locator('.duel-score-value').first().textContent()) < 610);
  await page.clock.runFor(580);
  await expect(page.locator('.duel-score-value').first()).toHaveText('610');
  await expect(page.locator('.feedback-summary__breakdown')).toContainText('100');
  await expect(page.locator('.feedback-summary__breakdown')).toContainText('+50');
  await expect(page.locator('.feedback-summary__breakdown')).toContainText('+60');
  assert.deepEqual(await page.locator('.duel-answer').evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect().toJSON())), before);
  await page.evaluate(() => { window.matchSequenceFixture.reveal({ streak: 5, points: 210 }); });
  await page.clock.runFor(32);
  await expect(page.locator('.duel-score-value').first()).toHaveText('610');
  assert.deepEqual(await page.evaluate(() => window.matchSequenceFixture.soundEvents), ['onStreak']);
});

test('leader fire transfers with the score lead and appears only on the result winner', async t => {
  const page = await setup(t);
  await expect(page.locator('.duel-scoreboard__player[data-leading] .feedback-fire__wisps')).toHaveCount(5);
  assert.equal(await page.locator('.feedback-fire__wisps').first().evaluate(n => getComputedStyle(n).animationName), 'feedback-fire-rise');
  const rates = await page.locator('.feedback-fire__wisps').evaluateAll(nodes => nodes.map(n => getComputedStyle(n).animationDuration));
  assert.equal(new Set(rates).size, 5);
  await expect(page.locator('.duel-scoreboard__player:not([data-leading]) .feedback-fire')).toHaveCount(0);
  await page.evaluate(() => window.matchSequenceFixture.reveal({ correct: false, opponentPoints: 150 }));
  await expect(page.locator('.duel-scoreboard__player--opponent .feedback-fire')).toHaveCount(1);
  await expect(page.locator('.duel-scoreboard__player:not(.duel-scoreboard__player--opponent) .feedback-fire')).toHaveCount(0);
  await page.evaluate(() => window.matchSequenceFixture.results('loss'));
  await expect(page.locator('[data-outcome="win"] .feedback-fire')).toHaveCount(1);
  await expect(page.locator('[data-outcome="loss"] .feedback-fire')).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(await page.locator('.feedback-fire__wisps').first().evaluate(n => getComputedStyle(n).animationName), 'none');
});

test('persistent streak survives intro and reading, clears on a confirmed miss, and snapshots never replay', async t => {
  const page = await setup(t); await reveal(page);
  await page.evaluate(() => { const f = window.matchSequenceFixture, now = Date.now(); f.game.getState().handleRoundIntro({ questionNumber: 6, totalQuestions: 15, category: 'english', serverTimeMs: now, startsAtMs: now, endsAtMs: now + 1200, scores: {} }); });
  await expect(page.locator('.feedback-streak-badge').first()).toHaveAttribute('aria-label', '5 in a row');
  await expect(page.locator('.feedback-summary')).toContainText('Last answer');
  await page.evaluate(() => { const f = window.matchSequenceFixture; f.start({ number: 6, total: 15 }); f.release(); f.game.getState().consumePendingQuestion(); });
  await page.clock.runFor(2100);
  await expect(page.locator('.feedback-streak-badge').first()).toHaveAttribute('aria-label', '5 in a row');
  await page.evaluate(() => window.matchSequenceFixture.reveal({ correct: false }));
  await expect(page.locator('.feedback-streak-badge')).toHaveCount(0);
  await page.evaluate(() => {
    const f = window.matchSequenceFixture; f.game.setState({ phase: 'question' });
    f.game.getState().handleReveal({ ...f.game.getState().lastReveal, authoritativeSnapshot: true });
  });
  await page.clock.runFor(32);
  assert.equal(await page.locator('.duel-score-awards').evaluate(el => el.getAnimations({ subtree: true }).length), 0);
});

test('short, reduced-motion and disabled-effect modes keep exact facts and skip long motion', async t => {
  for (const mode of ['short', 'reduced', 'off']) {
    const page = await setup(t);
    await page.evaluate(mode => {
      const f = window.matchSequenceFixture;
      if (mode === 'short') f.game.setState(state => ({ matchPacing: { ...state.matchPacing, revealDelayMs: 120, revealEffectsMs: 120 } }));
      if (mode === 'reduced') f.reducedMotion();
    }, mode);
    if (mode === 'off') await page.evaluate(async () => {
      const { normalizeFeedbackSnapshot } = await import('/src/lib/gameplay/matchFeedback.ts');
      window.matchSequenceFixture.game.setState(state => ({ matchPacing: { ...state.matchPacing, feedback: { ...normalizeFeedbackSnapshot(), intensity: 'off' } } }));
    });
    await reveal(page);
    await expect(page.locator('.duel-score-value').first()).toHaveText('610');
    await expect(page.locator('.feedback-headline-layer')).toHaveCount(0);
    assert.equal(await page.locator('.feedback-summary').evaluate(n => getComputedStyle(n).clipPath), 'inset(50%)');
    await expect(page.locator('.feedback-streak-badge').first()).toHaveAttribute('aria-label', '5 in a row');
    if (mode === 'off') await expect(page.locator('.feedback-fire')).toHaveCount(0);
  }
});

test('English and Uzbek feedback fit small phones, landscape and desktop without moving answer targets', async t => {
  for (const [width, height, language] of [[320, 568, 'en'], [320, 568, 'uz'], [390, 844, 'uz'], [667, 375, 'en'], [1440, 900, 'en']]) {
    const page = await setup(t, { width, height }, language); await reveal(page);
    const geometry = await page.evaluate(() => {
      const badge = document.querySelector('.feedback-streak-badge'), summary = document.querySelector('.feedback-summary');
      return { overflow: document.documentElement.scrollWidth > innerWidth, badgeSize: parseFloat(getComputedStyle(badge).fontSize), summaryBottom: summary.getBoundingClientRect().bottom };
    });
    assert.equal(geometry.overflow, false); assert.ok(geometry.badgeSize >= 14); assert.ok(geometry.summaryBottom <= height + 1, JSON.stringify({ width, height, ...geometry }));
  }
});

test('hiding the tab cancels a pending deposit and restores the exact score without replay', async t => {
  const page = await setup(t); await reveal(page);
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await expect(page.locator('.duel-score-value').first()).toHaveText('610');
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: false, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await page.clock.runFor(2000);
  await expect(page.locator('.duel-score-value').first()).toHaveText('610');
  assert.equal(await page.locator('.feedback-headline-layer').evaluate(el => el.getAnimations().length), 0);
});


test('3, 5, 7, 11, 13 and 15 pop even in a one-second reveal, with no visible text summary', async t => {
  for (const streak of [3, 5, 7, 11, 13, 15]) {
    const page = await setup(t);
    await page.evaluate(streak => {
      const f = window.matchSequenceFixture;
      f.game.setState(s => ({ matchPacing: { ...s.matchPacing, revealDelayMs: 1000, revealEffectsMs: 1000 } }));
      f.reveal({ streak, points: 165 });
    }, streak);
    await page.clock.runFor(48);
    await expect(page.locator('.feedback-headline__number')).toHaveText(streak + '×');
    const timing = await page.locator('.feedback-headline-layer').evaluate(n => { const a = n.getAnimations()[0]; return a.effect.getTiming(); });
    assert.ok(timing.delay + timing.duration <= 1000);
    assert.equal(await page.locator('.feedback-summary').evaluate(n => getComputedStyle(n).clipPath), 'inset(50%)');
    await expect(page.locator('.feedback-headline__praise, .feedback-headline__copy > span, .feedback-summary__recognition')).toHaveCount(0);
  }
});


test('a turbo match honors the extended authoritative reveal deadline and plays point-arrival sounds once', async t => {
  const page = await setup(t);
  await page.evaluate(() => {
    const f = window.matchSequenceFixture;
    window.depositCues = [];
    f.gameSounds.onScoreDeposit = (index, gain) => window.depositCues.push({ index, gain });
    f.game.setState(s => ({ matchPacing: { ...s.matchPacing, revealDelayMs: 120, revealEffectsMs: 130 } }));
    f.reveal({ streak: 11, points: 210, breakdown: { base: 100, speed: 50, streak: 60, total: 210 } });
    f.game.setState(s => ({ lastReveal: { ...s.lastReveal, revealEndsAtMs: Date.now() + 2900 } }));
  });
  await page.clock.runFor(48);
  await expect(page.locator('.feedback-headline__number')).toHaveText('11×');
  await expect(page.locator('[data-tone="you"] [data-packet-points]')).toHaveCount(3);
  await page.clock.runFor(1300);
  assert.deepEqual(await page.evaluate(() => window.depositCues), [{ index: 0, gain: 100 }, { index: 1, gain: 100 }, { index: 2, gain: 100 }]);
  await expect(page.locator('.duel-score-value').first()).toHaveText('610');
  await page.clock.runFor(1000);
  assert.equal(await page.evaluate(() => window.depositCues.length), 3);
});

test('off-screen counters keep their authoritative total without waiting for a skipped flight', async t => {
  const page = await setup(t);
  await page.addStyleTag({ content: '[data-score-player] { transform: translateY(-1500px) !important; }' });
  await reveal(page);
  await expect(page.locator('.duel-score-value').first()).toHaveText('610');
  assert.equal(await page.locator('.duel-score-flight--points').first().evaluate(n => n.getAnimations().length), 0);
});

test('an unavailable animation restores the score and cancels optional reveal effects', async t => {
  const page = await setup(t);
  await page.evaluate(() => {
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      if (this.matches('.duel-answer-burst__outline')) throw new Error('Animation unavailable');
      return animate.apply(this, args);
    };
  });
  await reveal(page);
  await expect(page.locator('.duel-score-value').first()).toHaveText('610');
  assert.equal(await page.evaluate(() => window.matchSequenceFixture.game.getState().players[0].score), 610);
  assert.equal(await page.locator('.duel-score-awards').evaluate(n => n.getAnimations({ subtree: true })
    .filter(animation => !(animation instanceof CSSAnimation || animation instanceof CSSTransition)).length), 0);
});
