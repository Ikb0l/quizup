const test = require('node:test');
const assert = require('node:assert/strict');
const { rpcGetMatchResult } = require('../../build/main/match-completion');
const matchId = '11111111-1111-4111-8111-111111111111.old-node';
const payload = JSON.stringify({ matchId });

test('recovery reports runtime presence separately from private accepted results without changing gameplay', () => {
  for (const [active, row] of [[true, null], [false, null], [false, { completed: false, result: null }], [true, { completed: true, result: '{"matchId":"game"}' }]]) {
    const calls = [];
    const nk = { matchGet(id) { calls.push('runtime'); assert.equal(id, matchId); return active ? { matchId: id } : null; },
      sqlQuery(sql, values) { calls.push('result'); assert.match(sql, /players' \? \$2/); assert.deepEqual(values, [matchId, 'owner']); return row ? [row] : []; } };
    const result = JSON.parse(rpcGetMatchResult({ userId: 'owner' }, {}, nk, payload));
    assert.equal(result.active, active); assert.equal(result.accepted, !!row); assert.equal(result.pending, !!row && !row.completed);
    assert.deepEqual(calls, ['runtime', 'result'], 'durable result is read after runtime liveness to avoid a completion race');
    assert.deepEqual(result.result, row?.result ? JSON.parse(row.result) : null);
  }
});

test('recovery never turns runtime lookup failures or an unauthenticated request into a missing match', () => {
  let reads = 0;
  const nk = { matchGet() { reads++; throw new Error('Runtime lookup unavailable'); }, sqlQuery() { throw new Error('Unexpected SQL'); } };
  assert.throws(() => rpcGetMatchResult({}, {}, nk, payload), /Authentication required/);
  assert.equal(reads, 0);
  assert.throws(() => rpcGetMatchResult({ userId: 'owner' }, {}, nk, payload), /Runtime lookup unavailable/);
  assert.equal(reads, 1);
});

test('invalid cached runtime identities are absent without calling Nakama matchGet', () => {
  const nk = { matchGet() { throw new Error('Invalid IDs must not reach Nakama'); }, sqlQuery() { return []; } };
  for (const matchId of ['old-game', 'not-a-uuid.old-node', 'undefined']) {
    assert.deepEqual(JSON.parse(rpcGetMatchResult({ userId: 'owner' }, {}, nk, JSON.stringify({ matchId }))),
      { accepted: false, pending: false, active: false, result: null });
  }
});
