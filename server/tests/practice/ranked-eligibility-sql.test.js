const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const databaseUrl = process.env.RANKED_ELIGIBILITY_TEST_DATABASE_URL;
const migration = fs.readFileSync(path.join(__dirname, '../../migrations/168_ranked_eligibility.sql'), 'utf8');

test('authoritative ranked SQL accounts for flags, disables and bans without season opt-out', { skip: !databaseUrl }, async t => {
  const pool = new Pool({ connectionString: databaseUrl, max: 1 });
  const client = await pool.connect();
  const schema = 'ranked_eligibility_' + randomUUID().replaceAll('-', '');
  const ids = Array.from({ length: 3 }, () => randomUUID());
  try {
    await client.query('BEGIN');
    await client.query(`CREATE SCHEMA ${schema}`);
    await client.query(`SET LOCAL search_path=${schema},pg_catalog`);
    await client.query(`CREATE TABLE users(id uuid PRIMARY KEY, username text, metadata jsonb NOT NULL DEFAULT '{}',
      disable_time timestamptz NOT NULL DEFAULT to_timestamp(0), create_time timestamptz NOT NULL DEFAULT now());
      CREATE TABLE user_bans(user_id uuid, is_active boolean, is_permanent boolean, expires_at timestamptz, reason text);
      CREATE FUNCTION competition_account_eligible(player uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
      CREATE FUNCTION season_account_eligible(player uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;`);
    const previous = (await client.query(`SELECT proname,pg_get_functiondef(oid) definition FROM pg_proc
      WHERE pronamespace=$1::regnamespace ORDER BY proname`, [schema])).rows;
    await client.query(migration);
    const existing = (await client.query(`SELECT proname,pg_get_functiondef(oid) definition FROM pg_proc
      WHERE pronamespace=$1::regnamespace AND proname IN('competition_account_eligible','season_account_eligible') ORDER BY proname`, [schema])).rows;
    assert.deepEqual(existing, previous);
    await client.query('INSERT INTO users(id,username) VALUES($1,$2),($3,$4)', [ids[0], 'test_bot_qa_account', ids[1], 'regular_player']);
    const read = async (userIds = ids.slice(0, 2)) => (await client.query(
      'SELECT user_id,eligible FROM ranked_account_eligibility($1::uuid[]) ORDER BY user_id', [userIds])).rows;
    const eligible = async id => (await read([id]))[0].eligible;

    await t.test('all requested accounts get authoritative rows including absent accounts', async () => {
      assert.deepEqual(await read(), ids.slice(0, 2).sort().map(user_id => ({ user_id, eligible: true })));
      assert.deepEqual(await read([ids[2]]), [{ user_id: ids[2], eligible: false }]);
      assert.equal((await read([ids[0], ids[0]])).length, 1);
    });
    await t.test('every explicit bot, test and QA flag excludes JSON booleans and legacy strings', async () => {
      for (const flag of ['isBot', 'is_bot', 'isTestAccount', 'is_test_account', 'isQA']) {
        for (const value of [true, 'true', ' TRUE ', 1, '1', ' 1 ']) {
          await client.query('UPDATE users SET metadata=$2::jsonb WHERE id=$1', [ids[1], JSON.stringify({ [flag]: value })]);
          assert.equal(await eligible(ids[1]), false, flag + ':' + JSON.stringify(value));
          assert.equal(await eligible(ids[0]), true);
        }
      }
      await client.query("UPDATE users SET metadata='{}'");
    });
    await t.test('false, malformed and missing flags never infer bot/test identity', async () => {
      for (const metadata of [{}, { isBot: false, isTestAccount: 'false', isQA: null }, { isBot: { true: true }, is_test_account: ['true'] },
        { isBot: 0, isQA: 'not a boolean' }, { seasonEligible: false }, { seasonEligible: 'false' }, [], 'malformed legacy value']) {
        await client.query('UPDATE users SET metadata=$2::jsonb WHERE id=$1', [ids[0], JSON.stringify(metadata)]);
        assert.equal(await eligible(ids[0]), true, JSON.stringify(metadata));
      }
      // Username and account age are intentionally irrelevant to admission.
      await client.query("UPDATE users SET create_time=now()-interval '1 second',metadata='{}' WHERE id=$1", [ids[0]]);
      assert.equal(await eligible(ids[0]), true);
    });
    await t.test('every nonzero disable time excludes regardless of timestamp direction', async () => {
      for (const seconds of [-1, 1, 1780000000]) {
        await client.query('UPDATE users SET disable_time=to_timestamp($2) WHERE id=$1', [ids[1], seconds]);
        assert.equal(await eligible(ids[1]), false);
      }
      await client.query('UPDATE users SET disable_time=to_timestamp(0) WHERE id=$1', [ids[1]]);
      assert.equal(await eligible(ids[1]), true);
    });
    await t.test('active permanent, future and undated bans exclude but expired and revoked bans permit', async () => {
      const cases = [
        { active: true, permanent: true, expiry: "now()-interval '1 day'", blocked: true },
        { active: true, permanent: false, expiry: "now()+interval '1 day'", blocked: true },
        { active: true, permanent: false, expiry: 'NULL', blocked: true },
        { active: true, permanent: false, expiry: "now()-interval '1 day'", blocked: false },
        { active: true, permanent: false, expiry: 'now()', blocked: false },
        { active: false, permanent: true, expiry: 'NULL', blocked: false },
        { active: false, permanent: false, expiry: "now()+interval '1 day'", blocked: false },
      ];
      for (const item of cases) {
        await client.query('DELETE FROM user_bans');
        await client.query(`INSERT INTO user_bans VALUES($1,$2,$3,${item.expiry},'Private admin notes')`, [ids[1], item.active, item.permanent]);
        const result = await read();
        assert.equal(result.find(row => row.user_id === ids[1]).eligible, !item.blocked);
        assert.equal(result.find(row => row.user_id === ids[0]).eligible, true);
        assert.doesNotMatch(JSON.stringify(result), /Private admin/);
      }
    });
  } finally {
    await client.query('ROLLBACK');
    client.release();
    await pool.end();
  }
});
