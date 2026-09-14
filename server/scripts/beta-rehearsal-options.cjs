const assert = require('node:assert/strict');

const STACK_ID = 'beneficial-knowledge-beta-2026-09-13';
function parseOptions(argv, multi = false) {
  const options = {
    size: 8, events: 1, timeoutMs: 12 * 60000, apiPort: 7360, dbPort: 5443,
    envFile: 'logs/beta-local.env', run: false, cleanup: null,
    matchmaking: false, reconnect: false,
  };
  const values = { '--size': 'size', '--timeout-ms': 'timeoutMs', '--api-port': 'apiPort',
    '--db-port': 'dbPort', '--env-file': 'envFile', '--cleanup': 'cleanup' };
  if (multi) values['--events'] = 'events';
  const flags = { '--run': 'run', '--matchmaking': 'matchmaking', '--reconnect': 'reconnect' };
  const seen = new Set();
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i];
    assert.ok(!seen.has(key), `Repeated argument: ${key}`);
    seen.add(key);
    if (flags[key]) options[flags[key]] = true;
    else {
      assert.ok(values[key], `Unknown argument: ${key}`);
      const value = argv[++i];
      assert.ok(value && !value.startsWith('--'), `Missing value: ${key}`);
      options[values[key]] = ['size', 'events', 'timeoutMs', 'apiPort', 'dbPort'].includes(values[key])
        ? Number(value) : value;
    }
  }
  assert.ok([8, 16, 32, 64, 128].includes(options.size), 'Size must be 8, 16, 32, 64 or 128');
  assert.ok([1, 2].includes(options.events), 'At most two concurrent tournaments');
  assert.ok(options.size * options.events <= 128, 'At most 128 total automated clients');
  assert.ok(Number.isInteger(options.timeoutMs) && options.timeoutMs >= 90000 && options.timeoutMs <= 15 * 60000,
    'Timeout must be 90000..900000 ms');
  // Reserved beta ports prevent accidental use of the developer stack.
  assert.equal(options.apiPort, 7360, 'API must use the isolated beta port 7360');
  assert.equal(options.dbPort, 5443, 'DB must use the isolated beta port 5443');
  assert.ok(!(options.run && options.cleanup), 'Run and cleanup are mutually exclusive');
  assert.ok(!(multi && options.cleanup), 'Cleanup uses the individual event manifest');
  return options;
}
function reportStatus(failure, cleanupComplete) {
  return failure || !cleanupComplete ? 'failed' : 'passed';
}
function summarizeSamples(entries) {
  if (!entries.length) return { count: 0, failures: 0, p50Ms: null, p95Ms: null, maxMs: null };
  const samples = entries.map((entry) => entry.ms).sort((a, b) => a - b);
  const percentile = (p) => Math.round(samples[Math.ceil(samples.length * p) - 1] * 10) / 10;
  return { count: samples.length, failures: entries.filter((entry) => !entry.ok).length,
    p50Ms: percentile(0.5), p95Ms: percentile(0.95), maxMs: percentile(1) };
}
function validateAccountOwnership(knownAccounts, observedAccounts) {
  for (const observed of observedAccounts) {
    const byId = knownAccounts.find((account) => account.id === observed.id);
    const byName = knownAccounts.find((account) => account.username === observed.username);
    assert.ok((!byId || byId.username === observed.username) && (!byName || byName.id === observed.id),
      'Cleanup ownership mismatch; refusing deletion');
  }
}
module.exports = { STACK_ID, parseOptions, reportStatus, summarizeSamples, validateAccountOwnership };
