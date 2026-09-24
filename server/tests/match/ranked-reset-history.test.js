const test = require('node:test');
const assert = require('node:assert/strict');
const { filterCurrentRankedHistory } = require('../../build/main/match-history.js');

test('legacy ranked history cutoff hides old ratings without hiding challenge or bot evidence', () => {
  const nk = { sqlQuery: () => [{ history_cutoff_ms: 2000 }] };
  const matches = [
    { matchId: 'old-ranked', timestamp: 1000 },
    { matchId: 'old-bot', timestamp: 1000, isBotMatch: true },
    { matchId: 'old-challenge', timestamp: 1000, isFriendChallenge: true },
    { matchId: 'new-ranked', timestamp: 2000 },
  ];
  assert.deepEqual(filterCurrentRankedHistory(nk, matches).map(match => match.matchId),
    ['old-bot','old-challenge','new-ranked']);
});
