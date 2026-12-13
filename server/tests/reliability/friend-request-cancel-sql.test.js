const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { Pool } = require('pg');
const { reliabilityTestConnection } = require('./helpers/test-database.cjs');

test('friend request cancellation preserves accepted friendships and native edge counts', { skip: process.env.RELIABILITY_SQL_TESTS !== '1' }, async t => {
  const schema = 'cancel_request_' + randomUUID().replaceAll('-', '');
  const pool = new Pool(reliabilityTestConnection({ max: 5, options: '-c search_path=' + schema + ',public -c statement_timeout=5000' }));
  t.after(async () => { await pool.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE'); await pool.end(); });
  await pool.query('CREATE SCHEMA ' + schema);
  await pool.query('CREATE TABLE users(id uuid PRIMARY KEY,username text,display_name text,avatar_url text,disable_time timestamptz,edge_count int NOT NULL DEFAULT 0,update_time timestamptz);CREATE TABLE blocked_users(user_id uuid,blocked_user_id uuid,PRIMARY KEY(user_id,blocked_user_id));CREATE TABLE user_edge(source_id uuid,destination_id uuid,state int,PRIMARY KEY(source_id,destination_id))');
  await pool.query(`CREATE TABLE notifications(user_id uuid, type text, title text, data jsonb);
    CREATE TABLE pending_challenges(challenger_id uuid,challenged_id uuid,status text);
    CREATE TABLE storage(user_id uuid,collection text,key text,value jsonb);
    CREATE TABLE blocked_relationship_cleanup(user_id uuid,blocked_user_id uuid,next_attempt_at timestamptz DEFAULT now(),
      PRIMARY KEY(user_id,blocked_user_id));`);
  for (const file of ['054_player_follows.sql', '055_direct_chat.sql', '176_friend_request_cancellation.sql', '207_friend_request_notifications.sql']) {
    await pool.query(readFileSync(__dirname + '/../../migrations/' + file, 'utf8'));
  }
  const pair = async (states = [1, 2], reverseInsertion = false) => {
    const a = randomUUID(), b = randomUUID();
    await pool.query('INSERT INTO users(id,edge_count) VALUES($1,1),($2,1)', [a, b]);
    await pool.query('INSERT INTO user_edge VALUES' + (reverseInsertion ? '($2,$1,$4),($1,$2,$3)' : '($1,$2,$3),($2,$1,$4)'), [a, b, ...states]);
    return [a, b];
  };
  const cancel = async (ids, db = pool) => (await db.query('SELECT cancel_player_friend_request($1,$2) result', ids)).rows[0].result;
  const edges = async ids => (await pool.query('SELECT state FROM user_edge WHERE source_id IN($1,$2) ORDER BY state', ids)).rows.map(row => row.state);
  const counts = async ids => (await pool.query('SELECT edge_count FROM users WHERE id IN($1,$2) ORDER BY edge_count', ids)).rows.map(row => row.edge_count);
  // The pending-state UPDATE used by Nakama3.21.1 core_friend.go:addFriend.
  const acceptPending = (ids, db = pool) => db.query('UPDATE user_edge SET state=0 WHERE (source_id=$1 AND destination_id=$2 AND state=1) OR(source_id=$2 AND destination_id=$1 AND state=2)', ids);
  const pid = async db => (await db.query('SELECT pg_backend_pid() pid')).rows[0].pid;
  const isBlocked = async processId => (await pool.query('SELECT cardinality(pg_blocking_pids($1))>0 blocked', [processId])).rows[0].blocked;
  const waitBlocked = async processId => {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await isBlocked(processId)) return;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.fail('expected transaction to wait for the concurrent operation');
  };

  await t.test('the inbox follows pending friend requests, preferences, acceptance, cancellation and blocking', async () => {
    const requests = async ids => (await pool.query(`SELECT count(*)::int AS count FROM notifications
      WHERE type='friend_request' AND user_id=$2 AND data->>'fromUserId'=$1`, ids)).rows[0].count;
    const ids = await pair();
    assert.equal(await requests(ids), 1);
    await pool.query('UPDATE user_edge SET state=2 WHERE source_id=$2 AND destination_id=$1', ids);
    assert.equal(await requests(ids), 1);
    await acceptPending(ids);
    assert.equal(await requests(ids), 0);
    const cancelled = await pair();
    await cancel(cancelled);
    assert.equal(await requests(cancelled), 0);
    const muted = await pair([0,0]);
    await pool.query(`INSERT INTO storage VALUES ($1,'settings','preferences','{"friendRequestNotification":false}')`, [muted[1]]);
    await pool.query('UPDATE user_edge SET state=2 WHERE source_id=$2 AND destination_id=$1', muted);
    assert.equal(await requests(muted), 0);
    const blocked = await pair();
    await pool.query("INSERT INTO pending_challenges VALUES ($1,$2,'pending')", blocked);
    await pool.query('INSERT INTO blocked_users VALUES ($2,$1)', blocked);
    assert.equal(await requests(blocked), 0);
    assert.equal((await pool.query('SELECT status FROM pending_challenges WHERE challenger_id=$1 AND challenged_id=$2', blocked)).rows[0].status, 'auto_declined');
  });
  await t.test('cancel or reject a pending invitation once; retries never decrement twice', async () => {
    for (const states of [[1, 2], [2, 1]]) {
      const ids = await pair(states);
      assert.equal((await cancel(ids)).cancelled, true);
      assert.deepEqual(await edges(ids), []);
      assert.deepEqual(await counts(ids), [0, 0]);
      assert.equal((await cancel(ids)).cancelled, false);
      assert.deepEqual(await counts(ids), [0, 0]);
    }
  });
  await t.test('a stale cancellation leaves both accepted native edges unchanged', async () => {
    const ids = await pair([0, 0]);
    assert.equal((await cancel(ids)).alreadyFriends, true);
    assert.deepEqual(await edges(ids), [0, 0]);
    assert.deepEqual(await counts(ids), [1, 1]);
  });
  await t.test('native block edges are preserved', async () => {
    const ids = await pair([3, 3]);
    assert.equal((await cancel(ids)).cancelled, false);
    assert.deepEqual(await edges(ids), [3, 3]);
    assert.deepEqual(await counts(ids), [1, 1]);
  });
  await t.test('cancellation waits for native acceptance and rechecks its committed state', async () => {
    for (const reverseInsertion of [false, true]) for (const reverseCaller of [false, true]) {
      const ids = await pair([1, 2], reverseInsertion), cancelIds = reverseCaller ? [...ids].reverse() : ids;
      const accept = await pool.connect(), reject = await pool.connect();
      let cancellation;
      try {
        await accept.query('BEGIN');
        await acceptPending(ids, accept);
        const rejectPid = await pid(reject);
        cancellation = cancel(cancelIds, reject);
        await waitBlocked(rejectPid);
        await accept.query('COMMIT');
        assert.equal((await cancellation).alreadyFriends, true);
        assert.deepEqual(await edges(ids), [0, 0]);
        assert.deepEqual(await counts(ids), [1, 1]);
      } finally {
        await accept.query('ROLLBACK');
        if (cancellation) await cancellation.catch(() => {});
        accept.release(); reject.release();
      }
    }
  });
  await t.test('cancellation starting first cannot hold the advisory lock before its edge tuples', async () => {
    // Pause DELETE before it acquires any tuple lock. The former implementation
    // already held the relationship lock here, while native UPDATE held the tuple
    // and waited for that advisory lock: releasing this gate caused SQLSTATE40P01.
    await pool.query(`CREATE FUNCTION pause_friend_cancel() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF current_setting('test.friend_cancel_gate',true)='enabled' THEN
          PERFORM pg_advisory_xact_lock(176,20261023);
        END IF;
        RETURN NULL;
      END;
      $$;
      CREATE TRIGGER pause_friend_cancel BEFORE DELETE ON user_edge FOR EACH STATEMENT EXECUTE FUNCTION pause_friend_cancel()`);
    try {
      for (const reverseInsertion of [false, true]) for (const reverseCaller of [false, true]) {
        const ids = await pair([1, 2], reverseInsertion), cancelIds = reverseCaller ? [...ids].reverse() : ids;
        const gate = await pool.connect(), reject = await pool.connect(), accept = await pool.connect();
        let cancellation, acceptance;
        try {
          await gate.query('BEGIN');
          await gate.query('SELECT pg_advisory_xact_lock(176,20261023)');
          await reject.query("SET test.friend_cancel_gate='enabled'");
          const rejectPid = await pid(reject), acceptPid = await pid(accept);
          cancellation = cancel(cancelIds, reject).then(result => ({ result }), error => ({ error }));
          await waitBlocked(rejectPid);
          let acceptanceFinished = false;
          acceptance = acceptPending(ids, accept).then(result => { acceptanceFinished = true; return { result }; }, error => ({ error }));
          for (let attempt = 0; attempt < 100; attempt++) {
            if (acceptanceFinished || await isBlocked(acceptPid)) break;
            await new Promise(resolve => setTimeout(resolve, 10));
          }
          const acceptanceFinishedBeforeDelete = acceptanceFinished;
          await gate.query('COMMIT');
          const [accepted, cancelled] = await Promise.all([acceptance, cancellation]);
          assert.equal(acceptanceFinishedBeforeDelete, true, 'native acceptance can finish before cancellation takes any tuple locks');
          assert.ifError(accepted.error); assert.ifError(cancelled.error);
          assert.equal(accepted.result.rowCount, 2);
          assert.equal(cancelled.result.alreadyFriends, true);
          assert.deepEqual(await edges(ids), [0, 0]);
          assert.deepEqual(await counts(ids), [1, 1]);
        } finally {
          await gate.query('ROLLBACK');
          await Promise.all([acceptance, cancellation]);
          await reject.query('RESET test.friend_cancel_gate');
          gate.release(); reject.release(); accept.release();
        }
      }
    } finally {
      await pool.query('DROP TRIGGER pause_friend_cancel ON user_edge; DROP FUNCTION pause_friend_cancel()');
    }
  });
  await t.test('native acceptance waits when cancellation already owns the pending tuples', async () => {
    for (const reverseInsertion of [false, true]) for (const reverseCaller of [false, true]) {
      const ids = await pair([1, 2], reverseInsertion), cancelIds = reverseCaller ? [...ids].reverse() : ids;
      const reject = await pool.connect(), accept = await pool.connect();
      let acceptance;
      try {
        await reject.query('BEGIN');
        assert.equal((await cancel(cancelIds, reject)).cancelled, true);
        const acceptPid = await pid(accept);
        acceptance = acceptPending(ids, accept);
        await waitBlocked(acceptPid);
        await reject.query('COMMIT');
        // The pending-state update observes the deleted invitation instead of
        // accepting it. Nakama may subsequently create a new invitation.
        assert.equal((await acceptance).rowCount, 0);
        assert.deepEqual(await edges(ids), []);
        assert.deepEqual(await counts(ids), [0, 0]);
      } finally {
        await reject.query('ROLLBACK');
        if (acceptance) await acceptance.catch(() => {});
        reject.release(); accept.release();
      }
    }
  });
  await t.test('simultaneous cancellation and native acceptance keep edges and counts consistent', async () => {
    for (let iteration = 0; iteration < 40; iteration++) {
      const ids = await pair([1, 2], Boolean(iteration % 2));
      const cancelIds = iteration % 4 < 2 ? ids : [...ids].reverse();
      const [cancelled, accepted] = await Promise.all([cancel(cancelIds), acceptPending(ids)]);
      if (cancelled.alreadyFriends) {
        assert.equal(accepted.rowCount, 2);
        assert.deepEqual(await edges(ids), [0, 0]);
        assert.deepEqual(await counts(ids), [1, 1]);
      } else {
        assert.equal(cancelled.cancelled, true);
        assert.equal(accepted.rowCount, 0);
        assert.deepEqual(await edges(ids), []);
        assert.deepEqual(await counts(ids), [0, 0]);
      }
    }
  });
});
