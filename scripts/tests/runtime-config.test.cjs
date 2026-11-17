const test = require('node:test');
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const path = require('node:path');

const run = promisify(execFile);
const root = path.join(__dirname, '../..');

test('production runtime config retains empty matches for at least 300 seconds', async () => {
  const result = await run(
    'node',
    ['scripts/verify-runtime-config.mjs', 'server/production.yml'],
    { cwd: root }
  );
  assert.match(result.stdout, /max_empty_sec=300/);
});
