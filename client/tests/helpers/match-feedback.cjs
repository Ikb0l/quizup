// Load the actual pure shared contract without requiring a prior server build.
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const source = fs.readFileSync(require.resolve('../../../server/src/shared/match-feedback.ts'), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const loaded = {};
vm.runInNewContext(compiled, { exports: loaded });
module.exports = loaded;
