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
      if (requests.length === 1) return [{ ...requests[0], value: { firstName: 'Player' } }];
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
      if (requests.length === 1) return [{ ...requests[0], value: { firstName: 'Player' } }];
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
