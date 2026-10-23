const { withVerifiedAdmin } = require('../helpers/verified-admin');
const test = require('node:test');
const assert = require('node:assert/strict');
const { requireAdminForFeatures, requireSuperAdminForFeatures } = require('../../build/features/helpers');
const logger = { warn() {}, error() {}, info() {}, debug() {} };

function session({ bootstrap = false, banned = false, level = 'admin', unavailable = false } = {}) {
  return [{ userId: 'admin-user', env: { ADMIN_TELEGRAM_IDS: bootstrap ? '123' : '' } }, withVerifiedAdmin({
    storageRead: () => [],
    sqlQuery(sql, params) {
      if (sql.includes('FROM admin_users')) return level ? [{ admin_level: level }] : [];
      if (sql.includes('FROM user_bans')) {
        assert.deepEqual(params, ['admin-user', 123]);
        if (unavailable) throw Error('database unavailable');
        return banned ? [{ id: 'ban' }] : [];
      }
      throw Error('Unexpected query: ' + sql);
    },
  }, 'admin-user', 123)];
}
test('feature RPCs reject banned admins including bootstrap and database superadmins', () => {
  for (const bootstrap of [true, false]) for (const guard of [requireAdminForFeatures, requireSuperAdminForFeatures]) {
    const [ctx, nk] = session({ bootstrap, level: 'super_admin', banned: true });
    assert.throws(() => guard(ctx, nk, logger), /revoked/);
  }
});
test('feature authorization checks active role, verified identity and superadmin privileges', () => {
  const [ctx, nk] = session();
  assert.doesNotThrow(() => requireAdminForFeatures(ctx, nk, logger));
  assert.throws(() => requireSuperAdminForFeatures(ctx, nk, logger), /Super admin/);
  for (const bootstrap of [false, true]) {
    const [ctx, nk] = session({ bootstrap, level: 'super_admin' });
    assert.doesNotThrow(() => requireSuperAdminForFeatures(ctx, nk, logger));
  }
  const [inactive, inactiveNk] = session({ level: null });
  assert.throws(() => requireAdminForFeatures(inactive, inactiveNk, logger), /Admin access required/);
});
test('feature authorization fails closed when revocation cannot be checked', () => {
  const [ctx, nk] = session({ bootstrap: true, unavailable: true });
  assert.throws(() => requireAdminForFeatures(ctx, nk, logger), /could not be verified/);
});
