const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { chatFixture } = require('./helpers/chat-fixture.cjs');

test('chat reactions and stickers against PostgreSQL', { skip: process.env.RELIABILITY_SQL_TESTS !== '1' }, async t => {
  const { pool, me, peer, outsider, send, summary, invoke } = await chatFixture(t, ['058_direct_chat_organization.sql', '059_direct_chat_expressions.sql']);
  const react = async (message, emoji, version, owner = me, requestId = randomUUID()) =>
    (await pool.query('SELECT set_direct_message_reaction($1,$2,$3,$4,$5,$6) AS result',
      [owner, owner === peer ? me : peer, message.id, requestId, version, emoji])).rows[0].result;
  const sticker = async (id = 'fluent-books', requestId = randomUUID(), reply = null) =>
    (await pool.query('SELECT send_direct_message($1,$2,$3,$4,$5,$6,$7,$8) AS result',
      [me, peer, requestId, '', reply, 'sticker', id, 1])).rows[0].result;
  let original;
  await t.test('one versioned reaction per actor, concurrent retry, permission changes and quiet revision catch-up', async () => {
    original = (await send(peer, me, 'React to this older message')).message;
    await send(peer, me, 'Latest message');
    const initial = await summary(), requestId = randomUUID();
    const results = await Promise.all(Array.from({ length: 4 }, () => react(original, '👍🏽', 0, me, requestId)));
    assert.equal(results.filter(r => !r.duplicate).length, 1);
    const reaction = results[0].message;
    assert.equal(reaction.myReactionVersion, 1); assert.equal(reaction.reactions[0].emoji, '👍🏽');
    assert.equal(reaction.version, original.version); assert.ok(reaction.changeRevision > initial.lastRevision);
    const after = await summary();
    assert.equal(after.unreadCount, initial.unreadCount); assert.equal(after.updatedAt, initial.updatedAt);
    assert.equal(after.lastSequence, initial.lastSequence); assert.equal(after.lastMessage.id, initial.lastMessage.id);
    await react(original, '❤️', 1);
    await assert.rejects(react(original, '😂', 1), /Reaction changed/);
    await assert.rejects(react(original, 'arbitrary text', 2), /Invalid reaction/);
    await assert.rejects(react(original, '👍', 0, outsider), /Message unavailable/);
    await react(original, '❤️', 0, peer);
    const chat = require('../../build/main/direct-chat.js');
    const changes = await invoke(chat.rpcGetDirectChat, me, { peerId: peer, changesAfter: initial.lastRevision });
    assert.equal(changes.messages.find(m => m.id === original.id).reactions.length, 2);
    await pool.query('INSERT INTO blocked_users VALUES($1,$2)', [peer, me]);
    await assert.rejects(react(original, '😂', 2), /Chat unavailable/);
    assert.equal((await react(original, null, 2)).message.reactions.length, 1);
    await pool.query('DELETE FROM blocked_users');
    await react(original, '👨‍👩‍👧‍👦', 3);
    const hiddenRequest = randomUUID();
    await react(original, '🎉', 4, me, hiddenRequest);
    await pool.query("SELECT manage_direct_chat($1,$2,$3,$4,'hide_message',NULL,$5)", [me, peer, randomUUID(), (await summary()).stateVersion, original.id]);
    assert.equal((await react(original, '🎉', 4, me, hiddenRequest)).message, null);
    await assert.rejects(react(original, null, 5), /Message unavailable/);
  });
  await t.test('typed sticker identity, safe committed retries after retirement, replies, deletion and hidden projections', async () => {
    const requestId = randomUUID();
    const results = await Promise.all(Array.from({ length: 4 }, () => sticker('fluent-books', requestId)));
    assert.equal(results.filter(r => !r.duplicate).length, 1);
    const message = results[0].message;
    assert.equal(message.kind, 'sticker'); assert.equal(message.body, '');
    assert.equal(message.sticker.id, 'fluent-books'); assert.equal(message.sticker.version, 1);
    assert.match(message.sticker.assetPath, /^\/stickers\/fluent-v1\/books\.png$/);
    await assert.rejects(sticker('https://outside.example/a.png'), /Invalid sticker/);
    const quote = (await send(peer, me, 'Nice sticker', message.id)).message;
    assert.equal(quote.replyTo.kind, 'sticker'); assert.equal(quote.replyTo.sticker.id, message.sticker.id);
    await assert.rejects(pool.query("SELECT mutate_direct_message($1,$2,$3,$4,1,'edit','replacement')", [me, peer, message.id, randomUUID()]), /Sticker cannot be edited/);
    await pool.query("UPDATE direct_chat_stickers SET active=false WHERE id='fluent-books'");
    assert.equal((await sticker('fluent-books', requestId)).message.id, message.id);
    await assert.rejects(sticker('fluent-books'), /Sticker unavailable/);
    await assert.rejects(pool.query("UPDATE direct_chat_stickers SET description_en='Changed' WHERE id='fluent-books'"), /immutable/);
    const chat = require('../../build/main/direct-chat-reading.js');
    const found = await invoke(chat.rpcSearchDirectMessages, me, { peerId: peer, query: 'kitob' });
    assert.ok(found.messages.some(m => m.id === message.id));
    await react(message, '📚', 0);
    await pool.query(readFileSync(__dirname + '/../../migrations/053_moderation_reports.sql', 'utf8'));
    const reports = require('../../build/main/reports.js');
    const reportPayload = { kind: 'player', targetUserId: me, messageId: message.id, requestId: randomUUID(), reasonCode: 'harassment', note: '' };
    const report = await invoke(reports.rpcSubmitReport, peer, reportPayload);
    const evidence = async () => (await pool.query('SELECT context FROM moderation_reports WHERE id=$1', [report.report.id])).rows[0].context;
    const saved = await evidence();
    assert.equal(saved.message.sticker.description.uz, 'kitoblar'); assert.equal(saved.message.reactions.length, 1);
    await pool.query("SELECT mutate_direct_message($1,$2,$3,$4,1,'delete','')", [me, peer, message.id, randomUUID()]);
    const deleted = (await sticker('fluent-books', requestId)).message;
    assert.ok(deleted.deletedAt); assert.equal(deleted.sticker, null); assert.deepEqual(deleted.reactions, []);
    await assert.rejects(react(message, '👍', 1), /Message unavailable/);
    await pool.query("SELECT manage_direct_chat($1,$2,$3,$4,'hide_message',NULL,$5)", [me, peer, randomUUID(), (await summary()).stateVersion, message.id]);
    assert.equal((await sticker('fluent-books', requestId)).message, null);
    const reading = require('../../build/main/direct-chat.js');
    const page = await invoke(reading.rpcGetDirectChat, me, { peerId: peer });
    assert.deepEqual(page.messages.find(m => m.id === quote.id).replyTo, { id: message.id, unavailable: true });
    assert.deepEqual(await evidence(), saved);
    assert.equal((await invoke(reports.rpcSubmitReport, peer, reportPayload)).duplicate, true);
    const expressions = require('../../build/main/direct-chat-expressions.js');
    assert.ok(!(await invoke(expressions.rpcDirectChatStickers, me)).stickers.some(s => s.id === 'fluent-books'));
  });
});
