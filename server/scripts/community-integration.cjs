// CI/local reproduction in a fresh, isolated database. Never mutates the source
// database named by DATABASE_URL; it is used only to create/drop our unique DB.
const { Client } = require('pg');
const { spawn, execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

async function main() {
  const uri = new URL(process.env.DATABASE_URL || '');
  if (!['localhost', '127.0.0.1'].includes(uri.hostname)) throw Error('Community integration requires a disposable local PostgreSQL service');
  const binary = process.env.LIVE_NAKAMA_BINARY || '/tmp/nakama';
  const port = Number(process.env.COMMUNITY_LIVE_PORT || 17550);
  if (!Number.isInteger(port) || port < 1024 || port > 65000) throw Error('Invalid community test port');
  const database = 'community_ci_' + randomUUID().replaceAll('-', '');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'community-runtime-'));
  const admin = new Client({ connectionString: uri.href });
  const isolated = new URL(uri);isolated.pathname = '/' + database;
  const telegramBotToken = '99123000:' + randomUUID().replaceAll('-', '');
  const address = `${decodeURIComponent(isolated.username)}:${decodeURIComponent(isolated.password)}@${isolated.hostname}:${isolated.port || 5432}/${database}`;
  const env = { ...process.env, DATABASE_URL: isolated.href, COMMUNITY_TEST_DATABASE_URL: isolated.href,
    COMMUNITY_LIVE_URL: `http://127.0.0.1:${port}`, COMMUNITY_LIVE_KEY: 'community-local-key',
    COMMUNITY_LIVE_BOT_TOKEN: telegramBotToken, COMMUNITY_KEEP_FIXTURES: '0' };
  let runtime, log = '', created = false;
  await admin.connect();
  try {
    // Local initdb can default to SQL_ASCII; emoji constraints need characters,
    // not UTF-8 byte counts. Keep this disposable fixture deterministic.
    await admin.query("CREATE DATABASE " + database + " WITH TEMPLATE template0 ENCODING 'UTF8' LC_COLLATE 'C' LC_CTYPE 'C'");created = true;
    execFileSync(binary, ['migrate', 'up', '--database.address', address], { stdio: 'pipe' });
    for (const args of [[], [], ['--check']]) execFileSync(process.execPath, [path.join(__dirname, 'migrate.cjs'), ...args], { env, stdio: 'pipe' });
    execFileSync(process.execPath, ['--test', '--test-concurrency=1', path.join(__dirname, '../tests/community/community-sql.test.js'), path.join(__dirname, '../tests/community/community-media-sql.test.js')], { env, stdio: 'inherit' });
    fs.copyFileSync(path.join(__dirname, '../build/index.js'), path.join(directory, 'index.js'));
    runtime = spawn(binary, ['--name', 'community-ci', '--database.address', address,
      '--runtime.path', directory, '--runtime.js_entrypoint', 'index.js', '--socket.address', '127.0.0.1', '--socket.port', String(port),
      '--console.address', '127.0.0.1', '--console.port', String(port + 1), '--socket.server_key', 'community-local-key', '--socket.max_request_size_bytes', '524288',
      '--runtime.http_key', 'community-local-http', '--runtime.env', 'ADMIN_TELEGRAM_IDS=99123001',
      '--runtime.env', 'TELEGRAM_BOT_TOKEN=' + telegramBotToken,
      '--session.encryption_key', 'community-ci-session', '--session.refresh_encryption_key', 'community-ci-refresh', '--logger.level', 'INFO'],
      { cwd: directory, stdio: ['ignore', 'pipe', 'pipe'] });
    runtime.stdout.on('data', data => { log = (log + data).slice(-16000); });runtime.stderr.on('data', data => { log = (log + data).slice(-16000); });
    let ready = false;
    for (let attempt = 0; attempt < 150; attempt++) {
      if (runtime.exitCode !== null) throw Error('Community runtime exited: ' + log);
      try { if ((await fetch(env.COMMUNITY_LIVE_URL + '/healthcheck')).ok) { ready = true;break; } } catch { /* Startup is still in progress. */ }
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    if (!ready) throw Error('Community runtime startup timed out: ' + log);
    execFileSync(process.execPath, ['--test', path.join(__dirname, '../tests/community/community-runtime.test.js')], { env, stdio: 'inherit' });
    process.stdout.write('Community fresh migrations, SQL, RPC and websocket checks passed.\n');
  } finally {
    if (runtime && runtime.exitCode === null) {
      runtime.kill('SIGTERM');
      await Promise.race([new Promise(resolve => runtime.once('exit', resolve)), new Promise(resolve => setTimeout(resolve, 5000))]);
      if (runtime.exitCode === null) runtime.kill('SIGKILL');
    }
    if (created) await admin.query('DROP DATABASE ' + database + ' WITH (FORCE)');
    await admin.end();fs.rmSync(directory, { recursive: true, force: true });
  }
}
main().catch(error => { process.stderr.write(error.message + '\n');process.exitCode = 1; });
