const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const { source, runtime } = require('../helpers/source-sql-runtime.cjs');
const enabled = process.env.TOURNAMENT_SQL_TESTS === '1' && !!process.env.TOURNAMENT_TEST_DATABASE_URL;

function fixture(nk, { mode = 'open', format = 'single_elimination', operations = null, overtime = true, size = 8 } = {}) {
  const event = randomUUID(), category = 'lifecycle_' + randomUUID().replaceAll('-', ''), users = [];
  nk.sqlExec("INSERT INTO categories(category_key,name,category_type,tournament_only) VALUES($1,$1,'normal',true)", [category]);
  nk.sqlExec(`INSERT INTO questions(category,difficulty,question_text,options,correct_index)
    SELECT $1,'easy','Lifecycle question '||n,'["A","B","C","D"]',0 FROM generate_series(1,100)n`, [category]);
  for (let i=0;i<Math.max(size,12);i++) {
    const id = randomUUID(); users.push(id);
    nk.sqlExec('INSERT INTO users(id,username) VALUES($1,$2)', [id,'lifecycle_'+id.replaceAll('-','')]);
    nk.sqlExec(`INSERT INTO storage(collection,key,user_id,value,version) VALUES('player_data','global_mmr',$1,$2,'v1')`,[id,JSON.stringify({ mmr: 1500+i,telegramId: 997711+i })]);
  }
  nk.sqlExec("INSERT INTO verified_auth_identities(user_id,provider,custom_id,telegram_id) VALUES($1,'telegram','telegram_997711',997711)",[users[0]]);
  nk.sqlExec("INSERT INTO admin_users(telegram_id,admin_level,is_active) VALUES(997711,'super_admin',true) ON CONFLICT(telegram_id) DO UPDATE SET admin_level='super_admin',is_active=true");
  const rules = mode === 'open' ? {} : { reservedSlots: mode === 'selected' ? 8 : 2, acceptBy: new Date(Date.now()+3600000).toISOString(), checkInDeadline: new Date(Date.now()+7200000).toISOString() };
  nk.sqlExec(`INSERT INTO tournaments(id,name,format,bracket_size,category,registration_start,registration_end,tournament_start,created_by,status,
    eligibility_mode,qualification_rules,min_mmr,max_mmr,seeding_mode,bot_policy,best_of_by_round,question_count,overtime_enabled,rewards,operations_policy)
    VALUES($1,'Lifecycle fixture',$2,$9,$3,now()-interval '1 hour',now()+interval '3 hours',now()+interval '4 hours',$4,'registration',
    $5,$6,1000,2000,'random_opening_round','{"enabled":false,"fillOnStart":false,"replaceMissingBeforeMatch":false}',
    '{"winners":[1,1,1],"losers":[1,1,1,1],"grandFinal":1}',3,$7,'{"1st":{"competition_points":10},"participant":{}}',$8)`,
    [event,format,category,users[0],mode,JSON.stringify(rules),overtime,operations && JSON.stringify(operations),size]);
  return { event,users,category,size,ctx: { userId: users[0], env: {} } };
}
function admit(nk, f, mode) {
  if (mode === 'open') {
    for (const user of f.users.slice(0,f.size)) nk.sqlExec("INSERT INTO tournament_participants(tournament_id,user_id,mmr_at_registration,status) VALUES($1,$2,1500,'registered')",[f.event,user]);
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
  const start = f => helpers.autoStartTournament(nk,logger,f.event,f.size,eventRow(nk,f.event).format);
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
    const managed = {mode:'live',timezone:'UTC',windowMinutes:90,restMinutes:0,checkinMinutes:0,appealMinutes:0,publication:'automatic'};
    await t.test('active invitations persist through acceptance until check-in or decline',()=>isolate(()=>{
      const f=fixture(nk,{mode:'selected'}), user=f.users[1];
      const list=()=>JSON.parse(tournaments.rpcGetMyTournaments({userId:user},logger,nk,'{"filter":"active"}')).tournaments;
      nk.sqlQuery("SELECT admin_tournament_invite($1,$2,$3::uuid[],'invite')",[f.event,f.users[0],[user]]);
      assert.equal(list()[0].invitation.canAccept,true);
      nk.sqlQuery("SELECT tournament_invitation_respond($1,$2,'accept')",[f.event,user]);
      assert.equal(list()[0].invitation.canCheckIn,true);
      nk.sqlQuery("SELECT tournament_invitation_respond($1,$2,'decline')",[f.event,user]);
      assert.equal(list().length,0);
    }));
    for (const [reason,score] of [['all_disconnected',900],['media_unavailable',0]]) {
      await t.test(`${reason} cannot advance a paused bracket or collide with a completed replacement`,()=>isolate(()=>{
        const progression=source(path.resolve(__dirname,'../../src/main/progression/sources.ts'));
        const service=source(path.resolve(__dirname,'../../src/main/progression/service.ts'));
        const recovery=source(path.resolve(__dirname,'../../src/main/progression/recovery.ts'));
        const review=source(path.resolve(__dirname,'../../src/main/match-review.ts'));
        const f=fixture(nk);admit(nk,f,'open');start(f);
        const m=ready(f.event)[0], a=m.player1_user;
        const b=nk.sqlQuery('SELECT user_id FROM tournament_participants WHERE id=$1',[m.player2_participant_id])[0].user_id;
        const runtimeId=randomUUID()+'.nakama', nextId=randomUUID()+'.nakama';
        nk.sqlExec("UPDATE tournament_matches SET status='in_progress',nakama_match_id=$2 WHERE id=$1",[m.id,runtimeId]);
        nk.sqlExec("UPDATE tournaments SET status='paused' WHERE id=$1",[f.event]);
        nk.sqlExec('UPDATE progression_control SET capture_enabled=true,apply_enabled=true,cohort_percent=100,starts_at=NULL WHERE singleton');
        const questions=nk.sqlQuery('SELECT id,question_text AS "questionText",options,correct_index AS "correctIndex" FROM questions WHERE category=$1 ORDER BY id LIMIT 7',[f.category]);
        const player=(id,points)=>({oderId:id,username:'Player',score:points,mmr:1000,
          answers:questions.map((q,i)=>({questionIndex:i,answerIndex:0,correct:true,timeMs:1000}))});
        const state={phase:'ended',matchId:runtimeId,isTournament:true,tournamentMatchId:m.id,tournamentId:f.event,
          tournamentPlayer1UserId:a,tournamentPlayer2UserId:b,players:{[a]:player(a,score),[b]:player(b,0)},
          questions,questionsAsked:questions.length,revealedQuestionCount:questions.length,category:f.category,
          progressionContext:progression.freezeProgressionContext(nk,logger,m.id),
          progressionCompletedAtMs:Date.now(),lastMatchEnd:{reason,winnerId:null}};
        progression.freezeProgressionQuestions(state,nk,logger);
        const cancelled=progression.buildProgressionSources(state,state.lastMatchEnd,nk);
        assert.ok(cancelled.every(s=>s.facts.tournamentReport===null));
        // Simulate the old format, including its unsafe report. Only these
        // synthetic rows are aged to get past the live worker's grace window.
        cancelled.forEach(s=>{
          s.logicalSourceId='tournament:'+m.id+':game:1';
          s.facts.tournamentReport={ordinal:1,runtimeId,winnerId:null,player1Score:score,player2Score:0};
          s.sourceHash=nk.sha256Hash(JSON.stringify(s.facts));
        });
        const age=matchId=>{
          nk.sqlExec('SET LOCAL session_replication_role=replica');
          nk.sqlExec("UPDATE progression_sources SET captured_at=now()-interval '31 seconds' WHERE match_id=$1",[matchId]);
          nk.sqlExec('SET LOCAL session_replication_role=origin');
        };
        for(const row of service.captureProgressionSources(nk,[],cancelled)) {
          assert.equal(service.applyProgressionSource(nk,row.sourceId).overall.delta,0);
        }
        age(runtimeId);
        assert.equal(recovery.recoverProgressionTournamentReports(nk,logger),0);
        assert.deepEqual(nk.sqlQuery('SELECT status,series_game_count,winner_participant_id FROM tournament_matches WHERE id=$1',[m.id]),
          [{status:'in_progress',series_game_count:0,winner_participant_id:null}]);
        assert.deepEqual(progression.buildProgressionSources({...state,recoveringCompletion:true},state.lastMatchEnd,nk),[]);
        nk.sqlExec('UPDATE tournament_matches SET nakama_match_id=$2 WHERE id=$1',[m.id,nextId]);
        const next={...state,matchId:nextId,lastMatchEnd:{reason:'completed',winnerId:a},players:{[a]:player(a,120),[b]:player(b,80)}};
        const played=progression.buildProgressionSources(next,next.lastMatchEnd,nk);
        const archives=review.buildCompletedMatchArchive(next,next.progressionCompletedAtMs);
        const writes=service.captureProgressionSources(nk,archives,played);
        assert.equal(writes.length,2);
        assert.deepEqual(service.captureProgressionSources(nk,archives,played),writes);
        for(const row of writes) {
          const receipt=service.applyProgressionSource(nk,row.sourceId);
          assert.ok(receipt.overall.delta>0);
          assert.equal(service.applyProgressionSource(nk,row.sourceId).overall.xpAfter,receipt.overall.xpAfter);
        }
        assert.equal(nk.sqlQuery('SELECT * FROM player_match_archive WHERE match_id=$1',[nextId]).length,2);
        assert.equal(nk.sqlQuery("SELECT * FROM progression_sources WHERE match_id=ANY($1) AND last_error='source_hash_conflict'",[[runtimeId,nextId]]).length,0);
        age(nextId);
        assert.equal(recovery.recoverProgressionTournamentReports(nk,logger),1);
        assert.equal(recovery.recoverProgressionTournamentReports(nk,logger),0);
        assert.equal(nk.sqlQuery('SELECT winner_participant_id FROM tournament_matches WHERE id=$1',[m.id])[0].winner_participant_id,m.player1_participant_id);
      }));
    }
    await t.test('a high-volume question does not overflow or roll back its analytics batch',()=>isolate(()=>{
      const f=fixture(nk);
      const questions=nk.sqlQuery('SELECT id FROM questions WHERE category=$1 LIMIT 2',[f.category]);
      nk.sqlExec('UPDATE questions SET times_shown=110000,average_answer_time_ms=20000 WHERE id=$1',[questions[0].id]);
      const match=source(path.resolve(__dirname,'../../src/main/match-helpers.ts'));
      const state={matchId:randomUUID()+'.nakama',questions,questionsAsked:2,timePerQuestionMs:20000,players:{a:{answers:[]}}};
      for(let i=0;i<2;i++) match.updateQuestionAnalytics(nk,logger,state);
      assert.deepEqual(nk.sqlQuery('SELECT times_shown,average_answer_time_ms FROM questions WHERE category=$1 AND times_shown>0 ORDER BY times_shown',[f.category]),[
        {times_shown:1,average_answer_time_ms:20000},{times_shown:110001,average_answer_time_ms:20000}]);
    }));
    await t.test('explicit readmission restores the existing participant to the draw',()=>isolate(()=>{
      const f=fixture(nk,{mode:'selected'}), user=f.users[1];
      const checkIn=()=>{
        nk.sqlQuery("SELECT admin_tournament_invite($1,$2,$3::uuid[],'invite')",[f.event,f.users[0],[user]]);
        nk.sqlQuery("SELECT tournament_invitation_respond($1,$2,'accept')",[f.event,user]);
        nk.sqlQuery('SELECT tournament_invitation_register($1,$2,1500)',[f.event,user]);
      };
      const entry=()=>nk.sqlQuery('SELECT id,status,withdrawn_before_draw FROM tournament_participants WHERE tournament_id=$1 AND user_id=$2',[f.event,user]);
      checkIn();
      const [original]=entry();
      nk.sqlQuery('SELECT withdraw_tournament_invitation_entry($1,$2)',[f.event,user]);
      assert.deepEqual(entry(),[{id:original.id,status:'forfeited',withdrawn_before_draw:true}]);
      checkIn();
      assert.deepEqual(entry(),[{id:original.id,status:'checked_in',withdrawn_before_draw:false}]);
    }));
    for (const mode of ['selected','mixed']) for (const operations of [null, managed]) {
      await t.test(`${mode} ${operations ? 'managed' : 'legacy'} ranks the drawn roster and rewards only real forfeits`,()=>isolate(()=>{
        const f=fixture(nk,{mode,operations});
        nk.sqlExec(`UPDATE tournaments SET rewards='{"participant":{"competition_points":25}}' WHERE id=$1`,[f.event]);
        admit(nk,f,mode);
        // Revoke one additional confirmed place and fill it before the draw.
        nk.sqlQuery("SELECT admin_tournament_invite($1,$2,$3::uuid[],'revoke','Roster change')",[f.event,f.users[0],[f.users[1]]]);
        nk.sqlQuery("SELECT admin_tournament_invite($1,$2,$3::uuid[],'invite')",[f.event,f.users[0],[f.users[11]]]);
        nk.sqlQuery("SELECT tournament_invitation_respond($1,$2,'accept')",[f.event,f.users[11]]);
        nk.sqlQuery('SELECT tournament_invitation_register($1,$2,1500)',[f.event,f.users[11]]);
        start(f);
        const removed=nk.sqlQuery('SELECT user_id FROM tournament_participants WHERE tournament_id=$1 AND withdrawn_before_draw',[f.event]);
        assert.equal(removed.length,mode==='selected'?2:3);
        for (const {user_id} of removed) {
          const view=JSON.parse(experience.rpcGetCurrentTournamentAction({userId:user_id},logger,nk,'{}'));
          assert.equal(view.action.kind,'none');
        }
        const m=ready(f.event)[0];
        if (operations) {
          // Manual start precedes this synthetic event's published playing windows.
          nk.sqlExec(`UPDATE tournament_matches SET window_opens_at=now(),window_closes_at=now()+interval '2 hours',ready_at=now() WHERE tournament_id=$1`,[f.event]);
          nk.sqlQuery("SELECT tournament_operations_departure($1,$2,'forfeited',$3,'Withdrew from play')",[f.event,m.player1_participant_id,f.users[0]]);
        } else {
          nk.sqlExec("UPDATE tournament_participants SET status='forfeited' WHERE id=$1",[m.player1_participant_id]);
          experience.resolvePlayableTournamentMatchesWithInactiveParticipants(nk,logger,f.event);
        }
        finish(f);
        const ranked=nk.sqlQuery('SELECT user_id,final_placement FROM tournament_participants WHERE tournament_id=$1 AND final_placement IS NOT NULL ORDER BY final_placement',[f.event]);
        assert.deepEqual(ranked.map(p=>p.final_placement),[1,2,3,4,5,6,7,8]);
        assert.ok(removed.every(p=>!ranked.some(row=>row.user_id===p.user_id)));
        assert.deepEqual(nk.sqlQuery('SELECT user_id,points FROM tournament_competition_point_grants WHERE tournament_id=$1',[f.event]),[{user_id:m.player1_user,points:25}]);
        if(operations) assert.equal(nk.sqlQuery('SELECT jsonb_array_length(standings) n FROM tournament_publications WHERE tournament_id=$1',[f.event])[0].n,8);
      }));
    }
    for (const [bracket,round,slot] of [['winners',2,2],['losers',1,1],['grand_final',8,1]]) {
      await t.test(`bot substitution survives repeated maintenance in ${bracket} round ${round}`,()=>isolate(()=>{
        const format=bracket==='winners'?'single_elimination':'double_elimination';
        const f=fixture(nk,{format});admit(nk,f,'open');
        nk.sqlExec(`UPDATE tournaments SET bot_policy='{"enabled":true,"fillOnStart":false,"replaceMissingBeforeMatch":true}' WHERE id=$1`,[f.event]);
        start(f);
        let m;
        for(let i=0;i<20;i++){
          const games=ready(f.event);
          m=games.find(item=>item.bracket_type===bracket && item.round_number===round);
          if (m || !games.length) break;
          play(games[0]);
        }
        assert.ok(m);
        const key='player'+slot+'_participant_id', original=m[key];
        nk.sqlExec("UPDATE tournament_participants SET status='forfeited' WHERE id=$1",[original]);
        const bots=source(path.resolve(__dirname,'../../src/main/tournament-bots.ts'));
        const change=bots.replaceParticipantInPendingOrReadyMatchWithBot(nk,logger,f.event,original);
        assert.ok(change.replaced);
        for(let i=0;i<3;i++) advance.runTournamentMaintenanceCycle(nk,logger,f.event);
        const actual=ready(f.event).find(item=>item.id===m.id);
        assert.equal(actual[key],change.botParticipantId);
        assert.equal(actual['replaced_'+key],original);
        assert.equal(experience.resolvePlayableTournamentMatchesWithInactiveParticipants(nk,logger,f.event),0);
        // A reviewed replay can clear a feeder. A subsequent reassignment
        // must not revive the old replacement.
        nk.sqlExec('UPDATE tournament_matches SET status=\'pending\','+key+'=NULL WHERE id=$1',[m.id]);
        assert.equal(nk.sqlQuery('SELECT replaced_'+key+' AS prior FROM tournament_matches WHERE id=$1',[m.id])[0].prior,null);
      }));
    }
    await t.test('ready toggles do not renew the attendance deadline or leave pending ties on cancellation',()=>isolate(()=>{
      const f=fixture(nk);admit(nk,f,'open');start(f);
      const m=ready(f.event)[0];
      nk.sqlExec("UPDATE tournament_matches SET ready_at=now()-interval '59 seconds' WHERE id=$1",[m.id]);
      const stamp=()=>nk.sqlQuery('SELECT ready_at FROM tournament_matches WHERE id=$1',[m.id])[0].ready_at;
      const original=stamp();
      for (const flag of [true,false,true,false]) {
        experience.rpcTournamentReadyCheck({userId:m.player1_user},logger,nk,JSON.stringify({tournamentId:f.event,matchId:m.id,ready:flag}));
        assert.equal(stamp(),original);
      }
      nk.sqlExec("UPDATE tournament_matches SET status='tiebreak_pending' WHERE id=$1",[m.id]);
      for(let i=0;i<2;i++) nk.sqlQuery('SELECT * FROM cancel_tournament($1)',[f.event]);
      assert.deepEqual(nk.sqlQuery("SELECT status,forfeit_reason FROM tournament_matches WHERE id=$1",[m.id]),[{status:'forfeit',forfeit_reason:'tournament_cancelled'}]);
      assert.equal(nk.sqlQuery(`SELECT id FROM tournament_matches WHERE tournament_id=$1 AND status IN ('pending','ready','in_progress','tiebreak_pending')`,[f.event]).length,0);
    }));
    await t.test('managed runtime loss with more than 25 stale games preserves every attempt for review',()=>isolate(()=>{
      const f=fixture(nk,{operations:managed,size:64});admit(nk,f,'open');start(f);
      const games=ready(f.event).slice(0,26).map(m=>m.id);
      assert.equal(games.length,26);
      nk.sqlExec(`UPDATE tournament_matches SET window_opens_at=now()-interval '3 minutes',window_closes_at=now()+interval '1 hour'
        WHERE id=ANY($1::uuid[])`,[games]);
      nk.sqlExec(`UPDATE tournament_matches SET status='in_progress',started_at=now()-interval '3 minutes',nakama_match_id=id::text||'.missing'
        WHERE id=ANY($1::uuid[])`,[games]);
      nk.sqlExec("UPDATE tournament_matches SET last_activity_at=now()-interval '3 minutes' WHERE id=ANY($1::uuid[])",[games]);
      nk.sqlExec('UPDATE tournament_operations_heartbeat SET last_seen_at=now(),last_success_at=now() WHERE id');
      for(let i=0;i<2;i++) assert.equal(experience.autoForfeitNoShowMatches(nk,logger),true);
      const held=nk.sqlQuery(`SELECT id FROM tournament_matches WHERE id=ANY($1::uuid[]) AND status='in_progress'
        AND operations_hold IS NOT NULL AND nakama_match_id=id::text||'.missing'`,[games]);
      assert.equal(held.length,26);
      assert.equal(nk.sqlQuery("SELECT id FROM tournament_cases WHERE tournament_id=$1 AND status='open' AND kind='technical'",[f.event]).length,26);
    }));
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
