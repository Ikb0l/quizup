const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.CLIENT_TEST_URL || 'http://localhost:5200';
async function setup(t, query = '', viewport = { width: 390, height: 844 }) {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport, reducedMotion: 'no-preference' });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, [], 'No uncaught gameplay errors'));
  await page.clock.install();
  await page.goto(base + '/tests/match-sequence-harness.html?round' + query);
  await page.waitForFunction(() => window.matchSequenceFixture);
  await page.evaluate(() => document.fonts.ready);
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
  return page;
}
async function open(page, config = {}) {
  await page.evaluate(config => { window.matchSequenceFixture.start(config); window.matchSequenceFixture.release(); }, config);
  await page.clock.runFor(2050);
  await expect(page.locator('.duel-answer')).toHaveCount(4);
}
const boxes = locator => locator.evaluateAll(nodes => nodes.map(node => { const r = node.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; }));
function sameTargets(before, after) {
  assert.equal(after.length, before.length);
  assert.ok(after.every((r, i) => Object.keys(r).every(key => Math.abs(r[key] - before[i][key]) <= 1)), JSON.stringify({ before, after }));
}

test('confirmation preserves fitted copy and answer targets while rotation and the next question still refit', async t => {
  const page = await setup(t, '&lang=uz');
  await open(page);
  await page.evaluate(() => {
    window.retainedQuestion = document.querySelector('.duel-question h1');
    window.retainedAnswers = [...document.querySelectorAll('.duel-answer')];
    window.retainedSizes = [window.retainedQuestion, ...window.retainedAnswers.map(node => node.querySelector('.duel-answer__body'))]
      .map(node => getComputedStyle(node).fontSize);
  });
  const before = await boxes(page.locator('.duel-answer'));
  await page.evaluate(() => window.matchSequenceFixture.reveal());
  await page.clock.runFor(32);
  assert.equal(await page.evaluate(() => window.retainedQuestion === document.querySelector('.duel-question h1')
    && window.retainedAnswers.every((node, index) => node === document.querySelectorAll('.duel-answer')[index])), true);
  assert.deepEqual(await page.evaluate(() => [window.retainedQuestion, ...window.retainedAnswers.map(node => node.querySelector('.duel-answer__body'))]
    .map(node => getComputedStyle(node).fontSize)), await page.evaluate(() => window.retainedSizes));
  sameTargets(before, await boxes(page.locator('.duel-answer')));
  await page.setViewportSize({ width: 667, height: 375 });
  await page.clock.runFor(2000);
  const fits = await page.evaluate(() => {
    const inside = (text, slot) => {
      const range = document.createRange(); range.selectNodeContents(text);
      const r = range.getBoundingClientRect(), box = slot.getBoundingClientRect();
      return r.left >= box.left - 1 && r.right <= box.right + 1 && r.top >= box.top - 1 && r.bottom <= box.bottom + 1;
    };
    return inside(document.querySelector('.duel-question h1'), document.querySelector('.duel-question-copy'))
      && [...document.querySelectorAll('.duel-answer')].every(node => inside(node.querySelector('.duel-answer__body > span'), node));
  });
  assert.equal(fits, true, 'retained text still fits the rotated layout');
  await open(page, { number: 6 });
  assert.equal(await page.evaluate(() => window.retainedQuestion === document.querySelector('.duel-question h1')), false);
  await expect(page.locator('.duel-answer:disabled')).toHaveCount(0);
});

test('results rematch expiry follows corrected server time and leaves review usable', async t => {
  const page = await setup(t);
  await page.evaluate(() => {
    const f = window.matchSequenceFixture;
    f.results();
    f.game.setState(state => ({ matchResult: { ...state.matchResult, rematchAvailable: true, rematchExpiresAt: Date.now() + 2500 },
      questionHistory: [{ questionNumber: 1, questionText: 'A reviewed question', options: ['Yes', 'No'], correctIndex: 0, myAnswerIndex: 0, myCorrect: true, myTimeMs: 1000 }] }));
  });
  await expect(page.locator('.duel-button--rematch')).toHaveCount(1);
  await page.clock.runFor(2000);
  await page.evaluate(() => window.matchSequenceFixture.game.setState({ serverTimeOffsetMs: 1000 }));
  await page.clock.runFor(600);
  await expect(page.locator('.duel-button--rematch')).toHaveCount(1);
  await page.locator('.duel-button--review').click();
  await page.clock.runFor(1000);
  await expect(page.locator('.duel-button--rematch')).toHaveCount(0);
  await expect(page.getByText('A reviewed question', { exact: true })).toBeVisible();
});

test('score impact starts at point arrival and a central milestone keeps answer targets fixed', async t => {
  for (const [width, height] of [[390, 844], [320, 568], [667, 375]]) {
    const page = await setup(t, '&lang=uz', { width, height });
    await open(page, { number: 10, total: 15, mine: 190, theirs: 230 });
    const before = await boxes(page.locator('.duel-answer'));
    await page.evaluate(() => window.matchSequenceFixture.reveal({ streak: 10 }));
    await page.clock.runFor(32);
    const result = await page.evaluate(() => {
      const flight = document.querySelector('.duel-score-flight--points').getAnimations()[0];
      const score = document.querySelector('.duel-score-value');
      const pulse = score.getAnimations()[0];
      const impact = document.querySelector('.duel-score-impact');
      const target = score.getBoundingClientRect();
      const layer = document.querySelector('.duel-score-awards').getBoundingClientRect();
      const time = animation => animation.effect.getTiming();
      const arrival = time(flight).delay + time(flight).duration;
      const impactDelay = time(pulse).delay;
      const offset = Math.abs(parseFloat(impact.style.left) + layer.left - (target.x + target.width / 2));
      const offsetY = Math.abs(parseFloat(impact.style.top) + layer.top - (target.y + target.height / 2));
      for (const a of document.getAnimations()) { a.pause(); a.currentTime = 1600; }
      const badge = document.querySelector('.feedback-headline-layer');
      const b = badge.getBoundingClientRect();
      return { arrival, impactDelay, offset, offsetY,
        visible: Number(getComputedStyle(badge).opacity) > .95 && Number(getComputedStyle(badge.querySelector('.feedback-headline')).opacity) > .95,
        fits: b.left >= 0 && b.right <= innerWidth && b.top >= 0 && b.bottom <= innerHeight,
        center: Math.abs(b.x + b.width / 2 - innerWidth / 2) < 1 && Math.abs(b.y + b.height / 2 - innerHeight / 2) < 1,
        overlaps: [...document.querySelectorAll('.duel-score-value')].some(el => {
          const r = el.getBoundingClientRect();
          const copy = badge.querySelector('.feedback-headline__copy').getBoundingClientRect();
          return copy.left < r.right && r.left < copy.right && copy.top < r.bottom && r.top < copy.bottom;
        }),
        numberSize: parseFloat(getComputedStyle(badge.querySelector('strong')).fontSize),
        pointerEvents: getComputedStyle(badge).pointerEvents,
      };
    });
    assert.equal(result.arrival, result.impactDelay);
    assert.ok(result.offset < 1 && result.offsetY < 1, JSON.stringify(result));
    assert.equal(result.center, true); assert.equal(result.visible, true); assert.equal(result.fits, true); assert.equal(result.overlaps, false);
    assert.equal(result.pointerEvents, 'none');
    assert.ok(result.numberSize >= 58, JSON.stringify(result));
    sameTargets(before, await boxes(page.locator('.duel-answer')));
    await expect(page.locator('.feedback-headline')).toHaveAttribute('data-tier', '4');
    await expect(page.locator('.duel-score-value').first()).toHaveAttribute('aria-label', '355');
    // All one-shot effects disappear after their budget, including the central celebration.
    await page.evaluate(() => { for (const a of document.getAnimations()) a.currentTime = 4000; });
    await expect(page.locator('.feedback-headline-layer')).toHaveCSS('opacity', '0');
    assert.equal(await page.locator('.feedback-summary').evaluate(n => getComputedStyle(n).clipPath), 'inset(50%)');
  }
});

test('streaks escalate only at milestones and a 120ms reveal never queues a long celebration', async t => {
  const page = await setup(t);
  for (const [number, streak, tier] of [[5, 3, '1'], [6, 4, null], [7, 5, '2'], [8, 7, '3'], [10, 10, '4'], [15, 15, '5']]) {
    await open(page, { number, total: 15 });
    await page.evaluate(streak => window.matchSequenceFixture.reveal({ streak }), streak);
    await page.clock.runFor(32);
    if (tier) await expect(page.locator('.feedback-headline')).toHaveAttribute('data-tier', tier);
    else await expect(page.locator('.feedback-headline[data-kind="streak"]')).toHaveCount(0);
  }
  await open(page, { number: 16, total: 30 });
  await page.evaluate(() => {
    const f = window.matchSequenceFixture;
    f.game.setState(state => ({ matchPacing: { ...state.matchPacing, revealDelayMs: 120, revealEffectsMs: 130 } }));
    window.effectDurations = [];
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (frames, timing) {
      window.effectDurations.push(timing.delay + timing.duration);
      return animate.call(this, frames, timing);
    };
    f.reveal({ streak: 10 });
  });
  await page.clock.runFor(32);
  assert.ok(await page.evaluate(() => window.effectDurations.length > 0 && window.effectDurations.every(value => value <= 120)));
  assert.equal(await page.locator('.duel-score-flight--points').evaluate(el => el.getAnimations().length), 0);
  await page.evaluate(() => window.matchSequenceFixture.read(false, 17));
  await expect(page.locator('.duel-score-awards')).toHaveCount(0);
  await expect(page.locator('.duel--question')).toBeVisible();
});

test('feedback failures cannot prevent sending an answer or committing confirmed scores', async t => {
  const page = await setup(t);
  await open(page);
  await page.evaluate(() => {
    // Use the actual fixture instance; an unversioned dynamic import can create
    // a second module after Vite has timestamped the active HMR graph.
    const { gameSounds } = window.matchSequenceFixture;
    gameSounds.onAnswerSelect = () => {
      window.sentBeforeFeedback = window.matchSequenceFixture.submitted;
      throw new Error('Unavailable vibration/audio');
    };
    gameSounds.onStreak = () => { throw new Error('Unavailable streak audio'); };
  });
  await page.locator('.duel-answer').first().click();
  assert.equal(await page.evaluate(() => window.sentBeforeFeedback), 1);
  await expect(page.locator('.duel-answer').first()).toBeDisabled();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.evaluate(() => window.matchSequenceFixture.reveal({ streak: 5 }));
  await expect(page.locator('.duel--reveal')).toBeVisible();
  await expect(page.locator('.duel-score-value').first()).toHaveAttribute('aria-label', '395');
  assert.equal(await page.evaluate(() => window.matchSequenceFixture.game.getState().questionHistory.length), 1);
  await page.evaluate(() => window.matchSequenceFixture.reveal({ streak: 5 }));
  await expect(page.locator('.duel-score-value').first()).toHaveAttribute('aria-label', '395');
});

test('the original reading card and arena remain, with steady answer targets through feedback', async t => {
  let number = 4;
  for (const [width, height] of [[320, 568], [390, 844], [667, 375]]) {
    const page = await setup(t, '', { width, height });
    await page.evaluate(number => { window.matchSequenceFixture.start({ number }); window.matchSequenceFixture.release(); }, ++number);
    await page.clock.runFor(50);
    await expect(page.locator('.match-reading-space__clock')).toBeVisible();
    await expect(page.locator('.match-answer-placeholder, .duel-progress')).toHaveCount(0);
    await expect(page.locator('.duel-answer')).toHaveCount(0);
    await page.clock.runFor(2000);
    await expect(page.locator('.duel-answer')).toHaveCount(4);
    const before = await boxes(page.locator('.duel-answer'));
    await expect(page.locator('.duel-answer').first()).toHaveCSS('background-color', 'rgb(246, 251, 247)');
    await expect(page.locator('.duel-answer__body').first()).toHaveCSS('text-align', 'center');
    assert.equal(await page.locator('.duel-answer').evaluateAll(nodes => nodes.every(n => !n.disabled && getComputedStyle(n).transform === 'none')), true);
    await page.locator('.duel-answer').first().click();
    await expect(page.getByText('Answer selected', { exact: true })).toBeVisible();
    sameTargets(before, await boxes(page.locator('.duel-answer')));
    await page.evaluate(() => window.matchSequenceFixture.reveal());
    sameTargets(before, await boxes(page.locator('.duel-answer')));
    assert.ok(before.every(r => r.h >= 44 && r.y >= 0 && r.y + r.h <= height));
  }
});

test('sending and acknowledgement stay distinct, with neutral opponent progress and no choice leak', async t => {
  const page = await setup(t);
  await open(page);
  await page.locator('.duel-answer').nth(2).click();
  await expect(page.getByText('Answer selected', { exact: true })).toBeVisible();
  await expect(page.getByText('Confirming…', { exact: true })).toBeVisible();
  await expect(page.getByText('Answer received', { exact: true })).toHaveCount(0);
  await expect(page.locator('.duel-timer')).toHaveClass(/duel-timer--waiting/);
  await page.evaluate(() => window.matchSequenceFixture.acknowledge(true));
  await expect(page.locator('.duel-scoreboard__player--opponent small[data-answered]')).toHaveText('Answered');
  await expect(page.locator('.duel-answer--correct, .duel-answer--wrong, .duel-answer__opponent')).toHaveCount(0);
  await page.evaluate(() => window.matchSequenceFixture.settings({ showOpponentProgress: false }));
  await expect(page.locator('.duel-scoreboard__player--opponent small[data-answered], .duel-score-rail--opponent')).toHaveCount(0);
  await page.evaluate(() => window.matchSequenceFixture.acknowledge());
  await expect(page.getByText('Answer received', { exact: true })).toBeVisible();
  await expect(page.getByText('Waiting for result', { exact: true })).toBeVisible();
  assert.equal(await page.locator('.duel-answer').evaluateAll(nodes => nodes.every(n => n.disabled)), true);
  await expect(page.locator('.duel-answer').nth(2)).toHaveAttribute('aria-pressed', 'true');
});

test('a failed send can retry without faking receipt or accepting an expired answer', async t => {
  const page = await setup(t);
  await open(page);
  await page.evaluate(() => window.matchSequenceFixture.submission(true));
  await page.locator('.duel-answer').first().click();
  await expect(page.getByRole('alert')).toContainText('Couldn’t send');
  await expect(page.locator('.duel-answer').first()).toBeEnabled();
  await expect(page.getByText('Answer received', { exact: true })).toHaveCount(0);
  await page.evaluate(() => window.matchSequenceFixture.submission());
  await page.locator('.duel-answer').first().click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  assert.equal(await page.evaluate(() => window.matchSequenceFixture.submitted), 2);
  await open(page, { number: 6, limit: 1000 });
  await page.clock.runFor(1100);
  await expect(page.getByText('Time’s up', { exact: true })).toBeVisible();
  await expect(page.locator('.duel-answer').first()).toBeDisabled();
  await page.evaluate(() => window.matchSequenceFixture.game.getState().submitAnswer(0));
  assert.equal(await page.evaluate(() => window.matchSequenceFixture.submitted), 2);
});

test('server points, streak and lead change are coordinated once and the next question interrupts them', async t => {
  const page = await setup(t);
  await open(page, { mine: 190, theirs: 230 });
  await page.locator('.duel-answer').first().click();
  await page.evaluate(() => {
    window.effectCalls = [];
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) { window.effectCalls.push(this.className); return animate.apply(this, args); };
    window.matchSequenceFixture.reveal();
  });
  await page.clock.runFor(32);
  await expect(page.locator('.duel-score-value').first()).toHaveAttribute('aria-label', '355');
  await expect(page.locator('.duel-scoreboard__gain').first()).toContainText('+165');
  await expect(page.locator('.feedback-summary')).toContainText('3 in a row');
  await expect(page.locator('.feedback-headline')).toHaveCount(1);
  await expect(page.locator('.duel-scoreboard__player[data-leading]')).toHaveAttribute('data-score-player', '11111111-1111-4111-8111-111111111111');
  const calls = await page.evaluate(() => window.effectCalls.length);
  assert.ok(calls >= 5, 'The confirmed reveal animates points, mark and exact score');
  await page.evaluate(() => window.matchSequenceFixture.reveal());
  await page.clock.runFor(32);
  assert.equal(await page.evaluate(() => window.effectCalls.length), calls);
  assert.deepEqual(await page.evaluate(() => window.matchSequenceFixture.soundEvents), ['onStreak']);
  await page.evaluate(() => window.matchSequenceFixture.read(false, 6));
  await expect(page.locator('.duel--question')).toBeVisible();
  await expect(page.locator('.duel-score-awards')).toHaveCount(0);
  await expect(page.locator('.feedback-summary')).toContainText('Last answer');
});

test('wrong answers and timeouts reveal the correct choice without awarding points or a streak', async t => {
  const page = await setup(t);
  await open(page);
  await page.locator('.duel-answer').nth(1).click();
  await page.evaluate(() => window.matchSequenceFixture.reveal({ correct: false }));
  await expect(page.locator('.duel-answer').nth(1)).toHaveClass(/duel-answer--wrong/);
  await expect(page.locator('.duel-answer').first()).toHaveClass(/duel-answer--correct/);
  await expect(page.locator('.duel-score-value').first()).toHaveText('230');
  await expect(page.locator('.match-streak')).toHaveCount(0);
    await expect(page.locator('.feedback-headline-layer')).toHaveCount(0);
  await expect(page.locator('.duel-score-flight--points')).toHaveCount(0);
  await open(page, { number: 6 });
  await page.evaluate(() => window.matchSequenceFixture.reveal({ timeout: true }));
  await expect(page.locator('.duel-answer[aria-pressed="true"]')).toHaveCount(0);
  await expect(page.locator('.duel-answer').first()).toHaveClass(/duel-answer--correct/);
});

test('timer urgency adapts to the round and never replays on reconnect, hidden resume or after selection', async t => {
  const page = await setup(t);
  await open(page, { limit: 5000 });
  await expect(page.locator('.duel-timer')).not.toHaveClass(/duel-timer--urgent/);
  await page.clock.runFor(3100);
  await expect(page.locator('.duel-timer strong')).toHaveText('2');
  await expect(page.locator('.duel-timer')).not.toHaveClass(/duel-timer--urgent/);
  await page.clock.runFor(1000);
  await expect(page.locator('.duel-timer')).toHaveClass(/duel-timer--urgent/);
  assert.deepEqual(await page.evaluate(() => window.matchSequenceFixture.soundEvents), ['onTimeWarning']);
  await open(page, { number: 6, limit: 15000 });
  await page.locator('.duel-answer').first().click();
  await page.clock.runFor(12500);
  await expect(page.locator('.duel-timer')).not.toHaveClass(/duel-timer--urgent/);
  assert.equal(await page.evaluate(() => window.matchSequenceFixture.soundEvents.length), 1);
  await open(page, { number: 7, limit: 5000 });
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await page.clock.runFor(4500);
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: false, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await page.clock.runFor(100);
  assert.equal(await page.evaluate(() => window.matchSequenceFixture.soundEvents.length), 1);
  await page.evaluate(() => window.matchSequenceFixture.reconnect());
  await page.clock.runFor(50);
  await expect(page.locator('.duel-answers')).not.toHaveAttribute('data-entering', 'true');
  assert.equal(await page.evaluate(() => window.matchSequenceFixture.soundEvents.length), 1);
});

test('motion preferences, hidden tabs and reconnects preserve facts without replaying score effects', async t => {
  const page = await setup(t);
  await open(page);
  await page.evaluate(() => {
    window.effectCalls = [];
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) { window.effectCalls.push(this.className); return animate.apply(this, args); };
    window.matchSequenceFixture.reducedMotion();
  });
  await expect(page.locator('main')).toHaveAttribute('data-motion', 'reduced');
  await page.evaluate(() => window.matchSequenceFixture.reveal());
  await page.clock.runFor(32);
  assert.equal(await page.evaluate(() => window.effectCalls.length), 0);
  await expect(page.locator('.duel-score-value').first()).toHaveAttribute('aria-label', '395');
  await page.evaluate(() => window.matchSequenceFixture.reducedMotion(false));
  await page.clock.runFor(32);
  assert.equal(await page.evaluate(() => window.effectCalls.length), 0);
  await open(page, { number: 6 });
  await page.evaluate(() => window.matchSequenceFixture.reveal());
  await page.clock.runFor(32);
  assert.ok(await page.evaluate(() => window.effectCalls.length > 0));
  const calls = await page.evaluate(() => window.effectCalls.length);
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await expect(page.locator('main')).toHaveAttribute('data-motion', 'reduced');
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: false, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await page.evaluate(() => { const f = window.matchSequenceFixture; f.game.setState({ phase: 'question' }); });
  await expect(page.locator('.duel--question')).toBeVisible();
  await page.evaluate(() => window.matchSequenceFixture.reveal());
  await page.clock.runFor(32);
  assert.equal(await page.evaluate(() => window.effectCalls.length), calls);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(page.locator('main')).toHaveAttribute('data-motion', 'reduced');
});

test('practice, spectator and hidden-clock modes use the appropriate feedback', async t => {
  const practice = await setup(t, '&practice');
  await open(practice, { number: 7 });
  await expect(practice.locator('.duel-scoreboard__player')).toHaveCount(1);
  await practice.evaluate(() => window.matchSequenceFixture.settings({ showTimer: false }));
  await expect(practice.getByRole('timer')).toHaveCount(0);
  await practice.evaluate(() => window.matchSequenceFixture.reveal());
  await expect(practice.locator('.feedback-summary')).toContainText('3 in a row');
  await expect(practice.getByText('You take the lead', { exact: true })).toHaveCount(0);
  const spectator = await setup(t, '&spectator');
  await open(spectator);
  await expect(spectator.locator('.match-round-status')).toHaveCount(0);
  await expect(spectator.locator('.duel-answer').first()).toBeDisabled();
  await spectator.evaluate(() => window.matchSequenceFixture.reveal());
  await expect(spectator.locator('.duel-answer--correct')).toBeVisible();
  await expect(spectator.locator('.feedback-summary')).toHaveCount(0);
  assert.deepEqual(await spectator.evaluate(() => window.matchSequenceFixture.soundEvents), []);
});

test('long questions and passages, translated copy and large scores stay usable on a small phone', async t => {
  const page = await setup(t, '&lang=uz');
  await page.setViewportSize({ width: 320, height: 568 });
  await open(page, { long: true, passage: true, mine: 12340, theirs: 12345 });
  await expect(page.locator('.duel-passage')).toBeVisible();
  const layout = await page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth > innerWidth || document.querySelector('main').scrollHeight > document.querySelector('main').clientHeight + 1,
    scoresFit: [...document.querySelectorAll('.duel-scoreboard__player > strong')].every(el => {
      const value = el.querySelector('.duel-score-value').getBoundingClientRect(), player = el.parentElement.getBoundingClientRect();
      return value.left >= player.left - 1 && value.right <= player.right + 1;
    }),
    readable: document.querySelector('.duel-question-copy').scrollHeight > document.querySelector('.duel-question-copy').clientHeight,
  }));
  assert.equal(layout.overflow, false); assert.equal(layout.scoresFit, true); assert.equal(layout.readable, true);
  await page.locator('.duel-question-copy').evaluate(el => { el.scrollTop = el.scrollHeight; });
  await expect(page.locator('.duel-answer').last()).toBeInViewport();
  await page.evaluate(() => window.matchSequenceFixture.reveal());
  await expect(page.locator('.duel-scoreboard__gain').first()).toContainText('+165');
  await expect(page.locator('.feedback-summary')).toContainText('3 ta ketma-ket');
  await expect(page.locator('.feedback-headline')).toHaveCount(1);
  const feedback = await page.locator('.match-answer-feedback').boundingBox();
  assert.ok(feedback.y + feedback.height <= 568, 'Long translated feedback stays on the phone');
});

test('correct and wrong colors stay readable; sweeps, streak sparks and score-bar charge use confirmed points', async t => {
  const page = await setup(t);
  await open(page, { mine: 190, theirs: 230 });
  const before = await boxes(page.locator('.duel-answer'));
  await page.evaluate(() => window.matchSequenceFixture.reveal());
  await page.clock.runFor(32);
  sameTargets(before, await boxes(page.locator('.duel-answer')));
  const colors = await page.locator('.duel-answer--correct, .duel-answer--wrong').evaluateAll(nodes => nodes.map(node => {
    const style = getComputedStyle(node);
    return { foreground: style.color, background: style.backgroundImage };
  }));
  const luminance = rgb => rgb.map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
  for (const color of colors) {
    const foreground = luminance(color.foreground.match(/\d+/g).map(Number));
    const stops = [...color.background.matchAll(/rgb\((\d+), (\d+), (\d+)\)/g)].map(match => luminance(match.slice(1).map(Number)));
    assert.ok(stops.length >= 2, 'Both results have a deliberate gradient treatment');
    assert.ok(stops.every(background => (Math.max(background, foreground) + .05) / (Math.min(background, foreground) + .05) >= 4.5), JSON.stringify(color));
  }
  await expect(page.locator('.duel-answer--correct .duel-answer__mark')).toHaveCSS('background-color', 'rgb(9, 98, 61)');
  await expect(page.locator('.duel-answer--wrong .duel-answer__mark')).toHaveCSS('background-color', 'rgb(164, 43, 67)');
  const effects = await page.evaluate(() => {
    const rail = document.querySelector('.duel-score-rail');
    const animation = rail.querySelector(':scope > span').getAnimations().find(animation => animation.effect.getKeyframes().some(frame => String(frame.transform).startsWith('scaleY(')));
    return {
      score: rail.getAttribute('aria-valuenow'),
      max: Number(rail.getAttribute('aria-valuemax')),
      frames: animation?.effect.getKeyframes().map(frame => frame.transform),
      sheen: document.querySelector('.duel-answer--correct .duel-answer__sheen').getAnimations().length,
      charge: rail.querySelector('.duel-score-rail__shine').getAnimations().length,
      sparks: [...document.querySelectorAll('.feedback-headline__rays > b')].filter(el => el.getAnimations().length > 0).length,
    };
  });
  assert.equal(effects.score, '355');
  assert.equal(effects.frames.length, 2);
  const fill = text => Number(text.match(/scaleY\(([^)]+)\)/)[1]);
  assert.ok(Math.abs(fill(effects.frames[0]) - 190 / effects.max) < .00001);
  assert.ok(Math.abs(fill(effects.frames[1]) - 355 / effects.max) < .00001);
  assert.equal(effects.sheen, 1); assert.equal(effects.charge, 1); assert.ok(effects.sparks >= 6 && effects.sparks <= 14, 'The milestone emits its bounded spark burst');
  const edge = await page.evaluate(() => {
    const rail = document.querySelector('.duel-score-rail');
    const fill = rail.querySelector(':scope > span');
    const level = rail.querySelector('.duel-score-rail__level');
    const charge = fill.getAnimations().find(a => a.effect.getKeyframes().some(f => String(f.transform).startsWith('scaleY(')));
    const lift = level.getAnimations().find(a => a.effect.getKeyframes().some(f => String(f.transform).startsWith('translateY(')));
    charge.pause(); lift.pause();
    const positions = [0, .5, 1].map(progress => {
      charge.currentTime = charge.effect.getTiming().duration * progress;
      lift.currentTime = lift.effect.getTiming().duration * progress;
      const cap = rail.querySelector('.duel-score-rail__cap').getBoundingClientRect();
      return { difference: Math.abs(fill.getBoundingClientRect().top - cap.top), thickness: cap.height };
    });
    const shine = rail.querySelector('.duel-score-rail__shine').getAnimations()[0];
    return { positions, mask: shine.effect.getKeyframes().map(frame => frame.clipPath).filter(Boolean),
      start: 190 / Number(rail.getAttribute('aria-valuemax')) * 100,
      end: 355 / Number(rail.getAttribute('aria-valuemax')) * 100 };
  });
  assert.ok(edge.positions.every(p => p.difference < 1 && Math.abs(p.thickness - 3) < .1), 'The edge follows the score throughout the charge without shrinking');
  const [start, end] = edge.mask.map(frame => [...frame.matchAll(/([.0-9]+)%/g)].map(m => Number(m[1])));
  assert.ok(Math.abs(start[0] - (100 - edge.start)) < .001 && Math.abs(end[0] - (100 - edge.end)) < .001);
  assert.ok([start, end].every(frame => Math.abs(frame.at(-1) - edge.start) < .001), 'The shine is restricted to the gain');
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  assert.equal(await page.locator('.duel-score-rail__shine').first().evaluate(el => el.getAnimations().length), 0);
  assert.equal(await page.locator('.duel-score-rail__level').first().evaluate(el => el.getAnimations().length), 0);
});

test('timer tip follows the remaining arc, urgent pulses stop after selection and reduced motion disables decoration', async t => {
  const page = await setup(t);
  await open(page, { limit: 15000 });
  await page.clock.runFor(3700);
  const timer = await page.getByRole('timer').evaluate(el => ({ turn: parseFloat(el.style.getPropertyValue('--timer-turn')), offset: Number(el.querySelector('.duel-timer__value').getAttribute('stroke-dashoffset')) }));
  assert.ok(Math.abs(timer.turn + 360 * timer.offset / 182.212) < .01);
  await expect(page.locator('.duel-timer__tip')).toBeVisible();
  await page.clock.runFor(8400);
  await expect(page.getByRole('timer')).toHaveCSS('color', 'rgb(255, 132, 117)');
  const pulse = page.locator('.duel-timer__pulse');
  await expect(pulse).toHaveCSS('animation-name', 'match-timer-pulse');
  await pulse.evaluate(node => node.dataset.first = 'yes');
  await page.clock.runFor(1050);
  await expect(pulse).toHaveAttribute('data-first', 'yes');
  await expect(page.locator('.duel-timer strong')).toHaveCSS('animation-name', 'none');
  await page.locator('.duel-answer').first().click();
  await expect(page.locator('.duel-timer__pulse')).toHaveCount(0);
  await expect(page.locator('.duel-timer strong')).toHaveCSS('animation-name', 'none');
  await open(page, { number: 6 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(page.locator('.duel-timer__tip')).toBeHidden();
  await expect(page.locator('.duel-timer strong')).toHaveCSS('animation-name', 'none');
  await page.evaluate(() => window.matchSequenceFixture.reveal());
  await expect(page.locator('.duel-answer--correct')).toBeVisible();
  assert.equal(await page.locator('.duel-answer__sheen').first().evaluate(el => el.getAnimations().length), 0);
});

test('short formats and overtime use their own milestones and preserve only confirmed avatar progress', async t => {
  const page = await setup(t);
  await open(page, {number:5,total:7});
  await page.evaluate(()=>window.matchSequenceFixture.reveal({streak:5}));
  await page.clock.runFor(32);
  await expect(page.locator('.feedback-headline')).toHaveAttribute('data-tier','3');
  await expect(page.locator('.feedback-streak-badge')).toHaveAttribute('aria-label', '5 in a row');
  await open(page, {number:6,total:7});
  await expect(page.locator('.feedback-streak-badge')).toHaveAttribute('aria-label', '5 in a row');
  await page.evaluate(()=>window.matchSequenceFixture.reveal({correct:false}));
  await expect(page.locator('.feedback-streak-badge')).toHaveCount(0);
  await open(page, {number:8,total:10});
  await page.evaluate(()=>{
    const f=window.matchSequenceFixture;
    f.game.setState(state=>({currentQuestion:{...state.currentQuestion,stage:'overtime',overtimeBlock:1,blockLength:3,blockQuestionNumber:1}}));
    f.reveal({streak:1});
  });
  await expect(page.locator('.feedback-streak-badge')).toHaveAttribute('aria-label', '1 in a row');
  await open(page, {number:10,total:10});
  await page.evaluate(()=>{
    const f=window.matchSequenceFixture;
    f.game.setState(state=>({currentQuestion:{...state.currentQuestion,stage:'overtime',overtimeBlock:1,blockLength:3,blockQuestionNumber:3}}));
    f.reveal({streak:3});
  });
  await page.clock.runFor(32);
  await expect(page.locator('.feedback-headline')).toHaveAttribute('data-tier','5');
  await expect(page.locator('.feedback-streak-badge')).toHaveAttribute('aria-label', '3 in a row');
});

test('a milestone over an image fades only revealed content, protects answers and restores it on interruption', async t => {
  const page=await setup(t,'',{width:320,height:568});
  await page.evaluate(()=>{const f=window.matchSequenceFixture;f.image();f.release();});await page.clock.runFor(2050);
  await page.evaluate(()=>window.matchSequenceFixture.reveal({streak:3}));await page.clock.runFor(32);
  const motion=await page.evaluate(()=>{
    for(const animation of document.getAnimations()){animation.pause();animation.currentTime=1600;}
    const b=document.querySelector('.feedback-headline-layer').getBoundingClientRect(),a=document.querySelector('.duel-answers').getBoundingClientRect();
    const effects=[...document.querySelectorAll('.duel-score-awards, .duel-score-awards *')].flatMap(el=>el.getAnimations());
    return {clear:getComputedStyle(document.querySelector('.feedback-headline-layer')).pointerEvents==='none'&&a.bottom<=innerHeight,imageOpacity:Number(getComputedStyle(document.querySelector('.question-image')).opacity),count:effects.length,
      onlyCompositor:effects.every(animation=>animation.effect.getKeyframes().every(frame=>Object.keys(frame).every(key=>['offset','computedOffset','easing','composite','opacity','transform'].includes(key))))};
  });
  assert.equal(motion.clear,true);assert.equal(motion.imageOpacity,0);assert.equal(motion.onlyCompositor,true);assert.ok(motion.count<85,JSON.stringify(motion));
  await page.evaluate(()=>window.matchSequenceFixture.read(false,6));
  await expect(page.locator('.feedback-headline-layer')).toHaveCount(0);
  await expect(page.locator('.duel-question-copy')).toHaveCSS('opacity','1');
});

test('short copy grows and longer copy fits with shared answer type and stable targets', async t => {
  const page = await setup(t, '&lang=uz', { width: 320, height: 568 });
  await open(page);
  const change = async (text, options) => page.evaluate(({text, options}) => {
    window.matchSequenceFixture.game.setState(state => ({currentQuestion: {...state.currentQuestion,
      question: {...state.currentQuestion.question, text, options}}}));
  }, {text, options});
  const type = () => page.evaluate(() => ({
    question: parseFloat(getComputedStyle(document.querySelector('.duel-question h1')).fontSize),
    answers: [...document.querySelectorAll('.duel-answer__body')].map(el => parseFloat(getComputedStyle(el).fontSize)),
    questionFont: getComputedStyle(document.querySelector('.duel-question h1')).fontFamily,
    answerFont: getComputedStyle(document.querySelector('.duel-answer__body')).fontFamily,
  }));
  const issues = () => page.evaluate(async () => (await import('/src/lib/gameplay/questionLayoutFit.ts')).questionLayoutIssues(document));
  await change('2 + 2 = ?', ['1', '2', '3', '4']);
  const short = await type(), targets = await boxes(page.locator('.duel-answer'));
  assert.ok(short.question >= 24); assert.ok(short.answers.every(size => size >= 18));
  assert.match(short.questionFont, /Nunito/); assert.match(short.answerFont, /Outfit/);
  await change("Oq xaltalar yuvilgan. Yuvilgan xaltalarning barchasi quritilgan. Kamida bitta kichik xalta oq. Qaysi xulosa to'g'ri?", [
    'Kichik xaltalarning hech biri yuvilmagan', 'Ba’zi kichiklari yuvilib quritilgan',
    'Hech bir kichik xalta quritilmagan', 'Barcha quritilgan xaltalar kichik',
  ]);
  const long = await type();
  assert.ok(long.question >= 20 && long.question < short.question, JSON.stringify({short,long}));
  assert.equal(new Set(long.answers).size, 1, 'all options share a common size');
  assert.ok(long.answers.every(size => size >= 16 && size <= long.question - 2));
  sameTargets(targets, await boxes(page.locator('.duel-answer')));
  assert.deepEqual(await issues(), []);
  await page.evaluate(() => window.matchSequenceFixture.reveal({streak:1}));
  await page.clock.runFor(1200);
  sameTargets(targets, await boxes(page.locator('.duel-answer')));
  assert.deepEqual(await type(), long, 'selection and feedback do not change type');
  await page.clock.resume();
  for (const viewport of [{width:390,height:844},{width:568,height:320}]) {
    await page.setViewportSize(viewport);
    await expect.poll(issues, {message: JSON.stringify(viewport)}).toEqual([]);
    const resized = await type();
    assert.ok(resized.answers.every(size => size <= resized.question - 2), JSON.stringify(resized));
  }
  await page.setViewportSize({width:320,height:568});
  await expect.poll(issues).toEqual([]);
  await change('2 + 2 = ?', ['1', '2', '3', '4']);
  assert.deepEqual(await type(), short, 'new short copy grows again');
  sameTargets(targets, await boxes(page.locator('.duel-answer')));
});
