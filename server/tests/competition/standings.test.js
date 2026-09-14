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
test('default season leaderboard excludes expired or not-yet-started active flags', () => {
  const nk = {
    sqlQuery: (sql) => {
      assert.match(sql, /NOW\(\) BETWEEN start_date AND end_date/);
      return [];
    },
  };
  assert.deepEqual(JSON.parse(rpcGetSeasonLeaderboard({}, logger, nk, '{}')), { leaderboard: [], total: 0 });
  assert.equal(JSON.parse(rpcGetCurrentSeason({}, logger, nk, '{}')).season, null);
});
test('current season keeps configured dates and user stats, and uses the same public identity for leaders', () => {
  const nk = {
    ...identityNakama(),
    sqlQuery: (sql) => {
      if (sql.includes('FROM seasons'))
        return [
          {
            id: 'season',
            season_number: '7',
            name: 'Admin season',
            start_date: '2026-09-01T00:00:00Z',
            end_date: '2026-09-30T00:00:00Z',
            reward_config: { participant: { min_games: 3 } },
          },
        ];
      if (sql.includes('sr.user_id = $2'))
        return [{ mmr: '1111', peak_mmr: '1200', games_played: '4', wins: '3', losses: '1', rank: '2' }];
      return [
        {
          user_id: 'player',
          rank: '1',
          mmr: '1300',
          peak_mmr: '1400',
          games_played: '5',
          wins: '4',
          losses: '1',
        },
      ];
    },
  };
  const result = JSON.parse(rpcGetCurrentSeason({ userId: 'player' }, logger, nk, '{}'));
  assert.equal(result.season.name, 'Admin season');
  assert.equal(result.season.endDate, '2026-09-30T00:00:00Z');
  assert.equal(result.userRanking.rank, 2);
  assert.equal(result.topPlayers[0].displayName, 'Current name');
  assert.equal(result.topPlayers[0].peakMmr, 1400);
});
