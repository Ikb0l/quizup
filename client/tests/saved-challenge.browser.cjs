const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = (process.env.CLIENT_TEST_URL || 'http://localhost:5200') + '/tests/saved-challenge-harness.html';
async function setup(t, query = '', viewport = { width: 390, height: 844 }, clock = false) {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport, reducedMotion: 'reduce' });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, [], 'No uncaught feature errors'));
  if (clock) await page.clock.install();
  await page.goto(base + '?' + query); await page.waitForFunction(() => window.savedChallengeFixture); await page.evaluate(() => document.fonts.ready);
  return page;
}
test('anytime is the default, works for offline friends and live stays available for online friends', async t => {
  const page = await setup(t, 'screen=mode');
  await expect(page.getByRole('button', { name: /Play anytime/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: /Play live/ })).toBeDisabled();
  await page.getByRole('button', { name: 'Start challenge', exact: true }).click();
  assert.equal(await page.evaluate(() => window.savedChallengeFixture.calls.find(call => call.name === 'submit-mode').payload.mode), 'anytime');
  await page.goto(base + '?screen=mode&online');
  await page.getByRole('button', { name: /Play live/ }).click();
  await page.getByRole('button', { name: 'Send challenge', exact: true }).click();
  assert.equal(await page.evaluate(() => window.savedChallengeFixture.calls.find(call => call.name === 'submit-mode').payload.mode), 'live');
});
test('own finished attempt waits without exposing the friend score or answers', async t => {
  const page = await setup(t, 'state=waiting');
  await expect(page.getByRole('heading', { name: 'Your attempt is complete' })).toBeVisible();
  await expect(page.locator('.duel-result-players .duel-player__score').first()).toHaveText('280');
  await expect(page.locator('.duel-result-players .duel-player__score')).toHaveCount(1);
  await page.getByRole('button', { name: 'Review Answers', exact: true }).click();
  await expect(page.locator('.duel-review-card')).toHaveCount(3);
  await expect(page.locator('.duel-answer__opponent')).toHaveCount(0);
  assert.equal(await page.locator('body').innerText().then(text => text.includes('420')), false);
  await expect(page.getByRole('button', { name: 'Play again', exact: true })).toHaveCount(0);
});
test('lost answer responses retain the same selection and recover without score duplication', async t => {
  const page = await setup(t, 'state=question');
  await page.evaluate(() => { window.savedChallengeFixture.loseNextAnswer = true; });
  await page.getByRole('button', { name: /I have visited Samarkand twice/ }).click();
  await expect(page.getByRole('button', { name: 'Retry saved answer', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Retry saved answer', exact: true }).click();
  await expect(page.locator('.duel-answer--correct')).toBeVisible();
  assert.equal(await page.evaluate(() => window.savedChallengeFixture.getStore().details[window.savedChallengeFixture.getChallenge().id].myAttempt.score), 140);
  const choices = await page.evaluate(() => window.savedChallengeFixture.calls.filter(call => call.payload.operation === 'answer').map(call => call.payload.answerIndex));
  assert.deepEqual(choices, [0, 0]);
  await expect(page.getByRole('button', { name: 'Next question', exact: true })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Which sentence describes an action in progress?' })).toBeVisible();
});
for (const feedback of ['points', 'streak']) test(`background challenge polls preserve ${feedback} animations without replaying them`, async t => {
  const page = await setup(t, 'state=question&feedback=' + feedback);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.clock.install();
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
  await page.locator('.duel-answer').first().click();
  await page.clock.runFor(80);
  const total = feedback === 'streak' ? 485 : 460;
  await expect(page.locator('.duel--reveal')).toBeVisible();
  const packetPoints = await page.locator('[data-tone="you"] [data-packet-points]').evaluateAll(nodes => nodes.map(node => Number(node.dataset.packetPoints)));
  assert.deepEqual(packetPoints, feedback === 'streak' ? [100, 50, 25] : [100, 50]);
  await page.evaluate(() => {
    window.challengeAnimations = [...document.querySelectorAll('.duel-score-flight--points, .feedback-headline-layer')]
      .flatMap(node => node.getAnimations().map(animation => ({ node, animation })));
  });
  assert.ok(await page.evaluate(() => window.challengeAnimations.length >= 2));
  const before = await page.evaluate(() => window.savedChallengeFixture.getStore().clockOffsetMs);
  for (const skew of [120, -60]) {
    await page.evaluate(async skew => {
      const fixture = window.savedChallengeFixture;
      fixture.clockSkewMs = skew;
      await fixture.getStore().fetchDetail(fixture.getChallenge().id, true);
    }, skew);
    await page.clock.runFor(48);
    assert.notEqual(await page.evaluate(() => window.savedChallengeFixture.getStore().clockOffsetMs), before);
    assert.ok(await page.evaluate(() => window.challengeAnimations.every(({ node, animation }) =>
      node.isConnected && node.getAnimations().includes(animation) && animation.playState !== 'idle')),
    'A clock correction must keep the same running animations');
  }
  await page.clock.runFor(1050);
  await expect(page.locator('.duel-score-value').first()).toHaveText(String(total));
  assert.equal(await page.evaluate(() => window.savedChallengeFixture.getStore().details[window.savedChallengeFixture.getChallenge().id].myAttempt.score), total);
  if (feedback === 'streak') {
    await expect(page.locator('.feedback-headline__number')).toHaveText('3×');
    await expect(page.locator('.feedback-streak-badge').first()).toHaveAttribute('aria-label', '3 in a row');
    assert.ok(await page.locator('.feedback-headline-layer').evaluate(node => node.getAnimations().length > 0));
  }
});
test('all 15 saved rounds animate with real answer history, including the final streak reveal', async t => {
  const page = await setup(t, 'state=question&feedback=sequence', { width: 390, height: 844 }, true);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
  for (let number = 1; number <= 15; number++) {
    await expect(page.locator('.duel-answer').first()).toBeEnabled();
    await page.locator('.duel-answer').first().click();
    await page.clock.runFor(80);
    const confirmed = await page.evaluate(() => window.savedChallengeFixture.getChallenge().myAttempt);
    assert.equal(confirmed.history.length, number, 'Every response retains the previous confirmed answers');
    const flights = await page.locator('.duel-score-flight--points').evaluateAll(nodes => nodes.map(node => node.getAnimations().length));
    assert.ok(flights.length >= 2 && flights.every(count => count > 0), `Round ${number} must animate every point packet`);
    const headline = page.locator('.feedback-headline-layer');
    if (await headline.count()) assert.ok(await headline.evaluate(node => node.getAnimations().length > 0), `Round ${number} must play its selected headline`);
    if ([3, 5, 7, 11, 13, 15].includes(number)) await expect(page.locator('.feedback-headline__number')).toHaveText(number + '×');
    await page.evaluate(async number => {
      const fixture = window.savedChallengeFixture;
      fixture.clockSkewMs = number % 2 ? 40 : -40;
      await fixture.getStore().fetchDetail(fixture.getChallenge().id, true);
    }, number);
    await page.clock.runFor(1200);
    await expect(page.locator('.duel-score-value').first()).toHaveText(String(confirmed.score));
    if (number < 15) {
      // Advance only the normal timers/RPC flow; never seed the next phase or answer.
      for (let tick = 0; tick < 60 && !await page.locator('.duel-answer:not([disabled])').count(); tick++) await page.clock.runFor(100);
    }
  }
  await page.clock.runFor(2000);
  await expect(page.getByRole('heading', { name: 'Your attempt is complete' })).toBeVisible();
  await page.getByRole('button', { name: 'Review Answers', exact: true }).click();
  await expect(page.locator('.duel-review-card')).toHaveCount(15);
});
test('server clock corrections between saved rounds never replay the profile entrance', async t => {
  const page = await setup(t, 'state=question', { width: 390, height: 844 }, true);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
  await page.evaluate(() => {
    window.unexpectedPortraitEntrances = [];
    new MutationObserver(() => {
      for (const node of document.querySelectorAll('.match-introduction, .match-handoff__portrait')) {
        window.unexpectedPortraitEntrances.push(node.className);
      }
    }).observe(document.body, { childList: true, subtree: true });
  });
  for (const number of [1, 2]) {
    await page.locator('.duel-answer').first().click();
    for (let tick = 0; tick < 250 && !await page.locator('.duel--round-intro').count(); tick++) await page.clock.runFor(10);
    await expect(page.locator('.duel--round-intro')).toBeVisible();
    const positions = await page.locator('.duel-scoreboard .duel-avatar').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().y));
    await page.evaluate(async () => {
      const fixture = window.savedChallengeFixture;
      fixture.clockSkewMs -= 150;
      await fixture.getStore().fetchDetail(fixture.getChallenge().id, true);
    });
    await page.clock.runFor(32);
    await expect(page.locator('.match-introduction, .match-handoff__portrait')).toHaveCount(0);
    await expect(page.locator('.duel--round-intro')).toBeVisible();
    assert.deepEqual(await page.locator('.duel-scoreboard .duel-avatar').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().y)), positions);
    for (let tick = 0; tick < 30 && !await page.locator('.duel-answer:not([disabled])').count(); tick++) await page.clock.runFor(100);
    await expect(page.locator('.duel-answer').first()).toBeEnabled();
    assert.equal(await page.evaluate(() => window.savedChallengeFixture.getChallenge().myAttempt.questionNumber), number + 1);
  }
  assert.deepEqual(await page.evaluate(() => window.unexpectedPortraitEntrances), [], 'Even a brief remount must not replay the introduction or move either profile');
  assert.deepEqual(await page.evaluate(() => window.savedChallengeFixture.calls.filter(call => call.payload.operation === 'next').map(call => call.payload.questionNumber)), [1, 2]);
});
for (const state of ['draft', 'pending']) test(`the ${state} challenge portrait transition keeps the first round visible`, async t => {
  const page = await setup(t, 'state=' + state, { width: 390, height: 844 }, true);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
  const challenge = await page.evaluate(() => window.savedChallengeFixture.getChallenge());
  const own = challenge.myRole === 'creator' ? challenge.creator : challenge.recipient;
  const peer = challenge.myRole === 'creator' ? challenge.recipient : challenge.creator;
  await page.locator('.saved-start-action .saved-primary').click();
  for (let tick = 0; tick < 40 && !await page.locator('.match-handoff').count(); tick++) await page.clock.runFor(50);
  await expect(page.locator('.duel--round-intro')).toBeVisible();
  await expect(page.locator('.match-handoff__portrait')).toHaveCount(2);
  const layers = await page.locator('.match-handoff').evaluateAll(nodes => nodes.map(node => ({
    background: getComputedStyle(node).backgroundColor,
    image: getComputedStyle(node).backgroundImage,
    interactive: getComputedStyle(node).pointerEvents,
    moving: node.querySelector('.match-handoff__portrait').getAnimations().length > 0,
  })));
  for (const layer of layers) {
    assert.equal(layer.background, 'rgba(0, 0, 0, 0)', 'Portrait flights must not paint an opaque screen over the round');
    assert.equal(layer.image, 'none', 'Theme gradients must not cover the round during a portrait flight');
    assert.equal(layer.interactive, 'none');
    assert.equal(layer.moving, true, 'Preserve the existing portrait animation');
  }
  await expect(page.locator('.duel-scoreboard__player').first()).toHaveAttribute('data-score-player', own.id);
  await expect(page.locator('.duel-scoreboard__player--opponent')).toHaveAttribute('data-score-player', peer.id);
  await page.clock.runFor(1000);
  await expect(page.locator('.match-handoff')).toHaveCount(0);
  await expect(page.locator('.duel-answer').first()).toBeEnabled();
  await expect(page.locator('.duel-scoreboard__player--opponent .duel-score-value')).toHaveCount(0);
  assert.deepEqual(await page.evaluate(() => window.savedChallengeFixture.getChallenge().opponentAttempt), challenge.opponentAttempt);
  assert.equal(await page.evaluate(() => window.savedChallengeFixture.calls.filter(call => call.payload.operation === 'start').length), 1);
});
test('pending challenge explains the turns and rules without empty scores, then starts normally', async t => {
  const page = await setup(t, 'state=pending&lang=uz');
  await expect(page.locator('.saved-player__status').first()).toHaveText('Tayyor');
  await expect(page.locator('.saved-player__status').last()).toHaveText('Tugatgan');
  await expect(page.locator('.saved-versus b')).toHaveCount(0);
  await expect(page.locator('.saved-comparison-note')).toContainText('ikkalangiz tugatgach');
  await expect(page.locator('.saved-attempt-note')).toContainText('vaqt to‘xtamaydi');
  await page.getByRole('button', { name: 'Boshlash', exact: true }).click();
  await expect(page.locator('.duel-question h1')).toBeVisible();
  assert.equal(await page.evaluate(() => window.savedChallengeFixture.calls.filter(call => call.payload.operation === 'start').length), 1);
});
test('expired challenges cannot start and the decline action remains reachable above the sticky footer', async t => {
  const page = await setup(t, 'state=expired', { width: 320, height: 568 });
  await expect(page.getByRole('button', { name: 'Start challenge', exact: true })).toHaveCount(0);
  await expect(page.locator('.saved-comparison-note')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Expired', exact: true })).toBeVisible();
  await page.goto(base + '?state=pending');
  const decline = page.getByRole('button', { name: 'Decline challenge', exact: true });
  await expect(decline).toBeInViewport({ ratio: 1 });
  const declineStyle = await decline.evaluate(node => ({ color: getComputedStyle(node).color, weight: Number(getComputedStyle(node).fontWeight), height: node.getBoundingClientRect().height }));
  assert.equal(declineStyle.color, 'rgb(255, 255, 255)');
  assert.ok(declineStyle.weight >= 700 && declineStyle.height >= 48);
  await decline.click();
  await expect(page.getByRole('dialog', { name: 'Decline this challenge?' })).toBeVisible();
  await page.getByRole('button', { name: 'Decline', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Declined', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start challenge', exact: true })).toHaveCount(0);
});
test('shared match answers respect the saved reading boundary and offline input lock', async t => {
  const page = await setup(t, 'state=reading');
  await page.clock.install();
  await expect(page.locator('.duel-question h1')).toBeVisible();
  await expect(page.locator('.duel-answer')).toHaveCount(0);
  await page.clock.runFor(10500);
  const answers = page.locator('.duel-answer');
  await expect(answers).toHaveCount(4);
  await expect(answers.first()).toBeEnabled();
  await page.context().setOffline(true);
  await expect(answers.first()).toBeDisabled();
  await page.context().setOffline(false);
  await expect(answers.first()).toBeEnabled();
  await answers.first().click();
  await expect(page.locator('.duel-answer--correct')).toHaveCount(1);
  await expect(answers.first()).toBeDisabled();
  await expect(page.locator('.duel-scoreboard__player--opponent')).not.toContainText('420');
  await expect(page.locator('.duel-scoreboard__player--opponent .match-score-private')).toHaveCount(0);
  await expect(page.locator('.duel-scoreboard__player--opponent .duel-score-value')).toHaveCount(0);
});
test('generic network Retry acknowledges an already decoded essential image after its first readiness request fails', async t => {
  const page = await setup(t, 'state=media&fail-media');
  await expect(page.locator('.match-session-notice').getByRole('button', { name: 'Retry', exact: true })).toBeVisible();
  await page.locator('.match-session-notice').getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Choose the sentence that uses the present perfect correctly.' })).toBeVisible();
  const calls = await page.evaluate(() => window.savedChallengeFixture.calls);
  assert.equal(calls.filter(call => call.name === 'question_image').length, 1, 'Decoded readiness is reused');
  assert.deepEqual(calls.filter(call => call.payload.operation === 'media_ready').map(call => call.payload.mediaStatus), ['ready', 'ready']);
  await expect(page.getByRole('button', { name: /I have visited Samarkand twice/ })).toBeEnabled();
});
test('final results compare both answers, explanations and offer a fresh rematch', async t => {
  const page = await setup(t, 'state=final');
  await expect(page.getByRole('heading', { name: /Defeat/i })).toBeVisible();
  await expect(page.locator('.duel-result-players .duel-player__score').last()).toHaveText('420');
  await page.getByRole('button', { name: 'Review Answers', exact: true }).click();
  await expect(page.locator('.duel-review-card').nth(1).locator('.duel-answer__opponent')).toHaveCount(1);
  await page.locator('.duel-review-card').nth(1).locator('.duel-explanation summary').click();
  await expect(page.locator('.duel-review-card').nth(1).locator('.duel-explanation')).toContainText('past participle');
  await page.getByRole('button', { name: 'Back to results', exact: true }).click();
  await page.getByRole('button', { name: 'Play again', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Play first' })).toBeVisible();
  assert.equal(await page.evaluate(() => window.savedChallengeFixture.calls.filter(call => call.payload.operation === 'create').length), 1);
  assert.equal(await page.evaluate(() => window.savedChallengeFixture.calls.filter(call => call.payload.operation === 'start').length), 0);
});
test('direct links recover on reload and Back goes to the challenge hub', async t => {
  const page = await setup(t, 'state=question&persist');
  const before = await page.evaluate(() => window.savedChallengeFixture.getChallenge().myAttempt.question.answerDeadlineMs);
  await page.reload();
  await page.waitForFunction(() => window.savedChallengeFixture);
  assert.equal(await page.evaluate(() => window.savedChallengeFixture.getChallenge().myAttempt.question.answerDeadlineMs), before);
  await page.getByRole('button', { name: 'Leave', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Leave this attempt?' })).toBeVisible();
  await page.getByRole('button', { name: 'Leave attempt', exact: true }).click();
  await expect(page.locator('#saved-challenges-screen')).toBeVisible();
  assert.equal(await page.evaluate(() => location.hash), '#/challenges');
  await page.locator('.discovery-header').getByRole('button', { name: 'Back', exact: true }).click();
  assert.equal(await page.evaluate(() => location.hash), '#/home');
});

test('expiration during play closes the shared match without advancing another question', async t => {
  const page = await setup(t, 'state=draft');
  await page.getByRole('button', { name: 'Start challenge', exact: true }).click();
  await expect(page.locator('.duel-answer').first()).toBeEnabled();
  await page.locator('.duel-answer').first().click();
  await expect(page.locator('.duel-answer--correct')).toBeVisible();
  await page.evaluate(() => window.savedChallengeFixture.expire());
  await expect(page.getByRole('heading', { name: 'Expired', exact: true })).toBeVisible();
  await expect(page.locator('.duel-live')).toHaveCount(0);
  await page.clock.install();
  await page.clock.runFor(5000);
  const operations = await page.evaluate(() => window.savedChallengeFixture.calls.map(call => call.payload.operation).filter(op => ['start', 'answer', 'next'].includes(op)));
  assert.deepEqual(operations, ['start', 'answer']);
  await expect(page.getByRole('button', { name: 'Play again', exact: true })).toBeVisible();
});

test('expired attempts still use the built-in own-answer review with opponent answers hidden', async t => {
  const page = await setup(t, 'state=expired');
  await page.getByRole('button', { name: 'Review Answers', exact: true }).click();
  await expect(page.locator('.duel-review-card')).toHaveCount(3);
  await expect(page.locator('.duel-answer__opponent')).toHaveCount(0);
  await page.getByRole('button', { name: 'Back to results', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Expired', exact: true })).toBeVisible();
});
test('long Uzbek text fits narrow phones, desktop, and the mode dialog restores focus', async t => {
  for (const viewport of [{ width: 320, height: 568 }, { width: 390, height: 844 }, { width: 1280, height: 900 }]) {
    for (const query of ['screen=hub', 'state=pending', 'state=question', 'state=final', 'screen=mode']) {
      const page = await setup(t, query + '&lang=uz&long', viewport);
      await expect(page.locator('h1,h2').first()).toBeVisible();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false, JSON.stringify({ query, viewport }));
      if (query === 'state=pending') { await expect(page.getByRole('button', { name: 'Boshlash', exact: true })).toBeInViewport(); await expect(page.locator('.saved-deadline')).toHaveText('3 kun ichida boshlang'); }
      if (query === 'state=final') {
        await expect(page.locator('.duel-result-players')).toBeVisible();
        await expect(page.locator('.duel-player__score')).toHaveCount(2);
        const scores = await page.locator('.duel-player__score').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().top));
        assert.ok(Math.abs(scores[0] - scores[1]) < 1, 'Comparison scores align even with a long player name');
      }
      await page.close();
    }
  }
  const page = await setup(t, 'screen=mode');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Challenge friend' }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Challenge friend' })).toBeFocused();
});

test('starting a saved challenge does not depend on or change an existing live game', async t => {
  const page = await setup(t, 'state=pending');
  await page.evaluate(() => window.savedChallengeFixture.seedLiveMatch());
  const live = await page.evaluate(() => window.savedChallengeFixture.getLiveSnapshot());
  const start = page.getByRole('button', { name: 'Start challenge', exact: true });
  await expect(start).toBeEnabled();
  await start.click();
  await expect(page.locator('.duel-question h1')).toBeVisible();
  assert.deepEqual(await page.evaluate(() => window.savedChallengeFixture.getLiveSnapshot()), live);
  await expect(page.locator('.duel-scoreboard')).not.toContainText('Private live opponent');
  await expect(page.locator('.duel-scoreboard')).not.toContainText('999');
  assert.equal(await page.evaluate(() => window.savedChallengeFixture.calls.some(call => call.name === 'get_matchmaking_status')), false);
});


test('a saved attempt uses shared introductions, automatic rounds, final reveal and built-in review', async t => {
  const page = await setup(t, 'state=draft');
  await page.getByRole('button', { name: 'Start challenge', exact: true }).click();
  await expect(page.locator('.match-introduction')).toBeVisible();
  assert.equal(await page.evaluate(() => window.savedChallengeFixture.calls.filter(call => call.payload.operation === 'start').length), 0, 'Introduction precedes the server-owned answer timer');
  for (let number = 1; number <= 3; number++) {
    await expect(page.locator('.duel-answer').first()).toBeEnabled();
    await page.locator('.duel-answer').first().click();
    await expect(page.locator('.duel-answer--correct')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Next question', exact: true })).toHaveCount(0);
    if (number === 3) await expect(page.getByRole('heading', { name: 'Your attempt is complete' })).toHaveCount(0);
  }
  await expect(page.getByRole('heading', { name: 'Your attempt is complete' })).toBeVisible();
  const operations = await page.evaluate(() => window.savedChallengeFixture.calls.map(call => call.payload.operation).filter(op => ['start', 'answer', 'next'].includes(op)));
  assert.deepEqual(operations, ['start', 'answer', 'next', 'answer', 'next', 'answer']);
  await page.getByRole('button', { name: 'Review Answers', exact: true }).click();
  await expect(page.locator('.duel-review-card')).toHaveCount(3);
  await page.getByRole('checkbox').check();
  await expect(page.locator('.duel-review-card')).toHaveCount(1);
  await page.getByRole('button', { name: /Report question/ }).click();
  const report = await page.evaluate(() => window.savedChallengeFixture.getReport());
  assert.equal(report.matchId, 'saved-challenge:' + await page.evaluate(() => window.savedChallengeFixture.getChallenge().id));
  assert.equal(report.questionId, 'q2');
});


test('the result Challenges action always opens the hub, including entries opened from Home', async t => {
  const page = await setup(t, 'state=final');
  for (const state of ['final', 'waiting']) for (const origin of ['home', 'people', 'notifications']) {
    await page.goto(base + '?state=' + state);
    await expect(page.locator('.duel-result-actions')).toBeVisible();
    await page.evaluate(origin => {
      const id = window.savedChallengeFixture.getChallenge().id;
      history.replaceState(null, '', '#/' + origin);
      history.pushState({ discoveryNavigation: true, parentTab: 'play' }, '', '#/challenges/' + id);
      dispatchEvent(new Event('hashchange'));
    }, origin);
    await page.getByRole('button', { name: 'Challenges', exact: true }).click();
    await expect(page.locator('#saved-challenges-screen')).toBeVisible();
    assert.equal(await page.evaluate(() => location.hash), '#/challenges');
  }
});

test('compact introductions fit a small phone with both actions visible and extra rules expandable', async t => {
  const page = await setup(t, 'state=draft', { width: 320, height: 568 });
  for (const lang of ['en', 'uz']) for (const state of ['draft', 'pending']) {
    await page.goto(base + '?state=' + state + '&lang=' + lang);
    await expect(page.locator('.saved-how')).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await expect(page.locator('.saved-start-action .saved-primary')).toBeInViewport({ ratio: 1 });
    await expect(page.locator('.saved-start-action .saved-decline')).toBeInViewport({ ratio: 1 });
    const layout = await page.locator('main').evaluate(node => ({ visible: node.clientHeight, content: node.scrollHeight }));
    assert.ok(layout.content <= layout.visible + 1, JSON.stringify({ lang, state, layout }));
    await expect(page.locator('.saved-how')).not.toHaveAttribute('open');
    await expect(page.locator('.saved-attempt-note')).toBeVisible();
    await page.locator('.saved-how summary').click();
    await expect(page.locator('.saved-rules')).toBeVisible();
  }
});

test('notification challenge destinations return to inbox and home without a two-page loop', async t => {
 const page = await setup(t, 'state=final&screen=navigation');
 for (const viaHub of [false, true]) {
  await page.getByRole('button', { name: 'Notifications', exact: true }).click();
  await expect(page.locator('#activity-screen')).toBeVisible();
  await page.locator('.activity-item__open').click();await expect(page.locator('.duel-result-actions')).toBeVisible();
  if (viaHub) {
   await page.getByRole('button', { name: 'Challenges', exact: true }).click();
   await expect(page.locator('#saved-challenges-screen')).toBeVisible();
  }
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.locator('#activity-screen')).toBeVisible();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.locator('#home-screen')).toBeVisible();
 }
});
test('returning from a hub detail reuses its existing history entry', async t => {
 const page = await setup(t, 'state=final&screen=navigation');
 await page.locator('.home-lobby__challenges').click();
 await expect(page.locator('#saved-challenges-screen')).toBeVisible();
 await page.getByRole('button', { name: /^Completed/ }).click();
 await page.locator('.saved-row').click();
 await expect(page.locator('.duel-result-actions')).toBeVisible();
 const length = await page.evaluate(() => history.length);
 await page.getByRole('button', { name: 'Challenges', exact: true }).click();
 await expect(page.locator('#saved-challenges-screen')).toBeVisible();
 assert.equal(await page.evaluate(() => history.length), length);
 await page.getByRole('button', { name: 'Back', exact: true }).click();
 await expect(page.locator('#home-screen')).toBeVisible();
});
test('confirmation dialogs fit small phones, tablets and desktops and retain focus', async t => {
 const page = await setup(t, 'state=draft');
 for (const [width, height] of [[320,568],[390,844],[768,1024],[1440,900]]) {
  await page.setViewportSize({width,height});
  await page.getByRole('button', { name:'Cancel challenge',exact:true }).click();
  const dialog = page.getByRole('dialog', { name:'Cancel this challenge?' });
  await expect(dialog).toBeInViewport({ratio:1});
  await expect(dialog.getByRole('button', { name:'Keep challenge',exact:true })).toBeInViewport({ratio:1});
  await expect(dialog.getByRole('button', { name:'Cancel challenge',exact:true })).toBeInViewport({ratio:1});
  const geometry = await dialog.evaluate(node => ({ width:node.getBoundingClientRect().width, overflow:node.scrollWidth>node.clientWidth, background:getComputedStyle(node).backgroundColor, radius:getComputedStyle(node).borderRadius }));
  assert.ok(geometry.width<=440 && geometry.width<=width-32);assert.equal(geometry.overflow,false);assert.equal(geometry.radius,'20px');
  await page.keyboard.press('Escape');await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('button', { name:'Cancel challenge',exact:true })).toBeFocused();
 }
});

test('slow saved responses never mount a stale loading screen or replace an answer during confirmation', async t => {
  const page = await setup(t, 'state=pending', { width: 390, height: 844 }, true);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
  await page.evaluate(() => {
    Object.assign(window.savedChallengeFixture.delays, { start: 350, answer: 550, next: 450, get: 160 });
    window.savedLoadingFlashes = [];
    new MutationObserver(records => records.forEach(record => record.addedNodes.forEach(node => {
      if (node instanceof Element && (node.matches('.duel-empty,.saved-media,.app-startup') || node.querySelector('.duel-empty,.saved-media,.app-startup'))) {
        window.savedLoadingFlashes.push(node.textContent);
      }
    }))).observe(document.getElementById('root'), { childList: true, subtree: true });
  });
  await page.locator('.saved-start-action .saved-primary').click();
  for (const index of [0, 1, 0]) {
    for (let tick = 0; tick < 100 && !await page.locator('.duel-answer:not([disabled])').count(); tick++) await page.clock.runFor(100);
    await expect(page.locator('.duel-answer').first()).toBeEnabled();
    await page.evaluate(() => { window.savedQuestionNode = document.querySelector('.duel-question'); window.savedAnswerNodes = [...document.querySelectorAll('.duel-answer')]; });
    await page.locator('.duel-answer').nth(index).click();
    await page.clock.runFor(200);
    await expect(page.locator('.duel-answer:not([disabled])')).toHaveCount(0);
    await page.clock.runFor(500);
    await expect(page.locator('.duel--reveal')).toBeVisible();
    assert.equal(await page.evaluate(() => window.savedQuestionNode === document.querySelector('.duel-question')
      && window.savedAnswerNodes.every((node, i) => node === document.querySelectorAll('.duel-answer')[i])), true,
    'Keep the question, fitted typography and answer targets through every confirmation, including the last answer');
  }
  await page.clock.runFor(2500);
  await expect(page.getByRole('heading', { name: 'Your attempt is complete' })).toBeVisible();
  assert.deepEqual(await page.evaluate(() => window.savedLoadingFlashes), [], 'Even a single committed loading fallback can restart portraits and entry effects');
  const operations = await page.evaluate(() => window.savedChallengeFixture.calls.filter(call => ['start', 'answer', 'next'].includes(call.payload.operation)).map(call => call.payload.operation));
  assert.deepEqual(operations, ['start', 'answer', 'next', 'answer', 'next', 'answer']);
});

test('essential images keep the same shared round screen until decoding and acknowledgement complete', async t => {
  const page = await setup(t, 'state=draft&images&imageDelay=1600&readingMs=1000', { width: 390, height: 844 }, true);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
  await page.locator('.saved-start-action .saved-primary').click();
  await page.clock.runFor(1100);
  await expect(page.locator('.match-round-content')).toBeVisible();
  await page.evaluate(() => { window.savedRoundNode = document.querySelector('.match-round-content'); window.savedRoundPortrait = document.querySelector('.duel-scoreboard .duel-portrait'); });
  await page.clock.runFor(700);
  assert.equal(await page.evaluate(() => window.savedChallengeFixture.getChallenge().myAttempt.phase), 'media_ready');
  assert.equal(await page.evaluate(() => window.savedChallengeFixture.getChallenge().myAttempt.question), null, 'Image preparation must not start an answer clock');
  assert.equal(await page.evaluate(() => window.savedRoundNode === document.querySelector('.match-round-content')
    && window.savedRoundPortrait === document.querySelector('.duel-scoreboard .duel-portrait')), true);
  await expect(page.locator('.saved-media,.duel-empty,.duel-answer')).toHaveCount(0);
  await page.evaluate(async () => { const f = window.savedChallengeFixture; await f.getStore().fetchDetail(f.getChallenge().id, true); });
  assert.equal(await page.evaluate(() => window.savedRoundNode === document.querySelector('.match-round-content')), true, 'A background refresh must retain the image preparation view');
  for (let tick = 0; tick < 30 && !await page.locator('.duel-question').count(); tick++) await page.clock.runFor(100);
  await expect(page.locator('.match-reading-space')).toBeVisible();
  await expect(page.locator('.duel-answer')).toHaveCount(0);
  await expect(page.locator('.question-image img')).toBeVisible();
  await page.clock.runFor(1250);
  await expect(page.locator('.duel-answer').first()).toBeEnabled();
  const calls = await page.evaluate(() => window.savedChallengeFixture.calls);
  assert.equal(calls.filter(call => call.payload.operation === 'media_ready').length, 1);
  assert.equal(calls.filter(call => call.name === 'question_image').length, 1, 'Question reuses the decoded image');
});

test('a waiting result updates in place when the friend finishes and unlocks the comparison', async t => {
  const page = await setup(t, 'state=waiting');
  await expect(page.getByRole('heading', { name: 'Your attempt is complete' })).toBeVisible();
  await expect(page.locator('.duel-result-players .duel-player__score')).toHaveCount(1);
  await page.evaluate(() => { window.savedResultNode = document.querySelector('.duel-result-stage'); window.savedChallengeFixture.finishFriend(); });
  await expect(page.getByRole('heading', { name: /Defeat/i })).toBeVisible();
  assert.equal(await page.evaluate(() => window.savedResultNode === document.querySelector('.duel-result-stage')), true);
  await expect(page.locator('.duel-result-players .duel-player__score').first()).toHaveText('280');
  await expect(page.locator('.duel-result-players .duel-player__score').last()).toHaveText('420');
  await page.getByRole('button', { name: 'Review Answers', exact: true }).click();
  await expect(page.locator('.duel-review-card').nth(1).locator('.duel-answer__opponent')).toHaveCount(1);
});

test('a waiting creator can cancel after finishing, until the recipient starts', async t => {
  const page = await setup(t, 'state=waiting');
  const cancel = page.getByRole('button', { name: 'Cancel challenge', exact: true });
  await cancel.click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel challenge', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Cancelled', exact: true })).toBeVisible();
  await expect(cancel).toHaveCount(0);
  await page.goto(base + '?state=waiting');
  await cancel.click();
  await page.evaluate(() => window.savedChallengeFixture.startFriend());
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(cancel).toHaveCount(0);
  assert.equal(await page.evaluate(() => window.savedChallengeFixture.calls.some(call => call.payload.operation === 'cancel')), false);
});
