const {withVerifiedAdmin}=require('../helpers/verified-admin.js');
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { readFileSync, existsSync } = require('node:fs');
const { Pool } = require('pg');
const { reliabilityTestConnection } = require('./helpers/test-database.cjs');

test('direct chat against PostgreSQL', { skip: process.env.RELIABILITY_SQL_TESTS !== '1' }, async t => {
  const migration = __dirname + '/../../migrations/055_direct_chat.sql';
  assert.ok(existsSync(migration), 'direct chat persistence must exist');
  const schema = 'direct_chat_qa_' + randomUUID().replaceAll('-', '');
  const pool = new Pool(reliabilityTestConnection({ max: 8, options: '-c search_path=' + schema + ',public -c timezone=Pacific/Honolulu' }));
  const me = randomUUID(), rival = randomUUID(), outsider = randomUUID();
  const send = async (sender, target, body, requestId = randomUUID(), client = pool) =>
    (await client.query('SELECT send_direct_message($1,$2,$3,$4)::text AS result', [sender, target, requestId, body])).rows.map(r => JSON.parse(r.result))[0];
  const invoke = async (fn, owner, payload = {}, role = '') => {
    const results = [];
    for (;;) {
      let index = 0, pending;
      const execute = (sql, params = []) => {
        if (sql.includes('FROM verified_auth_identities')) return [];
        if (sql.includes('SELECT admin_level FROM admin_users')) return role ? [{ admin_level: role }] : [];
        if (sql.includes('SELECT id FROM user_bans')) return [];
        const current = index++;
        if (results[current]) { assert.equal(sql, results[current].sql); return results[current].rows; }
        pending = { sql, params }; throw pending;
      };
      try {
        const nk = { sqlQuery: execute, sqlExec: execute, notificationSend() {}, storageRead: () => [] };
        if (role) withVerifiedAdmin(nk, owner, 123);
        return JSON.parse(fn({ userId: owner, env: {} }, { warn() {}, info() {}, debug() {}, error() {} }, nk, JSON.stringify(payload)));
      } catch (error) {
        if (!pending || error !== pending) throw error;
        results.push({ ...pending, rows: (await pool.query(pending.sql, pending.params)).rows });
      }
    }
  };
  try {
    await pool.query('CREATE SCHEMA ' + schema);
    await pool.query('CREATE TABLE users(id uuid PRIMARY KEY, username text, display_name text, avatar_url text, disable_time timestamptz)');
    await pool.query("INSERT INTO users(id,username,display_name) VALUES($1,'me','Me'),($2,'rival','Rival'),($3,'outsider','Outsider')", [me, rival, outsider]);
    await pool.query('CREATE TABLE blocked_users(user_id uuid, blocked_user_id uuid, PRIMARY KEY(user_id,blocked_user_id))');
    await pool.query('CREATE TABLE user_edge(source_id uuid, destination_id uuid, state int, PRIMARY KEY(source_id,destination_id))');
    await pool.query(readFileSync(__dirname + '/../../migrations/054_player_follows.sql', 'utf8'));
    await pool.query(readFileSync(migration, 'utf8'));
    await pool.query(readFileSync(__dirname + '/../../migrations/056_direct_chat_message_actions.sql', 'utf8'));
    await pool.query(readFileSync(__dirname + '/../../migrations/057_direct_chat_management.sql', 'utf8'));
    await pool.query(readFileSync(__dirname + '/../../migrations/058_direct_chat_organization.sql', 'utf8'));
    await pool.query(readFileSync(__dirname + '/../../migrations/059_direct_chat_expressions.sql', 'utf8'));
    await t.test('only mutual friends can send; simultaneous retries persist exactly once with the original receipt', async () => {
      await assert.rejects(send(me, rival, 'Hello'), /Mutual friends required/);
      await pool.query('INSERT INTO user_edge VALUES($1,$2,0)', [me, rival]);
      await assert.rejects(send(me, rival, 'Hello'), /Mutual friends required/);
      await pool.query('INSERT INTO user_edge VALUES($1,$2,0)', [rival, me]);
      const requestId = randomUUID();
      const saved = await Promise.all(Array.from({ length: 5 }, () => send(me, rival, 'Hello <script> & 👋', requestId)));
      assert.equal(saved.filter(r => !r.duplicate).length, 1);
      assert.equal(new Set(saved.map(r => r.message.id)).size, 1);
      assert.equal(saved[0].message.body, 'Hello <script> & 👋');
      assert.equal(saved[0].message.sequence, 1);
      assert.equal(saved[0].message.sender.userId, me);
      assert.equal((await pool.query('SELECT COUNT(*)::int AS total FROM direct_messages')).rows[0].total, 1);
      await assert.rejects(send(me, rival, 'Changed', requestId), /Request ID already used/);
      await assert.rejects(send(me, outsider, 'Hello', requestId), /Request ID already used/);
      await pool.query('INSERT INTO blocked_users VALUES($1,$2)', [rival, me]);
      assert.equal((await send(me, rival, 'Hello <script> & 👋', requestId)).duplicate, true);
      await assert.rejects(send(me, rival, 'New message'), /Chat unavailable/);
      await pool.query('DELETE FROM blocked_users');
    });
    await t.test('participant-only history pages original messages and read acknowledgements never skip unseen messages', async () => {
      const path = __dirname + '/../../build/main/direct-chat.js';
      const chat = existsSync(path) ? require(path) : {};
      assert.equal(typeof chat.rpcGetDirectChat, 'function', 'private chat history RPC must exist');
      for (let i = 0; i < 24; i++) await send(rival, me, 'Original message ' + i);
      const first = await invoke(chat.rpcGetDirectChat, me, { peerId: rival, limit: 10 });
      assert.equal(first.messages.length, 10); assert.ok(first.nextBefore);
      assert.equal(first.conversation.unreadCount, 24);
      await assert.rejects(invoke(chat.rpcGetDirectChat, outsider, { peerId: rival }), /Mutual friends required/);
      await assert.rejects(invoke(chat.rpcGetDirectChat, outsider, { peerId: rival, userId: me }), /Forbidden/);
      let before = first.nextBefore, messages = [...first.messages];
      while (before) {
        const page = await invoke(chat.rpcGetDirectChat, me, { peerId: rival, before, limit: 10 });
        messages.push(...page.messages); before = page.nextBefore;
      }
      assert.equal(messages.length, 25); assert.equal(new Set(messages.map(m => m.id)).size, 25);
      const newMessage = await send(rival, me, 'Arrived after the page');
      await invoke(chat.rpcReadDirectChat, me, { peerId: rival, sequence: first.conversation.lastSequence });
      assert.equal((await invoke(chat.rpcListDirectChats, me)).unreadCount, 1);
      await invoke(chat.rpcReadDirectChat, me, { peerId: rival, sequence: 1 });
      assert.equal((await invoke(chat.rpcListDirectChats, me)).unreadCount, 1);
      await assert.rejects(invoke(chat.rpcReadDirectChat, me, { peerId: rival, sequence: 9999 }), /Invalid read sequence/);
      const catchup = await invoke(chat.rpcGetDirectChat, me, { peerId: rival, after: first.conversation.lastSequence });
      assert.deepEqual(catchup.messages.map(m => m.id), [newMessage.message.id]);
      await pool.query('DELETE FROM user_edge WHERE source_id=$1', [rival]);
      const retained = await invoke(chat.rpcGetDirectChat, me, { peerId: rival });
      assert.equal(retained.conversation.permission, 'friends_required');
      assert.equal(retained.messages.length, 26);
      await assert.rejects(send(me, rival, 'No longer friends'), /Mutual friends required/);
      await pool.query('INSERT INTO user_edge VALUES($1,$2,0)', [rival, me]);
    });
    await t.test('a block or native friendship deletion racing a send has a serialized outcome in either order', async () => {
      const first = await pool.connect(), second = await pool.connect();
      const waitForLock = async () => {
        for (let i = 0; i < 100; i++) {
          if ((await pool.query('SELECT EXISTS(SELECT 1 FROM pg_locks WHERE pid=$1 AND NOT granted) AS waiting', [second.processID])).rows[0].waiting) return;
          await new Promise(resolve => setTimeout(resolve, 5));
        }
        assert.fail('competing mutation must wait for the relationship transaction');
      };
      let waiting;
      try {
        for (const remove of [false, true]) {
          const mutation = remove ? 'DELETE FROM user_edge WHERE source_id=$1 AND destination_id=$2'
            : 'INSERT INTO blocked_users VALUES($1,$2)';
          const restore = remove ? 'INSERT INTO user_edge VALUES($1,$2,0)' : 'DELETE FROM blocked_users WHERE user_id=$1 AND blocked_user_id=$2';
          await first.query('BEGIN'); await first.query(mutation, [rival, me]);
          waiting = send(me, rival, 'Blocked race', randomUUID(), second).then(() => null, e => e);
          await waitForLock(); await first.query('COMMIT');
          assert.match((await waiting).message, /Chat unavailable|Mutual friends required/);
          await first.query(restore, [rival, me]);
          await first.query('BEGIN'); const saved = await send(me, rival, 'Before relationship changed', randomUUID(), first);
          waiting = second.query(mutation, [rival, me]).then(() => null, e => e);
          await waitForLock(); await first.query('COMMIT'); assert.equal(await waiting, null);
          assert.equal((await pool.query('SELECT body FROM direct_messages WHERE id=$1', [saved.message.id])).rows[0].body, 'Before relationship changed');
          await assert.rejects(send(me, rival, 'After relationship changed'), /Chat unavailable|Mutual friends required/);
          await first.query(restore, [rival, me]);
        }
      } finally {
        await first.query('ROLLBACK'); if (waiting) await waiting; first.release(); second.release();
      }
    });
    await t.test('failed persistence rolls back sequence and allowance; server limits apply only to new messages', async () => {
      await pool.query('DELETE FROM direct_chat_send_limits');
      const before = (await pool.query('SELECT last_sequence FROM direct_conversations')).rows[0].last_sequence;
      await pool.query('ALTER TABLE direct_messages ADD CONSTRAINT qa_message_failure CHECK(false) NOT VALID');
      await assert.rejects(send(me, rival, 'Cannot save'), /qa_message_failure/);
      assert.equal((await pool.query('SELECT last_sequence FROM direct_conversations')).rows[0].last_sequence, before);
      assert.equal((await pool.query('SELECT COUNT(*)::int AS total FROM direct_chat_send_limits')).rows[0].total, 0);
      await pool.query('ALTER TABLE direct_messages DROP CONSTRAINT qa_message_failure');
      const requestId = randomUUID();
      await send(me, rival, 'Allowed retry', requestId);
      await pool.query("UPDATE direct_chat_send_limits SET attempts=30,minute=date_trunc('minute',clock_timestamp()) WHERE user_id=$1", [me]);
      await assert.rejects(send(me, rival, 'Too fast'), /Message limit reached/);
      assert.equal((await send(me, rival, 'Allowed retry', requestId)).duplicate, true);
      await pool.query('DELETE FROM direct_chat_send_limits');
    });
    await t.test('inbox cursors page every conversation including timestamp ties and bind to the authenticated owner', async () => {
      const chat = require('../../build/main/direct-chat.js');
      const peers = Array.from({ length: 45 }, () => randomUUID());
      for (let i = 0; i < peers.length; i++) {
        const peer = peers[i];
        await pool.query("INSERT INTO users(id,username) VALUES($1,'Fixture friend')", [peer]);
        await pool.query('INSERT INTO user_edge VALUES($1,$2,0),($2,$1,0)', [me, peer]);
        if (i % 20 === 0) await pool.query('DELETE FROM direct_chat_send_limits WHERE user_id=$1', [me]);
        await send(me, peer, 'Fixture inbox ' + i);
      }
      await pool.query("UPDATE direct_conversations SET last_message_at='2026-09-08 12:00:00.123456+00' WHERE user_low=ANY($1::uuid[]) OR user_high=ANY($1::uuid[])", [peers]);
      // Ordering now follows the latest message visible to this participant.
      await pool.query("UPDATE direct_messages m SET created_at='2026-09-08 12:00:00.123456+00' FROM direct_conversations c WHERE c.id=m.conversation_id AND (c.user_low=ANY($1::uuid[]) OR c.user_high=ANY($1::uuid[]))", [peers]);
      const first = await invoke(chat.rpcListDirectChats, me, { limit: 20 });
      assert.equal(first.conversations.length, 20); assert.ok(first.nextCursor);
      assert.match(first.nextCursor, /123456Z/);
      let cursor = first.nextCursor, all = [...first.conversations];
      while (cursor) {
        const page = await invoke(chat.rpcListDirectChats, me, { limit: 20, cursor });
        all.push(...page.conversations); cursor = page.nextCursor;
      }
      assert.equal(all.length, 46); assert.equal(new Set(all.map(c => c.id)).size, 46);
      assert.equal((await invoke(chat.rpcListDirectChats, outsider)).conversations.length, 0);
      await assert.rejects(invoke(chat.rpcListDirectChats, outsider, { cursor: first.nextCursor }), /Invalid chat cursor/);
      await pool.query('DELETE FROM direct_conversations WHERE user_low=ANY($1::uuid[]) OR user_high=ANY($1::uuid[])', [peers]);
      await pool.query('DELETE FROM user_edge WHERE source_id=ANY($1::uuid[]) OR destination_id=ANY($1::uuid[])', [peers]);
      await pool.query('DELETE FROM users WHERE id=ANY($1::uuid[])', [peers]);
      await pool.query('DELETE FROM direct_chat_send_limits');
    });
    await t.test('message reports preserve verified bounded context and cannot expose another conversation', async () => {
      await pool.query(readFileSync(__dirname + '/../../migrations/053_moderation_reports.sql', 'utf8'));
      const receiptMigration = readFileSync(__dirname + '/../../migrations/067_notifications_social_reliability.sql', 'utf8');
      await pool.query(receiptMigration.slice(receiptMigration.indexOf('CREATE OR REPLACE FUNCTION submit_report_receipt'), receiptMigration.indexOf('ALTER TABLE notification_campaigns')));
      await pool.query('CREATE TABLE admin_audit_log(id uuid DEFAULT gen_random_uuid(), admin_id uuid NOT NULL, admin_telegram_id bigint, action_type text, target_type text, target_id text)');
      const reports = require('../../build/main/reports.js');
      const saved = await send(rival, me, 'Original reported message');
      const payload = { kind: 'player', targetUserId: rival, messageId: saved.message.id,
        requestId: randomUUID(), reasonCode: 'harassment', note: '', body: 'Forged message' };
      const receipt = await invoke(reports.rpcSubmitReport, me, payload);
      const row = (await pool.query('SELECT context FROM moderation_reports WHERE id=$1', [receipt.report.id])).rows[0];
      assert.equal(row.context.message.body, 'Original reported message');
      assert.ok(row.context.messages.length <= 5);
      assert.equal(receipt.report.messageId, saved.message.id);
      const admin = require('../../build/main/admin-reports.js');
      await assert.rejects(invoke(admin.rpcAdminGetReport, outsider, { id: receipt.report.id }), /Verified admin identity/);
      const detail = await invoke(admin.rpcAdminGetReport, outsider, { id: receipt.report.id }, 'admin');
      assert.equal(detail.context.message.body, 'Original reported message');
      assert.equal((await pool.query("SELECT COUNT(*)::int AS total FROM admin_audit_log WHERE action_type='report_message_view' AND target_id=$1", [receipt.report.id])).rows[0].total, 1);
      await pool.query('ALTER TABLE admin_audit_log ADD CONSTRAINT qa_audit_failure CHECK(false) NOT VALID');
      await assert.rejects(invoke(admin.rpcAdminGetReport, outsider, { id: receipt.report.id }, 'admin'), /qa_audit_failure/);
      await pool.query('ALTER TABLE admin_audit_log DROP CONSTRAINT qa_audit_failure');
      await assert.rejects(invoke(reports.rpcSubmitReport, outsider, { ...payload, requestId: randomUUID() }), /Report context unavailable/);
      await assert.rejects(invoke(reports.rpcSubmitReport, me, { ...payload, targetUserId: outsider, requestId: randomUUID() }), /Report context unavailable/);
      const deletedMessage = await send(rival, me, 'Retained after account removal');
      await pool.query('DELETE FROM users WHERE id=$1', [rival]);
      const afterDeletion = await invoke(reports.rpcSubmitReport, me, { ...payload, messageId: deletedMessage.message.id, requestId: randomUUID() });
      const removedRow = (await pool.query('SELECT context,target_user_id FROM moderation_reports WHERE id=$1', [afterDeletion.report.id])).rows[0];
      assert.equal(removedRow.target_user_id, null);
      assert.equal(removedRow.context.target.userId, rival);
      const history = await invoke(require('../../build/main/direct-chat.js').rpcGetDirectChat, me, { peerId: rival });
      assert.equal(history.conversation.permission, 'unavailable');
      assert.equal(history.messages.at(-1).body, 'Retained after account removal');
      await assert.rejects(invoke(require('../../build/main/direct-chat.js').rpcGetDirectChat, rival, { peerId: me }), /Authentication required/);
    });
  } finally {
    await pool.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
    await pool.end();
  }
});
