const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync, spawn } = require('node:child_process');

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

  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});


test('notification jobs start independently and retain their own cadence while Telegram is slow', async t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'bk-notification-cron-'));
  const calls = path.join(temp, 'calls');
  fs.writeFileSync(calls, '');
  fs.writeFileSync(path.join(temp, 'curl'), `#!/bin/sh
job=""
for arg in "$@"; do case "$arg" in http://*) job="$arg";; esac; done
printf 'start %s\\n' "$job" >> "$CRON_CALLS"
case "$job" in *campaign*) /bin/sleep 0.6;; esac
printf 'done %s\\n' "$job" >> "$CRON_CALLS"
`, {mode:0o755});
  fs.writeFileSync(path.join(temp, 'sleep'), '#!/bin/sh\nprintf "interval %s\\n" "$1" >> "$CRON_CALLS"\nexec /bin/sleep "$1"\n', {mode:0o755});
  const child = spawn('sh', [path.join(__dirname, '../../../docker/notification-cron.sh')], {
    env: {...process.env, PATH: temp + ':' + process.env.PATH, CRON_CALLS: calls, NAKAMA_HTTP_KEY: 'fixture-only'}, stdio: 'ignore'
  });
  const exited = new Promise(resolve => child.once('exit', resolve));
  t.after(async () => { child.kill('SIGTERM'); await exited; fs.rmSync(temp, {recursive:true,force:true}); });
  await new Promise(resolve => setTimeout(resolve, 250));
  const during = fs.readFileSync(calls, 'utf8');
  assert.match(during, /start .*_cron_notification_campaign_dispatch/);
  assert.doesNotMatch(during, /done .*_cron_notification_campaign_dispatch/);
  for (const job of ['tournament_reminders','saved_challenges','community_dispatch','community_online_detector','notification_cleanup']) {
    assert.match(during, new RegExp('done .*_cron_' + job));
  }
  await new Promise(resolve => setTimeout(resolve, 600));
  const after = fs.readFileSync(calls, 'utf8');
  for (const interval of [1,2,5,20,300]) assert.match(after, new RegExp('interval ' + interval + '\\n'));
  assert.equal((after.match(/start .*_cron_notification_campaign_dispatch/g) || []).length, 1, 'no overlapping Telegram batches');
  assert.doesNotMatch(after, /_cron_tournament_noshow_check|_cron_tournament_status_sync/);
});
