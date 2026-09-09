const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { readFileSync, existsSync } = require('node:fs');
const { Pool } = require('pg');

test('personal chat management against PostgreSQL', { skip: process.env.RELIABILITY_SQL_TESTS !== '1' }, async t => {
  const migration = __dirname + '/../../migrations/057_direct_chat_management.sql';
  assert.ok(existsSync(migration), 'personal removal needs account-specific persistent visibility');
  const [container] = JSON.parse(execFileSync('docker', ['inspect', 'beneficial-knowledge-wsl-postgres'], { encoding: 'utf8' }));
  const env = Object.fromEntries(container.Config.Env.map(v => [v.slice(0, v.indexOf('=')), v.slice(v.indexOf('=') + 1)]));
  const schema = 'chat_management_qa_' + randomUUID().replaceAll('-', '');
  const pool = new Pool({ host: '127.0.0.1', port: 5433, database: env.POSTGRES_DB, user: env.POSTGRES_USER,
    password: env.POSTGRES_PASSWORD, max: 6, options: '-c search_path=' + schema + ',public' });
  const me = randomUUID(), peer = randomUUID(), outsider = randomUUID();
  const send = async (owner, target, body, reply = null, requestId = randomUUID()) =>
    (await pool.query('SELECT send_direct_message($1,$2,$3,$4,$5) AS result', [owner, target, requestId, body, reply])).rows[0].result;
  const summary = async owner => (await pool.query('SELECT direct_chat_summary(c,$1) AS result FROM direct_conversations c', [owner])).rows[0].result;
  const action = async (owner, type, options = {}) => (await pool.query(
    'SELECT manage_direct_chat($1,$2,$3,$4,$5,$6,$7) AS result', [owner, options.peer || (owner === me ? peer : me), options.requestId || randomUUID(),
      options.version ?? (await summary(owner)).stateVersion, type, options.through ?? null, options.messageId ?? null])).rows[0].result;
  const invoke = async (fn, owner, payload) => {
    const results = [];
    for (;;) {
      let index = 0, pending;
      const execute = (sql, params = []) => {
        const current = index++;
        if (results[current]) return results[current].rows;
        pending = { sql, params }; throw pending;
      };
      try { return JSON.parse(fn({ userId: owner }, { warn() {} }, { sqlQuery: execute, notificationSend() {} }, JSON.stringify(payload))); }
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
    await t.test('personal hiding removes content and reply quotes for only the requesting participant', async () => {
      const original = (await send(peer, me, 'Private original')).message;
      const reply = (await send(me, peer, 'My reply', original.id)).message;
      await action(me, 'hide_message', { messageId: original.id });
      const projections = (await pool.query('SELECT direct_message_json(m,$1) AS mine,direct_message_json(m,$2) AS theirs FROM direct_messages m ORDER BY sequence', [me, peer])).rows;
      assert.equal(projections[0].mine, null);
      assert.equal(projections[0].theirs.body, 'Private original');
      assert.equal(projections[1].mine.replyTo.unavailable, true);
      assert.equal(projections[1].mine.replyTo.body, undefined);
      assert.equal(projections[1].theirs.replyTo.body, 'Private original');
      assert.equal((await summary(me)).unreadCount, 0);
      await assert.rejects(send(me, peer, 'Cannot quote hidden body', original.id), /Reply unavailable/);
      await assert.rejects(action(outsider, 'hide_message', { messageId: reply.id, peer: me, version: 0 }), /Chat unavailable/);
      const replay = await send(peer, me, 'Private original', null, original.requestId);
      assert.equal(replay.message.body, 'Private original');
      const hideId = randomUUID(), version = (await summary(me)).stateVersion;
      const hides = await Promise.all(Array.from({ length: 4 }, () => action(me, 'hide_message', { messageId: reply.id, requestId: hideId, version })));
      assert.equal(hides.filter(result => !result.duplicate).length, 1);
      assert.equal((await summary(me)).lastMessage, null);
      assert.equal((await summary(peer)).lastMessage.id, reply.id);
      assert.equal((await send(me, peer, 'My reply', original.id, reply.requestId)).message, null);
    });
    await t.test('clear keeps a row; delete hides it, fixed-boundary retries preserve later messages and never restore earlier bodies', async () => {
      const own = (await send(me, peer, 'Will be cleared')).message;
      const boundary = (await summary(me)).lastSequence;
      const requestId = randomUUID(), version = (await summary(me)).stateVersion;
      const cleared = await action(me, 'clear', { through: boundary, requestId, version });
      assert.equal(cleared.conversation.inboxHidden, false);
      assert.equal(cleared.conversation.lastMessage, null);
      const replay = await send(me, peer, 'Will be cleared', null, own.requestId);
      assert.equal(replay.message, null);
      assert.equal(replay.messageId, own.id);
      const next = (await send(peer, me, 'Arrived after confirmation')).message;
      assert.equal((await action(me, 'clear', { through: boundary, requestId, version })).duplicate, true);
      assert.equal((await summary(me)).lastMessage.id, next.id);
      const deleted = await action(me, 'delete', { through: next.sequence });
      assert.equal(deleted.conversation.inboxHidden, true);
      assert.ok(deleted.conversation.draftEpoch > 0);
      assert.notEqual((await summary(peer)).lastMessage, null);
      await send(peer, me, 'Fresh message');
      assert.equal((await summary(me)).inboxHidden, false);
      assert.equal((await summary(me)).unreadCount, 1);
      assert.equal((await summary(me)).lastMessage.body, 'Fresh message');
      await assert.rejects(action(me, 'clear', { through: boundary, version }), /Chat changed/);
      await assert.rejects(action(me, 'clear', { through: next.sequence + 100 }), /Invalid history boundary/);
    });
    await t.test('history, changes, inbox and new report evidence all respect current personal visibility', async () => {
      const chat = require('../../build/main/direct-chat.js');
      const original = (await send(peer, me, 'Hidden RPC evidence')).message;
      const reply = (await send(me, peer, 'Visible reply', original.id)).message;
      const baseline = await summary(me);
      await action(me, 'hide_message', { messageId: original.id });
      const current = await invoke(chat.rpcGetDirectChat, me, { peerId: peer });
      assert.ok(!current.messages.some(m => m.id === original.id));
      assert.equal(current.messages.find(m => m.id === reply.id).replyTo.unavailable, true);
      const catchup = await invoke(chat.rpcGetDirectChat, me, { peerId: peer, changesAfter: baseline.lastRevision });
      assert.deepEqual(catchup.removedIds, [original.id]);
      assert.ok(!JSON.stringify(catchup).includes('Hidden RPC evidence'));
      await pool.query(readFileSync(__dirname + '/../../migrations/053_moderation_reports.sql', 'utf8'));
      const reports = require('../../build/main/reports.js');
      await assert.rejects(invoke(reports.rpcSubmitReport, me, { kind: 'player', targetUserId: peer, messageId: original.id,
        requestId: randomUUID(), reasonCode: 'harassment', note: '' }), /Report context unavailable/);
      await action(me, 'delete', { through: (await summary(me)).lastSequence });
      const inbox = await invoke(chat.rpcListDirectChats, me, {});
      assert.equal(inbox.conversations.length, 0); assert.equal(inbox.unreadCount, 0);
      const oldCursor = await invoke(chat.rpcGetDirectChat, me, { peerId: peer, before: original.sequence + 1 });
      assert.equal(oldCursor.messages.length, 0);
      await invoke(chat.rpcManageDirectChat, me, { peerId: peer, requestId: randomUUID(), version: (await summary(me)).stateVersion, action: 'restore' });
      assert.equal((await invoke(chat.rpcListDirectChats, me, {})).conversations.length, 1);
      assert.equal((await invoke(chat.rpcGetDirectChat, me, { peerId: peer })).messages.length, 0);
    });
  } finally {
    await pool.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE'); await pool.end();
  }
});
