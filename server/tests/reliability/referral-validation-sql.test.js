const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { Client } = require('pg');
const { validateReferralCodeInternal } = require('../../build/main/web-auth.js');
const logger = { error() {} };

test('referral availability uses the database expiry and usage boundary', { skip: process.env.RELIABILITY_SQL_TESTS !== '1' }, async t => {
  const [container] = JSON.parse(execFileSync('docker', ['inspect', 'beneficial-knowledge-wsl-postgres'], { encoding: 'utf8' }));
  const env = Object.fromEntries(container.Config.Env.map(value => [value.slice(0, value.indexOf('=')), value.slice(value.indexOf('=') + 1)]));
  const db = new Client({ host: '127.0.0.1', port: 5433, database: env.POSTGRES_DB, user: env.POSTGRES_USER, password: env.POSTGRES_PASSWORD });
  const schema = 'referral_qa_' + randomUUID().replaceAll('-', '');
  await db.connect();
  try {
    await db.query('CREATE SCHEMA ' + schema);
    await db.query('SET search_path TO ' + schema);
    await db.query('CREATE TABLE referral_codes(id uuid DEFAULT gen_random_uuid(), code text, max_uses int, current_uses int, is_active boolean, expires_at timestamptz)');
    async function validate(code) {
      let query;
      validateReferralCodeInternal({ sqlQuery: (sql, params) => { query = { sql, params }; return []; } }, logger, code);
      if (!query) return validateReferralCodeInternal({ sqlQuery() { assert.fail('invalid format queried DB'); } }, logger, code);
      const { rows } = await db.query(query.sql, query.params);
      // The runtime may expose timestamps as host objects; correctness must not depend on JS Date parsing.
      const runtimeRows = rows.map(row => ({ ...row, ...(row.expires_at ? { expires_at: { databaseTimestamp: true } } : {}) }));
      return validateReferralCodeInternal({ sqlQuery: () => runtimeRows }, logger, code);
    }
    await db.query("INSERT INTO referral_codes(code,max_uses,current_uses,is_active,expires_at) VALUES ('FUTURE',2,0,true,now()+interval '1 day'),('EXPIRED',2,0,true,now()-interval '1 second'),('UNLIMITEDDATE',2,0,true,NULL),('USEDUP',2,2,true,NULL),('INACTIVE',2,0,false,NULL)");
    await t.test('future and undated codes remain usable, with normalized input', async () => {
      assert.equal((await validate(' future ')).valid, true);
      assert.equal((await validate('UNLIMITEDDATE')).valid, true);
    });
    await t.test('past expiry rejects independently of the runtime timestamp representation', async () => {
      const result = await validate('EXPIRED');
      assert.equal(result.valid, false);
      assert.equal(result.error, 'Referral code has expired');
    });
    await t.test('exhausted and inactive codes remain unavailable', async () => {
      assert.equal((await validate('USEDUP')).valid, false);
      assert.equal((await validate('INACTIVE')).valid, false);
    });
    await t.test('unknown and malformed codes cannot pass', async () => {
      assert.equal((await validate('MISSING')).valid, false);
      assert.equal((await validate('x')).valid, false);
    });
  } finally {
    await db.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
    await db.end();
  }
});
