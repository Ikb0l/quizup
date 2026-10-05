const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture, ids } = require('./matchmaking-fixture.cjs');
const { getPlayerGameState, setPlayerGameState, clearPlayerGameState, playerOwnsAnotherLiveMatch } = require('../../build/main/friends.js');
const { rpcGetMatchmakingStatus } = require('../../build/main/matchmaking-search.js');
const { requireServiceRpcAuth } = require('../../build/main/service-rpc-auth.js');
const { savedChallengeOwnerIsActive } = require('../../build/main/saved-challenge-ownership.js');
const challenge = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const owner = 'saved_challenge:' + challenge;

function durableAttempt(f, status, active = false) {
  const query = f.nk.sqlQuery;
  f.nk.sqlQuery = (sql, args) => {
    if (sql.includes('FROM saved_challenge_attempts')) {
      assert.equal(args[0], ids[0]);
      if (sql.includes('SELECT status,')) {
        assert.equal(args[1], challenge);
        return [{ status, active }];
      }
      return active ? [{ challenge_id: challenge }] : [];
    }
    return query(sql, args);
  };
}

test('the admission reservation blocks queue and live ownership before the SQL attempt commits', () => {
  const f = fixture();
  setPlayerGameState(f.nk, ids[0], 'saved_challenge', owner);
  f.nk.matchGet = id => { assert.notEqual(id, owner, 'saved owner is not a Nakama runtime ID'); return null; };
  assert.equal(getPlayerGameState(f.nk, ids[0]), 'saved_challenge');
  assert.equal(playerOwnsAnotherLiveMatch(f.nk, ids[0], 'live-runtime'), true);
  assert.throws(() => f.start(0), /saved challenge/);
  assert.throws(() => setPlayerGameState(f.nk, ids[0], 'matched', 'live-runtime'), /another match/);
  assert.equal(f.owner(0).value.matchId, owner);
});

test('an expired uncommitted reservation releases admission, without calling matchGet on a saved ID', () => {
  const f = fixture();
  setPlayerGameState(f.nk, ids[0], 'saved_challenge', owner);
  f.editOwner(0, state => { state.reservationUntilMs = Date.now() - 1; });
  f.nk.matchGet = id => { assert.notEqual(id, owner); return null; };
  assert.equal(getPlayerGameState(f.nk, ids[0]), null);
  assert.ok(f.start(0).searchId);
});

for (const status of ['completed', 'abandoned']) {
  test(`a ${status} attempt releases gameplay immediately after a lost response leaves its admission mirror`, () => {
    const f = fixture();
    setPlayerGameState(f.nk, ids[0], 'saved_challenge', owner);
    assert.ok(f.owner(0).value.reservationUntilMs > Date.now());
    durableAttempt(f, status);
    f.nk.matchGet = () => { throw new Error('Saved attempts have no runtime'); };
    assert.equal(savedChallengeOwnerIsActive(f.nk, ids[0], f.owner(0).value), false);
    assert.equal(getPlayerGameState(f.nk, ids[0]), null);
    assert.equal(playerOwnsAnotherLiveMatch(f.nk, ids[0], 'live-runtime'), false);
    assert.ok(f.start(0).searchId, 'queue admission must not wait for the provisional lease');

    const live = fixture();
    setPlayerGameState(live.nk, ids[0], 'saved_challenge', owner);
    durableAttempt(live, status);
    setPlayerGameState(live.nk, ids[0], 'matched', 'live-runtime');
    assert.equal(live.owner(0).value.matchId, 'live-runtime');
  });
}

test('a persisted completion deadline releases the expired attempt even while its provisional lease remains valid', () => {
  const f = fixture();
  setPlayerGameState(f.nk, ids[0], 'saved_challenge', owner);
  durableAttempt(f, 'in_progress', false);
  assert.ok(f.owner(0).value.reservationUntilMs > Date.now());
  assert.equal(savedChallengeOwnerIsActive(f.nk, ids[0], f.owner(0).value), false);
  assert.equal(getPlayerGameState(f.nk, ids[0]), null);
  assert.ok(f.start(0).searchId);
});

test('a durable active attempt outlives its provisional lease and a not-started attempt requires a valid lease', () => {
  const f = fixture();
  setPlayerGameState(f.nk, ids[0], 'saved_challenge', owner);
  f.editOwner(0, state => { state.reservationUntilMs = Date.now() - 1; });
  durableAttempt(f, 'in_progress', true);
  assert.equal(savedChallengeOwnerIsActive(f.nk, ids[0], f.owner(0).value), true);
  assert.throws(() => f.start(0), /saved challenge/);

  const pending = fixture();
  setPlayerGameState(pending.nk, ids[0], 'saved_challenge', owner);
  durableAttempt(pending, 'not_started');
  assert.equal(savedChallengeOwnerIsActive(pending.nk, ids[0], pending.owner(0).value), true);
  pending.editOwner(0, state => { state.reservationUntilMs = Date.now() - 1; });
  assert.equal(savedChallengeOwnerIsActive(pending.nk, ids[0], pending.owner(0).value), false);
  assert.ok(pending.start(0).searchId);
});

test('durable attempts still block other games when the storage mirror is missing', () => {
  const f = fixture(), query = f.nk.sqlQuery;
  f.nk.sqlQuery = (sql, args) => sql.includes('FROM saved_challenge_attempts') ? [{ challenge_id: challenge }] : query(sql, args);
  assert.equal(getPlayerGameState(f.nk, ids[0]), 'saved_challenge');
  assert.throws(() => f.start(0), /saved challenge/);
  assert.throws(() => setPlayerGameState(f.nk, ids[0], 'matched', 'live-runtime'), /saved challenge/);
  assert.equal(playerOwnsAnotherLiveMatch(f.nk, ids[0], 'live-runtime'), true);
  assert.deepEqual(JSON.parse(rpcGetMatchmakingStatus(f.ctx(0), f.logger, f.nk)), { phase: 'saved_challenge', challengeId: challenge });
});

test('a live completion cannot clear the ownership of a saved attempt', () => {
  const f = fixture();
  setPlayerGameState(f.nk, ids[0], 'saved_challenge', owner);
  assert.equal(clearPlayerGameState(f.nk, ids[0], 'older-live-runtime'), true);
  assert.equal(f.owner(0).value.matchId, owner);
  assert.equal(clearPlayerGameState(f.nk, ids[0], owner), true);
  assert.equal(f.owner(0).value.phase, 'idle');
});

test('a concurrent saved admission winning the storage CAS stops queue retry', () => {
  const f = fixture(), write = f.nk.storageWrite;
  let raced = false;
  f.nk.storageWrite = requests => {
    if (!raced && requests.some(request => request.value.phase === 'searching')) {
      raced = true;
      f.nk.put(ids[0], 'player_state', 'game_state', { phase: 'saved_challenge', matchId: owner, reservationUntilMs: Date.now() + 30000 });
    }
    return write(requests);
  };
  assert.throws(() => f.start(0), /saved challenge/);
  assert.equal(f.owner(0).value.matchId, owner);
});

test('maintenance rejects player sessions and non-RPC executions', () => {
  assert.throws(() => requireServiceRpcAuth({ userId: ids[0], executionMode: 'rpc' }), /Service authentication/);
  assert.throws(() => requireServiceRpcAuth({}), /Service authentication/);
  assert.doesNotThrow(() => requireServiceRpcAuth({ executionMode: 'rpc' }));
});
