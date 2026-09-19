const test = require('node:test');
const assert = require('node:assert/strict');
const { getLeaderboardIdentities } = require('../../build/main/leaderboard-identities.js');
const { rpcGetSeasonLeaderboard, rpcGetCurrentSeason } = require('../../build/features/seasons.js');
const { rpcGetLeaderboard } = require('../../build/main/rpc-core.js');
const logger = { error() {}, warn() {}, info() {}, debug() {} };
function identityNakama() {
  return {
    usersGetId: (ids) =>
      ids.map((userId) => ({
        userId,
        username: 'web-player',
        displayName: 'Account name',
        email: 'private@example.com',
      })),
    storageRead: (reads) =>
      reads.map((r) => ({
        ...r,
        value:
          r.key === 'profile_overrides'
            ? { displayName: 'Current name', avatarUrl: 'https://example.com/photo.webp' }
            : { firstName: 'Old Telegram name', telegramId: 'private-id' },
      })),
  };
}
test('standings use current public identity, with no private metadata in the projection', () => {
  const identities = getLeaderboardIdentities(identityNakama(), ['player']);
  assert.deepEqual(identities.player, { name: 'Current name', avatarUrl: 'https://example.com/photo.webp', customCoverUrl: '', countryCode: null });
  assert.doesNotMatch(JSON.stringify(identities), /private/);
});
test('global standings resolve saved identity instead of a stale record username', () => {
  const nk = {
    ...identityNakama(),
    sqlQuery: () => [],
    leaderboardRecordsList: () => ({
      records: [{ ownerId: 'player', username: 'Stale leaderboard name', rank: 1, score: 0 }],
      rankCount: 1,
    }),
  };
  const result = JSON.parse(rpcGetLeaderboard({ userId: 'player' }, logger, nk, '{}'));
  assert.equal(result.error, undefined);
  assert.equal(result.records[0].username, 'Current name');
  assert.equal(result.records[0].avatarUrl, 'https://example.com/photo.webp');
  assert.equal(result.records[0].score, 0);
  assert.equal(result.userRank.username, result.records[0].username);
});
test('season pages preserve equal server ranks and use stable pagination and current identities', () => {
  const nk = {
    ...identityNakama(),
    sqlQuery: (sql, args) => {
      if (sql.includes('COUNT(*) as total')) return [{ total: '34' }];
      assert.match(sql, /RANK\(\) OVER \(ORDER BY sr\.mmr DESC\)/);
      assert.match(sql, /ORDER BY sr\.mmr DESC, sr\.user_id ASC/);
      assert.deepEqual(args, ['season-id', 100, 30]);
      return [
        { user_id: 'a', rank: '29', mmr: '0', peak_mmr: '1000', games_played: '8', wins: '2', losses: '6' },
        { user_id: 'b', rank: '29', mmr: '0', peak_mmr: '1100', games_played: '10', wins: '4', losses: '6' },
      ];
    },
  };
  const result = JSON.parse(
    rpcGetSeasonLeaderboard({}, logger, nk, JSON.stringify({ seasonId: 'season-id', limit: 999, offset: 30 }))
  );
  assert.equal(result.total, 34);
  assert.equal(result.offset, 30);
  assert.deepEqual(
    result.leaderboard.map((p) => p.rank),
    [29, 29]
  );
  assert.equal(result.leaderboard[0].mmr, 0);
  assert.equal(result.leaderboard[0].displayName, 'Current name');
});
test('unfinished season competition is unavailable even when a legacy row was activated', () => {
  const nk = { sqlQuery() { throw new Error('An unfinished competition must not be offered'); } };
  assert.deepEqual(JSON.parse(rpcGetSeasonLeaderboard({}, logger, nk, '{}')), { available:false, leaderboard:[], total:0 });
  assert.deepEqual(JSON.parse(rpcGetCurrentSeason({userId:'player'}, logger, nk, '{}')),
    { available:false, season:null, userRanking:null, topPlayers:[] });
});
