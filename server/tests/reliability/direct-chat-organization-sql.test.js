const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { chatFixture } = require('./helpers/chat-fixture.cjs');

test('chat organization against PostgreSQL', { skip: process.env.RELIABILITY_SQL_TESTS !== '1' }, async t => {
  const { pool, me, peer, outsider, send, summary, invoke } = await chatFixture(t, ['058_direct_chat_organization.sql', '059_direct_chat_expressions.sql']);
  const preference = async (action, value, options = {}) => (await pool.query('SELECT set_direct_chat_preference($1,$2,$3,$4,$5,$6,$7) AS result',
    [options.owner || me, options.peer || peer, options.requestId || randomUUID(), options.version ?? (await summary(options.owner || me, options.peer || peer)).stateVersion,
      action, value, options.through ?? null])).rows[0].result;
  await t.test('pin/archive/mute/reminder are account state, with independent unread totals and stable retries', async () => {
    const message = (await send(peer, me, 'Unread text')).message;
    const initial = await summary();
    const requestId = randomUUID();
    const pins = await Promise.all(Array.from({ length: 4 }, () => preference('pin', 'true', { requestId, version: initial.stateVersion })));
    assert.equal(pins.filter(result => !result.duplicate).length, 1);
    assert.ok((await summary()).pinnedAt); assert.equal((await summary(peer, me)).pinnedAt, null);
    await preference('archive', 'true');
    assert.equal((await summary()).archived, true); assert.equal((await summary()).pinnedAt, null);
    await send(peer, me, 'Still archived'); assert.equal((await summary()).archived, true);
    assert.equal((await summary()).muted, false);
    await preference('mute', 'forever'); assert.equal((await summary()).mutedUntil, 'forever'); assert.equal((await summary()).muted, true);
    assert.equal((await summary()).unreadCount, 2);
    await preference('read', null, { through: message.sequence }); assert.equal((await summary()).unreadCount, 1);
    await preference('read', null, { through: (await summary()).lastSequence });
    await preference('reminder', 'true'); assert.equal((await summary()).unreadCount, 0); assert.equal((await summary()).unreadReminder, true);
    await preference('mute', '60'); assert.notEqual((await summary()).mutedUntil, 'forever');
    await pool.query("UPDATE direct_chat_members SET muted_until=clock_timestamp()-interval '1 second' WHERE user_id=$1", [me]);
    assert.equal((await summary()).muted, false);
    await assert.rejects(preference('pin', 'true'), /Unarchive/);
    await assert.rejects(preference('archive', 'true', { owner: outsider, peer: me, version: 0 }), /Chat unavailable/);
    await assert.rejects(preference('mute', 'forever', { version: initial.stateVersion }), /Chat changed/);
  });
  await t.test('server list filters and cursors include reminders and respect archive/pin changes across pages', async () => {
    const chat = require('../../build/main/direct-chat.js');
    const archived = await invoke(chat.rpcListDirectChats, me, { view: 'archived' });
    assert.equal(archived.conversations.length, 1);
    assert.equal(archived.conversations[0].unreadReminder, true);
    assert.equal(archived.unreadCount, 0);
    assert.equal((await invoke(chat.rpcListDirectChats, me, { view: 'all' })).conversations.length, 0);
    await invoke(chat.rpcManageDirectChat, me, { peerId: peer, requestId: randomUUID(), version: (await summary()).stateVersion, action: 'archive', value: false });
    assert.equal((await invoke(chat.rpcListDirectChats, me, { view: 'unread' })).conversations.length, 1);
    assert.equal((await invoke(chat.rpcListDirectChats, me, { view: 'unread' })).unreadCount, 0);
    const candidates = [];
    for (let i = 0; i < 6; i++) {
      const candidate = randomUUID(); candidates.push(candidate);
      await pool.query('INSERT INTO users(id,username) VALUES($1,$2)', [candidate, 'Friend ' + i]);
      await pool.query('INSERT INTO user_edge VALUES($1,$2,0),($2,$1,0)', [me, candidate]);
      await send(me, candidate, 'Pin test ' + i);
    }
    const results = await Promise.allSettled(candidates.map(candidate => preference('pin', 'true', { peer: candidate, version: 0 })));
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 5);
    assert.equal(results.filter(r => r.status === 'rejected' && /Pin limit/.test(r.reason.message)).length, 1);
    const first = await invoke(chat.rpcListDirectChats, me, { limit: 2 });
    assert.ok(first.conversations.every(c => c.pinnedAt));
    await assert.rejects(invoke(chat.rpcListDirectChats, me, { cursor: first.nextCursor, view: 'unread' }), /Invalid chat cursor/);
    await preference('reminder', 'false');
    await assert.rejects(invoke(chat.rpcListDirectChats, me, { cursor: first.nextCursor }), /Chat list changed/);
    const beforeSend = await invoke(chat.rpcListDirectChats, me, { limit: 2 });
    await send(candidates[0], me, 'New message changes the inbox snapshot');
    await assert.rejects(invoke(chat.rpcListDirectChats, me, { cursor: beforeSend.nextCursor }), /Chat list changed/);
  });
  await t.test('alerts recheck mute, global settings, read state, personal removal and age without exposing a body', async () => {
    const chat = require('../../build/main/direct-chat.js');
    const message = (await send(peer, me, 'New alert')).message;
    const payload = { peerId: peer, messageId: message.id };
    await preference('mute', 'off');
    assert.deepEqual(await invoke(chat.rpcDirectChatAlert, me, payload), { allowed: true });
    assert.deepEqual(await invoke(chat.rpcDirectChatAlert, me, payload, { pushNotifications: false }), { allowed: false });
    await preference('mute', 'forever');
    assert.deepEqual(await invoke(chat.rpcDirectChatAlert, me, payload), { allowed: false });
    await preference('mute', 'off');
    await preference('read', null, { through: message.sequence });
    assert.deepEqual(await invoke(chat.rpcDirectChatAlert, me, payload), { allowed: false });
    const hidden = (await send(peer, me, 'Hidden alert')).message;
    await invoke(chat.rpcManageDirectChat, me, { peerId: peer, requestId: randomUUID(), version: (await summary()).stateVersion, action: 'hide_message', messageId: hidden.id });
    assert.deepEqual(await invoke(chat.rpcDirectChatAlert, me, { ...payload, messageId: hidden.id }), { allowed: false });
    const old = (await send(peer, me, 'Old queued alert')).message;
    await pool.query("UPDATE direct_messages SET created_at=clock_timestamp()-interval '2 minutes' WHERE id=$1", [old.id]);
    assert.deepEqual(await invoke(chat.rpcDirectChatAlert, me, { ...payload, messageId: old.id }), { allowed: false });
    assert.deepEqual(await invoke(chat.rpcDirectChatAlert, outsider, payload), { allowed: false });
  });
});
