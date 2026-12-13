const test = require('node:test');
const assert = require('node:assert/strict');
const { refreshPlayerRatingLeaderboards } = require('../../build/main/mmr.js');

const userId = '11111111-1111-4111-8111-111111111111';
const logger = { info() {}, warn() {}, error() {} };

test('rating projection ignores storage read order and metadata changes', () => {
  let reads = 0;
  const writes = [];
  const nk = {
    storageRead(requests) {
      const provider = requests.find(request => request.key === 'telegram');
      if (provider) return [{ ...provider, value: { firstName: 'Player' } }];
      reads++;
      const records = [
        { ...requests[0], version: 'global-v1', value: { mmr: 1400 }, updateTime: reads },
        { ...requests[1], version: 'category-v1', value: {}, updateTime: reads },
      ];
      return reads % 2 ? records : records.reverse();
    },
    leaderboardRecordWrite(board, owner, name, score) { writes.push({ board, owner, name, score }); },
  };
  refreshPlayerRatingLeaderboards(nk, logger, userId);
  assert.equal(reads, 2);
  assert.equal(writes.length, 4);
  assert.ok(writes.every(write => write.owner === userId && write.name === 'Player' && write.score === 1400));
});

test('rating projection retries when a rating version changes during the write', () => {
  let reads = 0;
  const writes = [];
  const nk = {
    storageRead(requests) {
      const provider = requests.find(request => request.key === 'telegram');
      if (provider) return [{ ...provider, value: { firstName: 'Player' } }];
      reads++;
      return [
        { ...requests[0], version: reads === 1 ? 'global-v1' : 'global-v2',
          value: { mmr: reads === 1 ? 1400 : 1500 } },
        { ...requests[1], version: 'category-v1', value: {} },
      ];
    },
    leaderboardRecordWrite(_board, _owner, _name, score) { writes.push(score); },
  };
  refreshPlayerRatingLeaderboards(nk, logger, userId);
  assert.equal(reads, 4);
  assert.deepEqual(writes, [1400, 1400, 1400, 1400, 1500, 1500, 1500, 1500]);
});

test('newly restored topics repair only missing boards and keep projection failures retryable', () => {
  const created = new Map(), scores = new Map();
  const nk = {
    storageRead: requests => requests.map(r => ({ ...r, version: '1', value: {
      global_mmr: { mmr: 1020 }, category_mmr: { quick_sum: { mmr: 1030 } },
      profile_overrides: { displayName: 'Player' },
    }[r.key] })),
    leaderboardRecordWrite(id, owner, name, score) {
      if (!created.has(id)) throw new Error('error writing leaderboard record: leaderboard not found');
      scores.set(id, score);
    },
    leaderboardCreate(id, authoritative, order, operator, reset) {
      assert.deepEqual([authoritative, order, operator], [true, 'desc', 'set']);
      assert.equal(created.has(id), false);
      created.set(id, reset);
    },
  };
  const update = () => refreshPlayerRatingLeaderboards(nk, logger, userId, 'quick_sum', {global: false, topic: true});
  update();
  update();
  assert.deepEqual(Object.fromEntries(created), {
    category_quick_sum: undefined, category_quick_sum_daily: '0 0 * * *',
    category_quick_sum_weekly: '0 0 * * 1', category_quick_sum_monthly: '0 0 1 * *',
  });
  assert.deepEqual([...scores.values()], [1030,1030,1030,1030]);
  nk.leaderboardRecordWrite = () => { throw new Error('database unavailable'); };
  assert.throws(update, /database unavailable/);
});
