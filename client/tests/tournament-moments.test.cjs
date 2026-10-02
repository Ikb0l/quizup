const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const compiled = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/components/tournament/tournamentMoments.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const exported = {}; vm.runInNewContext(compiled, { exports: exported });
const make = () => ({ tournament: { id: 'cup', status: 'in_progress', format: 'single_elimination' }, isRegistered: true, participants: [{ id: 'p1', userId: 'me', status: 'active', finalPlacement: null }], matches: [{ id: 'qf', status: 'in_progress', player1Id: 'p1', player2Id: 'p2', winnerId: null, roundNumber: 1, bracketType: 'winners' }] });
const win = data => { data.matches[0] = { ...data.matches[0], status: 'completed', winnerId: 'p1', completedAt: '2026-10-02T12:00:00Z' }; };
test('first visits are quiet and a confirmed round win appears once across refreshes', () => {
  const tracker = exported.createTournamentMomentTracker(), data = make();
  assert.equal(tracker.observe('me', data), null);
  win(data); assert.equal(tracker.observe('me', data).kind, 'advance');
  assert.equal(tracker.observe('me', structuredClone(data)), null);
  const history = exported.createTournamentMomentTracker(); assert.equal(history.observe('me', data), null);
});
test('ties, best-of games, byes, forfeits and another player’s result never announce a round win', () => {
  for (const status of ['tiebreak_pending', 'in_progress', 'bye', 'forfeit']) {
    const tracker = exported.createTournamentMomentTracker(), data = make();tracker.observe('me', data);
    Object.assign(data.matches[0], { status, winnerId: 'p1', player1Score: 800, player2Score: 500, seriesWinsPlayer1: 1 });
    assert.equal(tracker.observe('me', data), null);
  }
  const tracker = exported.createTournamentMomentTracker(), data = make();tracker.observe('me', data);win(data);data.matches[0].winnerId = 'p2';
  assert.equal(tracker.observe('me', data), null);
});
test('championship requires the completed event and confirmed first place, and takes priority', () => {
  const tracker = exported.createTournamentMomentTracker(), data = make();tracker.observe('me', data);
  data.participants[0].finalPlacement = 1;assert.equal(tracker.observe('me', data), null);
  win(data);data.tournament.status = 'completed';data.participants[0].status = 'winner';
  assert.equal(tracker.observe('me', data).kind, 'champion');assert.equal(tracker.observe('me', data), null);
});
test('a lower-bracket continuation needs a confirmed loss and an actual own pairing', () => {
  const tracker = exported.createTournamentMomentTracker(), data = make();data.tournament.format = 'double_elimination';tracker.observe('me', data);
  win(data);data.matches[0].winnerId = 'p2';data.matches.push({ id: 'lower', bracketType: 'losers', status: 'pending', player1Id: 'p1' });
  assert.equal(tracker.observe('me', data).kind, 'comeback');assert.equal(tracker.observe('me', data), null);
});
test('waitlisting is not registration and cancelled or eliminated runs do not celebrate wins', () => {
  const tracker = exported.createTournamentMomentTracker(), data = make();data.isRegistered = false;data.tournament.status = 'registration';tracker.observe('me', data);
  data.waitlistPosition = 2;assert.equal(tracker.observe('me', data), null);
  data.isRegistered = true;assert.equal(tracker.observe('me', data).kind, 'registered');
  data.tournament.status = 'cancelled';win(data);assert.equal(tracker.observe('me', data), null);
  const other = exported.createTournamentMomentTracker(), eliminated = make();other.observe('me', eliminated);win(eliminated);eliminated.participants[0].status = 'eliminated';
  assert.equal(other.observe('me', eliminated), null);
});
test('corrections and returning to an account do not replay old results', () => {
  const tracker = exported.createTournamentMomentTracker(), data = make();win(data);tracker.observe('me', data);
  data.matches[0].status = 'in_progress';tracker.observe('me', data);win(data);assert.equal(tracker.observe('me', data), null);
  tracker.observe('other', null);assert.equal(tracker.observe('me', data), null);
  tracker.clear();assert.equal(tracker.observe('me', data), null);
});
