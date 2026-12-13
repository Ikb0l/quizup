const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture, ids } = require('./matchmaking-fixture.cjs');
const { getPlayerGameState, setPlayerGameState, clearPlayerGameState, playerOwnsAnotherLiveMatch } = require('../../build/main/friends.js');
const { rpcGetMatchmakingStatus } = require('../../build/main/matchmaking-search.js');
const { requireServiceRpcAuth } = require('../../build/main/service-rpc-auth.js');
const owner = 'saved_challenge:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function independentFixture(legacy = false) {
  const f = fixture(), query = f.nk.sqlQuery;
  f.nk.sqlQuery = (sql, args) => {
    assert.equal(sql.includes('saved_challenge_attempts'), false, 'Live admission must not consult saved attempts');
    return query(sql, args);
  };
  if (legacy) f.nk.put(ids[0], 'player_state', 'game_state', { phase: 'saved_challenge', matchId: owner, reservationUntilMs: Date.now() + 30000 });
  return f;
}
for (const legacy of [false, true]) {
  test(`ranked and direct live admission stay independent of saved attempts (legacy mirror: ${legacy})`, () => {
    const f = independentFixture(legacy);
    f.nk.matchGet = id => { assert.notEqual(id, owner); return null; };
    assert.equal(getPlayerGameState(f.nk, ids[0]), null);
    assert.equal(playerOwnsAnotherLiveMatch(f.nk, ids[0], 'live-runtime'), false);
    assert.deepEqual(JSON.parse(rpcGetMatchmakingStatus(f.ctx(0), f.logger, f.nk)), { phase: 'idle' });
    assert.ok(f.start(0).searchId);
    const live = independentFixture(legacy);
    setPlayerGameState(live.nk, ids[0], 'matched', 'live-runtime');
    assert.equal(live.owner(0).value.matchId, 'live-runtime');
    assert.equal(live.owner(0).value.reservationUntilMs, undefined);
  });
}
test('replacing a legacy saved mirror never weakens actual live-match ownership', () => {
  const f = independentFixture(true);
  setPlayerGameState(f.nk, ids[0], 'matched', 'live-runtime');
  f.nk.matchGet = id => id === 'live-runtime' ? { matchId: id } : null;
  assert.throws(() => setPlayerGameState(f.nk, ids[0], 'matched', 'another-live'), /another match/);
  assert.equal(playerOwnsAnotherLiveMatch(f.nk, ids[0], 'another-live'), true);
  clearPlayerGameState(f.nk, ids[0], owner);
  assert.equal(f.owner(0).value.matchId, 'live-runtime');
  assert.deepEqual(JSON.parse(rpcGetMatchmakingStatus(f.ctx(0), f.logger, f.nk)), { phase: 'matched', matchId: 'live-runtime' });
});
test('a delayed old saved mirror cannot trap a ranked admission retry', () => {
  const f = independentFixture(), write = f.nk.storageWrite;
  let raced = false;
  f.nk.storageWrite = requests => {
    if (!raced && requests.some(request => request.value.phase === 'searching')) {
      raced = true;
      f.nk.put(ids[0], 'player_state', 'game_state', { phase: 'saved_challenge', matchId: owner, reservationUntilMs: Date.now() + 30000 });
    }
    return write(requests);
  };
  assert.ok(f.start(0).searchId);
  assert.equal(f.owner(0).value.phase, 'searching');
});
test('maintenance still rejects player sessions and non-RPC executions', () => {
  assert.throws(() => requireServiceRpcAuth({ userId: ids[0], executionMode: 'rpc' }), /Service authentication/);
  assert.throws(() => requireServiceRpcAuth({}), /Service authentication/);
  assert.doesNotThrow(() => requireServiceRpcAuth({ executionMode: 'rpc' }));
});

test('a reloaded sender can recover only their accepted invitation while it still owns the live match', () => {
  const f = independentFixture();
  const challengeId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  const status = (who = 0, id = challengeId) =>
    JSON.parse(rpcGetMatchmakingStatus(f.ctx(who), f.logger, f.nk, JSON.stringify({challengeId:id})));
  let accepted = false, live = true;
  f.nk.sqlQuery = (sql, args) => {
    assert.match(sql, /id=\$1 AND challenger_id=\$2/);
    assert.match(sql, /expires_at>NOW\(\)/);
    if (args[0] !== challengeId || args[1] !== ids[0]) return [];
    return [accepted ? { status: 'accepted', runtime_match_id: 'invite-match' } : { status: 'pending' }];
  };
  f.nk.matchGet = id => live && id === 'invite-match' ? { matchId: id } : null;
  assert.deepEqual(status(), { challengeId, phase: 'pending' });
  accepted = true;
  f.nk.put(ids[0], 'player_state', 'game_state', {phase:'matched', matchId:'different-match'});
  assert.equal(status().phase, 'idle');
  f.nk.put(ids[0], 'player_state', 'game_state', {phase:'matched', matchId:'invite-match'});
  assert.equal(status(1).phase, 'idle');
  assert.deepEqual(status(), { challengeId, phase: 'matched', matchId: 'invite-match' });
  live = false;
  assert.equal(status().phase, 'idle');
  assert.throws(() => status(0, 'wrong'), /Invalid challenge/);
});
