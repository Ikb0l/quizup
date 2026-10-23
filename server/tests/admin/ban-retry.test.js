const { withVerifiedAdmin } = require('../helpers/verified-admin');
const test = require('node:test');
const assert = require('node:assert/strict');
const { rpcAdminBanUser } = require('../../build/main/admin.js');

const logger = { info() {}, warn() {}, error() {}, debug() {} };
const ctx = { userId: 'admin', env: {} };
const operationId = '12345678-1234-4123-8123-123456789abc';

test('a temporary-ban retry replays its original expiry and SQL receipt', () => {
  const receipts = new Map();
  let inserts = 0;
  const nk = {
    storageRead: requests => requests.map(request => ({ value: { telegramId: request.userId === 'admin' ? 1 : 2 } })),
    sqlQuery(sql, params = []) {
      if (sql.includes('SELECT id FROM user_bans')) return [];
      if (sql.includes('SELECT admin_level FROM admin_users')) return [{ admin_level: 'super_admin' }];
      if (sql.includes('SELECT execute_admin_mutation')) {
        const key = `${params[2]}:${params[3]}`;
        const fingerprint = JSON.stringify(params.slice(4, 9));
        const prior = receipts.get(key);
        if (prior) {
          assert.equal(prior.fingerprint, fingerprint, 'retry must reuse the exact SQL intent');
          return [{ result: JSON.stringify(prior.response) }];
        }
        inserts++;
        const values = JSON.parse(params[6]);
        assert.equal(values[6], 3600);
        assert.match(params[5], /NOW\(\) \+ \(\$7::bigint/);
        const response = { rows: [{ id: values[0], expires_at: '2026-09-23T11:00:00.000Z' }], rowsAffected: 1 };
        receipts.set(key, { fingerprint, response });
        return [{ result: JSON.stringify(response) }];
      }
      throw new Error('Unexpected SQL: ' + sql);
    },
    sqlExec(sql) { if (sql.includes('admin_audit_log')) return { rowsAffected: 1 }; throw new Error('Unexpected SQL: ' + sql); },
    uuidv4: () => operationId,
  };
  withVerifiedAdmin(nk, ctx.userId, 1);
  const request = JSON.stringify({ operationId, userId: 'target', reason: 'Repeated abuse', permanent: false, duration: 3600 });
  const first = JSON.parse(rpcAdminBanUser(ctx, logger, nk, request));
  const second = JSON.parse(rpcAdminBanUser(ctx, logger, nk, request));
  assert.deepEqual(second, first);
  assert.equal(inserts, 1);
  assert.equal(first.expiresAt, '2026-09-23T11:00:00.000Z');
});
