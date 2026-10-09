const test = require('node:test');
const assert = require('node:assert/strict');
const limiter = require('../../build/rate-limiter.js');
const logger = { debug() {}, warn() {} };
limiter.CLEANUP_SAMPLE_RATE = 0;
function storage(initial) {
  let object = initial ? { collection: 'rate_limits', key: 'rate_limit_progression_read', userId: 'owner', version: '1', value: initial } : null;
  let revision = 1, beforeWrite = null, writes = 0;
  const conflict = () => { throw Error('Storage write rejected - version check failed.'); };
  const nk = {
    storageRead() { return object ? [structuredClone(object)] : []; },
    storageWrite([request]) {
      writes++;
      if (beforeWrite) { const run = beforeWrite; beforeWrite = null; run(); }
      if (request.version === '*' ? object !== null : !object || request.version !== object.version) conflict();
      object = { ...structuredClone(request), version: String(++revision) }; return [{ version: object.version }];
    },
    storageList() { return { objects: object ? [structuredClone(object)] : [], cursor: '' }; },
    storageDelete([request]) {
      if (beforeWrite) { const run = beforeWrite; beforeWrite = null; run(); }
      if (request.version !== object?.version) conflict(); object = null;
    },
  };
  return { nk, read: () => object, writes: () => writes, race: fn => { beforeWrite = fn; } };
}
const check = f => limiter.isRateLimited(f.nk, 'owner', 'progression_read', logger);
test('concurrent first requests both count, without overwriting the winning create', () => {
  const f = storage(); f.race(() => assert.equal(check(f).limited, false));
  assert.equal(check(f).limited, false); assert.equal(f.read().value.count, 2); assert.equal(f.writes(), 3);
});
test('only one concurrent request can consume the final allowance', () => {
  const f = storage({ count: 59, windowStart: Date.now() });
  f.race(() => assert.equal(check(f).limited, false));
  const result = check(f); assert.equal(result.limited, true); assert.ok(result.retryAfterMs > 0);
  assert.equal(f.read().value.count, 60);
});
test('concurrent window reset preserves both requests and starts a new window', () => {
  const f = storage({ count: 60, windowStart: Date.now() - 61000 });
  f.race(() => assert.equal(check(f).limited, false));
  assert.equal(check(f).limited, false); assert.equal(f.read().value.count, 2);
  assert.ok(Date.now() - f.read().value.windowStart < 1000);
});
test('storage outages and exhausted conflicts never admit an uncounted request', () => {
  for (const failure of ['read', 'write', 'conflict']) {
    let writes = 0;
    const nk = { storageRead() { if (failure === 'read') throw Error('database unavailable'); return []; }, storageWrite() {
      writes++; throw Error(failure === 'conflict' ? 'Storage write rejected - version check failed.' : 'database unavailable');
    } };
    const result = limiter.isRateLimited(nk, 'owner', 'progression_read', logger);
    assert.equal(result.limited, true); assert.equal(result.retryAfterMs, 1000);
    assert.equal(writes, failure === 'read' ? 0 : failure === 'conflict' ? limiter.RATE_LIMIT_MAX_ATTEMPTS : 1);
  }
});
test('idle cleanup cannot delete a bucket renewed after its scan', () => {
  const f = storage({ count: 60, windowStart: Date.now() - limiter.RATE_LIMIT_IDLE_TTL_MS - 1000 });
  f.race(() => assert.equal(check(f).limited, false));
  limiter.cleanupRateLimitsForUser(f.nk, 'owner', logger);
  assert.equal(f.read().value.count, 1); assert.ok(Date.now() - f.read().value.windowStart < 1000);
});
test('derived bucket IDs retain their configured limit', () => {
  const f = storage({ count: 12, windowStart: Date.now() });
  assert.equal(limiter.isRateLimited(f.nk, 'owner', 'start_tournament_match:match', logger).limited, true);
});
