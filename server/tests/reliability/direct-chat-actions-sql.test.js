const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { readFileSync, existsSync } = require('node:fs');
const { Pool } = require('pg');

test('chat message actions against PostgreSQL', { skip: process.env.RELIABILITY_SQL_TESTS !== '1' }, async t => {
  const migration = __dirname + '/../../migrations/056_direct_chat_message_actions.sql';
  assert.ok(existsSync(migration), 'chat needs persistent edit/delete actions with a server-enforced time window');
  const [container] = JSON.parse(execFileSync('docker', ['inspect', 'beneficial-knowledge-wsl-postgres'], { encoding: 'utf8' }));
  const env = Object.fromEntries(container.Config.Env.map(v => [v.slice(0, v.indexOf('=')), v.slice(v.indexOf('=') + 1)]));
  const schema = 'chat_actions_qa_' + randomUUID().replaceAll('-', '');
  const pool = new Pool({ host: '127.0.0.1', port: 5433, database: env.POSTGRES_DB, user: env.POSTGRES_USER,
    password: env.POSTGRES_PASSWORD, max: 5, options: '-c search_path=' + schema + ',public' });
  const me = randomUUID(), peer = randomUUID(), outsider = randomUUID();
  const send = async (owner, target, body, reply = null, requestId = randomUUID()) =>
    (await pool.query('SELECT send_direct_message($1,$2,$3,$4,$5) AS result', [owner, target, requestId, body, reply])).rows[0].result;
  const mutate = async (owner, target, message, action, body = '', version = message.version, requestId = randomUUID()) =>
    (await pool.query('SELECT mutate_direct_message($1,$2,$3,$4,$5,$6,$7) AS result', [owner, target, message.id, requestId, version, action, body])).rows[0].result;
  const invoke = async (fn, owner, payload) => {
    const results = [];
    for (;;) {
      let index = 0, pending;
      const execute = (sql, params = []) => {
        const current = index++;
        if (results[current]) return results[current].rows;
        pending = { sql, params }; throw pending;
      };
      try { return JSON.parse(fn({ userId: owner }, {}, { sqlQuery: execute }, JSON.stringify(payload))); }
      catch (error) { if (!pending || error !== pending) throw error; results.push({ rows: (await pool.query(pending.sql, pending.params)).rows }); }
    }
  };
  try {
    await pool.query('CREATE SCHEMA ' + schema);
    await pool.query('CREATE TABLE users(id uuid PRIMARY KEY, username text, display_name text, avatar_url text, disable_time timestamptz)');
    await pool.query("INSERT INTO users(id,username) VALUES($1,'Me'),($2,'Friend'),($3,'Outsider')", [me, peer, outsider]);
    await pool.query('CREATE TABLE blocked_users(user_id uuid, blocked_user_id uuid, PRIMARY KEY(user_id,blocked_user_id))');
    await pool.query('CREATE TABLE user_edge(source_id uuid, destination_id uuid, state int, PRIMARY KEY(source_id,destination_id))');
    for (const file of ['054_player_follows.sql', '055_direct_chat.sql', '056_direct_chat_message_actions.sql', '057_direct_chat_management.sql', '058_direct_chat_organization.sql', '059_direct_chat_expressions.sql'])
      await pool.query(readFileSync(__dirname + '/../../migrations/' + file, 'utf8'));
    await pool.query('INSERT INTO user_edge VALUES($1,$2,0),($2,$1,0)', [me, peer]);
    await t.test('only the author can edit/delete within 15 minutes; retries and stale versions are safe', async () => {
      const requestId = randomUUID();
      const original = (await send(me, peer, 'Original', null, requestId)).message;
      await assert.rejects(mutate(peer, me, original, 'edit', 'Forged'), /Message unavailable/);
      await assert.rejects(mutate(outsider, me, original, 'delete'), /Message unavailable/);
      const editId = randomUUID();
      const edits = await Promise.all(Array.from({ length: 4 }, () => mutate(me, peer, original, 'edit', 'Corrected', 1, editId)));
      assert.equal(edits.filter(result => !result.duplicate).length, 1);
      assert.equal(edits[0].message.body, 'Corrected');
      assert.equal(edits[0].message.version, 2); assert.ok(edits[0].message.editedAt);
      await assert.rejects(mutate(me, peer, original, 'edit', 'Another edit'), /Message changed/);
      await assert.rejects(mutate(me, peer, original, 'edit', 'Different retry', 1, editId), /Request ID already used/);
      const retriedSend = await send(me, peer, 'Original', null, requestId);
      assert.equal(retriedSend.duplicate, true); assert.equal(retriedSend.message.body, 'Corrected');
      const removed = await mutate(me, peer, edits[0].message, 'delete');
      assert.equal(removed.message.body, ''); assert.ok(removed.message.deletedAt);
      await assert.rejects(mutate(me, peer, removed.message, 'edit', 'Resurrect'), /Message deleted/);
      const expired = (await send(me, peer, 'Too old')).message;
      await pool.query("UPDATE direct_messages SET created_at=clock_timestamp()-interval '15 minutes 1 second' WHERE id=$1", [expired.id]);
      await assert.rejects(mutate(me, peer, expired, 'edit', 'Late'), /15 minute window ended/);
      await assert.rejects(mutate(me, peer, expired, 'delete'), /15 minute window ended/);
      await pool.query("UPDATE direct_messages SET created_at=clock_timestamp()-interval '16 minutes' WHERE id=$1", [original.id]);
      assert.equal((await mutate(me, peer, original, 'edit', 'Corrected', 1, editId)).duplicate, true);
    });
    await t.test('replies stay within their conversation and catch-up includes older edited/deleted messages', async () => {
      const chat = require('../../build/main/direct-chat.js');
      const original = (await send(peer, me, 'Reply target')).message;
      const reply = (await send(me, peer, 'My reply', original.id)).message;
      assert.equal(reply.replyTo.body, 'Reply target');
      await pool.query('INSERT INTO user_edge VALUES($1,$2,0),($2,$1,0)', [me, outsider]);
      await assert.rejects(send(me, outsider, 'Wrong conversation', original.id), /Reply unavailable/);
      const baseline = await invoke(chat.rpcGetDirectChat, me, { peerId: peer });
      assert.ok(baseline.conversation.lastRevision > 0, 'history must supply a mutation catch-up cursor');
      await mutate(peer, me, original, 'edit', 'Updated target');
      const update = await invoke(chat.rpcGetDirectChat, me, { peerId: peer, changesAfter: baseline.conversation.lastRevision });
      assert.deepEqual(update.messages.map(m => m.body), ['Updated target']);
      const current = await invoke(chat.rpcGetDirectChat, me, { peerId: peer });
      assert.equal(current.messages.find(m => m.id === reply.id).replyTo.body, 'Updated target');
      await mutate(peer, me, update.messages[0], 'delete');
      const removed = await invoke(chat.rpcGetDirectChat, me, { peerId: peer, changesAfter: update.conversation.lastRevision });
      assert.equal(removed.messages[0].body, ''); assert.ok(removed.messages[0].deletedAt);
      const refreshed = await invoke(chat.rpcGetDirectChat, me, { peerId: peer });
      assert.equal(refreshed.messages.find(m => m.id === reply.id).replyTo.body, '');
      await assert.rejects(send(me, peer, 'Reply to removed target', original.id), /Reply unavailable/);
      await pool.query('INSERT INTO blocked_users VALUES($1,$2)', [peer, me]);
      await assert.rejects(mutate(me, peer, reply, 'edit', 'Bypass block'), /Chat unavailable/);
      assert.ok((await mutate(me, peer, reply, 'delete')).message.deletedAt);
      await pool.query('DELETE FROM blocked_users');
    });
    await t.test('a submitted report retains original evidence after editing and deleting the message', async () => {
      await pool.query(readFileSync(__dirname + '/../../migrations/053_moderation_reports.sql', 'utf8'));
      const reports = require('../../build/main/reports.js');
      const original = (await send(peer, me, 'Original report evidence')).message;
      const submitted = await invoke(reports.rpcSubmitReport, me, { kind: 'player', targetUserId: peer, messageId: original.id,
        requestId: randomUUID(), reasonCode: 'harassment', note: '' });
      const edited = (await mutate(peer, me, original, 'edit', 'Changed later')).message;
      await mutate(peer, me, edited, 'delete');
      const saved = (await pool.query('SELECT context FROM moderation_reports WHERE id=$1', [submitted.report.id])).rows[0].context;
      assert.equal(saved.message.body, 'Original report evidence');
      assert.equal(saved.messages.find(m => m.id === original.id).body, 'Original report evidence');
      const unreported = (await send(peer, me, 'Deleted before a report')).message;
      await mutate(peer, me, unreported, 'delete');
      await assert.rejects(invoke(reports.rpcSubmitReport, me, { kind: 'player', targetUserId: peer, messageId: unreported.id,
        requestId: randomUUID(), reasonCode: 'harassment', note: '' }), /Report context unavailable/);
    });
    await t.test('multiple catch-up pages preserve every new message and older mutation', async () => {
      const chat = require('../../build/main/direct-chat.js');
      const target = (await send(me, peer, 'Will be changed')).message;
      const initial = await invoke(chat.rpcGetDirectChat, peer, { peerId: me });
      for (let i = 0; i < 55; i++) {
        if (i % 20 === 0) await pool.query('DELETE FROM direct_chat_send_limits');
        await send(me, peer, 'Catch-up ' + i);
      }
      await mutate(me, peer, target, 'edit', 'Changed while disconnected');
      let after = initial.conversation.lastRevision, messages = [];
      do {
        const page = await invoke(chat.rpcGetDirectChat, peer, { peerId: me, changesAfter: after, limit: 20 });
        messages.push(...page.messages); after = page.nextChange;
      } while (after != null);
      assert.equal(messages.length, 56); assert.equal(new Set(messages.map(m => m.id)).size, 56);
      assert.equal(messages.at(-1).body, 'Changed while disconnected');
      const search = await invoke(chat.rpcListDirectChats, me, { query: 'FRIEND' });
      assert.equal(search.conversations.length, 1);
      assert.equal((await invoke(chat.rpcListDirectChats, me, { query: '%' })).conversations.length, 0);
      assert.equal((await invoke(chat.rpcListDirectChats, outsider, { query: 'FRIEND' })).conversations.length, 0);
    });
  } finally {
    await pool.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE'); await pool.end();
  }
});
