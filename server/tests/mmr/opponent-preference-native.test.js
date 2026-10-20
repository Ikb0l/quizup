const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const { augmentOpponentPreference } = require('../../build/main/opponent-preference');
const { numericRangePattern } = require('../../build/main/matchmaker');

// NAKAMA_SOURCE must contain the source and vendored dependencies of the runtime
// being deployed. Node regexp tests alone cannot catch native DFA exhaustion.
test('native Nakama regexp compiler accepts all supported topic/history combinations', { skip: !process.env.NAKAMA_SOURCE }, () => {
  const source = process.env.NAKAMA_SOURCE;
  assert.ok(fs.existsSync(path.join(source, 'vendor/github.com/blevesearch/vellum/regexp/dfa.go')));
  const own = '12345678-1234-4234-8234-123456789abc';
  const recent = ['abcdef01-2345-4678-9abc-def012345678', '76543210-fedc-4ba9-8765-43210fedcba9', '01234567-89ab-4cde-8f01-23456789abcd'];
  const cases = [];
  for (const count of [1, 5, 13, 32, 64]) for (const historySize of [1, 3]) for (const varied of [false, true]) {
    const topics = Array.from({ length: count }, (_, index) => ({ index, mmr: varied ? (index * 719) % 10000 : 1000 }));
    const history = recent.slice(0, historySize);
    const result = augmentOpponentPreference({ storageRead: () => [{ collection: 'player_data', key: 'recent_ranked_opponents', userId: own,
      value: { version: 1, opponents: history.map(userId => ({ userId, completedAt: 1999999 })) } }] }, { warn() {} }, {
      userId: own, now: 2000000, mode: 'topic', globalMmr: 1000, topics, query: '+properties.scope:topic', stringProperties: {}, numericProperties: {}, rangePattern: numericRangePattern,
    });
    assert.equal(result.applied, true);
    const samples = topics.flatMap(topic => [
      { Value: '|t' + topic.index + 'r' + topic.mmr + 'u' + own + '|', Expected: true },
      ...history.map(id => ({ Value: '|t' + topic.index + 'r' + topic.mmr + 'u' + id + '|', Expected: false })),
      { Value: '|t' + topic.index + 'r' + (topic.mmr + 26) + 'u' + own + '|', Expected: false },
    ]);
    cases.push({ Name: `${count} topics / ${historySize} recent / varied=${varied}`, Pattern: result.query.match(/opponent_band:\/(.*)\/\^0\.5$/)[1], Samples: samples });
  }
  const run = spawnSync(process.env.GO_BINARY || 'go', ['run', '-mod=vendor', path.join(__dirname, 'native-regexp/main.go')],
    { cwd: source, input: JSON.stringify(cases), encoding: 'utf8', timeout: 120000, maxBuffer: 1024 * 1024 });
  assert.equal(run.status, 0, run.stderr || run.error?.message);
  const results = run.stdout.trim().split('\n').map(line => JSON.parse(line));
  assert.equal(results.length, cases.length);
  for (const result of results) assert.equal(result.error, '', result.name);
});
