const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const ts = require('typescript');

const source = fs.readFileSync(
  path.join(__dirname, '../src/components/tournament/joinErrors.ts'),
  'utf8'
);
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const joinErrors = {};
vm.runInNewContext(compiled, { exports: joinErrors });

const t = (key, optionsOrDefault, fallback) => {
  if (typeof optionsOrDefault === 'string') return fallback || optionsOrDefault;
  return optionsOrDefault?.defaultValue || key;
};

test('interrupted tournament recovery is explicit and non-retryable', () => {
  const interrupted = new Error(
    'Game interrupted. The organizer must review the attempt and schedule recovery.'
  );
  assert.equal(joinErrors.isTournamentJoinRecoveryRequired(interrupted), true);
  assert.equal(
    joinErrors.isTournamentJoinRecoveryRequired('Tournament match unavailable: held'),
    true
  );
  assert.equal(
    joinErrors.getTournamentJoinErrorMessage(interrupted, t),
    'Match interrupted. The organizer needs to reopen it.'
  );
  assert.equal(joinErrors.isTournamentJoinRecoveryRequired('Connection dropped'), false);
});

test('recovery copy exists in both supported client languages', () => {
  for (const language of ['en', 'uz']) {
    const locale = JSON.parse(
      fs.readFileSync(path.join(__dirname, `../src/lib/i18n/locales/${language}.json`), 'utf8')
    );
    for (const [, key] of source.matchAll(/'tournaments\.errors\.(\w+)'/g)) {
      assert.ok(locale.tournaments.errors[key], language + ' missing tournament message ' + key);
    }
    assert.equal(typeof locale.tournament2026.readyRecoveryRequired, 'string');
  }
});
