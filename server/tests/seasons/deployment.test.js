const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '../../..');

// Execute the actual Linux deployment script with isolated filesystem/command
// doubles. No Docker daemon, application database or deployment credentials are used.
function deploy(t, unhealthy) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'season-deploy-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const sub of ['scripts', 'bin', 'server/build']) fs.mkdirSync(path.join(dir, sub), { recursive: true });
  fs.copyFileSync(path.join(root, 'scripts/deploy-production.sh'), path.join(dir, 'scripts/deploy-production.sh'));
  fs.writeFileSync(path.join(dir, 'server/build/index.js'), '// isolated fixture');
  fs.copyFileSync(path.join(root, 'server/production.yml'), path.join(dir, 'server/production.yml'));
  fs.writeFileSync(path.join(dir, '.env.production.ready'), 'NAKAMA_HTTP_KEY=fixture-key\nNAKAMA_API_PORT=17350\nCLIENT_WEB_PORT=18080\nADMIN_WEB_PORT=18081\nCLOUDFLARE_TUNNEL_ENABLED=false\n');
  const commands = {
    node: '#!/bin/sh\nprintf "node %s\\n" "$*" >> "$DEPLOY_TEST_LOG"\ncase "$1" in *runtime-release-id.cjs) echo 0123456789abcdef;; esac\n',
    npm: '#!/bin/sh\nexit 0\n',
    docker: '#!/bin/sh\nprintf "docker %s\\n" "$*" >> "$DEPLOY_TEST_LOG"\ncase "$*" in *"--wait --wait-timeout 60 season-cron") exit "$DEPLOY_TEST_WORKER_EXIT";; esac\nexit 0\n',
  };
  for (const [name, body] of Object.entries(commands)) fs.writeFileSync(path.join(dir, 'bin', name), body, { mode: 0o755 });
  const result = spawnSync('bash', ['scripts/deploy-production.sh'], { cwd: dir, encoding: 'utf8', env: { ...process.env, PATH: path.join(dir, 'bin') + ':' + process.env.PATH, DEPLOY_TEST_LOG: path.join(dir, 'commands.log'), DEPLOY_TEST_WORKER_EXIT: unhealthy ? '1' : '0' }, timeout: 10000 });
  assert.equal(result.error, undefined);
  return { ...result, commands: fs.readFileSync(path.join(dir, 'commands.log'), 'utf8') };
}

test('production deployment starts the season worker and waits for its heartbeat health before success', t => {
  const result = deploy(t, false);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.commands, /docker compose .* up -d --no-deps --wait --wait-timeout 60 season-cron/);
  assert.ok(result.commands.indexOf('season-cron') < result.commands.lastIndexOf('verify-runtime-release.mjs web'));
  assert.match(result.stdout, /Production deployment finished successfully/);
});

test('an unhealthy season worker fails the deployment instead of reporting success', t => {
  const result = deploy(t, true);
  assert.notEqual(result.status, 0);
  assert.doesNotMatch(result.stdout, /Production deployment finished successfully/);
  assert.doesNotMatch(result.commands, /verify-runtime-release.mjs web/);
});

test('the PowerShell deployment has the same required season-worker health gate', () => {
  const script = fs.readFileSync(path.join(root, 'scripts/deploy-production.ps1'), 'utf8');
  assert.match(script, /docker compose @composeArgs up -d --no-deps --wait --wait-timeout 60 season-cron\r?\nif \(\$LASTEXITCODE -ne 0\) \{ throw 'Season worker health check failed\.' \}/);
});
