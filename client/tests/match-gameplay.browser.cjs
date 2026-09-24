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
  await expect(page.locator('.duel-score-value').first()).toHaveText('355');
  await expect(page.locator('.duel-scoreboard__gain').first()).toContainText('+165');
  await expect(page.locator('.match-round-moment')).toContainText('3 correct in a row');
  await expect(page.locator('.match-round-moment')).toContainText('You take the lead');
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
  await expect(page.locator('.match-round-moment')).toHaveCount(0);
});

test('wrong answers and timeouts reveal the correct choice without awarding points or a streak', async t => {
  const page = await setup(t);
  await open(page);
  await page.locator('.duel-answer').nth(1).click();
  await page.evaluate(() => window.matchSequenceFixture.reveal({ correct: false }));
  await expect(page.locator('.duel-answer').nth(1)).toHaveClass(/duel-answer--wrong/);
  await expect(page.locator('.duel-answer').first()).toHaveClass(/duel-answer--correct/);
  await expect(page.locator('.duel-score-value').first()).toHaveText('230');
  await expect(page.locator('.match-round-moment')).toBeEmpty();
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
  await expect(page.locator('.duel-score-value').first()).toHaveText('395');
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
  await expect(practice.locator('.match-round-moment')).toContainText('3 correct in a row');
  await expect(practice.getByText('You take the lead', { exact: true })).toHaveCount(0);
  const spectator = await setup(t, '&spectator');
  await open(spectator);
  await expect(spectator.locator('.match-round-status')).toHaveCount(0);
  await expect(spectator.locator('.duel-answer').first()).toBeDisabled();
  await spectator.evaluate(() => window.matchSequenceFixture.reveal());
  await expect(spectator.locator('.duel-answer--correct')).toBeVisible();
  await expect(spectator.locator('.match-round-moment')).toBeEmpty();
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
  await expect(page.locator('.match-round-moment')).toContainText('Ketma-ket 3');
  await expect(page.locator('.match-round-moment')).toContainText('Siz oldinga o‘tdingiz');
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
      sparks: [...document.querySelectorAll('.match-streak__burst b')].filter(el => el.getAnimations().length > 0).length,
    };
  });
  assert.equal(effects.score, '355');
  assert.equal(effects.frames.length, 2);
  const fill = text => Number(text.match(/scaleY\(([^)]+)\)/)[1]);
  assert.ok(Math.abs(fill(effects.frames[0]) - 190 / effects.max) < .00001);
  assert.ok(Math.abs(fill(effects.frames[1]) - 355 / effects.max) < .00001);
  assert.equal(effects.sheen, 1); assert.equal(effects.charge, 1); assert.equal(effects.sparks, 4);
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
    return { positions, sweepHeight: rail.querySelector('.duel-score-rail__shine').getBoundingClientRect().height, trackHeight: rail.clientHeight };
  });
  assert.ok(edge.positions.every(p => p.difference < 1 && Math.abs(p.thickness - 3) < .1), 'The edge follows the score throughout the charge without shrinking');
  assert.ok(edge.sweepHeight >= edge.trackHeight - 5, 'Even a low score gets a sweep through the whole track');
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
  await expect(page.locator('.duel-timer__pulse')).toHaveCSS('animation-name', 'match-timer-pulse');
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
