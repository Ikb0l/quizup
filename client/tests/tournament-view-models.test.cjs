const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const ts = require('typescript');

const source = fs.readFileSync(path.join(__dirname, '../src/components/tournament/viewModels.ts'), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const viewModelExports = {};
class SkewedDate extends Date {
  static now() { return Date.parse('2030-01-01T00:00:00Z'); }
}
vm.runInNewContext(compiled, { exports: viewModelExports, Date: SkewedDate });

const tournament = (extra = {}) => ({
  status: 'registration', registrationAvailable: true, isRegistered: false,
  waitlistPosition: null, participantCount: 7, registeredCount: 7,
  bracketSize: 8, minMmr: 0, maxMmr: 2000,
  registrationStart: '2026-01-01T00:00:00Z', registrationEnd: '2026-01-02T00:00:00Z',
  ...extra,
});

test('server registration availability controls actions despite device clock skew', () => {
  assert.equal(viewModelExports.canRegisterForTournament(tournament(), 1000), true);
  assert.equal(viewModelExports.canRegisterForTournament(tournament({ registrationAvailable: false }), 1000), false);
});

test('full eligible events offer waitlist, and waiting members can leave without joining again', () => {
  assert.equal(viewModelExports.canJoinTournamentWaitlist(tournament({ registeredCount: 8 }), 1000), true);
  assert.equal(viewModelExports.canJoinTournamentWaitlist(tournament({ registeredCount: 8, waitlistPosition: 3 }), 1000), false);
  assert.equal(viewModelExports.canWithdrawFromTournament(tournament({ registeredCount: 8, waitlistPosition: 3 })), true);
  assert.equal(viewModelExports.canJoinTournamentWaitlist(tournament({ registeredCount: 8, registrationAvailable: false }), 1000), false);
});


test('frozen reserve check-in follows server eligibility even with full bracket and a skewed device clock',()=>{
  const event=tournament({eligibilityMode:'top_n',isEligible:true,qualification:{rank:101,status:'reserve'},registeredCount:8,qualificationRules:{checkInDeadline:'2026-01-02'}});
  assert.equal(viewModelExports.canRegisterForTournament(event,1),true);
  assert.equal(viewModelExports.canJoinTournamentWaitlist(event,1),false);
  assert.equal(viewModelExports.getTournamentPrimaryAction(event,1).fallbackLabel,'Confirm check-in');
  assert.equal(viewModelExports.canRegisterForTournament({...event,qualification:{...event.qualification,checkedInAt:'2026-01-01'}},1),false);
  assert.equal(viewModelExports.canRegisterForTournament({...event,registrationAvailable:false},1),false);
});
test('missing explicit topic/top-N eligibility never falls back to profile global MMR',()=>{
  assert.equal(viewModelExports.isTournamentEligibleForMmr(tournament({ratingSource:'topic'}),1800),false);
  assert.equal(viewModelExports.isTournamentEligibleForMmr(tournament({eligibilityMode:'top_n'}),1800),false);
});
