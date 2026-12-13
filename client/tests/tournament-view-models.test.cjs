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

test('selected and mixed entry never infer membership from a matching global rating',()=>{
  for(const eligibilityMode of ['selected','mixed'])assert.equal(viewModelExports.isTournamentEligibleForMmr(tournament({eligibilityMode}),1500),false);
  const invited=tournament({eligibilityMode:'selected',isEligible:false,invitation:{status:'invited'}});
  assert.equal(viewModelExports.getTournamentPrimaryAction(invited,1500).fallbackLabel,'View invitation');
  assert.equal(viewModelExports.canRegisterForTournament(invited,1500),false);
  assert.equal(viewModelExports.getTournamentPrimaryAction({...invited,isEligible:true,invitation:{status:'accepted'}},1500).fallbackLabel,'Check in');
});
test('mixed entry fullness uses the relevant reserved or public allocation',()=>{
  const event=tournament({eligibilityMode:'mixed',isEligible:true,registeredCount:6,entryCapacity:{reservedSlots:2,reservedCount:0,publicSlots:6,publicCount:6}});
  assert.equal(viewModelExports.isTournamentFull(event),true);
  assert.equal(viewModelExports.canJoinTournamentWaitlist(event,1500),true);
  const invited={...event,invitation:{status:'accepted'}};
  assert.equal(viewModelExports.isTournamentFull(invited),false);
  assert.equal(viewModelExports.canRegisterForTournament(invited,1500),true);
});
test('invitation withdrawal follows authoritative deadline and roster availability',()=>{
 const event=tournament({eligibilityMode:'selected',isRegistered:true,invitation:{status:'checked_in',canDecline:false}});
 assert.equal(viewModelExports.canWithdrawFromTournament(event),false);
 assert.equal(viewModelExports.canWithdrawFromTournament({...event,invitation:{status:'checked_in',canDecline:true}}),true);
 assert.equal(viewModelExports.canWithdrawFromTournament({...event,registrationAvailable:false,invitation:{status:'checked_in',canDecline:true}}),false);
});

test('mixed public participants and waiters can withdraw after declining or losing an invitation',()=>{
 for(const status of ['declined','revoked','expired']) {
  const event=tournament({eligibilityMode:'mixed',invitation:{status,canDecline:false}});
  assert.equal(viewModelExports.canWithdrawFromTournament({...event,isRegistered:true}),true,status);
  assert.equal(viewModelExports.canWithdrawFromTournament({...event,waitlistPosition:2}),true,status);
  assert.equal(viewModelExports.canWithdrawFromTournament({...event,isRegistered:true,registrationAvailable:false}),false,status);
  assert.equal(viewModelExports.canWithdrawFromTournament({...event,isRegistered:true,status:'in_progress'}),false,status);
 }
});

test('live and ended events never advertise pending invitations even when an earlier snapshot had action flags',()=>{
 for(const eligibilityMode of ['selected','mixed'])for(const status of ['in_progress','paused','completed','cancelled'])for(const invitationStatus of ['invited','accepted','waitlisted']) {
  const event=tournament({eligibilityMode,status,isEligible:true,invitation:{status:invitationStatus,canAccept:true,canCheckIn:true,canDecline:true}});
  assert.equal(viewModelExports.getTournamentInvitationState(event),status==='cancelled'?'revoked':'expired');
  assert.notEqual(viewModelExports.getTournamentPrimaryAction(event,1500).labelKey,'tournamentInvitations.viewInvitation');
  assert.equal(viewModelExports.canRegisterForTournament(event,1500),false);
  assert.equal(viewModelExports.canJoinTournamentWaitlist(event,1500),false);
  assert.equal(viewModelExports.canWithdrawFromTournament({...event,isRegistered:true}),false);
 }
});

test('invitation copy identifies pending and required entry without bracket or MMR labels',()=>{
  const pending=tournament({eligibilityMode:'selected',isEligible:false,eligibilityReason:'invitation_pending',invitation:{status:'invited'}});
  const pendingCopy=viewModelExports.getTournamentInvitationNotice(pending);
  assert.equal(pendingCopy.titleKey,'tournamentInvitations.yourInvitation');
  assert.equal(pendingCopy.messageKey,'tournamentInvitations.invited');
  assert.equal(pendingCopy.badgeKey,'tournamentInvitations.yourInvitation');
  assert.equal(pendingCopy.badgeVariant,'primary');
  const required=viewModelExports.getTournamentInvitationNotice({...pending,invitation:null,eligibilityReason:'invitation_required'});
  assert.equal(required.titleKey,'tournamentInvitations.selected');assert.equal(required.messageKey,'tournamentInvitations.required');
  assert.equal(viewModelExports.canRegisterForTournament(pending,1500),false);
  assert.equal(viewModelExports.getTournamentPrimaryAction(pending,1500).kind,'view');
});
test('invitation copy follows accepted/full and ended states while mixed public rating stays separate',()=>{
  const event=tournament({eligibilityMode:'selected',isEligible:true,invitation:{status:'accepted'}});
  assert.equal(viewModelExports.getTournamentInvitationNotice(event).titleKey,'tournamentInvitations.checkInBy');
  assert.equal(viewModelExports.getTournamentInvitationNotice({...event,registeredCount:8}).messageKey,'tournamentInvitations.acceptedFull');
  assert.equal(viewModelExports.getTournamentPrimaryAction({...event,registeredCount:8},1500).labelKey,'tournamentInvitations.checkInWaitlist');
  for(const status of ['expired','declined','revoked'])assert.equal(viewModelExports.getTournamentInvitationNotice({...event,invitation:{status}}).messageKey,'tournamentInvitations.'+status);
  assert.equal(viewModelExports.getTournamentInvitationNotice({...event,eligibilityMode:'mixed',eligibilityReason:'rating_outside_range',invitation:{status:'declined'}}),null);
  assert.equal(viewModelExports.getTournamentInvitationNotice(tournament({eligibilityMode:'mmr_range',isEligible:false})),null);
});

test('pending invitations stay in My tournaments through acceptance and use server check-in flags', () => {
  for (const eligibilityMode of ['selected', 'mixed']) {
    const event = tournament({ eligibilityMode, invitation: { status: 'invited' }, isEligible: false });
    assert.equal(viewModelExports.isCurrentTournament(event), true);
    assert.equal(viewModelExports.getTournamentAdmissionHint(event), 'tournamentInvitations.invited');
    assert.equal(viewModelExports.getTournamentPrimaryAction(event, 1000).labelKey, 'tournamentInvitations.viewInvitation');
    event.invitation = { status: 'accepted', canCheckIn: false };
    event.isEligible = true;
    assert.equal(viewModelExports.isCurrentTournament(event), true);
    assert.equal(viewModelExports.canRegisterForTournament(event, 1000), false);
    assert.equal(viewModelExports.canJoinTournamentWaitlist({ ...event, registeredCount: 8 }, 1000), false);
    event.invitation.canCheckIn = true;
    assert.equal(viewModelExports.getTournamentPrimaryAction(event, 1000).labelKey, 'tournamentInvitations.checkIn');
    for (const status of ['declined', 'expired', 'revoked'])
      assert.equal(viewModelExports.isCurrentTournament({ ...event, invitation: { status } }), false);
    assert.equal(viewModelExports.isCurrentTournament({ ...event, status: 'in_progress' }), false);
  }
});

test('terminal qualification status wins over a historical check-in timestamp', () => {
  const event = tournament({ eligibilityMode: 'top_n', qualification: { status: 'reserve', checkedInAt: '2026-01-01' } });
  assert.equal(viewModelExports.hasConfirmedTournamentCheckIn(event), true);
  assert.equal(viewModelExports.isCurrentTournament(event), true);
  assert.equal(viewModelExports.canWithdrawFromTournament(event), true);
  for (const status of ['declined', 'expired']) {
    event.qualification.status = status;
    assert.equal(viewModelExports.hasConfirmedTournamentCheckIn(event), false);
    assert.equal(viewModelExports.isCurrentTournament(event), false);
    assert.equal(viewModelExports.canWithdrawFromTournament(event), false);
    assert.equal(viewModelExports.getTournamentAdmissionHint(event), 'tournaments.qualification.status.' + status);
  }
});
