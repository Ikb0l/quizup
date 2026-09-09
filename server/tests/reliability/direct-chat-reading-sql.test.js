const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { chatFixture } = require('./helpers/chat-fixture.cjs');

test('chat search and reading against PostgreSQL', { skip: process.env.RELIABILITY_SQL_TESTS !== '1' }, async t => {
  const { pool, me, peer, outsider, send, summary, invoke } = await chatFixture(t, ['058_direct_chat_organization.sql', '059_direct_chat_expressions.sql']);
  const reading = require('../../build/main/direct-chat-reading.js');
  const chat = require('../../build/main/direct-chat.js');
  const messages = [];
  for (let i = 1; i <= 85; i++) {
    await pool.query('DELETE FROM direct_chat_send_limits');
    messages.push((await send(i % 2 ? peer : me, i % 2 ? me : peer, i % 3 ? 'Other message ' + i : "O‘ZBEK 100%_[x] 🙂 needle " + i)).message);
  }
  await t.test('literal case-insensitive search pages older text and binds its cursor to viewer, conversation and query', async () => {
    const first = await invoke(reading.rpcSearchDirectMessages, me, { peerId: peer, query: 'O‘ZBEK 100%_[x] 🙂', limit: 10 });
    assert.equal(first.messages.length, 10); assert.ok(first.nextCursor);
    assert.equal(first.messages[0].sequence, 84);
    const second = await invoke(reading.rpcSearchDirectMessages, me, { peerId: peer, query: 'o‘zbek 100%_[x] 🙂', limit: 10, cursor: first.nextCursor });
    assert.equal(second.messages.length, 10); assert.ok(second.messages[0].sequence < first.messages.at(-1).sequence);
    await assert.rejects(invoke(reading.rpcSearchDirectMessages, me, { peerId: peer, query: 'different', cursor: first.nextCursor }), /Invalid search cursor/);
    await assert.rejects(invoke(reading.rpcSearchDirectMessages, outsider, { peerId: peer, query: 'needle', cursor: first.nextCursor }), /Invalid search cursor/);
    assert.equal((await invoke(reading.rpcSearchDirectMessages, me, { peerId: peer, query: '%' })).messages.length, 25);
    assert.equal((await invoke(reading.rpcSearchDirectMessages, me, { peerId: peer, query: 'not found' })).messages.length, 0);
    const current = await summary();
    await invoke(chat.rpcManageDirectChat, me, { peerId: peer, requestId: randomUUID(), action: 'hide_message', messageId: messages[2].id, version: current.stateVersion });
    await assert.rejects(invoke(reading.rpcSearchDirectMessages, me, { peerId: peer, query: 'o‘zbek 100%_[x] 🙂', cursor: first.nextCursor }), /Chat changed/);
    const result = await invoke(reading.rpcSearchDirectMessages, me, { peerId: peer, query: 'needle 3' });
    assert.ok(!result.messages.some(m => m.id === messages[2].id));
  });
  await t.test('entry starts at the first visible unread message even beyond the latest page; context cannot disclose hidden/deleted targets', async () => {
    await invoke(chat.rpcReadDirectChat, me, { peerId: peer, sequence: 10 });
    const entry = await invoke(reading.rpcDirectChatContext, me, { peerId: peer, entry: true, anchorId: messages[70].id });
    assert.equal(entry.firstUnreadSequence, 11); assert.equal(entry.targetId, messages[10].id);
    assert.ok(entry.messages.some(m => m.sequence === 11)); assert.ok(entry.nextAfter); assert.equal(entry.readBase, 10);
    const jump = await invoke(reading.rpcDirectChatContext, me, { peerId: peer, messageId: messages[70].id });
    assert.equal(jump.targetId, messages[70].id); assert.ok(jump.nextBefore); assert.equal(jump.readBase, 10);
    assert.equal((await invoke(reading.rpcDirectChatContext, me, { peerId: peer, messageId: messages[2].id })).available, false);
    await assert.rejects(invoke(reading.rpcDirectChatContext, outsider, { peerId: peer, messageId: messages[70].id }), /Chat unavailable/);
    await invoke(chat.rpcMutateDirectMessage, peer, { peerId: me, messageId: messages[70].id, requestId: randomUUID(), action: 'delete', version: 1, body: '' });
    assert.equal((await invoke(reading.rpcDirectChatContext, me, { peerId: peer, messageId: messages[70].id })).available, false);
    await invoke(chat.rpcReadDirectChat, me, { peerId: peer, sequence: 85 });
    const restored = await invoke(reading.rpcDirectChatContext, me, { peerId: peer, entry: true, anchorId: messages[30].id });
    assert.equal(restored.firstUnreadSequence, null); assert.equal(restored.targetId, messages[30].id);
    const latest = await invoke(reading.rpcDirectChatContext, me, { peerId: peer, latest: true });
    assert.equal(latest.range.end, 85); assert.equal(latest.nextAfter, null);
  });
  await t.test('a 20,000-message conversation has measured bounded literal search', async () => {
    const conversation = await summary();
    await pool.query(`INSERT INTO direct_messages(conversation_id,sequence,sender_id,sender_identity,request_id,body,change_revision,original_body_hash)
      SELECT $1,85+i,$2::uuid,jsonb_build_object('userId',$2::uuid::text,'displayName','Friend'),gen_random_uuid(),
        'Long history fixture '||i,100+i,encode(sha256(convert_to('Long history fixture '||i,'UTF8')),'hex') FROM generate_series(1,20000) i`, [conversation.id, peer]);
    await pool.query('UPDATE direct_conversations SET last_sequence=20085,last_revision=20100 WHERE id=$1', [conversation.id]);
    await pool.query('ANALYZE direct_messages');
    const start = performance.now();
    const result = await invoke(reading.rpcSearchDirectMessages, me, { peerId: peer, query: 'no such literal phrase %_[]' });
    const elapsed = performance.now() - start;
    assert.equal(result.messages.length, 0); assert.equal(result.nextCursor, null);
    assert.ok(elapsed < 5000, '20k miss query must complete within 5 seconds on the local test setup');
    const plan = (await pool.query(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) SELECT m.sequence FROM direct_messages m
      WHERE conversation_id=$1 AND direct_message_visible(m,$2) AND m.deleted_at IS NULL
      AND strpos(lower(m.body),$3)>0 ORDER BY m.sequence DESC LIMIT 26`, [conversation.id, me, 'no such literal phrase %_[]'])).rows[0]['QUERY PLAN'][0];
    t.diagnostic(JSON.stringify({ messages: 20085, rpcMilliseconds: Math.round(elapsed), queryMilliseconds: plan['Execution Time'],
      node: plan.Plan['Node Type'], sharedHits: plan.Plan['Shared Hit Blocks'] }));
  });
});
