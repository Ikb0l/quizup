const test = require('node:test');
const assert = require('node:assert/strict');
const { parseArgs, countLiveMatches, expectedRewardClaimsFor,
  flattenTournamentRoundPlans, workerCommandTimeoutMs, decodeError, summarize } = require('../scripts/capacity-load-local.cjs');
const { outstandingMatchmakerTickets, disconnectSocketForCleanup } = require('../scripts/capacity-load-local.cjs');

test('capacity options require a realizable exact pair split on the isolated ports', () => {
  const options = parseArgs(['--run', '--users', '10000', '--tournaments', '20']);
  assert.equal(options.users / 2, 5000);
  assert.equal(options.tournaments * options.tournamentSize / 2, 1280);
  assert.equal((options.users - options.tournaments * options.tournamentSize) / 2, 3720);
  assert.equal(options.peakHoldMs, 60000);
  assert.equal(options.socketHoldMs, 0);
  assert.equal(options.maxNakamaRssMiB, 4500);
  assert.equal(options.disconnectBatch, 8);
  assert.equal(options.disconnectIntervalMs, 100);
  assert.equal(options.idleUsers, 0);
  assert.equal(options.matchmakerWindow, 0);
  const smallEvents = parseArgs(['--users', '512', '--tournaments', '20', '--tournament-size', '8']);
  assert.equal(smallEvents.tournaments * (smallEvents.tournamentSize - 1), 140);
  assert.throws(() => parseArgs(['--tournament-size', '12']), /supported fixture bracket/);
  const paced = parseArgs(['--users', '5000', '--idle-users', '5000', '--tournaments', '20',
    '--matchmaker-window', '256', '--matchmaker-batch', '128']);
  assert.equal(paced.users + paced.idleUsers, 10000);
  assert.equal(paced.users / 2, 2500);
  assert.equal((paced.users - paced.tournaments * paced.tournamentSize) / 2 +
    paced.tournaments * (paced.tournamentSize - 1), 3760);
  assert.throws(() => parseArgs(['--users', '10000', '--idle-users', '1']), /10,000 total sockets/);
  assert.throws(() => parseArgs(['--matchmaker-window', '127']), /preserve pairs/);
  assert.throws(() => parseArgs(['--matchmaker-window', '64']), /fit one batch/);
  assert.throws(() => parseArgs(['--users', '100', '--tournaments', '20']), /exceed users/);
  assert.throws(() => parseArgs(['--api-port', '7350']), /disposable local ports/);
  assert.throws(() => parseArgs(['--max-nakama-rss-mib', '100']), /at least 512/);
  const native = parseArgs(['--native-windows', '--max-nakama-rss-mib', '0', '--external-rss-guard']);
  assert.equal(native.apiPort, 18450);
  assert.equal(native.metricsPort, 19110);
  assert.equal(native.dbPort, 55439);
  assert.throws(() => parseArgs(['--api-port', '18450']), /disposable local ports/);
  assert.throws(() => parseArgs(['--native-windows', '--api-port', '18350']), /disposable local ports/);
  assert.throws(() => parseArgs(['--native-windows', '--max-nakama-rss-mib', '0']), /external guard/);
  assert.throws(() => parseArgs(['--disconnect-batch', '0']), /Disconnect pacing/);
});

test('overlap counts only fully joined, unfinished authoritative runtimes', () => {
  const values = [
    { joined: new Set([0, 1]), ended: new Set(), tournament: true },
    { joined: new Set([2, 3]), ended: new Set(), tournament: false },
    { joined: new Set([4]), ended: new Set(), tournament: false },
    { joined: new Set([6, 7]), ended: new Set([6]), tournament: true },
    { joined: new Set([8, 9]), ended: new Set(), provisional: new Set([8]), tournament: false },
  ];
  assert.deepEqual(countLiveMatches(values), { matches: 2, matchmaking: 1, tournament: 1,
    pairedUsers: 4, duplicateActors: 0 });
  values[0].ended.add(0);
  assert.deepEqual(countLiveMatches(values), { matches: 1, matchmaking: 1, tournament: 0,
    pairedUsers: 2, duplicateActors: 0 });
  values.push({ joined: new Set([2, 10]), ended: new Set(), tournament: true });
  assert.deepEqual(countLiveMatches(values), { matches: 2, matchmaking: 1, tournament: 1,
    pairedUsers: 3, duplicateActors: 1 });
});

test('reported latency percentiles do not retain actor or session data', () => {
  assert.deepEqual(summarize([100, 200, 300, 400]),
    { count: 4, p50Ms: 200, p95Ms: 400, p99Ms: 400, maxMs: 400 });
});

test('new reward fixtures demand one claim per entrant while old fixtures remain compatible', () => {
  assert.equal(expectedRewardClaimsFor([{ size: 128, expectedRewardClaims: 128 },
    { size: 128, expectedRewardClaims: 128 }]), 256);
  assert.equal(expectedRewardClaimsFor([{ size: 128 }]), 0);
  assert.throws(() => expectedRewardClaimsFor([{ size: 128, expectedRewardClaims: 129 }]),
    /expectation is invalid/);
});

test('round plan aggregation retains actors across twenty events and rejects duplicates', () => {
  const plans = Array.from({ length: 20 }, (_, event) => ({ entries: Array.from({ length: 64 }, (_, player) => ({
    index: event * 64 + player, tournamentId: event,
  })) }));
  const entries = flattenTournamentRoundPlans(plans);
  assert.equal(entries.length, 1280);
  assert.equal(new Set(entries.map(entry => entry.tournamentId)).size, 20);
  plans[19].entries[0].index = 0;
  assert.throws(() => flattenTournamentRoundPlans(plans), /appears twice/);
});

test('transport failures retain nested cause codes without exposing credentials', async () => {
  const cause = Object.assign(new Error('local address unavailable'), { code: 'EADDRNOTAVAIL' });
  const detail = await decodeError(new TypeError('fetch failed', { cause }));
  assert.match(detail, /fetch failed; EADDRNOTAVAIL: local address unavailable/);
});

test('a large enqueue partition has a bounded command deadline beyond two minutes', () => {
  assert.equal(workerCommandTimeoutMs('enqueue', 930, 16, 20 * 60000), 600000);
  assert.equal(workerCommandTimeoutMs('enqueue', 64, 16, 20 * 60000), 120000);
  assert.equal(workerCommandTimeoutMs('enqueue', 930, 16, 300000), 300000);
  assert.equal(workerCommandTimeoutMs('ready', 930, 16, 20 * 60000), 120000);
});

test('matchmaker window counts only unmatched tickets despite out-of-order callbacks', () => {
  const queued = new Set([0, 1, 2, 3]);
  const matched = new Set([0, 1, 7]); // A matched callback can precede its queued reply.
  assert.equal(outstandingMatchmakerTickets(queued, matched), 2);
  queued.add(7);
  assert.equal(outstandingMatchmakerTickets(queued, matched), 2);
  matched.add(2);
  assert.equal(outstandingMatchmakerTickets(queued, matched), 1);
});

test('teardown continues past the SDK already-closed adapter race only', () => {
  let closed = 0;
  const alreadyClosed = new TypeError("Cannot read properties of undefined (reading 'close')");
  alreadyClosed.stack = `TypeError: ${alreadyClosed.message}\n    at WebSocketAdapterText.close (nakama-js/socket.js:1:1)`;
  const stale = { adapter: { isOpen: () => false }, disconnect() { throw alreadyClosed; } };
  const healthy = { adapter: { isOpen: () => true }, disconnect() { closed++; } };
  disconnectSocketForCleanup(stale);
  disconnectSocketForCleanup(healthy);
  assert.equal(closed, 1);
  assert.throws(() => disconnectSocketForCleanup({ adapter: { isOpen: () => true },
    disconnect() { throw alreadyClosed; } }), /reading 'close'/);
  assert.throws(() => disconnectSocketForCleanup({ adapter: { isOpen: () => false },
    disconnect() { throw new Error('live connection failure'); } }), /live connection failure/);
});
