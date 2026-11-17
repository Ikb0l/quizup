const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');

async function arena(t) {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'no-preference' });
  await page.goto((process.env.CLIENT_TEST_URL || 'http://localhost:5200') + '/tests/mobile-layout-harness.html?scenario=game');
  await page.evaluate(async () => {
    const moduleUrl = path => performance.getEntriesByType('resource').map(e => e.name).find(url => new URL(url).pathname === path) || path;
    window.arenaGame = (await import(moduleUrl('/src/stores/gameStore.ts'))).useGameStore;
    window.arenaSettings = (await import(moduleUrl('/src/stores/settingsStore.ts'))).useSettingsStore;
    window.arenaSettings.getState().updateSetting('showOpponentProgress', true);
  });
  await page.waitForFunction(() => window.arenaGame.getState().players.length === 2);
  await expect(page.locator('.duel-live')).toBeVisible();
  return page;
}

test('portrait initials preserve joined emoji and combining letters', async t => {
  const page = await arena(t);
  await page.evaluate(() => window.arenaGame.setState({ players: window.arenaGame.getState().players.map((p, i) => ({ ...p, username: i ? 'e\u0301 mile' : '👩🏽‍💻 Oʻgʻiloy' })) }));
  await expect(page.locator('.duel-scoreboard .duel-avatar').first()).toHaveText('👩🏽‍💻O');
  await expect(page.locator('.duel-scoreboard .duel-avatar').last()).toHaveText('E\u0301M');
  await page.evaluate(() => document.fonts.ready);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('DOM.enable');
  await cdp.send('CSS.enable');
  const { root } = await cdp.send('DOM.getDocument');
  const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: '.duel-scoreboard .duel-avatar' });
  const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
  assert.ok(fonts.some(font => /emoji/i.test(font.familyName) && font.glyphCount > 0), 'Emoji initials must render glyphs instead of missing-font boxes');
  await cdp.detach();
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const fits = await page.locator('.duel-scoreboard .duel-avatar').first().evaluate(el => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const text = range.getBoundingClientRect();
      return text.width <= el.clientWidth + 1 && text.height <= el.clientHeight + 1;
    });
    assert.ok(fits, 'Joined emoji and letter initials must fit inside the compact portrait');
  }
});

test('the original leader colors, crown and score rails follow scores and clear on a tie', async t => {
  const page = await arena(t);
  const leader = page.locator('.duel-scoreboard__player[data-leading="true"]');
  const scores = page.locator('.duel-scoreboard__player > strong');
  const fills = page.locator('.duel-score-rail > span');
  for (const [left, right, expectedLeader, leftColor, rightColor] of [
    [0, 0, null, 'rgb(255, 255, 255)', 'rgb(255, 255, 255)'],
    [300, 150, 'player-0', 'rgb(0, 212, 123)', 'rgb(255, 87, 95)'],
    [300, 300, null, 'rgb(255, 255, 255)', 'rgb(255, 255, 255)'],
    [300, 500, 'player-1', 'rgb(255, 87, 95)', 'rgb(0, 212, 123)'],
  ]) {
    await page.evaluate(([left, right]) => window.arenaGame.setState({ players: window.arenaGame.getState().players.map((p, i) => ({ ...p, score: i ? right : left })) }), [left, right]);
    await expect(leader).toHaveCount(expectedLeader ? 1 : 0);
    if (expectedLeader) {
      await expect(leader).toHaveAttribute('data-score-player', expectedLeader);
      await expect(leader.locator('.duel-scoreboard__leader-crown')).toBeVisible();
    }
    await expect(scores.first()).toHaveCSS('color', leftColor);
    await expect(scores.last()).toHaveCSS('color', rightColor);
    await expect(fills.first()).toHaveCSS('background-color', leftColor);
    await expect(fills.last()).toHaveCSS('background-color', rightColor);
    await expect(page.locator('.duel-score-rail').first()).toHaveAttribute('aria-valuenow', String(left));
    for (const [index, value] of [left, right].entries()) {
      const rail = page.locator('.duel-score-rail').nth(index);
      if (value === 0) {
        await expect(rail.locator('.duel-score-rail__cap')).toBeHidden();
      } else {
        await expect(rail.locator('.duel-score-rail__cap')).toBeVisible();
        await expect.poll(() => rail.evaluate(el => {
          const fill = el.querySelector(':scope > span').getBoundingClientRect();
          const cap = el.querySelector('.duel-score-rail__cap').getBoundingClientRect();
          return Math.abs(fill.top - cap.top) < 1 && Math.abs(cap.height - 3) < .1;
        })).toBe(true);
      }
    }
  }
  await page.evaluate(() => window.arenaGame.setState({ matchMode: 'practice', queueMode: 'practice' }));
  await expect(leader).toHaveCount(0);
  await expect(page.locator('.duel-scoreboard__leader-crown')).toHaveCount(0);
});

test('leader flames stop for hidden tabs and reduced motion while scores remain readable', async t => {
  const page = await arena(t);
  await page.evaluate(() => window.arenaGame.setState({ players: window.arenaGame.getState().players.map((p, i) => ({ ...p, score: i ? 0 : 250 })) }));
  const main = page.locator('.duel-live');
  const glow = page.locator('.duel-scoreboard .feedback-fire');
  const texture = glow.locator('.feedback-fire__texture');
  const wisps = glow.locator('.feedback-fire__wisps');
  await expect(main).toHaveAttribute('data-motion', 'running');
  await expect(glow).toHaveAttribute('data-motion', 'on');
  await expect(texture).toHaveAttribute('href', /\/art\/effects\/leader-fire\.webp/);
  await expect(texture).toHaveCSS('animation-name', 'feedback-fire-sway');
  await expect(wisps).toHaveCount(5);
  await expect(wisps.first()).toHaveCSS('animation-name', 'feedback-fire-rise');
  await expect(glow.locator('filter')).toHaveCount(0);
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await expect(main).toHaveAttribute('data-motion', 'reduced');
  await expect(glow).toHaveAttribute('data-motion', 'off');
  await expect(texture).toHaveCSS('animation-name', 'none');
  await expect(wisps.first()).toHaveCSS('animation-name', 'none');
  await expect(page.locator('[data-leading="true"] .duel-score-value')).toHaveText('250');
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: false, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await expect(main).toHaveAttribute('data-motion', 'running');
  await expect(texture).toHaveCSS('animation-name', 'feedback-fire-sway');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(texture).toHaveCSS('animation-name', 'none');
  await expect(wisps.first()).toHaveCSS('animation-name', 'none');
  assert.equal(await glow.evaluate(el => getComputedStyle(el).pointerEvents), 'none');
  await expect(page.locator('.duel-answer').first()).toBeEnabled();
});

test('reveal marks an incorrect choice from either player and preserves the correct choice', async t => {
  const page = await arena(t);
  await page.evaluate(() => window.arenaGame.getState().handleReveal({
    questionNumber: 1, correctIndex: 0, explanation: 'The correct choice.',
    playerResults: {
      'player-0': { answerIndex: 0, correct: true, scoreGained: 150, totalScore: 150, streak: 1, timeMs: 1800 },
      'player-1': { answerIndex: 1, correct: false, scoreGained: 0, totalScore: 0, streak: 0, timeMs: 1500 },
    },
  }));
  await expect(page.locator('.duel-answer--correct')).toHaveCount(1);
  await expect(page.locator('.duel-answer--wrong')).toHaveCount(1);
  await expect(page.locator('.duel-answer--wrong .duel-answer__opponent')).toBeVisible();
  await expect(page.locator('.duel-answer').first()).toBeDisabled();
});

test('score trails start over the correct answer even when the arena is centered on desktop', async t => {
  const page = await arena(t);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForTimeout(150);
  await page.evaluate(() => window.dispatchEvent(new Event('mobile-qa-reveal')));
  const flight = page.locator('[data-tone="you"] .duel-score-flight--points');
  await expect(flight).toHaveText('+150');
  await expect.poll(() => flight.evaluate(el => el.getAnimations().length)).toBe(1);
  const position = await flight.evaluate(el => {
    const animation = el.getAnimations()[0];
    animation.pause();
    animation.currentTime = 0;
    const actual = el.getBoundingClientRect();
    const answer = document.querySelector('.duel-answer--correct').getBoundingClientRect();
    return { x: actual.x + actual.width / 2, expected: answer.x + answer.width / 2 };
  });
  assert.ok(Math.abs(position.x - position.expected) < 1, JSON.stringify(position));
  const arrival = await flight.evaluate(el => {
    const animation = el.getAnimations()[0];
    animation.currentTime = animation.effect.getTiming().duration - .01;
    const actual = el.getBoundingClientRect();
    const score = document.querySelector('[data-score-player="player-0"] .duel-score-value').getBoundingClientRect();
    return { x: actual.x + actual.width / 2, y: actual.y + actual.height / 2, expectedX: score.x + score.width / 2, expectedY: score.y + score.height / 2 };
  });
  assert.ok(Math.abs(arrival.x - arrival.expectedX) < 2 && Math.abs(arrival.y - arrival.expectedY) < 2, JSON.stringify(arrival));
});
