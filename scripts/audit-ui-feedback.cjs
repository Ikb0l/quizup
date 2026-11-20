// Run with node scripts/audit-ui-feedback.cjs after installing server dependencies.
// Each CSV row records one source occurrence, including diagnostics handled before display.
const fs = require('node:fs');
const path = require('node:path');
const ts = require('../server/node_modules/typescript');

const root = path.resolve(__dirname, '..');
const rows = [['App', 'Source', 'Line', 'Use', 'Message or expression']];
const related = /error|fail|unavailab|invalid|expired|denied|conflict|block|interrupt|disconnect|offline|notFound|notAllowed|cannot|couldn.t|tooMany|rateLimit|retry|recover|unable|timed? ?out|required|incorrect|not ready|could not|notice|warning|feedback|success|confirmation|pending|saved|unconfirmed|not found/i;
const feedbackCall = /^(?:toast(?:Error|Warning|Success|Info)|show(?:App)?(?:Alert|Confirm)(?:Dialog)?|(?:set|clear)\w*(?:Error|Warning|Notice)|setMessage|setFieldErrors|getErrorMessage|playerErrorText|adminSignInMessage|operatorReason|authErrorKey|matchErrorCopy|getTournamentJoinErrorMessage)$/;
const feedbackComponent = /(?:Error|Notice|Warning|Toast)(?:Banner|Notice|Text|Container|Screen)?$/;

function record(app, file, line, use, value) {
  rows.push([app, path.relative(root, file), line, use, value.replace(/\s+/g, ' ').trim()]);
}

function scanDictionary(app, file, source) {
  const englishFile = file.replace(/uz\.json$/, 'en.json');
  const english = JSON.parse(englishFile === file ? source : fs.readFileSync(englishFile, 'utf8'));
  function visit(value, reference, keys) {
    if (typeof value === 'string') {
      const key = keys.join('.');
      if (related.test(key) || related.test(value) || (typeof reference === 'string' && related.test(reference))) {
        record(app, file, '', 'translation', key + ' = ' + value);
      }
    } else if (value && typeof value === 'object') {
      for (const [key, child] of Object.entries(value)) visit(child, reference?.[key], [...keys, key]);
    }
  }
  visit(JSON.parse(source), english, []);
}

function scanSource(app, file) {
  const source = fs.readFileSync(file, 'utf8');
  if (file.endsWith('.json')) {
    scanDictionary(app, file, source);
    return;
  }
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  function add(use, node) {
    record(app, file, ast.getLineAndCharacterOfPosition(node.getStart(ast)).line + 1, use, node.getText(ast));
  }
  function visit(node) {
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      const fn = node.expression.getText(ast).split('.').pop();
      if (node.arguments?.length && feedbackCall.test(fn) && !/^(?:null|''|"")$/.test(node.arguments[0].getText(ast))) add(fn, node);
    }
    if (ts.isThrowStatement(node)) add('exception', node);
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const role = node.attributes.properties.find(attribute => ts.isJsxAttribute(attribute) && attribute.name.getText(ast) === 'role');
      if ((role && /alert|status/.test(role.getText(ast))) || feedbackComponent.test(node.tagName.getText(ast))) {
        add('feedback region', node);
        if (ts.isJsxElement(node.parent)) {
          for (const child of node.parent.children) {
            if ((ts.isJsxText(child) || ts.isJsxExpression(child)) && child.getText(ast).trim()) add('displayed text', child);
          }
        }
      }
    }
    if (ts.isJsxExpression(node) && node.expression && (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent))) {
      const expression = node.expression.getText(ast);
      if (expression.length < 350 && related.test(expression)) add('display expression', node.expression);
    }
    if (ts.isStringLiteralLike(node) && related.test(node.text) && node.text.length < 500 &&
        /[\s.]/.test(node.text) && !/[{}]|^\.\.\//.test(node.text) && !ts.isImportDeclaration(node.parent)) add('source literal', node);
    ts.forEachChild(node, visit);
  }
  visit(ast);
}

function walk(app, dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!['test', '__tests__'].includes(entry.name)) walk(app, file);
    } else if (/\.(?:tsx?|json)$/.test(file) && !/\.test[.-]|test-support|\.d\.ts$/.test(file)) {
      scanSource(app, file);
    }
  }
}

for (const app of ['client', 'admin']) walk(app, path.join(root, app, 'src'));
walk('shared', path.join(root, 'lib'));
const quote = value => '"' + String(value).replaceAll('"', '""') + '"';
process.stdout.write(rows.map(row => row.map(quote).join(',')).join('\n') + '\n');
