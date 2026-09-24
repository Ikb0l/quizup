const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

test('tournament deadline worker never waits behind notification dispatch', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'bk-cron-'));
  try {
    const calls = path.join(temp, 'calls');
    fs.writeFileSync(path.join(temp, 'curl'), '#!/bin/sh\nprintf "%s\\n" "$*" >> "$CRON_CALLS"\nexit 0\n', { mode: 0o755 });
    fs.writeFileSync(path.join(temp, 'sleep'), '#!/bin/sh\nexit 17\n', { mode: 0o755 });
    const env = { ...process.env, PATH: `${temp}:${process.env.PATH}`, CRON_CALLS: calls };
    const run = name => {
      fs.writeFileSync(calls, '');
      const script = path.join(__dirname, '../../../docker', name);
      const result = spawnSync('sh', [script], { env, encoding: 'utf8', timeout: 5000 });
      assert.equal(result.status, 17, result.stderr);
      return fs.readFileSync(calls, 'utf8');
    };
    const tournament = run('tournament-cron.sh');
    assert.match(tournament, /_cron_tournament_noshow_check/);
    assert.match(tournament, /_cron_tournament_status_sync/);
    assert.doesNotMatch(tournament, /notification|community/);
    const notification = run('notification-cron.sh');
    assert.match(notification, /_cron_notification_campaign_dispatch/);
    assert.match(notification, /_cron_community_dispatch/);
    assert.doesNotMatch(notification, /_cron_tournament_noshow_check|_cron_tournament_status_sync/);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});
