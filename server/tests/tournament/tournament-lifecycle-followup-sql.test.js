const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const { source, runtime } = require('../helpers/source-sql-runtime.cjs');
const enabled = process.env.TOURNAMENT_SQL_TESTS === '1' && !!process.env.TOURNAMENT_TEST_DATABASE_URL;

function fixture(nk, { mode = 'open', format = 'single_elimination', operations = null, overtime = true } = {}) {
  const event = randomUUID(), category = 'lifecycle_' + randomUUID().replaceAll('-', ''), users = [];
  nk.sqlExec("INSERT INTO categories(category_key,name,category_type,tournament_only) VALUES($1,$1,'normal',true)", [category]);
  nk.sqlExec(`INSERT INTO questions(category,difficulty,question_text,options,correct_index)
    SELECT $1,'easy','Lifecycle question '||n,'["A","B","C","D"]',0 FROM generate_series(1,100)n`, [category]);
  for (let i=0;i<12;i++) {
    const id = randomUUID(); users.push(id);
    nk.sqlExec('INSERT INTO users(id,username) VALUES($1,$2)', [id,'lifecycle_'+id.replaceAll('-','')]);
    nk.sqlExec(`INSERT INTO storage(collection,key,user_id,value,version) VALUES('player_data','global_mmr',$1,$2,'v1')`,[id,JSON.stringify({ mmr: 1500+i,telegramId: 997711+i })]);
  }
  nk.sqlExec("INSERT INTO verified_auth_identities(user_id,provider,custom_id,telegram_id) VALUES($1,'telegram','telegram_997711',997711)",[users[0]]);
  nk.sqlExec("INSERT INTO admin_users(telegram_id,admin_level,is_active) VALUES(997711,'super_admin',true) ON CONFLICT(telegram_id) DO UPDATE SET admin_level='super_admin',is_active=true");
  const rules = mode === 'open' ? {} : { reservedSlots: mode === 'selected' ? 8 : 2, acceptBy: new Date(Date.now()+3600000).toISOString(), checkInDeadline: new Date(Date.now()+7200000).toISOString() };
  nk.sqlExec(`INSERT INTO tournaments(id,name,format,bracket_size,category,registration_start,registration_end,tournament_start,created_by,status,
    eligibility_mode,qualification_rules,min_mmr,max_mmr,seeding_mode,bot_policy,best_of_by_round,question_count,overtime_enabled,rewards,operations_policy)
    VALUES($1,'Lifecycle fixture',$2,8,$3,now()-interval '1 hour',now()+interval '3 hours',now()+interval '4 hours',$4,'registration',
    $5,$6,1000,2000,'random_opening_round','{"enabled":false,"fillOnStart":false,"replaceMissingBeforeMatch":false}',
    '{"winners":[1,1,1],"losers":[1,1,1,1],"grandFinal":1}',3,$7,'{"1st":{"competition_points":10},"participant":{}}',$8)`,
    [event,format,category,users[0],mode,JSON.stringify(rules),overtime,operations && JSON.stringify(operations)]);
  return { event,users,ctx: { userId: users[0], env: {} } };
}
function admit(nk, f, mode) {
  if (mode === 'open') {
    for (const user of f.users.slice(0,8)) nk.sqlExec("INSERT INTO tournament_participants(tournament_id,user_id,mmr_at_registration,status) VALUES($1,$2,1500,'registered')",[f.event,user]);
    return;
  }
  const invited = mode === 'selected' ? f.users.slice(0,9) : f.users.slice(0,3);
  nk.sqlQuery("SELECT admin_tournament_invite($1,$2,$3::uuid[],'invite')",[f.event,f.users[0],invited]);
  for (const user of invited) {
    nk.sqlQuery("SELECT tournament_invitation_respond($1,$2,'accept')",[f.event,user]);
    nk.sqlQuery('SELECT tournament_invitation_register($1,$2,1500)',[f.event,user]);
  }
  nk.sqlQuery("SELECT tournament_invitation_respond($1,$2,'decline')",[f.event,invited[0]]);
  if (mode === 'mixed') {
    for (const user of f.users.slice(3,10)) nk.sqlQuery('SELECT tournament_invitation_register($1,$2,1500)',[f.event,user]);
    nk.sqlQuery('SELECT withdraw_tournament_invitation_entry($1,$2)',[f.event,f.users[3]]);
  }
  assert.equal(nk.sqlQuery("SELECT count(*)::int n FROM tournament_participants WHERE tournament_id=$1 AND status='checked_in'",[f.event])[0].n,8);
}
function eventRow(nk, id) { return nk.sqlQuery('SELECT * FROM tournaments WHERE id=$1',[id])[0]; }
function rejected(nk, action, pattern) {
  nk.sqlExec('SAVEPOINT expected_rejection');
  assert.throws(action, pattern);
  nk.sqlExec('ROLLBACK TO SAVEPOINT expected_rejection');
}

test('real tournament lifecycle with PostgreSQL', { skip: !enabled }, async t => {
  const r = runtime(process.env.TOURNAMENT_TEST_DATABASE_URL), { nk,logger } = r;
  const tournaments = source(path.resolve(__dirname,'../../src/features/tournaments.ts'));
  const helpers = source(path.resolve(__dirname,'../../src/features/helpers.ts'));
  const advance = source(path.resolve(__dirname,'../../src/main/tournament-advance.ts'));
  const experience = source(path.resolve(__dirname,'../../src/features/tournament-experience.ts'));
  const isolate = run => { nk.sqlExec('BEGIN'); const firstLog=r.logs.length; try { run(); } catch (error) { console.error('Lifecycle logs:',JSON.stringify(r.logs.slice(firstLog).filter(l=>l.level==='error'||l.level==='warn'))); throw error; } finally { nk.sqlExec('ROLLBACK'); } };
  const start = f => helpers.autoStartTournament(nk,logger,f.event,8,eventRow(nk,f.event).format);
  const play = match => advance.autoReportTournamentResult(nk,logger,match.id,match.player1_user,3,1,true,true,false,undefined,1);
  const ready = event => nk.sqlQuery(`SELECT m.*,p.user_id player1_user FROM tournament_matches m LEFT JOIN tournament_participants p ON p.id=m.player1_participant_id
    WHERE m.tournament_id=$1 AND m.status='ready' ORDER BY m.round_number,m.match_number`,[event]);
  const finish = f => {
    for (let i=0;i<40 && eventRow(nk,f.event).status==='in_progress';i++) {
      const matches=ready(f.event); if (!matches.length) { advance.runTournamentMaintenanceCycle(nk,logger,f.event); break; }
      play(matches[0]);
    }
    assert.equal(eventRow(nk,f.event).status,'completed');
    assert.ok(eventRow(nk,f.event).finalization_completed_at,'real finalization and reward delivery completed');
  };
  try {
    for (const mode of ['selected','mixed']) for (const method of ['automatic','manual']) {
      await t.test(`${mode} ${method} start includes promoted check-ins and atomic shuffled seeds`,()=>isolate(()=>{
        const f=fixture(nk,{mode}); admit(nk,f,mode);
        const first=nk.sqlQuery("SELECT id FROM tournament_participants WHERE tournament_id=$1 AND status='checked_in' ORDER BY id LIMIT 1",[f.event])[0].id;
        tournaments.rpcAdminUpdateParticipantSeed(f.ctx,logger,nk,JSON.stringify({tournamentId:f.event,participantId:first,newSeed:8}));
        tournaments.rpcAdminShuffleTournamentSeeds(f.ctx,logger,nk,JSON.stringify({tournamentId:f.event}));
        const before=nk.sqlQuery("SELECT id,seed_number FROM tournament_participants WHERE tournament_id=$1 AND status='checked_in' ORDER BY id",[f.event]);
        if(method==='manual') assert.equal(JSON.parse(tournaments.rpcAdminStartTournament(f.ctx,logger,nk,JSON.stringify({tournamentId:f.event}))).success,true);
        else start(f);
        assert.equal(eventRow(nk,f.event).status,'in_progress');
        assert.equal(eventRow(nk,f.event).registered_count,8);
        assert.deepEqual(nk.sqlQuery("SELECT id,seed_number FROM tournament_participants WHERE tournament_id=$1 AND status='active' ORDER BY id",[f.event]),before);
        assert.equal(nk.sqlQuery("SELECT count(*)::int n FROM tournament_matches WHERE tournament_id=$1",[f.event])[0].n,7);
        assert.equal(ready(f.event).length,4);
      }));
    }
    for(const mode of ['selected','mixed']) await t.test(`${mode} start rechecks post-admission account eligibility atomically`,()=>isolate(()=>{
      const f=fixture(nk,{mode});admit(nk,f,mode);
      const user=nk.sqlQuery("SELECT user_id FROM tournament_participants WHERE tournament_id=$1 AND status='checked_in' LIMIT 1",[f.event])[0].user_id;
      nk.sqlExec('UPDATE users SET disable_time=now() WHERE id=$1',[user]);
      rejected(nk,()=>tournaments.rpcAdminStartTournament(f.ctx,logger,nk,JSON.stringify({tournamentId:f.event})),/ineligible/);
      assert.equal(eventRow(nk,f.event).status,'registration');
      assert.equal(nk.sqlQuery('SELECT count(*)::int n FROM tournament_matches WHERE tournament_id=$1',[f.event])[0].n,0);
      assert.equal(nk.sqlQuery("SELECT count(*)::int n FROM tournament_participants WHERE tournament_id=$1 AND status='checked_in'",[f.event])[0].n,8);
    }));
    for(const format of ['single_elimination','double_elimination']) {
      await t.test(`${format} double no-show leaves an empty branch and real remaining games finalize`,()=>isolate(()=>{
        const f=fixture(nk,{format});admit(nk,f,'open');start(f);
        const absent=ready(f.event)[0];
        nk.sqlExec("UPDATE tournament_matches SET ready_at=now()-interval '10 minutes' WHERE id=$1",[absent.id]);
        assert.equal(experience.autoForfeitNoShowMatches(nk,logger),true);
        const settled=nk.sqlQuery('SELECT * FROM tournament_matches WHERE id=$1',[absent.id])[0];
        assert.equal(settled.status,'forfeit');assert.equal(settled.winner_participant_id,null);assert.equal(settled.series_game_count,0);
        assert.equal(settled.forfeit_reason,'double_no_show');
        experience.autoForfeitNoShowMatches(nk,logger);
        assert.equal(experience.resolvePlayableTournamentMatchesWithInactiveParticipants(nk,logger,f.event),0);
        finish(f);
        const removed=nk.sqlQuery('SELECT * FROM tournament_participants WHERE id IN($1,$2)',[absent.player1_participant_id,absent.player2_participant_id]);
        for(const p of removed) { assert.equal(p.status,'forfeited');assert.equal(p.matches_won,0);assert.equal(p.matches_played,0); assert.notEqual(eventRow(nk,f.event).winner_id,p.user_id); }
        assert.equal(nk.sqlQuery('SELECT count(*)::int n FROM tournament_reward_claims WHERE tournament_id=$1 AND user_id=ANY($2::uuid[])',[f.event,removed.map(p=>p.user_id)])[0].n,0);
      }));
      await t.test(`${format} all absent entrants cancel with no champion or awards; retries remain stable`,()=>isolate(()=>{
        const f=fixture(nk,{format});admit(nk,f,'open');start(f);
        nk.sqlExec("UPDATE tournament_matches SET ready_at=now()-interval '10 minutes' WHERE tournament_id=$1 AND status='ready'",[f.event]);
        experience.autoForfeitNoShowMatches(nk,logger);
        assert.equal(eventRow(nk,f.event).status,'cancelled');assert.equal(eventRow(nk,f.event).winner_id,null);
        const snapshot=nk.sqlQuery('SELECT id,status,winner_participant_id,series_game_count FROM tournament_matches WHERE tournament_id=$1 ORDER BY id',[f.event]);
        experience.autoForfeitNoShowMatches(nk,logger);advance.runTournamentMaintenanceCycle(nk,logger,f.event);
        assert.deepEqual(nk.sqlQuery('SELECT id,status,winner_participant_id,series_game_count FROM tournament_matches WHERE tournament_id=$1 ORDER BY id',[f.event]),snapshot);
        assert.equal(nk.sqlQuery('SELECT count(*)::int n FROM tournament_reward_claims WHERE tournament_id=$1',[f.event])[0].n,0);
      }));
    }
    for(const format of ['single_elimination','double_elimination']) {
      await t.test(`${format} inactive-player repair settles removed entrants once and preserves disqualification`,()=>isolate(()=>{
        const f=fixture(nk,{format});admit(nk,f,'open');start(f);
        const m=ready(f.event)[0];
        nk.sqlExec("UPDATE tournament_participants SET status='disqualified' WHERE id=$1",[m.player1_participant_id]);
        nk.sqlExec("UPDATE tournament_participants SET status='forfeited' WHERE id=$1",[m.player2_participant_id]);
        nk.sqlExec("UPDATE tournament_matches SET status='tiebreak_pending' WHERE id=$1",[m.id]);
        assert.equal(experience.resolvePlayableTournamentMatchesWithInactiveParticipants(nk,logger,f.event),1);
        assert.equal(experience.resolvePlayableTournamentMatchesWithInactiveParticipants(nk,logger,f.event),0);
        finish(f);
        assert.equal(nk.sqlQuery('SELECT status FROM tournament_participants WHERE id=$1',[m.player1_participant_id])[0].status,'disqualified');
        assert.equal(nk.sqlQuery('SELECT winner_participant_id FROM tournament_matches WHERE id=$1',[m.id])[0].winner_participant_id,null);
      }));
      await t.test(`${format} final double no-show cancels after played earlier rounds without paying a champion`,()=>isolate(()=>{
        const f=fixture(nk,{format});admit(nk,f,'open');start(f);
        for(let i=0;i<30;i++) {
          const matches=ready(f.event);
          const final=matches.find(m=>format==='double_elimination'?m.bracket_type==='grand_final':m.bracket_type==='winners'&&m.round_number===3);
          if(final) { nk.sqlExec("UPDATE tournament_matches SET ready_at=now()-interval '10 minutes' WHERE id=$1",[final.id]);experience.autoForfeitNoShowMatches(nk,logger);break; }
          assert.ok(matches.length);play(matches[0]);
        }
        assert.equal(eventRow(nk,f.event).status,'cancelled');assert.equal(eventRow(nk,f.event).winner_id,null);
        experience.autoForfeitNoShowMatches(nk,logger);
        assert.equal(nk.sqlQuery('SELECT count(*)::int n FROM tournament_reward_claims WHERE tournament_id=$1',[f.event])[0].n,0);
      }));
    }
    await t.test('empty winners final leaves a live losers champion eligible for a final bye',()=>isolate(()=>{
      const f=fixture(nk,{format:'double_elimination'});admit(nk,f,'open');start(f);
      for(let i=0;i<30;i++) {
        const matches=ready(f.event), final=matches.find(m=>m.bracket_type==='winners'&&m.round_number===3);
        if(final) { nk.sqlExec("UPDATE tournament_matches SET ready_at=now()-interval '10 minutes' WHERE id=$1",[final.id]);experience.autoForfeitNoShowMatches(nk,logger);break; }
        assert.ok(matches.length);play(matches[0]);
      }
      finish(f);
      const final=nk.sqlQuery("SELECT * FROM tournament_matches WHERE tournament_id=$1 AND bracket_type='grand_final'",[f.event])[0];
      assert.equal(final.status,'bye');assert.equal(final.player1_participant_id,null);assert.ok(final.player2_participant_id);
    }));
    await t.test('double elimination last losers round cannot resurrect an earlier winner; sole finalist receives a bye',()=>isolate(()=>{
      const f=fixture(nk,{format:'double_elimination'});admit(nk,f,'open');start(f);
      for(let i=0;i<30;i++) {
        const last=ready(f.event).find(m=>m.bracket_type==='losers'&&m.round_number===4);
        if(last) {
          nk.sqlExec("UPDATE tournament_matches SET ready_at=now()-interval '10 minutes' WHERE id=$1",[last.id]);
          experience.autoForfeitNoShowMatches(nk,logger);
          break;
        }
        const m=ready(f.event)[0];assert.ok(m);play(m);
      }
      assert.equal(eventRow(nk,f.event).status,'completed');
      const final=nk.sqlQuery("SELECT * FROM tournament_matches WHERE tournament_id=$1 AND bracket_type='grand_final'",[f.event])[0];
      assert.equal(final.status,'bye');assert.ok(final.winner_participant_id);assert.equal(final.player2_participant_id,null);
      assert.ok(eventRow(nk,f.event).finalization_completed_at);
    }));
    await t.test('overtime-only admin update revalidates tight calendar and valid changes rebuild it',()=>isolate(()=>{
      const policy={mode:'live',timezone:'UTC',dayStart:'00:00',dayEnd:'23:59',roundsPerDay:3,windowMinutes:5,restMinutes:0,checkinMinutes:0,noShowMinutes:1,disconnectSeconds:30,appealMinutes:0,publication:'automatic',replayBudget:0,outageSeconds:180};
      const f=fixture(nk,{operations:policy,overtime:false});
      const revision=nk.sqlQuery('SELECT revision FROM tournament_operations WHERE tournament_id=$1',[f.event])[0].revision;
      rejected(nk,()=>tournaments.rpcAdminUpdateTournament(f.ctx,logger,nk,JSON.stringify({tournamentId:f.event,expectedRevision:Number(eventRow(nk,f.event).revision),overtimeEnabled:true})),/Round window too short/);
      assert.equal(eventRow(nk,f.event).overtime_enabled,false);
      assert.equal(nk.sqlQuery('SELECT revision FROM tournament_operations WHERE tournament_id=$1',[f.event])[0].revision,revision);
      tournaments.rpcAdminUpdateTournament(f.ctx,logger,nk,JSON.stringify({tournamentId:f.event,expectedRevision:Number(eventRow(nk,f.event).revision),operationsPolicy:{...policy,windowMinutes:30},overtimeEnabled:true}));
      assert.equal(eventRow(nk,f.event).overtime_enabled,true);
      assert.ok(Number(nk.sqlQuery('SELECT revision FROM tournament_operations WHERE tournament_id=$1',[f.event])[0].revision)>Number(revision));
    }));
  } finally { await r.close(); }
});
