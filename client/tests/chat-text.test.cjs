const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm'), ts = require('typescript');
function load() {
  const path = __dirname + '/../src/lib/chat-text.ts';
  assert.ok(fs.existsSync(path), 'grapheme-safe chat text helper must exist');
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { exports, Intl });
  return exports;
}
test('emoji insertion preserves complete sequences and selections, and rejects an over-limit insertion without changing the draft', () => {
  const { insertChatEmoji } = load(), family = '👨‍👩‍👧‍👦';
  let result = insertChatEmoji('Hello world', 6, 11, '👍🏽');
  assert.equal(result.body, 'Hello 👍🏽'); assert.equal(result.caret, result.body.length);
  result = insertChatEmoji('A' + family + 'B', 3, 3, '🙂');
  assert.equal(result.body, 'A' + family + '🙂B', 'a caret inside a combined sequence moves to its end');
  result = insertChatEmoji('A' + family + 'B', 3, 8, '🇺🇿');
  assert.equal(result.body, 'A🇺🇿B', 'a partial selection replaces the entire combined sequence');
  result = insertChatEmoji('x'.repeat(1995), 1995, 1995, family);
  assert.equal(result, null);
  result = insertChatEmoji('x'.repeat(1996), 1996, 1996, '👍🏽');
  assert.equal(result.body.length, 2000); assert.ok(result.body.endsWith('👍🏽'));
});
test('standalone emoji sizing counts complete graphemes and leaves text messages unchanged', () => {
  const { standaloneEmojiCount } = load();
  for (const body of ['👨‍👩‍👧‍👦', '👍🏽', '🇺🇿', '1️⃣']) assert.equal(standaloneEmojiCount(body), 1, body);
  assert.equal(standaloneEmojiCount('🙂 ❤️ 👍🏿'), 3);
  for (const body of ['', 'hello 🙂', '123', '🙂🙂🙂🙂🙂', '\u200d', '\ufe0f']) assert.equal(standaloneEmojiCount(body), 0, body);
});
