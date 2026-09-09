const test = require('node:test');
const assert = require('node:assert/strict');
const chat = require('../../build/main/direct-chat.js');
const reading = require('../../build/main/direct-chat-reading.js');
const expressions = require('../../build/main/direct-chat-expressions.js');
const owner = '11111111-1111-1111-1111-111111111111';
const peer = '22222222-2222-2222-2222-222222222222';
const logger = { warn() {} };

test('chat RPCs require authentication and reject owner substitution before accessing private data', () => {
  const nk = { sqlQuery() { assert.fail('must reject before accessing the database'); } };
  for (const fn of [chat.rpcListDirectChats, chat.rpcGetDirectChat, chat.rpcSendDirectMessage, chat.rpcReadDirectChat, chat.rpcMutateDirectMessage, chat.rpcManageDirectChat, chat.rpcDirectChatAlert, reading.rpcSearchDirectMessages, reading.rpcDirectChatContext, expressions.rpcDirectChatStickers, expressions.rpcSetDirectMessageReaction]) {
    assert.throws(() => fn({}, logger, nk, '{}'), /Authentication required/);
    assert.throws(() => fn({ userId: owner }, logger, nk, JSON.stringify({ userId: peer })), /Forbidden/);
    assert.throws(() => fn({ userId: owner }, logger, nk, '[]'), /Invalid chat request/);
  }
});

test('invalid text, identifiers and self messages cannot reach message persistence', () => {
  const nk = { sqlQuery(sql) { assert.match(sql, /^SELECT id FROM users/); return [{ id: owner }]; } };
  for (const body of ['', ' \t\n', 'x'.repeat(2001), '\u0000', '\u0007', {}, null]) {
    assert.throws(() => chat.rpcSendDirectMessage({ userId: owner }, logger, nk,
      JSON.stringify({ peerId: peer, requestId: owner, body })), /Invalid message/);
  }
  for (const peerId of [owner, 'not-a-user', null]) {
    assert.throws(() => chat.rpcSendDirectMessage({ userId: owner }, logger, nk,
      JSON.stringify({ peerId, requestId: owner, body: 'Hello' })), /Invalid chat target/);
  }
  assert.throws(() => chat.beforeNativeChat(), /private messages service/);
});

test('expression requests reject malformed kinds, sticker identities and reactions before persistence', () => {
  const nk = { sqlQuery(sql) { assert.match(sql, /^SELECT id FROM users/); return [{ id: owner }]; } };
  for (const fields of [{ kind: 'image' }, { kind: 'sticker', stickerId: 'https://outside.example/a.png', stickerVersion: 1 },
    { kind: 'sticker', stickerId: 'fluent-books', stickerVersion: -1 }, { kind: 'text', body: 'hi', stickerId: 'fluent-books' }]) {
    assert.throws(() => chat.rpcSendDirectMessage({ userId: owner }, logger, nk,
      JSON.stringify({ peerId: peer, requestId: owner, body: '', ...fields })), /Invalid message/);
  }
  for (const fields of [{ emoji: '' }, { emoji: {} }, { emoji: '👍', version: -1 }, { emoji: 'a'.repeat(65) }]) {
    assert.throws(() => expressions.rpcSetDirectMessageReaction({ userId: owner }, logger, nk,
      JSON.stringify({ peerId: peer, requestId: owner, messageId: owner, version: 0, ...fields })), /Invalid reaction/);
  }
});
