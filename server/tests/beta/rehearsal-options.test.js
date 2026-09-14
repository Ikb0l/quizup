const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseOptions, reportStatus, summarizeSamples, validateAccountOwnership } = require('../../scripts/beta-rehearsal-options.cjs');

test('default invocation does not authorize mutations and selects only dedicated loopback ports', () => {
  const options = parseOptions([]);
  assert.equal(options.run, false);
  assert.equal(options.cleanup, null);
  assert.equal(options.size, 8);
  assert.equal(options.apiPort, 7360);
  assert.equal(options.dbPort, 5443);
  assert.equal(options.envFile, 'logs/beta-local.env');
});
test('two-event rehearsal accepts 128 total synthetic clients and enabled recovery', () => {
  const options = parseOptions(['--run', '--size', '64', '--events', '2', '--matchmaking', '--reconnect'], true);
  assert.equal(options.size * options.events, 128);
  assert.ok(options.matchmaking && options.reconnect);
});
for (const args of [
  ['--size', '128', '--events', '2'], ['--events', '3'], ['--size', 'NaN'], ['--size', '7'],
  ['--timeout-ms', 'Infinity'], ['--timeout-ms', '89999'], ['--timeout-ms', '900001'],
  ['--api-port', '7350'], ['--db-port', '5433'], ['--host', 'example.com'],
  ['--run', '--cleanup', 'logs/owned.json'], ['--size'], ['--size', '8', '--size', '16'],
]) {
  test(`unsafe or ambiguous arguments fail before connecting: ${args.join(' ')}`, () => {
    assert.throws(() => parseOptions(args, true));
  });
}
test('individual cleanup preserves an explicit manifest and cannot start a tournament', () => {
  const options = parseOptions(['--cleanup', 'logs/owned.json']);
  assert.equal(options.cleanup, 'logs/owned.json');
  assert.equal(options.run, false);
  assert.throws(() => parseOptions(['--cleanup', 'logs/owned.json'], true));
});
test('cleanup failure prevents a passing report even when games completed', () => {
  assert.equal(reportStatus(null, false), 'failed');
  assert.equal(reportStatus('Question timed out', true), 'failed');
  assert.equal(reportStatus(null, true), 'passed');
});
test('latency summaries include failed operations and use nearest-rank percentiles', () => {
  const samples = Array.from({ length: 20 }, (_, index) => ({ ms: index + 1, ok: index !== 19 }));
  assert.deepEqual(summarizeSamples(samples.reverse()), { count: 20, failures: 1, p50Ms: 10, p95Ms: 19, maxMs: 20 });
  assert.deepEqual(summarizeSamples([]), { count: 0, failures: 0, p50Ms: null, p95Ms: null, maxMs: null });
});

test('cleanup retry accepts accounts already removed after a committed cleanup', () => {
  assert.doesNotThrow(() => validateAccountOwnership([{ id: 'owned-id', username: 'owned-name' }], []));
});
test('cleanup rejects a renamed known account or a replaced owned username', () => {
  const known = [{ id: 'owned-id', username: 'owned-name' }];
  assert.throws(() => validateAccountOwnership(known, [{ id: 'owned-id', username: 'new-name' }]));
  assert.throws(() => validateAccountOwnership(known, [{ id: 'other-id', username: 'owned-name' }]));
});
test('cleanup can recover an account whose creation response timed out', () => {
  assert.doesNotThrow(() => validateAccountOwnership([], [{ id: 'late-id', username: 'planned-name' }]));
});
