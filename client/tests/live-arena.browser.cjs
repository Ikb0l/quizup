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

test('the live leader crown follows the scores, clears on a tie and stays absent in practice', async t => {
  const page = await arena(t);
  const leader = page.locator('.duel-scoreboard__player[data-leading="true"]');
  const scores = page.locator('.duel-scoreboard__player > strong');
  const fills = page.locator('.duel-score-rail > span');
  await expect(leader).toHaveCount(0);
  await expect(scores.first()).toHaveCSS('color', 'rgb(255, 255, 255)');
  await expect(scores.last()).toHaveCSS('color', 'rgb(255, 255, 255)');

  await page.evaluate(() => window.arenaGame.setState({ players: window.arenaGame.getState().players.map((p, i) => ({ ...p, score: i ? 150 : 300 })) }));
  await expect(leader).toHaveAttribute('data-score-player', 'player-0');
  await expect(leader.locator('.duel-scoreboard__leader-crown')).toBeVisible();
  await expect(leader.locator('.duel-score-value')).toHaveText('300');
  await expect(page.locator('.duel-score-rail').first()).toHaveAttribute('aria-valuenow', '300');
  await expect(scores.first()).toHaveCSS('color', 'rgb(0, 212, 123)');
  await expect(fills.first()).toHaveCSS('background-color', 'rgb(0, 212, 123)');
  await expect(scores.last()).toHaveCSS('color', 'rgb(255, 87, 95)');
  await expect(fills.last()).toHaveCSS('background-color', 'rgb(255, 87, 95)');

  await page.evaluate(() => window.arenaGame.setState({ players: window.arenaGame.getState().players.map(p => ({ ...p, score: 300 })) }));
  await expect(leader).toHaveCount(0);
  await expect(scores.first()).toHaveCSS('color', 'rgb(255, 255, 255)');
  await expect(scores.last()).toHaveCSS('color', 'rgb(255, 255, 255)');
  await expect(fills.first()).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(fills.last()).toHaveCSS('background-color', 'rgb(255, 255, 255)');

  await page.evaluate(() => window.arenaGame.setState({ players: window.arenaGame.getState().players.map((p, i) => ({ ...p, score: i ? 500 : 300 })) }));
  await expect(leader).toHaveAttribute('data-score-player', 'player-1');
  await expect(scores.first()).toHaveCSS('color', 'rgb(255, 87, 95)');
  await expect(fills.first()).toHaveCSS('background-color', 'rgb(255, 87, 95)');
  await expect(scores.last()).toHaveCSS('color', 'rgb(0, 212, 123)');
  await expect(fills.last()).toHaveCSS('background-color', 'rgb(0, 212, 123)');
  await page.evaluate(() => window.arenaGame.setState({ matchMode: 'practice', queueMode: 'practice' }));
  await expect(leader).toHaveCount(0);
  await expect(page.locator('.duel-scoreboard__leader-crown')).toHaveCount(0);
});

test('leader effects stop for hidden tabs and reduced motion while scores remain readable', async t => {
  const page = await arena(t);
  await page.evaluate(() => window.arenaGame.setState({ players: window.arenaGame.getState().players.map((p, i) => ({ ...p, score: i ? 0 : 250 })) }));
  const main = page.locator('.duel-live');
  const glow = page.locator('.duel-scoreboard__leader-glow');
  await expect(main).toHaveAttribute('data-motion', 'running');
  await expect(glow).toHaveCSS('animation-name', 'arena-leader-breathe');
  await expect(glow.locator('image')).toHaveAttribute('href', '/art/effects/leader-fire.webp');
  await expect(glow.locator('animate')).toHaveCount(1);

  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await expect(main).toHaveAttribute('data-motion', 'reduced');
  await expect(glow).toHaveCSS('animation-name', 'none');
  await expect(glow.locator('animate')).toHaveCount(0);
  await expect(page.locator('[data-leading="true"] .duel-score-value')).toHaveText('250');

  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: false, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await expect(main).toHaveAttribute('data-motion', 'running');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(glow).toHaveCSS('animation-name', 'none');
  await expect(glow.locator('animate')).toHaveCount(0);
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
  const position = await flight.evaluate(el => {
    const animation = el.getAnimations()[0];
    animation.pause();
    animation.currentTime = 0;
    const actual = el.getBoundingClientRect();
    const answer = document.querySelector('.duel-answer--correct').getBoundingClientRect();
    return { x: actual.x + actual.width / 2, expected: answer.x + answer.width / 2 - 24 };
  });
  assert.ok(Math.abs(position.x - position.expected) < 1, JSON.stringify(position));
  const arrival = await flight.evaluate(el => {
    const animation = el.getAnimations()[0];
    animation.currentTime = animation.effect.getTiming().duration - 1;
    const actual = el.getBoundingClientRect();
    const portrait = document.querySelector('[data-score-player="player-0"] .duel-avatar').getBoundingClientRect();
    return { x: actual.x + actual.width / 2, y: actual.y + actual.height / 2, expectedX: portrait.x + portrait.width / 2, expectedY: portrait.y + portrait.height / 2 };
  });
  assert.ok(Math.abs(arrival.x - arrival.expectedX) < 2 && Math.abs(arrival.y - arrival.expectedY) < 2, JSON.stringify(arrival));
});
