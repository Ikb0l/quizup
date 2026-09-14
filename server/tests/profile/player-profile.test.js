const test = require('node:test');
const assert = require('node:assert/strict');
const { rpcGetPlayerProfile } = require('../../build/main/player-profile.js');
const caller = '11111111-1111-4111-8111-111111111111',
  target = '22222222-2222-4222-8222-222222222222';
function setup() {
  let visible = true,
    friend = false,
    reads = [];
  const nk = {
    sqlQuery: (sql, args) => {
      assert.match(sql, /b\.user_id = u\.id AND b\.blocked_user_id = \$1/);
      assert.match(sql, /disable_time/);
      assert.deepEqual(args, [caller, target]);
      return visible ? [{ id: target }] : [];
    },
    usersGetId: () => [
      {
        userId: target,
        username: 'rival',
        displayName: 'Player',
        avatarUrl: 'https://example.com/avatar.jpg',
        email: 'private@example.com',
      },
    ],
    storageRead: (req) => {
      reads.push(...req.map((r) => r.key));
      return [
        { key: 'telegram', value: { telegramId: 'private', firstName: 'Old name' } },
        { key: 'profile_overrides', value: { displayName: 'Updated name', bio: 'Learning together', countryCode: 'UZ', customCoverUrl: 'saved-public-cover', revision: 3, lastRequestHash: 'private-save-hash' } },
        { key: 'global_mmr', value: { mmr: 1234, gamesPlayed: 10 } },
      ];
    },
    friendsList: () => ({ friends: friend ? [{ user: { userId: target } }] : [] }),
  };
  return {
    nk,
    get: () =>
      JSON.parse(rpcGetPlayerProfile({ userId: caller }, {}, nk, JSON.stringify({ userId: target }))),
    hide: () => (visible = false),
    befriend: () => (friend = true),
    reads,
  };
}
test('public identity requires authentication and a valid player identifier', () => {
  const f = setup();
  assert.throws(() => rpcGetPlayerProfile({}, {}, f.nk, '{}'), /Authentication/);
  assert.throws(() => rpcGetPlayerProfile({ userId: caller }, {}, f.nk, '{"userId":"bad"}'), /unavailable/);
});
test('strangers receive only the public identity projection and current avatar/name overrides', () => {
  const f = setup(),
    p = f.get();
  assert.deepEqual(
    Object.keys(p).sort(),
    ['avatarUrl', 'bio', 'canViewDetails', 'countryCode', 'customCoverUrl', 'displayName', 'mmr', 'profileRevision', 'userId', 'username'].sort()
  );
  assert.equal(p.displayName, 'Updated name');
  assert.equal(p.bio, 'Learning together');
  assert.equal(p.countryCode, 'UZ');
  assert.equal(p.customCoverUrl, 'saved-public-cover');
  assert.equal(p.profileRevision, 3);
  assert.doesNotMatch(JSON.stringify(p), /private/);
  assert.equal(p.mmr, 1234);
  assert.equal(p.canViewDetails, false);
  assert.ok(!f.reads.includes('match_history'));
  assert.ok(!f.reads.includes('stats'));
});
test('friend relationship enables separate authorized detail reads', () => {
  const f = setup();
  f.befriend();
  assert.equal(f.get().canViewDetails, true);
});
test('blocked, disabled and missing identities do not expose cached identity data', () => {
  const f = setup();
  f.hide();
  assert.throws(() => f.get(), /unavailable/);
  assert.equal(f.reads.length, 0);
});
test('visibility lookup failure does not fall back to exposing a player', () => {
  const f = setup();
  f.nk.sqlQuery = () => {
    throw Error('database unavailable');
  };
  assert.throws(() => f.get(), /database unavailable/);
  assert.equal(f.reads.length, 0);
});
