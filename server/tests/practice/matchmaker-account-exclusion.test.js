const test = require('node:test');
const assert = require('node:assert/strict');
const { beforeMatchmakerAdd } = require('../../build/main/matchmaker.js');

const userId = '11111111-1111-4111-8111-111111111111';
const exclusion = '-properties.account_id:' + userId;

test('queue tickets exclude the authenticated account while preserving opponent filters', () => {
  const query = '+properties.category:grammar +properties.mmr:>=800 +properties.mmr:<=1200 +properties.region:asia';
  const envelope = {
    cid: 'request-1',
    matchmakerAdd: {
      query, minCount: 2, maxCount: 2,
      stringProperties: { category: 'grammar', subcategory: 'tenses', region: 'asia' },
      numericProperties: { mmr: 1000 },
    },
  };

  const result = beforeMatchmakerAdd({ userId }, {}, {}, envelope);

  assert.deepEqual(result, {
    cid: 'request-1',
    matchmakerAdd: {
      query: query + ' ' + exclusion, minCount: 2, maxCount: 2,
      stringProperties: { category: 'grammar', subcategory: 'tenses', region: 'asia', account_id: userId },
      numericProperties: { mmr: 1000 },
    },
  });
});

test('different devices of one account receive the same exclusion identity', () => {
  const first = beforeMatchmakerAdd({ userId, sessionId: 'device-one' }, {}, {}, { matchmakerAdd: { query: '*' } });
  const second = beforeMatchmakerAdd({ userId, sessionId: 'device-two' }, {}, {}, { matchmakerAdd: { query: '*' } });

  assert.deepEqual(first.matchmakerAdd, {
    query: '* ' + exclusion, stringProperties: { account_id: userId },
  });
  assert.deepEqual(second.matchmakerAdd, first.matchmakerAdd);
});

test('client properties cannot replace the authenticated identity, including numeric collisions', () => {
  const envelope = { matchmakerAdd: {
    query: '*',
    stringProperties: { account_id: 'pretend-other-account', category: 'grammar' },
    numericProperties: { account_id: 123, mmr: 1000 },
  } };

  const result = beforeMatchmakerAdd({ userId }, {}, {}, envelope);

  assert.deepEqual(result.matchmakerAdd, {
    query: '* ' + exclusion,
    stringProperties: { account_id: userId, category: 'grammar' },
    numericProperties: { mmr: 1000 },
  });
});

test('tickets without optional properties or a query still exclude their account', () => {
  const result = beforeMatchmakerAdd({ userId }, {}, {}, { matchmakerAdd: { minCount: 2, maxCount: 2 } });

  assert.deepEqual(result.matchmakerAdd, {
    minCount: 2, maxCount: 2, query: '* ' + exclusion, stringProperties: { account_id: userId },
  });
});

test('queue admission requires an authenticated account', () => {
  assert.throws(() => beforeMatchmakerAdd({}, {}, {}, { matchmakerAdd: { query: '*' } }),
    (error) => error.code === 16 && error.message === 'Authentication required');
});

test('malformed matchmaking envelopes are rejected', () => {
  assert.throws(() => beforeMatchmakerAdd({ userId }, {}, {}, {}),
    (error) => error.code === 3 && error.message === 'Invalid matchmaking request');
});
