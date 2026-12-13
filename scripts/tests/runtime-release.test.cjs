const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const path = require('node:path');
const run = promisify(execFile);
const root = path.join(__dirname, '../..');

test('runtime identity is deterministic and live verification rejects wrong release and active matches', async t => {
  const [first, second] = await Promise.all([
    run('node', ['server/scripts/runtime-release-id.cjs'], { cwd: root }),
    run('node', ['server/scripts/runtime-release-id.cjs'], { cwd: root }),
  ]);
  assert.match(first.stdout.trim(), /^[0-9a-f]{16}$/);
  assert.equal(first.stdout, second.stdout);
  let status = 'healthy', activeMatches = 0, version = '1.0.0+deadbeefdeadbeef';
  const server = http.createServer((request, response) => {
    assert.equal(new URL(request.url, 'http://localhost').searchParams.get('http_key'), 'test-key');
    const payload = request.url.includes('health_check')
      ? { status, version, checks: { databaseAndSchema: status === 'healthy' } }
      : { status, version, metrics: { activeMatches, registeredPlayers: 3 } };
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ payload: JSON.stringify(payload) }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const env = { ...process.env, NAKAMA_HTTP_KEY: 'test-key',
    NAKAMA_API_PORT: String(server.address().port), RUNTIME_VERIFY_ATTEMPTS: '1' };
  const verify = (...args) => run('node', ['scripts/verify-runtime-release.mjs', ...args], { cwd: root, env });
  await verify('release', 'deadbeefdeadbeef');
  activeMatches = 2;
  await assert.rejects(verify('idle'), /active matches/);
  activeMatches = 0;
  await verify('idle');
  version = '1.0.0+stale';
  await assert.rejects(verify('release', 'deadbeefdeadbeef'), /Serving release/);
  version = '1.0.0+deadbeefdeadbeef'; status = 'degraded';
  await assert.rejects(verify('release', 'deadbeefdeadbeef'), /readiness is degraded/);
});

test('web verification rejects a healthy static player missing login or WebSocket routes', async t => {
  let broken = 'login';
  const server = http.createServer((request, response) => {
    const login = request.method === 'POST' && request.url === '/v2/account/authenticate/custom';
    if (login && broken === 'login') return response.writeHead(405).end();
    if (login || (request.url === '/ws' && broken !== 'socket')) {
      return response.writeHead(401, { 'Content-Type': 'application/json' }).end('{}');
    }
    response.writeHead(200, { 'Content-Type': 'text/html' }).end('ok');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const webPort = String(server.address().port);
  const verify = (proxy = 'true') => run('node', ['scripts/verify-runtime-release.mjs', 'web'], {
    cwd: root, env: { ...process.env, NAKAMA_HTTP_KEY: 'test-key', VITE_USE_PROXY: proxy,
      CLIENT_WEB_PORT: webPort, ADMIN_WEB_PORT: webPort },
  });
  await assert.rejects(verify(), /authenticate.*405/);
  await verify('false');
  broken = 'socket';
  await assert.rejects(verify(), /ws.*200/);
  broken = '';
  await verify();
});
