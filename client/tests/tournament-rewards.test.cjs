const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const ts = require('typescript');
const exportsObject = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/components/tournament/rewards.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { exports: exportsObject });
const entries = (input) => JSON.parse(JSON.stringify(exportsObject.getTournamentRewardEntries(input)));

test('legacy-only rewards remain visible alongside rating awards in placement order', () => {
  assert.deepEqual(entries({ participant: { coins: 50 }, '2nd': { badge: 'finalist' }, '1st': { mmr_bonus: 100, coins: 2000 } }), [
    { placement: '1st', mmrBonus: 100, coins: 2000, badge: null, order: 1 },
    { placement: '2nd', mmrBonus: 0, coins: 0, badge: 'finalist', order: 2 },
    { placement: 'participant', mmrBonus: 0, coins: 50, badge: null, order: null },
  ]);
});

test('invalid and empty rewards do not render phantom zero MMR prizes', () => {
  assert.deepEqual(entries({ participant: {}, bad: { coins: -1, mmr_bonus: 'bad', badge: ' ' } }), []);
});


test('competition point rewards remain separate from skill rating',()=>{
  const reward=entries({'1st':{competition_points:100}})[0];
  assert.equal(reward.competitionPoints,100);assert.equal(reward.mmrBonus,0);
});
