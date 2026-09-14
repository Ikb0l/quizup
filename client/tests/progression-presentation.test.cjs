const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const source = fs.readFileSync(require.resolve('../src/components/progression/presentation.ts'), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const exportsObject = {}; vm.runInNewContext(compiled, { exports: exportsObject });
const { resolveTopicProgress, localized, achievementLabel, safeFrameId, safeCoverId } = exportsObject;
test('recreated category keys use their current UUID and cannot inherit archived topic experience', () => {
  const old = { topicId: 'old-uuid', categoryKey: 'grammar', archived: true, progress: { xp: 9999 } };
  const current = { topicId: 'new-uuid', categoryKey: 'grammar', archived: false, progress: { xp: 120 } };
  assert.equal(resolveTopicProgress([old], 'grammar', 'new-uuid'), undefined);
  assert.equal(resolveTopicProgress([old, current], 'grammar', 'new-uuid'), current);
  assert.equal(resolveTopicProgress([old], 'grammar'), undefined);
  assert.equal(resolveTopicProgress([old], 'old-uuid'), old, 'Explicit archived identity remains inspectable');
});
test('topic templates preserve names, achievement tiers stay distinct and cosmetic assets are allowlisted', () => {
  assert.equal(localized({ en: '{Topic} Explorer', uz: '{topic} tadqiqotchisi' }, 'uz', 'Grammatika'), 'Grammatika tadqiqotchisi');
  assert.notEqual(achievementLabel({ family: 'completed_sessions', threshold: 10, name: { en: 'Regular Learner' } }, 'en'), achievementLabel({ family: 'completed_sessions', threshold: 50, name: { en: 'Regular Learner' } }, 'en'));
  assert.equal(safeFrameId('coral_outline'), 'coral_outline'); assert.equal(safeCoverId('night_library'), 'night_library');
  assert.equal(safeFrameId('https://example.invalid/frame.svg'), null); assert.equal(safeCoverId('../outside'), null);
});
