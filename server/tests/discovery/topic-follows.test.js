const test = require('node:test');
const assert = require('node:assert/strict');
const { rpcGetTopicFollows, rpcSetTopicFollow } = require('../../build/main/topic-follows.js');

function fixture() {
  const objects = new Map();
  const active = new Set(['science', 'history']);
  const nk = {
    sqlQuery: (_sql, [key]) => (Array.isArray(key) ? key : [key]).filter(k => active.has(k)).map(category_key => ({ category_key })),
    storageWrite: writes => { for (const row of writes) objects.set(row.userId + ':' + row.key, row); return []; },
    storageDelete: rows => { for (const row of rows) objects.delete(row.userId + ':' + row.key); },
    storageList: (userId) => ({ objects: [...objects.values()].filter(row => row.userId === userId) }),
  };
  const set = (userId, topicId, following, extra = {}) => JSON.parse(rpcSetTopicFollow({ userId }, {}, nk, JSON.stringify({ topicId, following, ...extra })));
  const get = userId => JSON.parse(rpcGetTopicFollows({ userId }, {}, nk, '{}')).topicIds;
  return { nk, objects, active, set, get };
}
test('topic follows require an authenticated identity for reads and writes', () => {
  const f = fixture();
  assert.throws(() => f.get(undefined), /Authentication/);
  assert.throws(() => f.set(undefined, 'science', true), /Authentication/);
});
test('following persists per topic; repeated follow/unfollow is idempotent', () => {
  const f = fixture();
  f.set('alice', 'science', true); f.set('alice', 'history', true); f.set('alice', 'science', true);
  assert.deepEqual(f.get('alice').sort(), ['history', 'science']);
  f.set('alice', 'science', false); f.set('alice', 'science', false);
  assert.deepEqual(f.get('alice'), ['history']);
});
test('client supplied identity cannot mutate another account; follows are private', () => {
  const f = fixture();
  f.set('alice', 'science', true, { userId: 'bob' });
  assert.deepEqual(f.get('bob'), []);
  const row = [...f.objects.values()][0];
  assert.equal(row.userId, 'alice'); assert.equal(row.permissionRead, 1); assert.equal(row.permissionWrite, 0);
});
test('unknown/inactive topics and malformed follow values are rejected', () => {
  const f = fixture();
  for (const [id, value] of [['missing', true], ['science', 'false'], ['', true], [null, true], ['x'.repeat(129), true]]) {
    assert.throws(() => f.set('alice', id, value));
  }
  assert.equal(f.objects.size, 0);
});
test('a retired topic can still be unfollowed', () => {
  const f = fixture(); f.set('alice', 'history', true); f.active.delete('history');
  f.set('alice', 'history', false);
  assert.deepEqual(f.get('alice'), []);
});
test('follow reads include later storage pages and tolerate an empty collection', () => {
  const f = fixture();
  f.nk.storageList = (_user, _collection, _limit, cursor) => cursor
    ? { objects: [{ key: 'history' }] } : { objects: [{ key: 'science' }], cursor: 'next' };
  assert.deepEqual(f.get('alice'), ['science', 'history']);
  f.nk.storageList = () => ({});
  assert.deepEqual(f.get('alice'), []);
});

test('previously followed private topics are omitted from public reads', () => {
  const f = fixture(); f.set('alice', 'science', true); f.active.delete('science');
  assert.deepEqual(f.get('alice'), []);
  assert.throws(() => f.set('alice', 'science', true), /unavailable/);
});
