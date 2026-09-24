const test = require('node:test');
const assert = require('node:assert/strict');
const { clearPlayerGameState } = require('../../build/main/friends.js');
const { matchJoinAttempt, matchJoin } = require('../../build/main/match-handlers.js');

const owner = '11111111-1111-4111-8111-111111111111';
const peer = '22222222-2222-4222-8222-222222222222';
const logger = { info() {}, warn() {}, error() {}, debug() {} };

test('completed owner release retries a version conflict but never clears a newer match', () => {
  let record = { value: { phase: 'playing', matchId: 'old-runtime' }, version: 'v1' };
  let writes = 0;
  const nk = {
    storageRead: () => [record],
    storageWrite: requests => {
      writes++;
      if (writes < 3) throw new Error('Concurrent version update');
      record = { value: requests[0].value, version: 'v2' };
    },
  };
  assert.equal(clearPlayerGameState(nk, owner, 'old-runtime'), true);
  assert.equal(writes, 3);
  assert.equal(record.value.phase, 'idle');
  record = { value: { phase: 'playing', matchId: 'new-runtime' }, version: 'v3' };
  assert.equal(clearPlayerGameState(nk, owner, 'old-runtime'), true);
  assert.equal(writes, 3, 'old completion must preserve the newer owner');
  assert.equal(record.value.matchId, 'new-runtime');
});

test('an ended runtime rejoin can receive its result without reclaiming ownership', () => {
  const writes = [], broadcasts = [];
  const nk = {
    usersGetId: ids => ids.map(userId => ({ userId, username: userId })),
    storageRead: () => [],
    storageWrite: requests => writes.push(...requests),
    sqlQuery: () => [],
  };
  const presence = { userId: owner, username: 'Owner', sessionId: 'returning-session' };
  const state = {
    matchId: 'old-runtime', phase: 'ended', category: 'reading', tickRate: 10,
    completionOwnershipReleased: true,
    lastMatchEnd: { winnerId: owner, reason: 'completed' },
    players: { [owner]: { oderId: owner, username: 'Owner', score: 10, mmr: 1000,
      connected: false, answers: [], isBot: false } },
    spectators: {}, expectedPlayers: [owner, peer],
  };
  const dispatcher = { broadcastMessage: (opcode, payload) => broadcasts.push({ opcode, payload }) };
  assert.equal(matchJoinAttempt({}, logger, nk, dispatcher, 10, state,
    { userId: peer, username: 'Peer', sessionId: 'late' }, {}).accept, false);
  matchJoin({}, logger, nk, dispatcher, 10, state, [presence]);
  assert.equal(writes.filter(write => write.collection === 'player_state').length, 0);
  assert.ok(broadcasts.some(message => message.opcode === 30));
});

test('a competing live owner is rejected before admission and a late conflict cannot kill the runtime', () => {
  const old = { value: { phase: 'playing', matchId: 'other-runtime' }, version: 'v1' };
  const kicked = [];
  const nk = {
    usersGetId: ids => ids.map(userId => ({ userId, username: userId })),
    storageRead: requests => requests.length === 1 && requests[0].collection === 'player_state' ? [old] : [],
    storageWrite: () => { throw new Error('A competing match owns the player'); },
    matchGet: id => id === 'other-runtime' ? { matchId: id } : null,
    sqlQuery: () => [],
  };
  const presence = { userId: owner, username: 'Owner', sessionId: 'attempt' };
  const state = { matchId: 'new-runtime', phase: 'waiting', category: 'reading',
    players: {}, spectators: {}, expectedPlayers: [owner, peer] };
  const dispatcher = { broadcastMessage() {}, matchKick: presences => kicked.push(...presences) };
  const admission = matchJoinAttempt({}, logger, nk, dispatcher, 1, state, presence, {});
  assert.equal(admission.accept, false);
  assert.match(admission.rejectMessage, /another match/);
  assert.doesNotThrow(() => matchJoin({}, logger, nk, dispatcher, 1, state, [presence]));
  assert.deepEqual(Object.keys(state.players), []);
  assert.deepEqual(kicked, [presence]);
});
