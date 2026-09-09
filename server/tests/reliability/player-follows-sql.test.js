const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { readFileSync, existsSync } = require('node:fs');
const { Pool } = require('pg');
const follows = existsSync(__dirname + '/../../build/main/player-follows.js') ? require('../../build/main/player-follows.js') : {};
const logger = { info() {}, warn() {}, error() {}, debug() {} };

test('persistent player follows against PostgreSQL', { skip: process.env.RELIABILITY_SQL_TESTS !== '1' }, async t => {
  assert.equal(typeof follows.rpcSetPlayerFollow, 'function', 'persistent player follow RPC must exist');
  const [container] = JSON.parse(execFileSync('docker', ['inspect', 'beneficial-knowledge-wsl-postgres'], { encoding: 'utf8' }));
  const env = Object.fromEntries(container.Config.Env.map(v => [v.slice(0, v.indexOf('=')), v.slice(v.indexOf('=') + 1)]));
  const schema = 'player_follows_qa_' + randomUUID().replaceAll('-', '');
  const pool = new Pool({ host: '127.0.0.1', port: 5433, database: env.POSTGRES_DB, user: env.POSTGRES_USER,
    password: env.POSTGRES_PASSWORD, max: 5, options: '-c search_path=' + schema + ',public -c timezone=Pacific/Honolulu' });
  const me = randomUUID(), rival = randomUUID(), outsider = randomUUID();
  async function rpc(fn, userId, payload = {}) {
    const results = [];
    for (;;) {
      let index = 0, pending;
      const execute = (sql, params = []) => {
        const current = index++;
        if (results[current]) {
          assert.equal(sql, results[current].sql); assert.deepEqual(params, results[current].params);
          return results[current].rows;
        }
        pending = { sql, params }; throw pending;
      };
      try {
        return JSON.parse(fn({ userId }, logger, { sqlQuery: execute, sqlExec: execute,
          usersGetId: ids => ids.map(id => ({ id, userId: id, username: id, displayName: 'Player ' + id.slice(0, 4) })),
          storageRead: () => [],
        }, JSON.stringify(payload)));
      } catch (error) {
        if (error !== pending || !pending) throw error;
        const { rows } = await pool.query(pending.sql, pending.params);
        results.push({ ...pending, rows });
      }
    }
  }
  try {
    await pool.query('CREATE SCHEMA ' + schema);
    await pool.query('CREATE TABLE users(id uuid PRIMARY KEY, username text, disable_time timestamptz)');
    await pool.query("INSERT INTO users(id,username) VALUES($1,'me'),($2,'rival'),($3,'outsider')", [me, rival, outsider]);
    await pool.query('CREATE TABLE blocked_users(user_id uuid, blocked_user_id uuid, PRIMARY KEY(user_id,blocked_user_id))');
    await pool.query(readFileSync(require.resolve('../../migrations/054_player_follows.sql'), 'utf8'));
    await t.test('following persists one direction, retries keep one edge and unfollow updates both counts', async () => {
      const set = () => rpc(follows.rpcSetPlayerFollow, me, { targetUserId: rival, following: true });
      const saved = await set();
      assert.equal(saved.following, true);
      const retries = await Promise.all(Array.from({ length: 4 }, set));
      assert.ok(retries.every(result => result.following));
      assert.equal((await pool.query('SELECT COUNT(*)::int AS total FROM player_follows')).rows[0].total, 1);
      const own = await rpc(follows.rpcGetPlayerFollows, me, { userId: me });
      const other = await rpc(follows.rpcGetPlayerFollows, me, { userId: rival });
      assert.deepEqual([own.followerCount, own.followingCount], [0, 1]);
      assert.deepEqual([other.followerCount, other.followingCount, other.following, other.followsYou], [1, 0, true, false]);
      const received = await rpc(follows.rpcGetPlayerFollows, rival, { userId: me });
      assert.equal(received.following, false); assert.equal(received.followsYou, true);
      await rpc(follows.rpcSetPlayerFollow, me, { targetUserId: rival, following: false });
      await rpc(follows.rpcSetPlayerFollow, me, { targetUserId: rival, following: false });
      assert.equal((await rpc(follows.rpcGetPlayerFollows, me, { userId: me })).followingCount, 0);
      assert.equal((await rpc(follows.rpcGetPlayerFollows, me, { userId: rival })).followerCount, 0);
    });
    await t.test('blocking removes both follow directions atomically and prevents following until unblocked', async () => {
      await rpc(follows.rpcSetPlayerFollow, me, { targetUserId: rival, following: true });
      await rpc(follows.rpcSetPlayerFollow, rival, { targetUserId: me, following: true });
      await pool.query('BEGIN; ALTER TABLE blocked_users ADD CONSTRAINT qa_block_failure CHECK(false) NOT VALID; COMMIT');
      await assert.rejects(pool.query('INSERT INTO blocked_users VALUES($1,$2)', [me, rival]), /qa_block_failure/);
      assert.equal((await pool.query('SELECT COUNT(*)::int AS total FROM player_follows')).rows[0].total, 2);
      await pool.query('ALTER TABLE blocked_users DROP CONSTRAINT qa_block_failure');
      await pool.query('INSERT INTO blocked_users VALUES($1,$2)', [me, rival]);
      assert.equal((await pool.query('SELECT COUNT(*)::int AS total FROM player_follows')).rows[0].total, 0);
      for (const [owner, target] of [[me, rival], [rival, me]]) {
        await assert.rejects(rpc(follows.rpcSetPlayerFollow, owner, { targetUserId: target, following: true }), /Player unavailable/);
        await assert.rejects(rpc(follows.rpcGetPlayerFollows, owner, { userId: target }), /Player unavailable/);
        assert.equal((await rpc(follows.rpcSetPlayerFollow, owner, { targetUserId: target, following: false })).following, false);
      }
      await pool.query('DELETE FROM blocked_users WHERE user_id=$1 AND blocked_user_id=$2', [me, rival]);
      assert.equal((await rpc(follows.rpcGetPlayerFollows, me, { userId: rival })).following, false);
    });
    await t.test('a concurrent block wins in either lock order without leaving an invisible follow behind', async () => {
      const first = await pool.connect(), second = await pool.connect();
      let waiting;
      async function locked(pid) {
        for (let attempts = 0; attempts < 100; attempts++) {
          if ((await pool.query('SELECT EXISTS(SELECT 1 FROM pg_locks WHERE pid=$1 AND NOT granted) AS waiting', [pid])).rows[0].waiting) return;
          await new Promise(resolve => setTimeout(resolve, 5));
        }
        assert.fail('the competing relationship mutation must wait for the transaction');
      }
      try {
        await first.query('BEGIN');
        await first.query('INSERT INTO blocked_users VALUES($1,$2)', [rival, me]);
        waiting = second.query('SELECT set_player_follow($1,$2,true)', [me, rival]).then(() => null, error => error);
        await locked(second.processID); await first.query('COMMIT');
        assert.match((await waiting).message, /Player unavailable/);
        await first.query('DELETE FROM blocked_users WHERE user_id=$1 AND blocked_user_id=$2', [rival, me]);
        await first.query('BEGIN'); await first.query('SELECT set_player_follow($1,$2,true)', [me, rival]);
        waiting = second.query('INSERT INTO blocked_users VALUES($1,$2)', [rival, me]).then(() => null, error => error);
        await locked(second.processID); await first.query('COMMIT'); assert.equal(await waiting, null);
        assert.equal((await pool.query('SELECT COUNT(*)::int AS total FROM player_follows')).rows[0].total, 0);
        await first.query('DELETE FROM blocked_users WHERE user_id=$1 AND blocked_user_id=$2', [rival, me]);
      } finally {
        await first.query('ROLLBACK'); if (waiting) await waiting; first.release(); second.release();
      }
    });
    await t.test('lists page the entire visible relationship set and bind cursors to the owner and direction', async () => {
      assert.equal(typeof follows.rpcListPlayerFollows, 'function', 'follow list RPC must exist');
      const ids = Array.from({ length: 51 }, () => randomUUID());
      for (const id of ids) {
        await pool.query('INSERT INTO users(id,username) VALUES($1,$2)', [id, id]);
        await pool.query("INSERT INTO player_follows VALUES($1,$2,'2026-09-08 12:00:00.123456+00')", [me, id]);
      }
      await pool.query("UPDATE users SET disable_time=NOW() WHERE id=$1", [ids[0]]);
      await pool.query('INSERT INTO blocked_users VALUES($1,$2)', [outsider, ids[1]]);
      const summary = await rpc(follows.rpcGetPlayerFollows, outsider, { userId: me });
      assert.equal(summary.followingCount, 49);
      const first = await rpc(follows.rpcListPlayerFollows, outsider, { userId: me, direction: 'following', limit: 20 });
      assert.equal(first.total, 49); assert.equal(first.players.length, 20); assert.ok(first.nextCursor);
      assert.equal(first.players.some(player => [ids[0], ids[1]].includes(player.userId)), false);
      const expectedIds = ids.filter(id => ![ids[0], ids[1]].includes(id)).sort().reverse();
      const seen = first.players.map(player => player.userId);
      let cursor = first.nextCursor;
      while (cursor) {
        const page = await rpc(follows.rpcListPlayerFollows, outsider, { userId: me, direction: 'following', limit: 20, cursor });
        seen.push(...page.players.map(player => player.userId)); cursor = page.nextCursor;
      }
      assert.deepEqual(seen, expectedIds);
      await assert.rejects(rpc(follows.rpcListPlayerFollows, outsider, { userId: rival, direction: 'following', cursor: first.nextCursor }), /Invalid follow cursor/);
      await assert.rejects(rpc(follows.rpcListPlayerFollows, outsider, { userId: me, direction: 'followers', cursor: first.nextCursor }), /Invalid follow cursor/);
      assert.deepEqual((await rpc(follows.rpcListPlayerFollows, outsider, { userId: me, direction: 'followers' })).players, []);
      await pool.query('INSERT INTO blocked_users VALUES($1,$2)', [me, outsider]);
      await assert.rejects(rpc(follows.rpcListPlayerFollows, outsider, { userId: me, direction: 'following' }), /Player unavailable/);
      await pool.query('DELETE FROM blocked_users WHERE user_id=$1', [outsider]);
      await pool.query('DELETE FROM blocked_users WHERE user_id=$1 AND blocked_user_id=$2', [me, outsider]);
      await pool.query('DELETE FROM users WHERE id=ANY($1::uuid[])', [ids]);
    });
    await t.test('authentication, self/invalid targets and unavailable accounts cannot create relationships; deletion cascades', async () => {
      for (const [fn, payload] of [[follows.rpcGetPlayerFollows, {}], [follows.rpcListPlayerFollows, { direction: 'following' }],
        [follows.rpcSetPlayerFollow, { targetUserId: rival, following: true }]]) {
        await assert.rejects(rpc(fn, undefined, payload), /Authentication required/);
      }
      for (const targetUserId of [me, 'not-a-user', null]) {
        await assert.rejects(rpc(follows.rpcSetPlayerFollow, me, { targetUserId, following: true }), /Invalid follow target/);
      }
      await assert.rejects(rpc(follows.rpcSetPlayerFollow, me, { targetUserId: rival, following: 'true' }), /Invalid follow target/);
      await assert.rejects(rpc(follows.rpcSetPlayerFollow, me, { targetUserId: randomUUID(), following: true }), /Player unavailable/);
      await pool.query('UPDATE users SET disable_time=NOW() WHERE id=$1', [rival]);
      await assert.rejects(rpc(follows.rpcSetPlayerFollow, me, { targetUserId: rival, following: true }), /Player unavailable/);
      await pool.query('UPDATE users SET disable_time=NULL WHERE id=$1', [rival]);
      await rpc(follows.rpcSetPlayerFollow, me, { userId: outsider, targetUserId: rival, following: true });
      assert.equal((await pool.query('SELECT follower_id FROM player_follows WHERE followed_id=$1', [rival])).rows[0].follower_id, me);
      await pool.query('DELETE FROM users WHERE id=$1', [rival]);
      assert.equal((await rpc(follows.rpcGetPlayerFollows, me, { userId: me })).followingCount, 0);
      assert.equal((await rpc(follows.rpcSetPlayerFollow, me, { targetUserId: rival, following: false })).following, false);
    });
  } finally {
    await pool.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE'); await pool.end();
  }
});
