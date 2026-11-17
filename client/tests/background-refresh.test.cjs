const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { loadTs } = require('./load-ts.cjs');

const { jitteredRefreshDelay } = loadTs(path.join(__dirname, '../src/hooks/useBackgroundRefresh.ts'));

test('background refresh jitter stays bounded and avoids a shared wall-clock burst', () => {
  assert.equal(jitteredRefreshDelay(30_000, 0, () => 0.5), 30_000);
  assert.equal(jitteredRefreshDelay(30_000, 0.12, () => 0), 26_400);
  assert.equal(jitteredRefreshDelay(30_000, 0.12, () => 1), 33_600);
  const values = new Set(Array.from({ length: 40 }, (_, index) =>
    jitteredRefreshDelay(30_000, 0.12, () => index / 39)
  ));
  assert.ok(values.size > 20, 'refresh schedules must not collapse onto one timestamp');
});
