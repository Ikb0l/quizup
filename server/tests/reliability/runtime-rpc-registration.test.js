const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { REQUIRED_MIGRATIONS } = require('../../build/main/schema-manifest.generated');
const { FeatureRPCs } = require('../../build/features');

test('the deployed bundle registers all declared feature RPCs and new editorial/management endpoints', () => {
  const runtime = vm.createContext({ console });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../../build/index.js'), 'utf8'), runtime);
  const registered = new Map();
  const initializer = new Proxy({}, { get: (_, method) => method === 'registerRpc' ? (name, callback) => {
    assert.equal(registered.has(name), false, 'RPC must be registered once: ' + name);
    assert.equal(typeof callback, 'function', name);
    registered.set(name, callback);
  } : () => {} });
  const logger = { debug() {}, info() {}, warn() {}, error() {} };
  const nk = {
    sqlExec() {},
    sqlQuery: sql => sql.includes('app_schema_migrations') ? REQUIRED_MIGRATIONS.map(row => ({ ...row, status: 'applied' })) : [],
    storageRead: () => [],
    leaderboardCreate() {},
  };
  runtime.InitModule({ env: {} }, logger, nk, initializer);
  for (const name of [...Object.keys(FeatureRPCs).filter(name => typeof FeatureRPCs[name] === 'function'), 'announcements_read', 'announcements_interact',
    'admin_announcements_read', 'admin_announcements_write', 'announcement_media',
    'admin_preview_competition_removal', 'admin_remove_competition', 'admin_get_competition_removal_receipt']) {
    assert.equal(registered.has(name), true, name + ' must be reachable in the production runtime');
  }
  for (const name of ['announcements_read', 'announcements_interact', 'announcement_media', 'respond_tournament_invitation']) {
    assert.throws(() => registered.get(name)({ env: {} }, logger, nk, '{}'), /Authentication required|authenticated/i, name);
  }
});
