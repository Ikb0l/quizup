const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const source = fs.readFileSync(require.resolve('../src/lib/gameplay/booleanOptionLabels.ts'), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const exportsObject = {};
vm.runInNewContext(compiled, { exports: exportsObject });
const { localizeBooleanOptions } = exportsObject;

test('Uzbek boolean labels retain true/false answer positions without changing storage', () => {
  const options = ['True', 'False'];
  assert.deepEqual(Array.from(localizeBooleanOptions(options, 'uz')), ['To‘g‘ri', 'Noto‘g‘ri']);
  assert.deepEqual(options, ['True', 'False']);
  assert.deepEqual(Array.from(localizeBooleanOptions(options, 'uz-Latn')), ['To‘g‘ri', 'Noto‘g‘ri']);
});

test('English, MCQ and reading options preserve their authored labels and indices', () => {
  for (const [options, language] of [
    [['True', 'False'], 'en'], [['True', 'False', 'Not Given'], 'uz'],
    [['True', 'False', 'Perhaps', 'Usually'], 'uz'], [['Yes', 'No'], 'uz'],
    [['False', 'True'], 'uz'], [['1', '2', '3', '4'], 'uz'],
  ]) assert.strictEqual(localizeBooleanOptions(options, language), options);
});
