const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

/** Load pure TypeScript modules, following their actual relative dependencies. */
function loadTs(file, cache = new Map()) {
  file = path.resolve(file);
  if (file.endsWith('.json')) return { default: JSON.parse(fs.readFileSync(file, 'utf8')) };
  if (cache.has(file)) return cache.get(file);
  const exports = {}; cache.set(file,exports);
  const compiled = ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  vm.runInNewContext(compiled,{exports,Intl,Date,require:id=>id.startsWith('.') ? loadTs(path.resolve(path.dirname(file),id+(path.extname(id)?'':'.ts')),cache) : require(id)},{filename:file});
  return exports;
}
module.exports = {loadTs};
