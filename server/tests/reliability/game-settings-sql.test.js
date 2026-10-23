const {withVerifiedAdmin}=require('../helpers/verified-admin.js');
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { Client } = require('pg');
const { rpcGetGameSettings, rpcAdminUpdateGameSettings } = require('../../build/main/game-settings.js');
const { invalidateConfigCache } = require('../../build/main/config.js');

const url = process.env.MIGRATION_TEST_DATABASE_URL;
const logger = { info() {}, warn() {}, error() {}, debug() {} };

test('real PostgreSQL accepts the full admin settings form, including ranked conduct and match feedback', { skip: !url }, async t => {
  const target = new URL(url);
  assert.equal(target.hostname, '127.0.0.1');
  assert.match(target.pathname, /^\/(runtime_ci|capacity_.*verify)$/);
  const db = new Client({ connectionString: url });
  await db.connect();
  t.after(async () => { await db.query('ROLLBACK'); await db.end(); invalidateConfigCache(); });
  await db.query('BEGIN');
  const actor = randomUUID();
  await db.query('INSERT INTO users(id,username) VALUES($1,$2)', [actor, actor]);
  const ctx = { userId: actor, env: { ADMIN_TELEGRAM_IDS: '42' } };
  const revision = async () => Number((await db.query('SELECT revision FROM game_settings_revision WHERE singleton=true')).rows[0].revision);
  const config = async () => new Map((await db.query('SELECT config_key,config_value FROM game_config')).rows.map(r => [r.config_key, r.config_value]));
  const initialRevision = await revision();

  // Run the real RPC validation and audit adapter to generate the SQL contract.
  // Only synchronous Nakama reads/auth are fixtures; mutations run on PostgreSQL.
  function runtime(values, currentRevision, mutations = []) {
    return withVerifiedAdmin({
      uuidv4: randomUUID,
      storageRead: reads => reads.map(r => ({ ...r, value: { telegramId: 42 } })),
      sqlQuery(sql, params = []) {
        if (sql.includes('execute_admin_mutation')) {
          mutations.push({ sql, params });
          return [{ result: JSON.stringify({ rows: [{ revision: currentRevision + 1 }], rowsAffected: 1 }) }];
        }
        if (sql.includes('SELECT revision FROM game_settings_revision')) return [{ revision: currentRevision }];
        if (sql.includes('SELECT config_value FROM game_config WHERE config_key = $1')) {
          return values.has(params[0]) ? [{ config_value: values.get(params[0]) }] : [];
        }
        if (sql.includes('FROM user_bans')) return [];
        throw new Error('Unexpected SQL in settings fixture: ' + sql);
      },
      sqlExec() { throw new Error('Settings writes must use the atomic audit adapter'); },
    }, actor, 42);
  }
  const initialConfig = await config();
  invalidateConfigCache();
  const defaults = JSON.parse(rpcGetGameSettings(ctx, logger, runtime(initialConfig, initialRevision), '{}'));
  const policy = { ...defaults.rankedConductPolicy, reconnectSeconds: 75, totalDisconnectSeconds: 105 };
  const feedback = { ...defaults.matchFeedback, global: { ...defaults.matchFeedback.global, headlineHoldMs: 2400 }, overrides: { friend: { intensity: 'strong', soundGain: 100 } } };
  const request = { ...defaults, matchFeedback: feedback, expectedConfigRevision: initialRevision, rankedConductPolicy: policy,
    timePerQuestion: 19, operationId: randomUUID() };
  const calls = [];
  rpcAdminUpdateGameSettings(ctx, logger, runtime(initialConfig, initialRevision, calls), JSON.stringify(request));
  assert.equal(calls.length, 1, 'The full form must use one atomic mutation');
  const mutation = calls[0];
  const changes = JSON.parse(JSON.parse(mutation.params[6])[1]);
  assert.deepEqual(changes.ranked_conduct_policy, policy);
  assert.deepEqual(changes.match_feedback, feedback);
  const save = (call = mutation) => db.query(call.sql, call.params);
  async function reject(fn, pattern) {
    await db.query('SAVEPOINT expected_failure');
    await assert.rejects(fn, pattern);
    await db.query('ROLLBACK TO SAVEPOINT expected_failure');
    await db.query('RELEASE SAVEPOINT expected_failure');
  }

  await t.test('reproduces the old database rejection without keeping any writes', async () => {
    await db.query('SAVEPOINT original_function');
    await db.query(readFileSync(require.resolve('../../migrations/093_game_settings_revision.sql'), 'utf8'));
    await reject(() => save(), /Unsupported game setting: (ranked_conduct_policy|match_feedback)/);
    assert.equal(await revision(), initialRevision);
    assert.deepEqual(await config(), initialConfig);
    await db.query('ROLLBACK TO SAVEPOINT original_function');
    await db.query('RELEASE SAVEPOINT original_function');
  });

  let receipt;
  await t.test('saves all fields in one revision, reads conduct back, and audits every changed setting', async () => {
    receipt = (await save()).rows;
    assert.equal(await revision(), initialRevision + 1);
    const persisted = await config();
    for (const [key, value] of Object.entries(changes)) assert.deepEqual(persisted.get(key), value, key);
    invalidateConfigCache();
    const readback = JSON.parse(rpcGetGameSettings(ctx, logger, runtime(persisted, initialRevision + 1), '{}'));
    assert.deepEqual(readback.rankedConductPolicy, policy);
    assert.deepEqual(readback.matchFeedback, feedback);
    assert.equal(readback.timePerQuestion, 19);
    const audit = (await db.query("SELECT target_id,new_value FROM admin_audit_log WHERE metadata->>'operationId'=$1", [request.operationId])).rows;
    assert.equal(audit.length, Object.keys(changes).length);
    assert.deepEqual(audit.find(r => r.new_value.config_key === 'ranked_conduct_policy').new_value.config_value, policy);
  });

  await t.test('retry returns the original receipt without another revision or audit', async () => {
    assert.deepEqual((await save()).rows, receipt);
    assert.equal(await revision(), initialRevision + 1);
    const count = (await db.query("SELECT count(*)::int AS n FROM admin_audit_log WHERE metadata->>'operationId'=$1", [request.operationId])).rows[0].n;
    assert.equal(count, Object.keys(changes).length);
  });

  await t.test('a different operation using the old revision cannot overwrite settings', async () => {
    const stale = { sql: mutation.sql, params: [...mutation.params] };
    stale.params[2] = randomUUID();
    const before = await config();
    await reject(() => save(stale), /GAME_SETTINGS_CONFLICT/);
    assert.deepEqual(await config(), before);
    assert.equal(await revision(), initialRevision + 1);
  });

  await t.test('unknown keys still reject the entire save without partial writes', async () => {
    const before = await config();
    await reject(() => db.query('SELECT apply_game_settings_revision($1,$2::jsonb)', [initialRevision + 1,
      JSON.stringify({ time_per_question_ms: 23000, ranked_conduct_policy: { ...policy, reconnectSeconds: 80 },
        zz_unsupported_game_setting: true })]), /Unsupported game setting/);
    assert.deepEqual(await config(), before);
    assert.equal(await revision(), initialRevision + 1);
  });

  await t.test('invalid conduct timing is rejected before any mutation is generated', () => {
    const rejected = [];
    assert.throws(() => rpcAdminUpdateGameSettings(ctx, logger, runtime(initialConfig, initialRevision, rejected),
      JSON.stringify({ ...request, rankedConductPolicy: { ...policy, totalDisconnectSeconds: 30 } })), /Invalid ranked conduct threshold order/);
    assert.equal(rejected.length, 0);
  });
});
