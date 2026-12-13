#!/usr/bin/env node
import { readFileSync } from 'node:fs';
const packageVersion = JSON.parse(readFileSync(new URL('../server/package.json', import.meta.url), 'utf8')).version;
const mode = process.argv[2];
const expected = process.argv[3];
const key = process.env.NAKAMA_HTTP_KEY;
const port = Number(process.env.NAKAMA_API_PORT || 7350);
if (!key || !Number.isInteger(port) || port < 1 || port > 65535 || !['idle', 'release', 'web'].includes(mode)) {
  throw new Error('Runtime verification requires a mode, NAKAMA_HTTP_KEY and a valid NAKAMA_API_PORT');
}
if (mode === 'release' && (!expected || !/^[0-9a-f]{16}$/.test(expected))) throw new Error('Expected release ID required');

async function rpc(name) {
  const endpoint = new URL(`http://127.0.0.1:${port}/v2/rpc/${name}`);
  endpoint.searchParams.set('http_key', key);
  endpoint.searchParams.set('unwrap', '');
  const response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: '{}', signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw new Error(`${name} returned HTTP ${response.status}`);
  const body = await response.json();
  const value = Object.hasOwn(body, 'payload') ? body.payload : body;
  return typeof value === 'string' ? JSON.parse(value) : value;
}

if (mode === 'idle') {
  const status = await rpc('server_status');
  if (!Number.isInteger(status.metrics?.activeMatches)) throw new Error('Cannot establish active match count; deployment withheld');
  if (status.metrics.activeMatches !== 0) throw new Error(`${status.metrics.activeMatches} active matches; deployment withheld`);
  console.log('No active matches; controlled runtime replacement may proceed.');
} else if (mode === 'web') {
  for (const [name, configured] of [['client', process.env.CLIENT_WEB_PORT || '80'], ['admin', process.env.ADMIN_WEB_PORT || '3002']]) {
    const webPort = Number(configured);
    if (!Number.isInteger(webPort) || webPort < 1 || webPort > 65535) throw new Error(`Invalid ${name} port`);
    let healthy = false;
    for (let attempt = 0; attempt < 30; attempt++) {
      try {
        const response = await fetch(`http://127.0.0.1:${webPort}/health`, { signal: AbortSignal.timeout(3000) });
        if (response.ok) { healthy = true; break; }
      } catch { /* Startup may still be in progress. */ }
      await new Promise(resolve => setTimeout(resolve, 2000));
    }
    if (!healthy) throw new Error(`${name} health check failed`);
    if (name === 'client' && process.env.VITE_USE_PROXY !== 'false') {
      // An HTML health check also passes on an SPA-only image. Nakama must
      // receive both routes and reject these anonymous requests itself.
      for (const path of ['/v2/account/authenticate/custom', '/ws']) {
        const login = path.startsWith('/v2/');
        const response = await fetch(`http://127.0.0.1:${webPort}${path}`, {
          ...(login ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' } : {}),
          redirect: 'manual', signal: AbortSignal.timeout(5000),
        });
        if (response.status !== 401 || (login && !response.headers.get('content-type')?.includes('application/json'))) {
          throw new Error(`Player proxy failed for ${path} (HTTP ${response.status})`);
        }
      }
    }
  }
  console.log('Client and admin web health checks passed.');
} else {
  let lastError;
  const attempts = Math.max(1, Math.min(45, Number(process.env.RUNTIME_VERIFY_ATTEMPTS) || 45));
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      const health = await rpc('health_check');
      if (health.status !== 'healthy' || health.checks?.databaseAndSchema !== true) throw new Error('Runtime/schema readiness is degraded');
      if (health.version !== `${packageVersion}+${expected}`) throw new Error(`Serving release ${health.version || 'unknown'}, expected ${expected}`);
      const status = await rpc('server_status');
      if (status.status !== 'healthy' || status.version !== health.version || !Number.isInteger(status.metrics?.registeredPlayers)) {
        throw new Error('Server smoke test did not return healthy player metrics');
      }
      console.log(`Verified serving runtime ${health.version} and schema readiness.`);
      process.exit(0);
    } catch (error) { lastError = error; }
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
  throw new Error(`Release verification failed: ${lastError?.message || 'no healthy response'}`);
}
