const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.CLIENT_TEST_URL || 'http://localhost:5200';

async function fixture(t, path) {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.addInitScript(() => {
    window.competitionRenders = {};
    window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
      supportsFiber: true, renderers: new Map(),
      inject(renderer) { this.renderers.set(1, renderer); return 1; },
      onCommitFiberUnmount() {},
      onCommitFiberRoot(_id, root) {
        const walk = fiber => {
          if (!fiber) return;
          const name = fiber.type?.name;
          if (['TournamentDetailScreen', 'TournamentsScreen', 'SeasonScreen'].includes(name) && (fiber.flags & 1)) {
            window.competitionRenders[name] = (window.competitionRenders[name] || 0) + 1;
          }
          walk(fiber.child); walk(fiber.sibling);
        };
        walk(root.current);
      },
    };
  });
  await page.goto(base + '/tests/' + path);
  return page;
}

test('standings tab and nearby switch request only the board; rewards still refresh when opened', async t => {
  const page = await fixture(t, 'seasons-harness.html?qualified#/season');
  await expect(page.locator('.season-milestones .season-reward')).toHaveCount(2);
  await page.evaluate(() => { window.seasonFixture.calls.length = 0; });
  await page.locator('#season-tab-standings').click();
  await expect(page.locator('.season-standing')).toHaveCount(30);
  assert.deepEqual(await page.evaluate(() => window.seasonFixture.calls.map(call => call.id)), ['list_season_standings_v2']);
  await page.evaluate(() => { window.seasonFixture.calls.length = 0; });
  await page.getByRole('button', { name: 'Near me', exact: true }).click();
  await expect(page.locator('.season-standing')).toHaveCount(4);
  assert.deepEqual(await page.evaluate(() => window.seasonFixture.calls.map(call => call.id)), ['list_season_standings_v2']);
  await page.evaluate(() => { window.seasonFixture.calls.length = 0; });
  await page.locator('#season-tab-rewards').click();
  await expect.poll(() => page.evaluate(() => window.seasonFixture.calls.some(call => call.id === 'list_season_rewards_v2'))).toBe(true);
});

test('season changes still refresh authoritative overview, board, rewards and championship', async t => {
  const page = await fixture(t, 'seasons-harness.html?qualified#/season?tab=standings');
  await expect(page.locator('.season-standing')).toHaveCount(30);
  await page.evaluate(() => {
    window.seasonFixture.calls.length = 0;
    window.seasonFixture.overview.season.name.en = 'Updated season';
    window.dispatchEvent(new Event('season:changed'));
  });
  await expect(page.getByRole('heading', { name: 'Updated season', exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => new Set(window.seasonFixture.calls.map(call => call.id)).size)).toBe(4);
  assert.deepEqual(await page.evaluate(() => [...new Set(window.seasonFixture.calls.map(call => call.id))].sort()), [
    'get_season_championship_v1', 'get_season_overview_v2', 'list_season_rewards_v2', 'list_season_standings_v2',
  ]);
});

test('tournament detail ignores unrelated list and ready bookkeeping while real result updates still render', async t => {
  const page = await fixture(t, 'tournament-motion-harness.html');
  await expect(page.locator('.tdetail-summary h1')).toBeVisible();
  const renders = await page.evaluate(async () => {
    const { useTournamentStore } = await import('/src/stores/tournamentStore.ts');
    window.competitionRenders.TournamentDetailScreen = 0;
    for (let i = 0; i < 20; i++) {
      useTournamentStore.setState({ isRefreshing: i % 2 === 0, currentTournamentAction: { kind: 'none', label: String(i) }, myTournaments: [] });
      await new Promise(requestAnimationFrame);
    }
    return window.competitionRenders.TournamentDetailScreen;
  });
  assert.equal(renders, 0);
  await page.evaluate(() => window.tournamentMotionFixture.advance());
  await expect(page.locator('.tournament-moment-label')).toHaveText('Round won. Well played.');
  assert.ok(await page.evaluate(() => window.competitionRenders.TournamentDetailScreen) > 0);
  await page.getByRole('button', { name: 'Ready Up', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
});

test('tournament list ignores hidden detail and ready bookkeeping but registration remains live', async t => {
  const page = await fixture(t, 'tournament-motion-harness.html?list');
  await expect(page.locator('.tournament-row')).toHaveCount(3);
  const renders = await page.evaluate(async () => {
    const { useTournamentStore } = await import('/src/stores/tournamentStore.ts');
    window.competitionRenders.TournamentsScreen = 0;
    for (let i = 0; i < 20; i++) {
      useTournamentStore.setState({ isReadyConfirming: i % 2 === 0, isRefreshing: i % 2 === 0, currentTournament: null });
      await new Promise(requestAnimationFrame);
    }
    return window.competitionRenders.TournamentsScreen;
  });
  assert.equal(renders, 0);
  await page.locator('.tournament-row').filter({ hasText: 'Language Open' }).getByRole('button', { name: 'Join tournament', exact: true }).click();
  await expect(page.locator('.tournament-list-notice')).toContainText('You’re registered');
  assert.ok(await page.evaluate(() => window.competitionRenders.TournamentsScreen) > 0);
});
