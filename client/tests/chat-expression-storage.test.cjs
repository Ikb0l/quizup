const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

test('emoji and sticker preferences preserve each other, stay bounded and isolate accounts and storage failures', () => {
  const saved = new Map(), exports = {};
  const localStorage = { getItem: key => saved.get(key) || null, setItem: (key, value) => saved.set(key, value), removeItem: key => saved.delete(key) };
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(__dirname + '/../src/lib/chat-expression-storage.ts', 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { exports, localStorage });
  assert.equal(exports.saveChatExpressionPreferences('first', { recentEmoji: ['👍🏽'], skinTone: 3 }), true);
  const many = Array.from({ length: 65 }, (_, index) => 'sticker-' + index + '@1');
  exports.saveChatExpressionPreferences('first', { recentStickers: many, favoriteStickers: many, lastTab: 'stickers', stickerPack: 'study' });
  const preferences = exports.loadChatExpressionPreferences('first').value;
  assert.equal(preferences.recentEmoji[0], '👍🏽'); assert.equal(preferences.skinTone, 3);
  assert.equal(preferences.recentStickers.length, 30); assert.equal(preferences.favoriteStickers.length, 50);
  assert.equal(preferences.lastTab, 'stickers'); assert.equal(preferences.stickerPack, 'study');
  assert.equal(exports.loadChatExpressionPreferences('second').value.lastTab, 'emoji');
  assert.equal(exports.loadChatExpressionPreferences('second').value.favoriteStickers.length, 0);
  exports.saveChatExpressionPreferences('second', { favoriteStickers: ['fluent-books@1'] });
  exports.clearChatExpressionPreferences('first'); assert.equal(saved.size, 1);
  assert.equal(exports.loadChatExpressionPreferences('second').value.favoriteStickers[0], 'fluent-books@1');
  saved.set('bk-chat-expression:v1:second', '{broken');
  assert.equal(exports.loadChatExpressionPreferences('second').failed, true);
  assert.equal(exports.saveChatExpressionPreferences('second', { skinTone: 0 }), false);
  localStorage.setItem = () => { throw new Error('Storage denied'); };
  assert.equal(exports.saveChatExpressionPreferences('third', { skinTone: 0 }), false);
});
