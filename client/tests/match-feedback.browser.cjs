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
    const arenaTop = document.querySelector('.duel-scoreboard').getBoundingClientRect().bottom;
    return { packets, flightSize: parseFloat(getComputedStyle(flight).fontSize), arrival: fly.duration + fly.delay, impact: pulse.delay,
      hold: (steady[1].computedOffset - steady[0].computedOffset) * timing.duration,
      center: Math.abs(rect.x + rect.width / 2 - innerWidth / 2), middle: Math.abs(rect.y + rect.height / 2 - innerHeight / 2),
      clear: rect.top > arenaTop && rect.bottom <= innerHeight,
      interactive: getComputedStyle(hero).pointerEvents, morphs: hero.querySelectorAll('svg animate[attributeName="d"]').length };
  });
  assert.deepEqual(actual.packets.map(p => p.points), [100, 50, 60]);
  assert.ok(actual.packets[0].arrival < actual.packets[1].arrival && actual.packets[1].arrival < actual.packets[2].arrival);
  assert.ok(actual.packets[0].start < actual.packets[1].start && actual.packets[1].start < actual.packets[2].start);
  assert.ok(actual.flightSize >= 48); assert.equal(actual.arrival, actual.impact);
  assert.ok(Math.abs(actual.hold - 2000) < 1); assert.ok(actual.center < 1 && actual.middle < 1 && actual.clear, JSON.stringify(actual));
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

test('leader fire transfers during play and celebrates only the local player’s victory', async t => {
  const page = await setup(t);
  await expect(page.locator('.duel-scoreboard__player[data-leading] .feedback-fire__wisps')).toHaveCount(5);
  assert.equal(await page.locator('.feedback-fire__wisps').first().evaluate(n => getComputedStyle(n).animationName), 'feedback-fire-rise');
  const rates = await page.locator('.feedback-fire__wisps').evaluateAll(nodes => nodes.map(n => getComputedStyle(n).animationDuration));
  assert.equal(new Set(rates).size, 5);
  await expect(page.locator('.duel-scoreboard__player:not([data-leading]) .feedback-fire')).toHaveCount(0);
  await page.evaluate(() => window.matchSequenceFixture.reveal({ correct: false, opponentPoints: 150 }));
  await expect(page.locator('.duel-scoreboard__player--opponent .feedback-fire')).toHaveCount(1);
  await expect(page.locator('.duel-scoreboard__player:not(.duel-scoreboard__player--opponent) .feedback-fire')).toHaveCount(0);
  for (const outcome of ['loss', 'draw']) {
    await page.evaluate(outcome => window.matchSequenceFixture.results(outcome), outcome);
    await expect(page.locator('.duel--results')).toBeVisible();
    await expect(page.locator('.duel-celebration')).toHaveCount(0);
    if (outcome === 'loss') {
      await expect(page.locator('[data-outcome="win"] .feedback-fire')).toHaveCount(1);
      await expect(page.locator('.duel-player--opponent .feedback-fire')).toHaveAttribute('data-motion', 'off');
      await expect(page.locator('[data-outcome="loss"] .feedback-fire')).toHaveCount(0);
    } else await expect(page.locator('.duel-winner-fire')).toHaveCount(0);
  }
  await page.evaluate(() => window.matchSequenceFixture.results('win'));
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

test('every reveal frame shows the same leader in the totals, colors, crown, fire and rails', async t => {
  const page = await setup(t);
  const cases = [
    [350, 390, 150, 0], [500, 390, 0, 150], [500, 650, 150, 0],
    [500, 500, 150, 0], [400, 400, 150, 150], [500, 490, 150, 140],
  ];
  for (const [i, [mine, theirs, points, opponentPoints]] of cases.entries()) {
    await page.evaluate(({ i, mine, theirs }) => {
      const f = window.matchSequenceFixture;
      f.start({ number: i + 6, total: 15, mine, theirs });
      f.release(); f.game.getState().consumePendingQuestion();
    }, { i, mine, theirs });
    await page.clock.runFor(2100);
    await page.evaluate(({ points, opponentPoints }) => {
      window.matchSequenceFixture.reveal({ points, correct: points !== 0, streak: 1, opponentPoints });
    }, { points, opponentPoints });
    const totals = [mine + points, theirs + opponentPoints];
    const leader = totals[0] === totals[1] ? -1 : totals[0] > totals[1] ? 0 : 1;
    const changed = Math.sign(mine - theirs) !== Math.sign(totals[0] - totals[1]);
    for (const delay of [0, 32, 288, 480, 600]) {
      await page.clock.runFor(delay);
      const facts = await page.evaluate(() => [...document.querySelectorAll('[data-score-player]')].map((player, index) => {
        const score = player.querySelector('[data-score-total]');
        const rail = document.querySelectorAll('[data-score-rail]')[index];
        return {
          shown: Number(score.textContent), announced: Number(player.querySelector('.sr-only').textContent),
          fire: !!player.querySelector('.feedback-fire'), crown: !!player.querySelector('.duel-scoreboard__leader-crown'),
          burst: !!player.querySelector('.portrait-ignition'),
          tone: getComputedStyle(score).color, fill: getComputedStyle(rail.querySelector('span')).backgroundColor,
        };
      }));
      for (const [side, fact] of facts.entries()) {
        const tone = leader < 0 ? 'rgb(255, 255, 255)' : leader === side ? 'rgb(0, 212, 123)' : 'rgb(255, 87, 95)';
        assert.deepEqual(fact, { shown: totals[side], announced: totals[side], fire: leader === side,
          crown: leader === side, burst: leader === side && changed, tone, fill: tone }, JSON.stringify({ mine, theirs, delay, side }));
      }
    }
  }
});

test('the celebration stays centered on the visible game at peak scale and through the hold', async t => {
  const page = await setup(t);
  for (const [i, [width, height, variant]] of [
    [320, 568, 'lead'], [390, 844, 'lead'], [568, 320, 'lightning'], [667, 375, 'lead'],
    [320, 568, 'perfect'], [1280, 850, 'lead'], [375, 667, 'fast'], [390, 844, 'fastest'],
  ].entries()) {
    await page.setViewportSize({ width, height });
    await page.evaluate(async ({ i, variant }) => {
      const { normalizeFeedbackSnapshot } = await import('/src/lib/gameplay/matchFeedback.ts');
      const f = window.matchSequenceFixture;
      f.start({ number: 6 + i, total: variant === 'perfect' ? 6 + i : 15, mine: variant === 'lead' ? 350 : 450,
        theirs: 390, limit: variant === 'fast' ? 5000 : 10000 });
      f.release(); f.game.getState().consumePendingQuestion();
      const previous = f.game.getState().questionHistory.at(-1);
      f.game.setState(s => ({
        questionHistory: variant === 'fastest' ? [{ ...previous, myCorrect: true, myAnswerIndex: 0, myTimeMs: 5000 }] : [],
        matchPacing: { ...s.matchPacing, feedback: { ...normalizeFeedbackSnapshot(), personalBests: true } },
      }));
    }, { i, variant });
    await page.clock.runFor(2100);
    await page.evaluate(({ i, variant }) => window.matchSequenceFixture.reveal({ points: 150,
      streak: variant === 'perfect' ? 6 + i : 1 }), { i, variant });
    await page.clock.runFor(48);
    await expect(page.locator('.feedback-headline')).toHaveAttribute('data-kind', variant === 'perfect' ? 'streak' : variant);
    if (variant === 'perfect' || variant === 'lead') await expect(page.locator('.feedback-wings')).toHaveCount(1);
    if (variant === 'lead') await expect(page.locator('.feedback-headline__number')).toHaveText('+110');
    const issues = await page.evaluate(() => {
      const result = [];
      const board = document.querySelector('.duel-scoreboard').getBoundingClientRect();
      const centerX = innerWidth / 2;
      const scores = [...document.querySelectorAll('.duel-score-value')].map(n => n.getBoundingClientRect());
      const hero = document.querySelector('.feedback-headline-layer');
      const animation = hero.getAnimations()[0];
      const { delay, duration } = animation.effect.getTiming();
      for (const sample of [delay + 126, delay + duration / 2]) {
        for (const a of document.getAnimations()) { a.pause(); a.currentTime = sample; }
        for (const el of [hero, ...hero.querySelectorAll('.feedback-headline__copy,.feedback-headline__number,.feedback-wings,.feedback-headline__crest')]) {
          const r = el.getBoundingClientRect();
          if (r.top < 0 || r.left < 0 || r.bottom > innerHeight || r.right > innerWidth
            || (board.right >= centerX && r.top < board.bottom)
            || (el.matches('.feedback-headline__copy,.feedback-headline__number,.feedback-headline__crest')
              && scores.some(score => r.right > score.left && r.left < score.right && r.top < score.bottom && r.bottom > score.top))
            || (el === hero && (Math.abs(r.x + r.width / 2 - centerX) > 1
              || Math.abs(r.y + r.height / 2 - innerHeight / 2) > 1))) result.push({ centerX, rect: r.toJSON() });
        }
      }
      return result;
    });
    assert.deepEqual(issues, [], JSON.stringify({ width, height, variant, issues }));
  }
});

test('point breakdowns start on the correct answer and remain legible before their scheduled deposits', async t => {
  const page = await setup(t);
  for (const [i, [width, height, streak, both, mode, bottomRow = false]] of [
    [390, 844, 0, false, 'ranked'], [320, 568, 60, false, 'challenge'],
    [568, 320, 60, true, 'tournament'], [390, 844, 60, true, 'ranked'],
    [320, 568, 60, true, 'challenge'], [667, 375, 0, true, 'tournament'],
    [1280, 800, 60, true, 'bot'], [667, 375, 60, true, 'tournament', true],
    [844, 390, 60, true, 'challenge', true],
  ].entries()) {
    await page.setViewportSize({ width, height });
    await page.evaluate(({ i, mode }) => {
      window.dispatchEvent(new Event('resize'));
      const f = window.matchSequenceFixture;
      f.game.setState({ matchMode: mode });
      f.start({ number: 6 + i, total: 15, mine: 350, theirs: 390 });
      f.release(); f.game.getState().consumePendingQuestion();
    }, { i, mode });
    await page.clock.runFor(2100);
    await page.evaluate(({ streak, both, bottomRow }) => {
      const game = window.matchSequenceFixture.game.getState();
      const correctIndex = bottomRow ? 3 : 0;
      const breakdown = { base: 100, speed: 50, streak, total: 150 + streak };
      const results = game.players.map(({ userId }, i) => {
        const correct = i === 0 || both;
        const single = bottomRow && i === 0;
        const scoreGained = single ? 100 : correct ? breakdown.total : 0;
        return [userId, { correct, answerIndex: correct ? correctIndex : 1, scoreGained,
          scoreBreakdown: single || !correct ? undefined : breakdown,
          totalScore: game.currentQuestion.scores[userId] + scoreGained, timeMs: 1200,
          streak: correct ? (streak && !single ? 5 : 1) : 0 }];
      });
      game.handleReveal({ questionNumber: game.currentQuestion.questionNumber, correctIndex, explanation: '',
        playerResults: Object.fromEntries(results), revealEndsAtMs: Date.now() + 2900 });
    }, { streak, both, bottomRow });
    await page.clock.runFor(48);
    const result = await page.evaluate(() => {
      const labels = [...document.querySelectorAll('.duel-score-flight--points')];
      const animations = labels.map(label => label.getAnimations()[0]);
      const answer = document.querySelector('.duel-answer--correct').getBoundingClientRect();
      const layer = document.querySelector('.duel-score-awards').getBoundingClientRect();
      const anchors = [...document.querySelectorAll('[data-award-player]')].map(group => {
        const points = [...group.querySelectorAll('.duel-score-flight--points')];
        const paths = points.map(n => JSON.stringify(n.getAnimations()[0].effect.getKeyframes().map(k => k.transform)));
        return new Set(paths).size === 1 && points.every(node =>
          Math.abs(parseFloat(node.style.left) + layer.left - answer.x - answer.width / 2) < 1 &&
          Math.abs(parseFloat(node.style.top) + layer.top - answer.y - answer.height / 2) < 1);
      });
      const collisions = [];
      let visible = 0;
      for (let time = 10; time < 960; time += 10) {
        for (const animation of animations) { animation.pause(); animation.currentTime = time; }
        const boxes = labels.filter(label => Number(getComputedStyle(label).opacity) > .05).map(label => label.getBoundingClientRect());
        if (time === 380) visible = boxes.length;
        const overlap = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
        boxes.forEach((rect, index) => {
          if (rect.left < 0 || rect.top < 0 || rect.bottom > innerHeight || rect.right > innerWidth
            || boxes.slice(index + 1).some(other => overlap(other, rect))) collisions.push({ time, rect: rect.toJSON() });
        });
      }
      return { collisions, visible, anchors, arrivals: animations.map(animation => {
        const { duration, delay } = animation.effect.getTiming();
        return Math.round((duration + delay) * 10) / 10;
      }) };
    });
    const schedule = streak ? [633.6, 796.8, 960] : [796.8, 960];
    assert.deepEqual(result.anchors, both ? [true, true] : [true]);
    assert.deepEqual(result.collisions, [], JSON.stringify({ width, height, ...result }));
    const expected = [...(bottomRow ? [960] : schedule), ...(both ? schedule : [])];
    assert.equal(result.visible, expected.length);
    assert.deepEqual(result.arrivals, expected);
  }
});

test('practice launches each bonus from the same answer along one path before the centered celebration', async t => {
  const page = await setup(t);
  for (const [index, [width, height, choice, bonus]] of [
    [390, 844, 3, 25], [320, 568, 0, 0], [568, 320, 0, 25], [1360, 820, 2, 25],
  ].entries()) {
    await page.setViewportSize({ width, height });
    await page.evaluate(index => {
      const f = window.matchSequenceFixture;
      f.game.setState({ matchMode: 'practice', queueMode: 'practice' });
      f.start({ number: index + 6, total: 15, mine: 265, theirs: 0 });
      f.release(); f.game.getState().consumePendingQuestion();
    }, index);
    await page.clock.runFor(2100);
    await page.evaluate(({ choice, bonus }) => {
      const game = window.matchSequenceFixture.game.getState(), me = game.players[0].userId;
      game.handleReveal({ questionNumber: game.currentQuestion.questionNumber, correctIndex: choice, explanation: '',
        revealEndsAtMs: Date.now() + (bonus ? 2900 : 1300), playerResults: {
          [me]: { answerIndex: choice, correct: true, scoreGained: 150 + bonus, totalScore: 415 + bonus, streak: bonus ? 3 : 1,
            timeMs: 1200, scoreBreakdown: { base: 100, speed: 50, streak: bonus, total: 150 + bonus } },
        } });
    }, { choice, bonus });
    await page.clock.runFor(48);
    const result = await page.evaluate(() => {
      const layer = document.querySelector('.duel-score-awards').getBoundingClientRect();
      const answer = document.querySelector('.duel-answer--correct').getBoundingClientRect();
      const labels = [...document.querySelectorAll('.duel-score-flight--points')];
      const centered = labels.every(n => Math.abs(parseFloat(n.style.left) + layer.x - answer.x - answer.width / 2) < 1
        && Math.abs(parseFloat(n.style.top) + layer.y - answer.y - answer.height / 2) < 1);
      const animations = labels.map(n => n.getAnimations()[0]);
      const paths = animations.map(a => a.effect.getKeyframes().map(f => f.transform));
      const timing = animations.map(a => a.effect.getTiming());
      const headline = document.querySelector('.feedback-headline-layer').getAnimations()[0].effect.getTiming();
      const overlaps = [];
      for (let time = 40; time < 960; time += 20) {
        for (const animation of animations) { animation.pause(); animation.currentTime = time; }
        const boxes = labels.filter(n => Number(getComputedStyle(n).opacity) > .1).map(n => n.getBoundingClientRect());
        if (boxes.some((a, i) => boxes.slice(i + 1).some(b => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom))) overlaps.push(time);
      }
      return { centered, samePath: paths.every(p => JSON.stringify(p) === JSON.stringify(paths[0])), overlaps,
        starts: timing.map(t => Math.round(t.delay)), arrivals: timing.map(t => Math.round(t.duration + t.delay)),
        headlineStart: headline.delay, headlineEnd: headline.delay + headline.duration };
    });
    assert.equal(result.centered, true);
    assert.equal(result.samePath, true);
    assert.deepEqual(result.starts, bonus ? [0, 163, 326] : [0, 163]);
    assert.deepEqual(result.arrivals, bonus ? [634, 797, 960] : [797, 960]);
    assert.deepEqual(result.overlaps, [], JSON.stringify({ width, height, result }));
    assert.ok(result.headlineStart > result.starts.at(-1) && result.headlineEnd <= (bonus ? 2900 : 1300));
    await page.clock.runFor(1250);
    await expect(page.locator('.duel-score-value').first()).toHaveText(String(415 + bonus));
  }
});
