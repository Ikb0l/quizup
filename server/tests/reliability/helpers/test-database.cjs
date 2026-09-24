const { execFileSync } = require('node:child_process');

// SQL reliability fixtures use unique schemas. An explicit local disposable
// database lets them run without depending on the developer's WSL database.
exports.reliabilityTestConnection = (options = {}) => {
  const target = process.env.RELIABILITY_TEST_DATABASE_URL;
  if (target) {
    const uri = new URL(target);
    if (!['127.0.0.1', 'localhost'].includes(uri.hostname)
      || uri.port !== '55439'
      || !/^\/capacity_[a-z0-9_]*(?:test|verify)[a-z0-9_]*$/.test(uri.pathname)) {
      throw Error('RELIABILITY_TEST_DATABASE_URL must identify the local disposable capacity test database');
    }
    return { connectionString: target, ...options };
  }
  const [container] = JSON.parse(execFileSync('docker', ['inspect', 'beneficial-knowledge-wsl-postgres'], { encoding: 'utf8' }));
  const env = Object.fromEntries(container.Config.Env.map(value => [value.slice(0, value.indexOf('=')), value.slice(value.indexOf('=') + 1)]));
  return { host: '127.0.0.1', port: 5433, database: env.POSTGRES_DB,
    user: env.POSTGRES_USER, password: env.POSTGRES_PASSWORD, ...options };
};
