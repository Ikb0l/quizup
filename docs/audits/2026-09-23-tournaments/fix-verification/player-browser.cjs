// Run from the repository root with local Vite on port 5200.
// The temporary Vite page replaces Nakama RPCs before rendering tournament screens.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('/tmp/ielts-playwright/node_modules/playwright');

const root = path.resolve(__dirname, '../../../..');
const fixturePath = path.join(root, 'client', '__tournament_browser_fixture.html');
const screenshotDir = __dirname;
const fixture = `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module">
import React from 'react';
import { createRoot } from 'react-dom/client';
import '/src/index.css';
import '/src/styles/discovery-fonts.css';
import '/src/styles/discovery.css';
import '/src/styles/quiz-fonts.css';
import '/src/styles/arena-theme.css';
import '/src/styles/match.css';
import '/src/styles/match-entry.css';
import '/src/styles/match-play.css';
import '/src/styles/match-motion.css';
import '/src/styles/match-experience.css';
import '/src/styles/expressive-fonts.css';
import '/src/styles/social.css';
import '/src/styles/competition.css';
import '/src/styles/discovery-presentation.css';
import '/src/styles/auth.css';
import '/src/styles/reference-fonts.css';
import '/src/styles/product-system.css';
import '/src/styles/product-motion.css';
import '/src/styles/product-clarity.css';
import i18n from '/src/lib/i18n/index.ts';
import nakama from '/src/shared/lib/nakama.ts';
import { useAuthStore } from '/src/stores/authStore.ts';
import { useTournamentStore } from '/src/stores/tournamentStore.ts';
import { TournamentsScreen } from '/src/components/TournamentsScreen.tsx';
import { TournamentDetailScreen } from '/src/components/TournamentDetailScreen.tsx';

await i18n.changeLanguage('en');
useAuthStore.setState({ user: { userId: 'browser-user', displayName: 'Browser Player', profile: { mmr: 1000 } }, isAuthenticated: true });
const now = Date.now();
const initialEvent = {
  id: 'browser-event', name: 'Full Browser Cup', description: 'Browser verification tournament.',
  format: 'single_elimination', bracketSize: 8, category: null, minMmr: 0, maxMmr: 2000,
  questionCount: 7, registrationStart: new Date(now - 3600000).toISOString(),
  registrationEnd: new Date(now - 60000).toISOString(), tournamentStart: new Date(now + 3600000).toISOString(),
  status: 'registration', currentRound: 0, rewards: {}, allowSpectators: true,
  participantCount: 8, registeredCount: 8, isRegistered: false,
  waitlistPosition: null, isEligible: true, registrationAvailable: true,
};
const initialResults = Array.from({ length: 25 }, (_, index) => ({
  ...initialEvent, id: 'browser-result-' + index, name: 'Past Cup ' + index,
  status: 'completed', isRegistered: true, participantStatus: 'eliminated',
  finalPlacement: index + 1, tournamentStart: new Date(now - (index + 1) * 86400000).toISOString(),
}));
const data = JSON.parse(localStorage.getItem('browser-tournament-fixture') || 'null') ||
  { event: initialEvent, active: [], results: initialResults };
const save = () => localStorage.setItem('browser-tournament-fixture', JSON.stringify(data));
save();
const calls = [];
nakama.getSession = () => ({ user_id: 'browser-user' });
nakama.rpc = async (id, payload = {}) => {
  calls.push({ id, payload });
  if (id === 'get_tournaments') {
    const filtered = !payload.status || data.event.status === payload.status ? [data.event] : [];
    return { tournaments: filtered.slice(payload.offset || 0, (payload.offset || 0) + (payload.limit || 50)), hasMore: false };
  }
  if (id === 'get_my_tournaments') {
    const items = payload.filter === 'results' ? data.results : data.active;
    const offset = payload.offset || 0, limit = payload.limit || 20;
    return { tournaments: items.slice(offset, offset + limit), hasMore: offset + limit < items.length, nextOffset: offset + limit < items.length ? offset + limit : null };
  }
  if (id === 'get_tournament_details') return {
    tournament: data.event, participants: [], matches: [], isRegistered: data.event.isRegistered,
    waitlistPosition: data.event.waitlistPosition, userParticipant: null,
  };
  if (id === 'get_current_tournament_action') return { action: null };
  if (id === 'get_spectator_matches') return { matches: [] };
  if (id === 'register_for_tournament') {
    data.event = { ...data.event, waitlistPosition: 2, participantStatus: 'waiting', isRegistered: false };
    data.active = [{ ...data.event }];
    save();
    return { success: true, waitlisted: true, position: 2 };
  }
  if (id === 'withdraw_from_waitlist') {
    data.event = { ...data.event, waitlistPosition: null, participantStatus: undefined, isRegistered: false };
    data.active = [];
    save();
    return { success: true, withdrawn: true };
  }
  throw new Error('Unexpected RPC: ' + id);
};
window.qa = { data, calls, store: useTournamentStore, save };
function FixtureApp() {
  const [selected, setSelected] = React.useState(null);
  return selected
    ? React.createElement(TournamentDetailScreen, { tournamentId: selected, onBack: () => setSelected(null) })
    : React.createElement(TournamentsScreen, { onBack: () => {}, onViewTournament: setSelected });
}
createRoot(document.getElementById('root')).render(React.createElement(FixtureApp));
window.qaReady = true;
</script></body></html>`;

async function main() {
  fs.mkdirSync(screenshotDir, { recursive: true });
  fs.writeFileSync(fixturePath, fixture);
  // Let Vite process the fixture creation before opening a page, avoiding a late HMR reload.
  await new Promise(resolve => setTimeout(resolve, 1500));
  const browser = await chromium.launch({
    headless: true,
    executablePath: '/home/ikbol/.cache/ms-playwright/chromium-1234/chrome-linux64/chrome',
    args: ['--no-sandbox'],
  });
  const observations = [];
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
    const page = await context.newPage();
    const errors = [];
    const backendAttempts = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => {
      if (/\/(v2|ws)(\/|$)/.test(new URL(request.url()).pathname)) backendAttempts.push(request.url());
    });
    await page.route(/\/(v2|ws)(\/|$)/, route => route.abort());
    await page.goto('http://localhost:5200/__tournament_browser_fixture.html#/tournaments?view=browse');
    await page.waitForFunction(() => window.qaReady === true);
    await page.getByRole('button', { name: 'Join waitlist' }).waitFor();
    observations.push('Server registrationAvailable=true showed Join waitlist while the browser clock was after registrationEnd.');
    await page.getByRole('button', { name: 'Join waitlist' }).click();
    await page.getByText('Waitlist position #2').waitFor();
    assert.match(await page.locator('.tournament-row').innerText(), /8 \/ 8 places filled/);
    assert.equal(await page.getByText('You joined the waitlist for Full Browser Cup.').count(), 1);
    observations.push('Full event joined the waitlist, showed position #2 and 8/8 seats, with a waitlist notice.');
    await page.screenshot({ path: path.join(screenshotDir, 'player-waiting.png'), timeout: 10000 });
    await page.setViewportSize({ width: 320, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await page.screenshot({ path: path.join(screenshotDir, 'player-waiting-320.png'), timeout: 10000 });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await page.waitForFunction(() => window.qaReady === true);
    await page.getByText('Waitlist position #2').waitFor();
    await page.getByRole('button', { name: 'Full Browser Cup' }).click();
    await page.locator('#tournament-detail-screen').getByText('Waitlist position #2').waitFor();
    assert.equal(await page.locator('#tournament-detail-screen').getByRole('button', { name: 'Leave waitlist' }).count(), 1);
    await page.screenshot({ path: path.join(screenshotDir, 'player-waiting-detail.png'), timeout: 10000 });
    await page.getByRole('button', { name: 'Back' }).click();
    await page.getByRole('tab', { name: 'My tournaments' }).click();
    await page.getByText('Waitlist position #2').waitFor();
    observations.push('A page reload restored queue position in Browse, detail, and My tournaments.');
    await page.getByRole('tab', { name: 'Discover' }).click();
    await page.getByRole('button', { name: 'Leave waitlist' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Leave waitlist' }).click();
    await page.getByText('You left the waitlist for Full Browser Cup.').waitFor();
    await page.getByRole('button', { name: 'Join waitlist' }).waitFor();
    assert.equal(await page.getByText('Waitlist position #2').count(), 0);
    const withdrawalIds = await page.evaluate(() => window.qa.calls.map(call => call.id));
    assert(withdrawalIds.includes('withdraw_from_waitlist'));
    assert(!withdrawalIds.includes('withdraw_from_tournament'));
    observations.push('Leave waitlist used withdraw_from_waitlist and restored the join action.');
    await page.evaluate(() => {
      window.qa.data.event.registrationAvailable = false;
      window.qa.save();
      return window.qa.store.getState().fetchTournaments();
    });
    await page.getByText('Registration is not open right now.').waitFor();
    assert.equal(await page.getByRole('button', { name: 'Join waitlist' }).count(), 0);
    observations.push('Server registrationAvailable=false hid the join action on refresh.');
    await page.getByRole('tab', { name: 'Results' }).click();
    await page.getByText('20 listed').waitFor();
    await page.getByRole('button', { name: 'Load more' }).click();
    await page.getByText('25 listed').waitFor();
    assert.equal(await page.locator('.tournament-row').count(), 25);
    assert.equal(await page.getByText('Past Cup 24').count(), 1);
    observations.push('Results loaded 20 plus the remaining 5 records, with 25 unique cards.');
    await page.screenshot({ path: path.join(screenshotDir, 'player-results-25.png'), timeout: 10000 });
    assert.equal(backendAttempts.length, 0, 'fixture must not contact the application backend');
    assert.deepEqual(errors, []);
    fs.writeFileSync(path.join(screenshotDir, 'player-browser-results.json'), JSON.stringify({ observations, backendAttempts, errors }, null, 2) + '\n');
    console.log(observations.join('\n'));
  } finally {
    await browser.close();
    fs.rmSync(fixturePath, { force: true });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
