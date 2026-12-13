const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.CLIENT_TEST_URL || 'http://localhost:5201';

test('a late committed result refreshes both real profile stores while Results stays mounted', async t => {
  const page = await setup(t, '?app');
  await page.evaluate(async () => {
    const f = window.matchSequenceFixture;
    const { default: nakama } = await import('/src/shared/lib/nakama.ts');
    const { useProfileStore } = await import('/src/stores/profileStore.ts');
    const originalRpc = nakama.rpc;
    window.ratingSync = { mmr: 1200, reads: [], profile: useProfileStore };
    nakama.isAuthenticated = () => true;
    nakama.rpc = async (id, payload) => {
      const state = window.ratingSync, user = f.auth.getState().user;
      const stats = { ...user.profile, mmr: state.mmr, peakMmr: state.mmr };
      if (id === 'get_profile') {
        state.reads.push(id);
        return { userId: user.userId, displayName: user.displayName, globalMmr: stats };
      }
      if (id === 'get_detailed_profile') {
        state.reads.push(id);
        return { userId: user.userId, globalStats: stats, matchHistory: [] };
      }
      return originalRpc(id, payload);
    };
    f.restoreAccountRefresh();
    const userId = f.auth.getState().user.userId;
    window.ratingSync.result = { matchId: 'sequence-fixture', winnerId: userId,
      finalScores: { [userId]: 300 }, mmrChanges: {}, playerStats: {},
      reason: 'completed', mode: 'ranked', resultRevision: 0, ratingPending: true };
    f.game.getState().handleMatchEnd(window.ratingSync.result);
  });
  await page.clock.runFor(400);
  await expect(page.getByRole('heading', { name: 'You win!', exact: true })).toBeVisible();
  await expect(page.getByText('Rating update pending', { exact: true })).toBeVisible();
  assert.deepEqual(await page.evaluate(() => window.ratingSync.reads), []);
  await page.evaluate(() => {
    window.ratingSync.mmr = 1230;
    window.ratingSync.result = { ...window.ratingSync.result, resultRevision: 1, ratingPending: false };
    window.matchSequenceFixture.game.getState().handleMatchEnd(window.ratingSync.result);
  });
  await page.clock.runFor(500);
  await expect.poll(() => page.evaluate(() => ({
    account: window.matchSequenceFixture.auth.getState().user.profile.mmr,
    detailed: window.ratingSync.profile.getState().profile?.globalStats.mmr,
  }))).toEqual({ account: 1230, detailed: 1230 });
  await page.evaluate(() => window.matchSequenceFixture.game.getState().handleMatchEnd(window.ratingSync.result));
  await page.clock.runFor(500);
  assert.deepEqual(await page.evaluate(() => window.ratingSync.reads.sort()), ['get_detailed_profile', 'get_profile']);
});

for (const navigation of ['home', 'auto_queue']) test(`late rating polling refreshes real profiles after ${navigation} without replacing the current screen`, async t => {
  const page = await setup(t, '?app');
  await page.evaluate(async navigation => {
    const f = window.matchSequenceFixture;
    const { useProfileStore } = await import('/src/stores/profileStore.ts');
    const { useCategoryStore } = await import('/src/stores/categoryStore.ts');
    const nk = f.nakama, originalRpc = nk.rpc;
    window.ratingNavigation = { mmr: 1200, reads: [], polls: 0, committed: false, profile: useProfileStore };
    const user = f.auth.getState().user;
    const pending = { matchId: 'sequence-fixture', winnerId: user.userId, finalScores: { [user.userId]: 300 },
      mmrChanges: {}, playerStats: {}, reason: 'completed', mode: 'ranked', resultRevision: 0, ratingPending: true };
    nk.isAuthenticated = () => true;
    nk.getConnectionState = () => 'connected'; nk.getSocket = () => ({});
    nk.leaveMatch = async () => {}; nk.cancelMatchmaking = async () => ({});
    nk.beginMatchmaking = async () => ({ mode: 'global', startedAt: Date.now() });
    nk.findMatch = async () => ({ ticket: 'next-ticket' });
    nk.rpc = async (id, payload) => {
      const state = window.ratingNavigation, stats = { ...user.profile, mmr: state.mmr, peakMmr: state.mmr };
      if (id === 'get_match_result') {
        state.polls++;
        return { accepted: true, pending: !state.committed, active: false,
          result: state.committed ? { ...pending, resultRevision: 1, ratingPending: false } : pending };
      }
      if (id === 'get_profile') { state.reads.push(id); return { userId: user.userId, displayName: user.displayName, globalMmr: stats }; }
      if (id === 'get_detailed_profile') { state.reads.push(id); return { userId: user.userId, globalStats: stats, matchHistory: [] }; }
      return originalRpc(id, payload);
    };
    useCategoryStore.setState({ fetchCategories: async () => {} });
    f.restoreAccountRefresh(); f.settings({ autoQueue: navigation === 'auto_queue' });
    f.game.setState({ queueParentCategory: 'english', queueAllInCategory: true, queueMode: 'ranked' });
    f.game.getState().handleMatchEnd(pending);
  }, navigation);
  await expect(page.getByText('Rating update pending', { exact: true })).toBeVisible();
  await page.clock.runFor(3200);
  assert.equal(await page.evaluate(() => window.ratingNavigation.polls), 1);
  if (navigation === 'home') await page.getByRole('button', { name: /Back to topic/i }).click();
  else await page.clock.runFor(2000);
  const expectedPhase = navigation === 'home' ? 'idle' : 'searching';
  await expect.poll(() => page.evaluate(() => window.matchSequenceFixture.game.getState().phase)).toBe(expectedPhase);
  assert.deepEqual(await page.evaluate(() => window.ratingNavigation.reads), []);
  await page.evaluate(() => { window.ratingNavigation.committed = true; window.ratingNavigation.mmr = 1230; });
  await page.clock.runFor(5500);
  await expect.poll(() => page.evaluate(() => ({
    account: window.matchSequenceFixture.auth.getState().user.profile.mmr,
    detailed: window.ratingNavigation.profile.getState().profile?.globalStats.mmr,
  }))).toEqual({ account: 1230, detailed: 1230 });
  assert.equal(await page.evaluate(() => window.matchSequenceFixture.game.getState().phase), expectedPhase);
  assert.deepEqual(await page.evaluate(() => window.ratingNavigation.reads.sort()), ['get_detailed_profile', 'get_profile']);
  await expect(page.getByText('Rating update pending', { exact: true })).toHaveCount(0);
});

test('a season bot link opens the exact season in the full app and survives loading', async t => {
  const id = '33333333-3333-4333-8333-333333333333';
  const page = await setup(t, '?app&startapp=s_' + id);
  assert.equal(new URL(page.url()).searchParams.get('startapp'), 's_' + id, 'an active match retains the pending link');
  await page.evaluate(() => window.matchSequenceFixture.game.setState({ phase: 'idle' }));
  await page.clock.runFor(300);
  await expect.poll(() => new URL(page.url()).hash).toBe('#/season/' + id);
  assert.equal(new URL(page.url()).searchParams.has('startapp'), false);
  await expect(page.locator('#season-screen')).toBeVisible();
  // The route is applied by a React effect after the season screen mounts.
  await expect.poll(() => page.evaluate(() => window.matchSequenceFixture.seasons.getState().selectedSeasonId)).toBe(id);
});

test('results reveal only a committed global rank promotion, excluding pending, practice, topic and spectator results', async t => {
  const page = await setup(t, '?results=win');
  await page.evaluate(async () => {
    const { useRankStore } = await import('/src/stores/rankStore.ts');
    const { RANK_TIERS } = await import('/src/shared/constants/ranks.ts');
    useRankStore.setState({ tiers: Object.values(RANK_TIERS), lastFetched: Date.now(), fetchRankTiers: async () => {} });
    const f = window.matchSequenceFixture, userId = f.auth.getState().user.userId;
    f.game.setState(state => ({ matchRatingPolicy: { version: 1, mode: 'global', global: true, topic: false },
      matchResult: { ...state.matchResult, mmrChanges: { [userId]: { oldMmr: 1290, newMmr: 1310, change: 20, globalOldMmr: 1290, globalNewMmr: 1310, globalChange: 20, newRankTier: 'gold' } } } }));
  });
  await expect(page.locator('.rank-promotion')).toContainText('Gold');
  for (const restriction of ['pending', 'topic', 'practice', 'spectator', 'cancelled']) {
    await page.evaluate(restriction => {
      const f = window.matchSequenceFixture;
      f.game.setState(state => ({ matchMode: restriction === 'practice' ? 'practice' : 'ranked', queueMode: restriction === 'practice' ? 'practice' : 'ranked', isSpectator: restriction === 'spectator',
        matchRatingPolicy: { ...state.matchRatingPolicy, mode: restriction === 'topic' ? 'topic' : 'global' },
        matchResult: { ...state.matchResult, ratingPending: restriction === 'pending', outcome: restriction === 'cancelled' ? 'cancelled_void' : undefined } }));
    }, restriction);
    await expect(page.locator('.rank-promotion')).toHaveCount(0);
  }
});

async function setup(t, query = '', motion = 'reduce') {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: motion });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const now = Date.now();
  await page.clock.install({ time: now - 60_000 });
  await page.clock.pauseAt(now);
  await page.goto(base + '/tests/match-sequence-harness.html' + query);
  await expect.poll(() => page.evaluate(() => !!window.matchSequenceFixture)).toBe(true);
  await page.clock.runFor(100);
  t.after(() => assert.deepEqual(errors, [], 'No uncaught sequence errors'));
  return page;
}
test('versus panels show actual identities and hide private progression without changing the players', async t => {
  const page = await setup(t);
  await expect(page.locator('.match-sequence-player')).toHaveCount(2);
  await expect(page.locator('.match-sequence-player__cover')).toHaveCount(2);
  await expect(page.locator('.match-sequence-player__title')).toHaveCount(2);
  await expect(page.locator('.match-sequence-player__level').first()).toHaveText('Level 7');
  await expect(page.locator('.match-sequence-player__portrait .duel-avatar img')).toHaveCount(2);
  const aligned = await page.evaluate(() => {
    const bolt = document.querySelector('.match-sequence-divider__bolt').getBoundingClientRect();
    const line = document.querySelector('.match-sequence-divider__line').getBoundingClientRect();
    return Math.abs((bolt.y + bolt.height / 2) - (line.y + line.height / 2)) < 1;
  });
  assert.equal(aligned, true, 'The bolt stays centered on the horizontal seam');
  await page.evaluate(() => window.matchSequenceFixture.hideIdentity());
  await expect(page.locator('.match-sequence-player__cover')).toHaveCount(0);
  await expect(page.locator('.match-sequence-player__title')).toHaveCount(0);
  await expect(page.locator('.match-sequence-player__level')).toHaveCount(0);
  await expect(page.locator('.match-sequence-player__name').first()).toContainText('A learner');
});

test('an unresolved equipped cover cannot briefly expose the saved custom cover', async t => {
  const page = await setup(t, '?identityReads&identityDelay=600');
  await page.evaluate(() => {
    window.coverSources = [];
    new MutationObserver(() => {
      for (const image of document.querySelectorAll('.match-sequence-player__cover')) window.coverSources.push(image.getAttribute('src'));
    }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] });
    window.matchSequenceFixture.game.setState(state => ({
      players: state.players.map(player => ({ ...player, customCoverUrl: '/art/grammar-cover.webp' })),
    }));
  });
  await page.clock.runFor(100);
  await expect(page.locator('.match-sequence-player__cover')).toHaveCount(0);
  await page.clock.runFor(700);
  await expect(page.locator('.match-sequence-player__cover').first()).toHaveAttribute('src', /cover-open_library-original\.webp/);
  const sources = await page.evaluate(() => window.coverSources);
  assert.equal(sources.includes('/art/grammar-cover.webp'), false, 'The saved cover is only a fallback after identity resolution');
});

for (const fail of [false, true]) test(`round transitions reuse identity ${fail ? 'failures' : 'results'} until visibility changes`, async t => {
  const page = await setup(t, '?identityReads' + (fail ? '&identityError' : ''));
  await expect.poll(() => page.evaluate(() => window.matchSequenceFixture.identityReads.length)).toBe(2);
  await expect.poll(() => page.locator('.match-sequence-player .duel-avatar[data-media-state="ready"]').count()).toBe(2);
  await page.evaluate(() => {
    window.avatarMediaCommits = [];
    new MutationObserver(() => {
      const avatars = [...document.querySelectorAll('.duel-scoreboard .duel-avatar')];
      for (const avatar of avatars) window.avatarMediaCommits.push({ state: avatar.dataset.mediaState, image: !!avatar.querySelector('img') });
    }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-media-state'] });
  });
  for (let round = 1; round <= 15; round++) {
    await page.evaluate(round => {
      const now = Date.now();
      window.matchSequenceFixture.game.getState().handleRoundIntro({ questionNumber: round, totalQuestions: 15, category: 'english', startsAtMs: now, endsAtMs: now + 1200, serverTimeMs: now, scores: {} });
    }, round);
    await expect(page.locator('.duel--round-intro')).toBeVisible();
    await page.evaluate(round => window.matchSequenceFixture.start({ number: round, total: 15 }), round);
    await expect(page.locator('.duel-live')).toBeVisible();
  }
  const unstable = await page.evaluate(() => window.avatarMediaCommits.filter(commit => commit.state !== 'ready' || !commit.image));
  assert.deepEqual(unstable, [], 'Phase remounts must paint decoded profile media without another initials frame');
  assert.equal(await page.evaluate(() => window.matchSequenceFixture.identityReads.length), 2);
  await page.evaluate(() => window.matchSequenceFixture.progression.getState().invalidatePublic());
  await expect.poll(() => page.evaluate(() => window.matchSequenceFixture.identityReads.length)).toBe(4);
});
test('uploaded avatar and custom cover references resolve through the profile media adapter', async t => {
  const page = await setup(t);
  await page.evaluate(() => window.matchSequenceFixture.media());
  const avatar = page.locator('.match-sequence-player__portrait .duel-avatar img').first();
  const cover = page.locator('.match-sequence-player__cover').first();
  await expect(avatar).toHaveAttribute('src', /^blob:/);
  await expect(cover).toHaveAttribute('src', /^blob:/);
  await expect.poll(() => avatar.evaluate(image => image.complete && image.naturalWidth === 8)).toBe(true);
  await expect.poll(() => cover.evaluate(image => image.complete && image.naturalWidth === 8)).toBe(true);
});

test('a delayed profile avatar never starts a handoff with initials', async t => {
  const page = await setup(t, '', 'no-preference');
  await page.clock.runFor(2000);
  await page.evaluate(() => window.matchSequenceFixture.media(600));
  await expect.poll(() => page.locator('.match-sequence-player .duel-avatar[data-media-state="loading"]').count()).toBe(2);
  await page.evaluate(() => window.matchSequenceFixture.round(1));
  await expect(page.locator('.duel--round-intro')).toBeVisible();
  await page.clock.runFor(200);
  await expect(page.locator('.match-handoff__portrait')).toHaveCount(0);
  const handoffMedia = [];
  for (let step = 0; step < 8; step++) {
    await page.clock.runFor(100);
    handoffMedia.push(...await page.locator('.match-handoff__portrait').evaluateAll(avatars => avatars.map(portrait => { const avatar = portrait.matches('.duel-avatar') ? portrait : portrait.querySelector('.duel-avatar'); return { state: avatar?.dataset.mediaState, image: !!avatar?.querySelector('img') }; })));
  }
  assert.ok(handoffMedia.length > 0, 'The decoded avatar handoff should remain available');
  const invalid = handoffMedia.filter(entry => entry.state !== 'ready' || !entry.image);
  assert.deepEqual(invalid, [], 'Handoff clones must wait for the decoded avatar');
});

for (const mode of ['ranked', 'practice']) test(`${mode} portrait flights keep the round visible and preserve motion`, async t => {
  const page = await setup(t, mode === 'practice' ? '?practice' : '', 'no-preference');
  await page.clock.runFor(2000);
  await page.evaluate(() => window.matchSequenceFixture.round(1));
  await expect(page.locator('.duel--round-intro')).toBeVisible();
  await expect(page.locator('.match-handoff__portrait')).toHaveCount(mode === 'practice' ? 1 : 2);
  const layers = await page.locator('.match-handoff').evaluateAll(nodes => nodes.map(node => ({
    background: getComputedStyle(node).backgroundColor,
    image: getComputedStyle(node).backgroundImage,
    interactive: getComputedStyle(node).pointerEvents,
    moving: node.querySelector('.match-handoff__portrait').getAnimations().length > 0,
  })));
  for (const layer of layers) {
    assert.equal(layer.background, 'rgba(0, 0, 0, 0)');
    assert.equal(layer.image, 'none');
    assert.equal(layer.interactive, 'none');
    assert.equal(layer.moving, true);
  }
  await page.clock.runFor(500);
  await expect(page.locator('.match-handoff')).toHaveCount(0);
  await expect(page.locator('.duel-scoreboard__player .duel-avatar').first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Round 1', exact: true })).toBeVisible();
});
test('round slate retains real scores and an incoming question immediately takes over', async t => {
  const page = await setup(t, '?round');
  await expect(page.getByRole('heading', { name: 'Round 5', exact: true })).toBeVisible();
  await expect(page.getByText('5 of 7', { exact: true })).toBeVisible();
  await expect(page.locator('.duel-score-value').first()).toHaveText('230');
  await expect(page.locator('.duel-score-value').last()).toHaveText('190');
  await page.evaluate(() => window.matchSequenceFixture.read());
  await expect(page.getByRole('heading', { name: 'Which word best completes this sentence?' })).toBeVisible();
  await expect(page.locator('.match-round-content')).toHaveCount(0);
});

test('final question and overtime retain the match layout at 320px and announce frozen stage rules', async t => {
  const page = await setup(t, '?round');
  await page.setViewportSize({ width: 320, height: 640 });
  await page.evaluate(() => {
    const game = window.matchSequenceFixture.game, now = Date.now();
    game.getState().handleRoundIntro({ questionNumber: 7, totalQuestions: 7, category: 'english', startsAtMs: now, endsAtMs: now + 1200, serverTimeMs: now,
      scores: {}, stage: 'regulation', regulationQuestions: 7, blockLength: 7, blockQuestionNumber: 7, lastQuestionOfStage: true });
  });
  await expect(page.getByRole('heading', { name: 'Final question', exact: true })).toBeVisible();
  await expect(page.locator('.duel-scoreboard')).toBeVisible();
  for (const [block, absolute, total, length] of [[1, 8, 10, 3], [2, 11, 15, 5], [3, 16, 22, 7]]) {
    await page.evaluate(({ block, absolute, total, length }) => {
      const game = window.matchSequenceFixture.game, now = Date.now();
      game.getState().handleRoundIntro({ questionNumber: absolute, totalQuestions: total, category: 'english', startsAtMs: now, endsAtMs: now + 1200, serverTimeMs: now,
        scores: {}, stage: 'overtime', overtimeBlock: block, blockQuestionNumber: 1, blockLength: length, regulationQuestions: 7 });
    }, { block, absolute, total, length });
    await expect(page.getByRole('heading', { name: `Overtime ${block}`, exact: true })).toBeVisible();
    await expect(page.getByText(`${length} more questions. Scores carry over; streaks reset.`, { exact: true })).toBeVisible();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await expect(page.locator('.match-round-impact > i').first()).toHaveCSS('animation-name', 'none');
  }
  await page.evaluate(() => window.matchSequenceFixture.read(false, 16));
  await expect(page.getByRole('heading', { name: 'Which word best completes this sentence?' })).toBeVisible();
  await expect(page.locator('.match-round-content')).toHaveCount(0);
});

test('overtime recovery does not replay impact rings and topic-only results show their committed change', async t => {
  const page = await setup(t, '?round', 'no-preference');
  await page.evaluate(() => {
    const game = window.matchSequenceFixture.game, now = Date.now();
    game.getState().handleRoundIntro({ questionNumber: 8, totalQuestions: 10, category: 'english', startsAtMs: now - 400, endsAtMs: now + 800, serverTimeMs: now,
      scores: {}, stage: 'overtime', overtimeBlock: 1, blockQuestionNumber: 1, blockLength: 3, regulationQuestions: 7, authoritativeSnapshot: true });
  });
  await expect(page.locator('.match-round-impact > i').first()).toHaveCSS('animation-name', 'none');
  await page.evaluate(() => {
    const fixture = window.matchSequenceFixture;
    fixture.richResults('win');
    fixture.game.setState(state => ({ matchRatingPolicy: { version: 1, mode: 'topic', category: 'english', global: false, topic: true, seasonId: 'legacy-v1', formulaVersion: 'fixed-30-v1' },
      matchResult: { ...state.matchResult, mmrChanges: Object.fromEntries(state.players.map((player, index) => [player.userId,
        { oldMmr: 1200, newMmr: index ? 1170 : 1230, change: index ? -30 : 30, globalOldMmr: 1000, globalNewMmr: 1000, globalChange: 0, newRankTier: 'silver' }])) } }));
  });
  await expect(page.getByText('Topic MMR only', { exact: true })).toBeVisible();
  await expect(page.locator('.duel-player__detail').first()).toContainText('+30');
});
test('question gets two reading seconds before all options appear with the full answer clock', async t => {
  const page = await setup(t, '?read&auto');
  await page.evaluate(() => window.matchSequenceFixture.read(true, 6));
  await expect(page.getByRole('heading', { name: 'Which word best completes this sentence?' })).toBeVisible();
  await expect(page.locator('.duel-answer')).toHaveCount(0);
  await expect(page.getByText('Answers in 2s')).toBeVisible();
  await expect(page.locator('.match-reading-space__clock > strong')).toHaveText('2');
  assert.ok(await page.locator('.match-reading-space__clock').evaluate(element => element.getBoundingClientRect().width >= 54));
  await page.clock.runFor(1000);
  await expect(page.locator('.match-reading-space__clock > strong')).toHaveText('1');
  await page.clock.runFor(900);
  await expect(page.locator('.duel-answer')).toHaveCount(0);
  await page.clock.runFor(100);
  await expect(page.locator('.duel-answer')).toHaveCount(4);
  await expect(page.locator('.match-reading-space')).toHaveCount(0);
  await expect(page.locator('.duel-timer strong')).toHaveText('10');
  await expect(page.locator('.duel-answer').first()).toBeEnabled();
  await page.locator('.duel-answer').first().click();
  assert.equal(await page.evaluate(() => window.matchSequenceFixture.submitted), 1);
});
test('an early options packet remains unavailable until the authoritative boundary', async t => {
  const page = await setup(t, '?read');
  await page.evaluate(() => window.matchSequenceFixture.read(false, 6));
  await page.evaluate(() => window.matchSequenceFixture.release());
  await expect(page.locator('.duel-answer')).toHaveCount(0);
  await page.evaluate(() => window.matchSequenceFixture.game.getState().submitAnswer(0));
  assert.equal(await page.evaluate(() => window.matchSequenceFixture.submitted), 0);
  await page.clock.runFor(2000);
  await expect(page.locator('.duel-answer')).toHaveCount(4);
  await expect(page.locator('.duel-timer strong')).toHaveText('10');
});
test('reconnect and legacy packets never add another local reading delay', async t => {
  const page = await setup(t, '?round', 'no-preference');
  await page.evaluate(() => window.matchSequenceFixture.reconnect());
  await expect(page.locator('.duel-answer')).toHaveCount(4);
  await expect(page.locator('.duel-answers')).not.toHaveAttribute('data-entering', 'true');
  await expect(page.locator('.duel-answer').first()).toHaveCSS('animation-name', 'none');
  // The shared clock's pre-reconnect snapshot can briefly ceil 7.1 seconds to 8.
  await expect(page.locator('.duel-timer strong')).toHaveText(/^[78]$/);
  await page.clock.runFor(250);
  await expect(page.locator('.duel-timer strong')).toHaveText('7');
  await page.evaluate(() => window.matchSequenceFixture.legacy());
  await expect(page.getByRole('button', { name: 'One', exact: true })).toBeEnabled();
});

test('black stage draws the medallion, extends the seam, then opens both player curtains', async t => {
  const page = await setup(t, '', 'no-preference');
  const pose = async time => page.evaluate(time => {
    for (const animation of document.getAnimations()) { animation.pause(); animation.currentTime = time; }
    return {
      players: [...document.querySelectorAll('.match-sequence-player')].map(node => ({ opacity: getComputedStyle(node).opacity, clip: getComputedStyle(node).clipPath })),
      seamScale: getComputedStyle(document.querySelector('.match-sequence-divider__line')).scale,
      ring: getComputedStyle(document.querySelector('.match-medallion__ring')).strokeDashoffset,
    };
  }, time);
  const initial = await pose(250);
  assert.ok(initial.players.every(player => player.opacity === '0'));
  assert.equal(initial.seamScale, '0 1');
  const seam = await pose(680);
  assert.notEqual(seam.seamScale, '0 1');
  assert.ok(seam.players.every(player => player.opacity === '0'));
  const revealed = await pose(1700);
  assert.ok(revealed.players.every(player => player.opacity === '1' && /^inset\((?:0(?:px|%)?\s*)+\)$/.test(player.clip)));
  assert.equal(revealed.ring, '0px');
  await page.evaluate(() => window.matchSequenceFixture.read());
  await expect(page.locator('.match-sequence-intro')).toHaveCount(0);
  await expect(page.getByText('Read the question', { exact: true })).toBeVisible();
});

test('intro reconnect resumes revealed identities instead of covering them again', async t => {
  const page = await setup(t, '?reconnectIntro', 'no-preference');
  await expect(page.locator('.match-sequence-player').first()).toHaveCSS('opacity', '1');
  await expect(page.locator('.match-sequence-player__identity').last()).toHaveCSS('opacity', '1');
});

test('results coordinate title, players and actions while preserving scores and reduced-motion preferences', async t => {
  const page = await setup(t, '?results', 'no-preference');
  await expect(page.locator('.match-result-medallion')).toBeVisible();
  await expect(page.locator('.duel-result-heading h1')).toHaveCSS('animation-name', 'match-result-title');
  await expect(page.locator('.duel-result-players .duel-player').first()).toHaveCSS('animation-name', 'match-result-player');
  await expect(page.locator('.duel-result-players .duel-player__score').first()).toHaveText('230');
  await expect(page.locator('.duel-result-actions button').first()).toBeEnabled();
  await page.evaluate(() => window.matchSequenceFixture.reducedMotion());
  for (const selector of ['.match-result-medallion', '.duel-result-heading h1', '.duel-result-players .duel-player', '.duel-result-actions']) {
    await expect(page.locator(selector).first()).toHaveCSS('animation-name', 'none');
  }
  await expect(page.locator('.duel-celebration')).toBeHidden();
  await page.evaluate(() => window.matchSequenceFixture.results('draw'));
  await expect(page.locator('.duel--draw')).toBeVisible();
  await expect(page.locator('.duel-result-players .duel-player').first()).toHaveAttribute('data-outcome', 'draw');
});
test('defeat keeps review and rematch actionable on narrow and short screens', async t => {
  const page = await setup(t, '?results=loss&rich', 'no-preference');
  await page.evaluate(() => window.matchSequenceFixture.game.setState({ requestRematch: async () => { window.fixtureRematchRequests = (window.fixtureRematchRequests || 0) + 1; } }));
  await expect(page.locator('.duel--defeat .match-result-medallion')).toHaveCSS('animation-name', 'result-defeat-medallion');
  await expect(page.locator('.duel-result-players .duel-player__score').first()).toHaveText('190');
  await expect(page.locator('.match-xp__earned')).toContainText('+38');
  await expect(page.locator('.duel-result-actions .duel-button').first()).toContainText('Rematch');
  await expect(page.locator('.duel-result-actions .duel-button').nth(1)).toContainText('Review');
  for (const [width, height] of [[320, 568], [390, 844], [667, 375]]) {
    await page.setViewportSize({ width, height });
    await page.clock.runFor(32);
    const geometry = await page.evaluate(() => {
      const stage = document.querySelector('.duel');
      const first = document.querySelector('.duel-result-actions .duel-button').getBoundingClientRect();
      const names = [...document.querySelectorAll('.duel-result-players .duel-player__name')];
      return { pageWidth: document.documentElement.scrollWidth, stageWidth: stage.scrollWidth, viewportWidth: stage.clientWidth, firstTop: first.top, firstBottom: first.bottom, namesFit: names.every(name => name.scrollWidth <= name.clientWidth + 1) };
    });
    assert.ok(geometry.pageWidth <= width && geometry.stageWidth <= geometry.viewportWidth, `${width}x${height} has no horizontal overflow`);
    assert.ok(geometry.firstTop >= 0 && geometry.firstBottom <= height, `${width}x${height} shows the first action without scrolling`);
    assert.equal(geometry.namesFit, true, `${width}x${height} keeps both names within their columns`);
  }
  await page.getByRole('button', { name: 'Rematch', exact: true }).click();
  assert.equal(await page.evaluate(() => window.fixtureRematchRequests), 1);
  await page.locator('.duel-result-actions .duel-button--review').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.locator('.duel-review .duel-dialog__footer button').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.locator('.match-xp__details').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(page.locator('.duel--defeat .match-result-medallion')).toHaveCSS('animation-name', 'none');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.evaluate(() => window.matchSequenceFixture.reducedMotion());
  await expect(page.locator('.duel--defeat .match-result-medallion')).toHaveCSS('animation-name', 'none');
  await page.getByRole('button', { name: 'Back to topic', exact: true }).click();
  await expect(page.locator('.duel--results')).toHaveCount(0);
});
test('five-digit scores and tournament return stay usable on compact results', async t => {
  const page = await setup(t, '?results=loss&rich');
  await page.evaluate(() => {
    const game = window.matchSequenceFixture.game;
    game.setState(state => ({ matchResult: { ...state.matchResult, finalScores: { [state.players[0].userId]: 9999, [state.players[1].userId]: 12345 }, tournamentId: 'fixture-event' } }));
  });
  await expect(page.locator('.duel-result-actions .duel-button--another')).toContainText('Back to tournament');
  await expect(page.locator('.duel-result-actions .duel-button--rematch')).toHaveCount(0);
  for (const [width, height] of [[320, 568], [667, 375]]) {
    await page.setViewportSize({ width, height });
    await page.clock.runFor(32);
    const geometry = await page.evaluate(() => {
      const score = [...document.querySelectorAll('.duel-result-players .duel-score-value')].map(node => node.getBoundingClientRect());
      const avatar = [...document.querySelectorAll('.duel-result-players .duel-avatar')].map(node => node.getBoundingClientRect());
      return { scrollWidth: document.documentElement.scrollWidth, leftGap: avatar[0].left - score[0].right, rightGap: score[1].left - avatar[1].right };
    });
    assert.ok(geometry.scrollWidth <= width, `${width}x${height} avoids horizontal overflow`);
    assert.ok(geometry.leftGap >= 2 && geometry.rightGap >= 2, `${width}x${height} separates five-digit scores from portraits`);
  }
  await page.locator('.duel-result-actions .duel-button--another').click();
  await expect(page.locator('.duel--results')).toHaveCount(0);
});
test('sequence motion follows preferences and responsive screens keep identities readable', async t => {
  const page = await setup(t, '?lang=uz', 'no-preference');
  await expect(page.locator('.match-sequence-intro')).toHaveAttribute('data-motion', 'running');
  await expect(page.locator('.match-sequence-divider__bolt')).toHaveCSS('animation-name', 'match-sequence-bolt');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(page.locator('.match-sequence-divider__bolt')).toHaveCSS('animation-name', 'none');
  for (const [width, height] of [[320, 640], [390, 844], [768, 360], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await expect(page.locator('.match-sequence-player__name').first()).toBeVisible();
  }
  await page.evaluate(() => window.matchSequenceFixture.round());
  await expect(page.getByRole('heading', { name: '5-raund', exact: true })).toBeVisible();
});

test('a practice introduction keeps one medallion from match preparation through countdown', async t => {
  const page = await setup(t, '?app&practice', 'no-preference');
  await expect(page.locator('.match-sequence-divider__bolt')).toBeVisible();
  await page.evaluate(() => {
    window.matchSequenceFixture.game.setState({ phase: 'matched', countdown: null });
  });
  const medallion = page.locator('.match-sequence-divider__bolt');
  await expect(medallion).toHaveCount(1);
  await medallion.evaluate(node => node.setAttribute('data-entry-probe', 'first'));
  await page.evaluate(() => {
    window.matchSequenceFixture.game.setState({ phase: 'countdown', countdown: 20, matchMode: 'practice', queueMode: 'practice' });
  });
  await expect(page.locator('.match-sequence-divider__bolt')).toHaveCount(1);
  await expect(page.locator('.match-sequence-divider__bolt')).toHaveAttribute('data-entry-probe', 'first');
  await expect(page.locator('.match-result-medallion')).toHaveCount(0);
});

test('perfect accuracy adds a truthful result badge without pushing phone actions off-screen', async t => {
  const browser = await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH ? {executablePath:process.env.CHROMIUM_PATH}:{})});
  t.after(()=>browser.close());
  const page = await browser.newPage({viewport:{width:320,height:568},reducedMotion:'reduce'});
  await page.goto((process.env.CLIENT_TEST_URL || 'http://localhost:5200')+'/tests/match-sequence-harness.html?round');
  await page.waitForFunction(()=>window.matchSequenceFixture);
  await page.evaluate(()=>{
    const f=window.matchSequenceFixture;f.start({number:7,total:7});f.results('loss');
    f.game.setState(state=>({matchResult:{...state.matchResult,playerStats:Object.fromEntries(Object.keys(state.matchResult.playerStats).map(id=>[id,{correctAnswers:7,totalAnswers:7,averageTime:3200}]))}}));
  });
  await expect(page.locator('.match-result-highlight')).toHaveText('Perfect accuracy');
  await expect(page.locator('.duel-result-actions button').first()).toBeInViewport();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
  await page.evaluate(()=>window.matchSequenceFixture.game.setState(state=>({matchResult:{...state.matchResult,ratingPending:true}})));
  await expect(page.locator('.match-result-highlight')).toHaveCount(0);
});

test('large collectible frames keep their aperture aligned in introductions and live matches', async t => {
  const page = await setup(t);
  await page.evaluate(() => window.matchSequenceFixture.cosmetics('solar_halo', 'sun_temple'));
  await expect(page.locator('.match-sequence-player__frame')).toHaveCount(2);
  await expect(page.locator('.match-sequence-player__cover').first()).toHaveAttribute('src', /cover-sun_temple-original.webp/);
  const aligned = selector => page.locator(selector).evaluateAll(images => images.every(img => {
    const frame = img.getBoundingClientRect(), face = img.parentElement.querySelector('.duel-avatar').getBoundingClientRect();
    return Math.abs(frame.width / face.width - 320 / 170) < .01 && Math.abs(frame.x + frame.width / 2 - face.x - face.width / 2) < 1;
  }));
  await expect.poll(() => aligned('.match-sequence-player__frame')).toBe(true);
  await page.evaluate(() => { const f = window.matchSequenceFixture; f.start(); f.release(); f.game.getState().consumePendingQuestion(); });
  await page.clock.runFor(2050);
  await expect(page.locator('.duel-portrait__frame')).toHaveCount(2);
  await expect.poll(() => aligned('.duel-portrait__frame')).toBe(true);
  await expect(page.locator('.duel-answer').first()).toBeEnabled();
});

test('versus uses original-resolution cover pixels and keeps a preview while the full image loads', async t => {
  const page = await setup(t);
  let release;
  const held = new Promise(resolve => { release = resolve; });
  await page.route('**/cover-sun_temple-original.webp', async route => { await held; await route.continue(); });
  await page.evaluate(() => window.matchSequenceFixture.cosmetics('solar_halo', 'sun_temple'));
  const cover = page.locator('.match-sequence-player__cover').first();
  await expect(cover).toHaveAttribute('src', /cover-sun_temple-original.webp/);
  await expect(cover).toHaveCSS('background-image', /cover-sun_temple-1536.webp/);
  release();
  // Decode the full local asset after releasing the intentionally held request.
  await expect.poll(() => cover.evaluate(image => image.complete && image.naturalWidth), { timeout: 15000 }).toBe(2172);
  await page.evaluate(() => window.matchSequenceFixture.cosmetics('solar_halo', 'open_library'));
  await expect(cover).toHaveAttribute('src', /cover-open_library-original.webp/);
  await expect.poll(() => cover.evaluate(image => image.complete && image.naturalWidth), { timeout: 15000 }).toBe(1536);
});

test('intro keeps diagonal portraits in portrait, opposite halves in landscape, and the VS artwork centered', async t => {
  const page = await setup(t, '', 'no-preference');
  for (const [width, height] of [[320, 568], [390, 844], [568, 320], [667, 375], [1280, 850]]) {
    await page.setViewportSize({ width, height });
    // Drive the viewport hook's next frame while the fixture clock is paused.
    await page.evaluate(() => window.dispatchEvent(new Event('resize')));
    await page.clock.runFor(120);
    const geometry = await page.evaluate(() => {
      const midpoint = el => { const r = el.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; };
      for (const a of document.getAnimations()) { a.pause(); a.currentTime = 1700; }
      const portraits = [...document.querySelectorAll('.match-sequence-player__portrait')].map(midpoint);
      const panels = [...document.querySelectorAll('.match-sequence-player')].map(el => el.getBoundingClientRect().toJSON());
      const center = midpoint(document.querySelector('.match-sequence-divider__bolt'));
      const impact = midpoint(document.querySelector('.match-sequence-impact'));
      return { portraits, panels, center, impact };
    });
    const { portraits: [me, them], panels: [upper, lower], center, impact } = geometry;
    const details = JSON.stringify({ width, height, geometry });
    assert.ok(Math.abs(center[0] - width / 2) < 1 && Math.abs(center[1] - height / 2) < 1, details);
    assert.ok(Math.abs(impact[0] - center[0]) < 1 && Math.abs(impact[1] - center[1]) < 1, details);
    assert.ok(me[0] < center[0] && them[0] > center[0], details);
    if (width > height && height <= 540) {
      assert.ok(Math.abs(upper.right - center[0]) < 1 && Math.abs(lower.left - center[0]) < 1, details);
    } else {
      assert.ok(Math.abs(upper.bottom - center[1]) < 1 && Math.abs(lower.top - center[1]) < 1, details);
      assert.ok(me[1] < height / 3 && them[1] > 2 * height / 3, details);
      assert.ok(me[0] < upper.left + upper.width * .3 && them[0] > lower.left + lower.width * .7, details);
    }
    await expect(page.locator('.match-sequence-divider__bolt .match-medallion__bolt text')).toHaveText('VS');
  }
  await page.evaluate(() => window.matchSequenceFixture.reconnect());
  await page.clock.runFor(48);
  await expect(page.locator('.match-handoff,.match-sequence-intro')).toHaveCount(0);
  await expect(page.getByRole('timer')).toHaveText('7');
  await expect(page.locator('.duel-answer').first()).toBeEnabled();
});
