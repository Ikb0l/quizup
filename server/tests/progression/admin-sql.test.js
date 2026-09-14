const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Client } = require('pg');
const { INITIAL_PROGRESSION_CATALOGUE } = require('../../build/main/progression/catalogue.js');

// Explicitly opt in against the dedicated local beta database. Every fixture is rolled back.
const databaseUrl = process.env.PROGRESSION_TEST_DATABASE_URL;
test('administrative drafts, reconciliation claims and diagnostics use real PostgreSQL transactions', { skip: !databaseUrl }, async () => {
  const target = new URL(databaseUrl);
  assert.ok(['127.0.0.1', 'localhost'].includes(target.hostname), 'Only the local beta database is allowed');
  assert.equal(target.port, '5443', 'Only the dedicated beta PostgreSQL port is allowed');
  const client = new Client({ connectionString: databaseUrl, connectionTimeoutMillis: 5000, statement_timeout: 10000 });
  await client.connect();
  const actor = randomUUID(); const draft = randomUUID();
  const call = async (name, args) => (await client.query(`SELECT ${name}(${args.map((_, i) => `$${i + 1}`).join(',')}) AS result`, args)).rows[0].result;
  const reject = async (fn, expected) => {
    await client.query('SAVEPOINT expected_failure');
    await assert.rejects(fn, expected);
    await client.query('ROLLBACK TO SAVEPOINT expected_failure');
  };
  try {
    await client.query('BEGIN');
    await client.query("SET LOCAL lock_timeout='3s'");
    const request = { id: draft, name: 'Progression admin regression', expectedRevision: 0, catalogue: INITIAL_PROGRESSION_CATALOGUE, requestId: randomUUID() };
    const first = await call('progression_save_draft', [actor, request]);
    assert.equal(first.revision, 1);
    assert.deepEqual(await call('progression_save_draft', [actor, request]), first, 'Same request returns its original receipt');
    await reject(() => call('progression_save_draft', [actor, { ...request, name: 'Conflicting reuse' }]), /Request ID conflict/);
    await reject(() => call('progression_save_draft', [actor, { ...request, requestId: randomUUID() }]), /Draft revision conflict/);
    const updated = await call('progression_save_draft', [actor, { ...request, expectedRevision: 1, requestId: randomUUID() }]);
    assert.equal(updated.revision, 2);
    assert.equal(Number((await client.query("SELECT count(*) FROM admin_audit_log WHERE admin_id=$1 AND action_type='progression_draft_save'", [actor])).rows[0].count), 2);
    const reconciliation = { requestId: randomUUID(), reason: 'SQL regression', limit: 25 };
    const claim = await call('progression_begin_admin_reconcile', [actor, reconciliation]);
    assert.equal(claim.execute, true);
    assert.match(claim.leaseId, /^[a-f0-9-]{36}$/);
    assert.deepEqual(await call('progression_begin_admin_reconcile', [actor, reconciliation]), { execute: false, result: { success: true, status: 'running', leaseId: claim.leaseId } });
    await reject(() => call('progression_begin_admin_reconcile', [actor, { ...reconciliation, limit: 100 }]), /Request ID conflict/);
    const result = { success: true, status: 'complete', applied: 3 };
    assert.deepEqual(await call('progression_finish_admin_reconcile', [actor, reconciliation.requestId, claim.leaseId, result]), result);
    assert.deepEqual(await call('progression_begin_admin_reconcile', [actor, reconciliation]), { execute: false, result });
    const epoch = (await client.query('SELECT epoch_id FROM progression_control WHERE singleton')).rows[0].epoch_id;
    const diagnostic = await call('progression_admin_diagnostics', [epoch, 10]);
    assert.ok(diagnostic.checkedAccounts <= 10);
    assert.ok(Array.isArray(diagnostic.mismatches));
    assert.equal(typeof diagnostic.unsupportedVersions, 'number');
  } finally {
    await client.query('ROLLBACK');
    await client.end();
  }
});
