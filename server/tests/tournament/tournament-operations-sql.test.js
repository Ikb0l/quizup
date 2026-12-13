const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID, createHash } = require('node:crypto');
const { Client } = require('pg');

const url = process.env.TOURNAMENT_TEST_DATABASE_URL;
const enabled = process.env.TOURNAMENT_SQL_TESTS === '1' && Boolean(url);
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

async function fixture(db, policy = {}, format = 'single_elimination', size = 8) {
  const event = randomUUID(), actor = randomUUID(), users = [randomUUID(), randomUUID()];
  const participants = [randomUUID(), randomUUID()];
  await db.query('INSERT INTO users(id,username) SELECT u,\'ops_\'||u::text FROM unnest($1::uuid[]) u', [[actor, ...users]]);
  await db.query('SET LOCAL session_replication_role=replica');
  await db.query(`INSERT INTO tournaments(id,name,format,bracket_size,question_count,time_per_question_ms,
    registration_start,registration_end,tournament_start,status,created_by,total_rounds,best_of_by_round)
    VALUES($1,'Operations test',$2,$3,5,10000,now()-interval '1 hour',now()+interval '30 minutes',now()+interval '1 hour','registration',$4,$5,
    '{"default":1,"winners":[1,3,3],"losers":[1,1,3,3],"grand_final":5}')`, [event,format,size,actor,Math.log2(size)]);
  await db.query('SET LOCAL session_replication_role=origin');
  await db.query(`INSERT INTO tournament_participants(id,tournament_id,user_id,mmr_at_registration,status,seed_number)
    VALUES($1,$3,$4,1000,'active',1),($2,$3,$5,1000,'active',2)`, [...participants,event,...users]);
  const req = { operationId: randomUUID(), tournamentId: event, action: 'configure', expectedRevision: 0, reason: 'Configure test event',
    data: { policy: { mode: 'live', timezone: 'Asia/Tashkent', windowMinutes: 90, restMinutes: 0, checkinMinutes: 0, appealMinutes: 0, ...policy } } };
  await db.query('SELECT tournament_operations_mutate($1,1,true,$2::jsonb,$3)', [actor,JSON.stringify(req),hash(req)]);
  return { event, actor, users, participants };
}
async function runningMatch(db, f, status = 'ready') {
  await db.query('SET LOCAL session_replication_role=replica');
  await db.query("UPDATE tournaments SET status='in_progress' WHERE id=$1",[f.event]);
  await db.query('SET LOCAL session_replication_role=origin');
  const id = randomUUID();
  await db.query(`INSERT INTO tournament_matches(id,tournament_id,round_number,match_number,bracket_type,player1_participant_id,player2_participant_id,status,best_of)
    VALUES($1,$2,1,1,'winners',$3,$4,$5,3)`, [id,f.event,...f.participants,status]);
  return id;
}
async function replayPreview(db,f,id,scope,window) {
  f.replayWindow=window || {opensAt:new Date(Date.now()+60_000).toISOString(),closesAt:new Date(Date.now()+6_060_000).toISOString()};
  return (await db.query('SELECT tournament_replay_impact($1,$2,$3,$4,$5) result',[f.event,id,scope,f.replayWindow.opensAt,f.replayWindow.closesAt])).rows[0].result;
}
async function mutate(db,f,action,data={},reason='Reasoned test action',operationId=randomUUID(),revision) {
  revision ??= Number((await db.query('SELECT revision FROM tournament_operations WHERE tournament_id=$1',[f.event])).rows[0].revision);
  if (['resume_event','recover_outage'].includes(action) && !data.impactHash) {
    const plan=(await db.query('SELECT tournament_operations_recovery_plan($1,$2) result',[f.event,data.extendMinutes])).rows[0].result;
    data={...data,asOf:plan.asOf,impactHash:plan.impactHash};
  }
  if(action==='replay' && f.replayWindow) data={...data,...f.replayWindow};
  const req={operationId,tournamentId:f.event,expectedRevision:revision,action,reason,data};
  const fn=action==='replay'?'tournament_operations_replay':action==='adjudicate'?'tournament_operations_adjudicate':'tournament_operations_mutate';
  return (await db.query('SELECT '+fn+'($1,1,true,$2::jsonb,$3) result',[f.actor,JSON.stringify(req),hash(req)])).rows[0].result;
}
async function rejected(db,fn,pattern) {
  await db.query('SAVEPOINT expected_error');
  await assert.rejects(fn,pattern);
  await db.query('ROLLBACK TO SAVEPOINT expected_error');
}

test('admission gate returns null for null or missing matches', { skip: !enabled }, async () => {
  const db = new Client({ connectionString: url });
  await db.connect();
  try {
    const result = await db.query(
      'SELECT tournament_match_admission(NULL::uuid) AS null_match, tournament_match_admission($1::uuid) AS missing_match',
      [randomUUID()]
    );
    assert.equal(result.rows[0].null_match, null);
    assert.equal(result.rows[0].missing_match, null);
  } finally {
    await db.end();
  }
});
async function openWindow(db,event) {
  await db.query("UPDATE tournament_round_windows SET opens_at=now()-interval '5 minutes',closes_at=now()+interval '2 hours',checkin_at=now()-interval '35 minutes' WHERE tournament_id=$1 AND wave=1",[event]);
  await db.query("UPDATE tournament_matches SET window_opens_at=now()-interval '5 minutes',window_closes_at=now()+interval '2 hours',ready_at=now()-interval '5 minutes' WHERE tournament_id=$1 AND round_number=1 AND bracket_type='winners'",[event]);
}

test('tournament operations: schedules, guards, receipts and support', {skip:!enabled}, async t => {
 const db=new Client({connectionString:url}); await db.connect();
 try {
  for(const [name,run] of [
   ['changing the draw removes obsolete lower and final windows without replacing surviving window IDs',async()=>{
    const f=await fixture(db,{},'double_elimination');
    const windows=async()=> (await db.query('SELECT id,bracket_type FROM tournament_round_windows WHERE tournament_id=$1 ORDER BY round_number',[f.event])).rows;
    const before=await windows();
    assert.ok(before.some(row=>row.bracket_type==='losers'));
    await db.query("UPDATE tournaments SET format='single_elimination' WHERE id=$1",[f.event]);
    const after=await windows();
    assert.equal(after.length,3);
    assert.deepEqual(after,before.filter(row=>row.bracket_type==='winners'));
   }],
   ['an assigned bot and the preferred player identity survive the operations read',async()=>{
    const f=await fixture(db), bot=randomUUID();
    await db.query('INSERT INTO tournament_bot_profiles(id,bot_key,display_name) VALUES($1,$2,$3)',[bot,'bot_'+bot,'Demo bot']);
    await db.query('UPDATE tournament_participants SET user_id=NULL, is_bot=true,bot_profile_id=$1 WHERE id=$2',[bot,f.participants[1]]);
    await db.query(`INSERT INTO storage(collection,key,user_id,value,version) VALUES
      ('player_data','telegram',$1,'{"firstName":"Provider"}','v1'),
      ('player_data','profile_overrides',$1,'{"displayName":"Quiz player"}','v1')`,[f.users[0]]);
    await runningMatch(db,f);
    const view=(await db.query('SELECT tournament_operations_detail($1,$2,true) result',[f.event,f.actor])).rows[0].result;
    const match=view.matches[0];
    assert.deepEqual([match.player1ParticipantId,match.player2ParticipantId],f.participants);
    assert.equal(match.player2Id,null);
    assert.equal(match.player2Name,'Demo bot');
    assert.equal(match.player1Name,'Quiz player');
   }],
   ['configure is atomic and read models are usable',async()=>{
    const f=await fixture(db); const id=await runningMatch(db,f);
    const view=(await db.query('SELECT tournament_operations_detail($1,$2,true) result',[f.event,f.users[0]])).rows[0].result;
    assert.equal(view.enabled,true); assert.equal(view.windows.length,3); assert.equal(view.matches[0].id,id);
    assert.equal(view.matches[0].admission.state,'scheduled'); assert.equal(view.timeline.length,1);
   }],
   ['future windows and holds cannot be bypassed by direct readiness or start',async()=>{
    const f=await fixture(db);const id=await runningMatch(db,f);
    await rejected(db,()=>db.query('UPDATE tournament_matches SET ready_player1=true WHERE id=$1',[id]),/scheduled/);
    await rejected(db,()=>db.query("UPDATE tournament_matches SET status='in_progress' WHERE id=$1",[id]),/scheduled/);
    await openWindow(db,f.event); await mutate(db,f,'hold_match',{matchId:id});
    await rejected(db,()=>db.query("UPDATE tournament_matches SET status='in_progress' WHERE id=$1",[id]),/held/);
    await mutate(db,f,'release_match',{matchId:id});
    await db.query('UPDATE tournament_matches SET ready_player1=true,ready_player2=true WHERE id=$1',[id]);
    await db.query("UPDATE tournament_matches SET status='in_progress',nakama_match_id='runtime-test' WHERE id=$1",[id]);
   }],
   ['operation retries are identical and stale changes fail',async()=>{
    const f=await fixture(db);const id=await runningMatch(db,f);const op=randomUUID();
    const a=await mutate(db,f,'hold_match',{matchId:id},'Review reported connection',op,2);
    const b=await mutate(db,f,'hold_match',{matchId:id},'Review reported connection',op,2);
    assert.deepEqual(a,b);
    await rejected(db,()=>mutate(db,f,'release_match',{matchId:id},'Release reported connection',op,2),/reused/);
    await rejected(db,()=>mutate(db,f,'release_match',{matchId:id},'Release reported connection',randomUUID(),2),/changed/);
    assert.equal(Number((await db.query('SELECT count(*) FROM tournament_operation_receipts WHERE tournament_id=$1',[f.event])).rows[0].count),2);
   }],
   ['day check-in is required and cannot be forged for another day',async()=>{
    const f=await fixture(db,{checkinMinutes:30});const id=await runningMatch(db,f);await openWindow(db,f.event);
    await rejected(db,()=>db.query('UPDATE tournament_matches SET ready_player1=true WHERE id=$1',[id]),/checkin_required/);
    const day=(await db.query("SELECT (opens_at AT TIME ZONE 'Asia/Tashkent')::date::text local_day FROM tournament_round_windows WHERE tournament_id=$1 AND wave=1",[f.event])).rows[0].local_day;
    const req={operationId:randomUUID(),tournamentId:f.event,action:'checkin',data:{date:day}};
    await db.query('SELECT tournament_operations_player($1,$2::jsonb,$3)',[f.users[0],JSON.stringify(req),hash(req)]);
    await db.query('UPDATE tournament_matches SET ready_player1=true WHERE id=$1',[id]);
    await rejected(db,()=>db.query('UPDATE tournament_matches SET ready_player2=true WHERE id=$1',[id]),/checkin_required/);
    req.operationId=randomUUID();req.data.date='2000-01-01';
    await rejected(db,()=>db.query('SELECT tournament_operations_player($1,$2::jsonb,$3)',[f.users[0],JSON.stringify(req),hash(req)]),/not open/);
   }],
   ['disputes block admission and keep evidence private',async()=>{
    const f=await fixture(db);const id=await runningMatch(db,f);await openWindow(db,f.event);
    const req={operationId:randomUUID(),tournamentId:f.event,action:'open_case',data:{matchId:id,kind:'technical',description:'The connection failed before starting',evidence:['https://example.org/evidence']}};
    const support=(await db.query('SELECT tournament_operations_player($1,$2::jsonb,$3) result',[f.users[0],JSON.stringify(req),hash(req)])).rows[0].result;
    await rejected(db,()=>db.query('UPDATE tournament_matches SET ready_player1=true WHERE id=$1',[id]),/disputed/);
    const other=(await db.query('SELECT tournament_operations_detail($1,$2,false) result',[f.event,f.users[1]])).rows[0].result;
    assert.deepEqual(other.cases,[]);
    await mutate(db,f,'resolve_case',{caseId:support.caseId,status:'resolved'},'Connection restored and both players notified');
    await db.query('UPDATE tournament_matches SET ready_player1=true WHERE id=$1',[id]);
   }],
   ['accepted attempts are immutable and game ordinals exceed best-of safely',async()=>{
    const f=await fixture(db);const id=await runningMatch(db,f);await openWindow(db,f.event);
    await db.query('UPDATE tournament_matches SET series_game_count=1,series_wins_player1=1,player1_score=10,player2_score=0 WHERE id=$1',[id]);
    await db.query('UPDATE tournament_matches SET series_game_count=2,player1_score=4,player2_score=4 WHERE id=$1',[id]);
    await db.query('UPDATE tournament_matches SET series_game_count=3 WHERE id=$1',[id]);
    await db.query('UPDATE tournament_matches SET series_game_count=4 WHERE id=$1',[id]);
    assert.equal(Number((await db.query('SELECT count(*) FROM tournament_game_attempts WHERE match_id=$1',[id])).rows[0].count),4);
    await rejected(db,()=>db.query('DELETE FROM tournament_game_attempts WHERE match_id=$1',[id]),/append-only/);
    await rejected(db,()=>db.query('UPDATE tournament_matches SET series_game_count=0 WHERE id=$1',[id]),/cannot decrease/);
   }],
   ['a 128 draw reserves all double elimination and reset windows',async()=>{
    const f=await fixture(db,{},'double_elimination',128);
    await db.query('UPDATE tournaments SET grand_final_reset=true WHERE id=$1',[f.event]);
    const plan=(await db.query("SELECT tournament_operations_calendar($1,'{\"mode\":\"live\",\"windowMinutes\":90}') result",[f.event])).rows[0].result;
    assert.equal(plan.windows.filter(w=>w.bracketType==='winners').length,7);
    assert.equal(plan.windows.filter(w=>w.bracketType==='losers').length,12);
    assert.equal(plan.windows.filter(w=>w.bracketType==='grand_final').length,2);
    assert.equal(plan.windows.at(-1).wave,15);
    assert.deepEqual(plan.windows.filter(w=>w.bracketType==='grand_final').map(w=>w.roundNumber),[20,21]);
    assert.equal(plan.maximumGamesPerPlayer,15*(5+plan.policy.replayBudget));
    assert.equal(plan.questionBudgetPerPlayer,plan.maximumGamesPerPlayer*20);
    await rejected(db,()=>db.query("SELECT tournament_operations_calendar($1,'{\"windowMinutes\":5}')",[f.event]),/too short/);
   }],
   ['multi-day grand finals use engine round identities and follow the losers final',async()=>{
    const f=await fixture(db,{mode:'multi_day',windowMinutes:240,dayStart:'09:00',dayEnd:'21:00',roundsPerDay:1},'double_elimination');
    await db.query('UPDATE tournaments SET grand_final_reset=true WHERE id=$1',[f.event]);
    const first=await runningMatch(db,f),final=randomUUID(),reset=randomUUID();
    await db.query(`INSERT INTO tournament_matches(id,tournament_id,round_number,match_number,bracket_type,player1_participant_id,player2_participant_id,status,best_of)
     VALUES($1,$3,8,1,'grand_final',$4,$5,'ready',5),($2,$3,9,2,'grand_final',NULL,NULL,'pending',5)`,[final,reset,f.event,...f.participants]);
    const windows=(await db.query('SELECT * FROM tournament_round_windows WHERE tournament_id=$1 ORDER BY wave,final_number',[f.event])).rows;
    const loser=windows.find(w=>w.bracket_type==='losers'&&w.round_number===4),gf=windows.find(w=>w.final_number===1),rs=windows.find(w=>w.final_number===2);
    assert.equal(gf.round_number,8);assert.equal(rs.round_number,9);
    assert.ok(gf.opens_at>=loser.closes_at);assert.ok(rs.opens_at>=gf.closes_at);
    const gate=(await db.query('SELECT tournament_match_admission($1) result',[final])).rows[0].result;
    assert.equal(gate.state,'scheduled');assert.equal(Date.parse(gate.opensAt),gf.opens_at.getTime());
    const plan=await replayPreview(db,f,final,'recover',{opensAt:gf.opens_at.toISOString(),closesAt:gf.closes_at.toISOString()});
    assert.equal(plan.allowed,true);assert.ok(plan.schedule.matches.some(m=>m.id===reset));
    const earlier=await replayPreview(db,f,first,'recover',{opensAt:windows[0].opens_at.toISOString(),closesAt:windows[0].closes_at.toISOString()});
    assert.ok(earlier.schedule.matches.some(m=>m.id===final));assert.ok(earlier.schedule.matches.some(m=>m.id===reset));
    await mutate(db,f,'hold_round',{windowId:gf.id});
    assert.equal((await db.query('SELECT tournament_match_admission($1) result',[final])).rows[0].result.state,'held');
    await mutate(db,f,'release_round',{windowId:gf.id});
    const recovery=(await db.query('SELECT tournament_operations_recovery_plan($1,0) result',[f.event])).rows[0].result;
    assert.ok(recovery.matches.some(m=>m.id===final));assert.ok(recovery.matches.some(m=>m.id===reset));
    const movedStart=new Date(rs.opens_at.getTime()+86400_000),movedEnd=new Date(rs.closes_at.getTime()+86400_000);
    await mutate(db,f,'reschedule_round',{windowId:rs.id,opensAt:movedStart.toISOString(),closesAt:movedEnd.toISOString()});
    assert.equal((await db.query('SELECT window_opens_at FROM tournament_matches WHERE id=$1',[reset])).rows[0].window_opens_at.getTime(),movedStart.getTime());
   }],
   ['last-game replay preserves earlier wins and fences the old ordinal',async()=>{
    const f=await fixture(db);const id=await runningMatch(db,f);await openWindow(db,f.event);
    await db.query('UPDATE tournament_matches SET series_game_count=1,series_wins_player1=1,player1_score=10,player2_score=3 WHERE id=$1',[id]);
    await db.query('UPDATE tournament_matches SET series_game_count=2,series_wins_player2=1,player1_score=2,player2_score=8 WHERE id=$1',[id]);
    await db.query('SELECT tournament_operations_recount($1)',[f.event]);
    const impact=await replayPreview(db,f,id,'last_game');
    assert.equal(impact.allowed,true);
    const result=await mutate(db,f,'replay',{matchId:id,scope:'last_game',impactHash:impact.impactHash,
      opensAt:new Date(Date.now()+60_000).toISOString(),closesAt:new Date(Date.now()+6_060_000).toISOString()});
    assert.equal(result.supersededGames,1);
    const m=(await db.query('SELECT * FROM tournament_matches WHERE id=$1',[id])).rows[0];
    assert.equal(m.series_game_count,2);assert.equal(m.series_wins_player1,1);assert.equal(m.series_wins_player2,0);assert.equal(m.attempt_generation,1);
    const p=(await db.query('SELECT total_score FROM tournament_participants WHERE id=$1',[f.participants[0]])).rows[0];assert.equal(p.total_score,10);
    assert.equal(Number((await db.query('SELECT count(*) FROM tournament_game_attempts WHERE match_id=$1',[id])).rows[0].count),2);
   }],
   ['calendar upgrade repairs existing grand-final windows without changing their IDs',async()=>{
    const f=await fixture(db,{mode:'multi_day',windowMinutes:240,dayStart:'09:00',dayEnd:'21:00',roundsPerDay:1},'double_elimination');
    await db.query('UPDATE tournaments SET grand_final_reset=true WHERE id=$1',[f.event]);
    const loser=(await db.query("SELECT * FROM tournament_round_windows WHERE tournament_id=$1 AND bracket_type='losers' AND round_number=4",[f.event])).rows[0];
    const ids=(await db.query("SELECT id FROM tournament_round_windows WHERE tournament_id=$1 AND bracket_type='grand_final' ORDER BY final_number",[f.event])).rows.map(r=>r.id);
    // Reproduce the previous installed calendar, including its overlapping GF1.
    await db.query("UPDATE tournament_round_windows SET round_number=1,wave=4+final_number,opens_at=$2,closes_at=$3,checkin_at=$2 WHERE tournament_id=$1 AND bracket_type='grand_final'",[f.event,loser.opens_at,loser.closes_at]);
    const migration=require('node:fs').readFileSync(require('node:path').join(__dirname,'../../migrations/163_tournament_grand_final_calendar.sql'),'utf8');
    await db.query(migration);
    const repaired=(await db.query("SELECT * FROM tournament_round_windows WHERE tournament_id=$1 AND bracket_type='grand_final' ORDER BY final_number",[f.event])).rows;
    assert.deepEqual(repaired.map(w=>w.id),ids);assert.deepEqual(repaired.map(w=>w.round_number),[8,9]);
    assert.ok(repaired[0].opens_at>=loser.closes_at);assert.ok(repaired[1].opens_at>=repaired[0].closes_at);
    assert.notEqual(repaired[0].opens_at.toISOString().slice(0,10),loser.opens_at.toISOString().slice(0,10));
    await runningMatch(db,f);
    await db.query("INSERT INTO tournament_matches(id,tournament_id,round_number,match_number,bracket_type,status,best_of) VALUES($1,$2,8,1,'grand_final','completed',5)",[randomUUID(),f.event]);
    await db.query(migration);
    const historical=(await db.query('SELECT opens_at,closes_at FROM tournament_round_windows WHERE id=$1',[ids[0]])).rows[0];
    assert.equal(historical.opens_at.getTime(),repaired[0].opens_at.getTime());assert.equal(historical.closes_at.getTime(),repaired[0].closes_at.getTime());
   }],
   ['a downstream correction previews and voids every dependent played series',async()=>{
    const f=await fixture(db);const id=await runningMatch(db,f);await openWindow(db,f.event);
    await mutate(db,f,'adjudicate',{matchId:id,winnerSlot:1,player1Score:10,player2Score:3});
    const uid=randomUUID(),pid=randomUUID(),next=randomUUID();
    await db.query('INSERT INTO users(id,username) VALUES($1,$2)',[uid,'ops_'+uid]);
    await db.query("INSERT INTO tournament_participants(id,tournament_id,user_id,mmr_at_registration,status) VALUES($1,$2,$3,1000,'active')",[pid,f.event,uid]);
    await db.query("INSERT INTO tournament_matches(id,tournament_id,round_number,match_number,bracket_type,player1_participant_id,player2_participant_id,status,best_of) VALUES($1,$2,2,1,'winners',$3,$4,'ready',3)",[next,f.event,f.participants[0],pid]);
    await mutate(db,f,'adjudicate',{matchId:next,winnerSlot:1,player1Score:25,player2Score:9});
    const preview=async scope=>replayPreview(db,f,id,scope);
    assert.equal((await preview('series')).allowed,false);
    const impact=await preview('cascade');assert.equal(impact.allowed,true);assert.equal(impact.matches.length,2);
    const result=await mutate(db,f,'replay',{matchId:id,scope:'cascade',impactHash:impact.impactHash,opensAt:new Date(Date.now()+60_000).toISOString(),closesAt:new Date(Date.now()+6_060_000).toISOString()});
    assert.equal(result.supersededGames,2);
    const m=(await db.query('SELECT status,player1_participant_id,series_game_count FROM tournament_matches WHERE id=$1',[next])).rows[0];
    assert.equal(m.status,'pending');assert.equal(m.player1_participant_id,null);assert.equal(m.series_game_count,1);
    const p=(await db.query('SELECT total_score,matches_won,matches_played,status FROM tournament_participants WHERE id=$1',[f.participants[0]])).rows[0];
    assert.deepEqual(p,{total_score:0,matches_won:0,matches_played:0,status:'active'});
   }],
   ['replay impact is invalidated when a reviewed match changes',async()=>{
    const f=await fixture(db);const id=await runningMatch(db,f);await openWindow(db,f.event);
    const impact=await replayPreview(db,f,id,'series');
    await db.query('UPDATE tournament_matches SET ready_player1=true WHERE id=$1',[id]);
    await rejected(db,()=>mutate(db,f,'replay',{matchId:id,scope:'series',impactHash:impact.impactHash,opensAt:new Date(Date.now()+60_000).toISOString(),closesAt:new Date(Date.now()+6_060_000).toISOString()}),/impact changed|Tournament changed/);
   }],
   ['publication holds finalization and retains versions after correction',async()=>{
    const f=await fixture(db,{publication:'manual'});const id=await runningMatch(db,f);await openWindow(db,f.event);
    await mutate(db,f,'adjudicate',{matchId:id,winnerSlot:1,player1Score:10,player2Score:3});
    assert.equal((await db.query('SELECT * FROM begin_tournament_finalization($1,$2)',[f.event,f.participants[0]])).rowCount,0);
    assert.equal((await db.query('SELECT publication_state FROM tournament_operations WHERE tournament_id=$1',[f.event])).rows[0].publication_state,'provisional');
    await mutate(db,f,'publish');
    assert.equal((await db.query('SELECT * FROM begin_tournament_finalization($1,$2)',[f.event,f.participants[0]])).rowCount,1);
    await db.query('SELECT tournament_operations_publish_snapshot($1)',[f.event]);
    // The runtime records this only after original reward settlement succeeds.
    await db.query('UPDATE tournaments SET finalization_completed_at=now() WHERE id=$1',[f.event]);
    const original=(await db.query('SELECT standings FROM tournament_publications WHERE tournament_id=$1 AND version=1',[f.event])).rows[0].standings;
    const impact=await replayPreview(db,f,id,'cascade');
    await mutate(db,f,'replay',{matchId:id,scope:'cascade',impactHash:impact.impactHash,opensAt:new Date(Date.now()+60_000).toISOString(),closesAt:new Date(Date.now()+6_060_000).toISOString()});
    await mutate(db,f,'adjudicate',{matchId:id,winnerSlot:2,player1Score:1,player2Score:12});
    await db.query('SELECT * FROM begin_tournament_finalization($1,$2)',[f.event,f.participants[1]]);
    await mutate(db,f,'publish');
    await db.query('SELECT * FROM begin_tournament_finalization($1,$2)',[f.event,f.participants[1]]);
    await db.query('SELECT tournament_operations_publish_snapshot($1)',[f.event]);
    const versions=(await db.query('SELECT version,standings FROM tournament_publications WHERE tournament_id=$1 ORDER BY version',[f.event])).rows;
    assert.equal(versions.length,2);assert.deepEqual(versions[0].standings,original);assert.equal(versions[1].standings[0].userId,f.users[1]);
    assert.equal(Number((await db.query('SELECT count(*) FROM tournament_reward_adjustments WHERE tournament_id=$1',[f.event])).rows[0].count),2);
   }],
   ['double absence creates one case and never advances the higher seed',async()=>{
    const f=await fixture(db,{noShowMinutes:1});const id=await runningMatch(db,f);await openWindow(db,f.event);
    await db.query("UPDATE tournament_matches SET ready_at=now()-interval '5 minutes' WHERE id=$1",[id]);
    await db.query('SELECT tournament_operations_maintenance(100)');await db.query('SELECT tournament_operations_maintenance(100)');
    assert.equal((await db.query('SELECT status FROM tournament_matches WHERE id=$1',[id])).rows[0].status,'ready');
    assert.equal(Number((await db.query("SELECT count(*) FROM tournament_cases WHERE match_id=$1 AND kind='attendance'",[id])).rows[0].count),1);
   }],
   ['one ready player wins only after the configured attendance deadline',async()=>{
    const f=await fixture(db,{noShowMinutes:1});const id=await runningMatch(db,f);await openWindow(db,f.event);
    await db.query("UPDATE tournament_matches SET ready_at=now()-interval '5 minutes',ready_player1=true WHERE id=$1",[id]);
    await db.query('SELECT tournament_operations_maintenance(100)');
    const m=(await db.query('SELECT status,winner_participant_id FROM tournament_matches WHERE id=$1',[id])).rows[0];assert.equal(m.status,'completed');assert.equal(m.winner_participant_id,f.participants[0]);
   }],
   ['withdrawal is audited, fences a running game and retains accepted games',async()=>{
    const f=await fixture(db);const id=await runningMatch(db,f);await openWindow(db,f.event);
    await db.query('UPDATE tournament_matches SET series_game_count=1,series_wins_player1=1,player1_score=10,player2_score=3 WHERE id=$1',[id]);
    await db.query("UPDATE tournament_matches SET ready_player1=true,ready_player2=true,status='in_progress',nakama_match_id='departure-runtime' WHERE id=$1",[id]);
    const req={operationId:randomUUID(),tournamentId:f.event,action:'withdraw',data:{reason:'I cannot finish this event today'}};
    const call=()=>db.query('SELECT tournament_operations_player($1,$2::jsonb,$3) result',[f.users[0],JSON.stringify(req),hash(req)]);
    const result=(await call()).rows[0].result;assert.deepEqual(result.runtimeIds,['departure-runtime']);assert.deepEqual((await call()).rows[0].result,result);
    const match=(await db.query('SELECT * FROM tournament_matches WHERE id=$1',[id])).rows[0];
    assert.equal(match.nakama_match_id,null);assert.equal(match.winner_participant_id,f.participants[1]);assert.equal(match.series_game_count,2);
    assert.equal((await db.query('SELECT status FROM tournament_participants WHERE id=$1',[f.participants[0]])).rows[0].status,'forfeited');
    assert.equal(Number((await db.query('SELECT count(*) FROM tournament_game_attempts WHERE match_id=$1',[id])).rows[0].count),2);
   }],
   ['multi-day human-only rules survive later bot-only settings edits',async()=>{
    const f=await fixture(db,{mode:'multi_day',windowMinutes:240});
    await db.query(`UPDATE tournaments SET bot_policy='{"enabled":true,"fillOnStart":true,"replaceMissingBeforeMatch":true}' WHERE id=$1`,[f.event]);
    const row=(await db.query('SELECT bot_policy,operations_policy FROM tournaments WHERE id=$1',[f.event])).rows[0];
    assert.equal(row.operations_policy.mode,'multi_day');
    assert.equal(row.bot_policy.enabled,false);assert.equal(row.bot_policy.fillOnStart,false);assert.equal(row.bot_policy.replaceMissingBeforeMatch,false);
   }],
   ['event roles are scoped and disabled staff lose their authority',async()=>{
    const f=await fixture(db);const id=await runningMatch(db,f);const adminId=randomUUID(),actor=randomUUID(),telegram=981700001;
    await db.query("INSERT INTO admin_users(id,telegram_id,display_name) VALUES($1,$2,'Test referee')",[adminId,telegram]);
    await mutate(db,f,'staff',{adminId,role:'referee'});
    const req={operationId:randomUUID(),tournamentId:f.event,action:'hold_match',reason:'Assigned referee inspecting a report',data:{matchId:id}};
    const call=async()=>{req.expectedRevision=Number((await db.query('SELECT revision FROM tournament_operations WHERE tournament_id=$1',[f.event])).rows[0].revision);return db.query('SELECT tournament_operations_mutate($1,$2,false,$3::jsonb,$4)',[actor,telegram,JSON.stringify(req),hash(req)]);};
    await call();req.operationId=randomUUID();req.action='publish';req.data={};
    await rejected(db,call,/results_manager/);
    await db.query('UPDATE admin_users SET is_active=false WHERE id=$1',[adminId]);req.operationId=randomUUID();req.action='release_match';req.data={matchId:id};
    await rejected(db,call,/referee/);
   }],
   ['question exposure survives an abandoned runtime and excludes duplicate variants',async()=>{
    const f=await fixture(db);const id=await runningMatch(db,f);await openWindow(db,f.event);
    const first=randomUUID(),variant=randomUUID(),fresh=randomUUID();
    for(const [questionId,text] of [[first,'What is six plus seven?'],[variant,'What is six plus seven?'],[fresh,'What is eleven plus twelve?']]) {
     await db.query('INSERT INTO tournament_question_snapshots VALUES($1,$2,$3,1,$4::jsonb)',[f.event,questionId,'private_ops',JSON.stringify({question_text:text,options:['13','23'],correct_index:0,question_type:'mcq'})]);
    }
    await db.query("UPDATE tournament_matches SET ready_player1=true,ready_player2=true,status='in_progress',nakama_match_id='exposure-old' WHERE id=$1",[id]);
    assert.equal((await db.query("SELECT tournament_operations_question($1,'exposure-old',$2) accepted",[id,first])).rows[0].accepted,true);
    assert.equal((await db.query("SELECT tournament_operations_question($1,'wrong-runtime',$2) accepted",[id,fresh])).rows[0].accepted,false);
    assert.deepEqual((await db.query('SELECT tournament_operations_unused_questions($1) result',[id])).rows[0].result,[fresh]);
    await rejected(db,()=>db.query('DELETE FROM tournament_question_exposures WHERE match_id=$1',[id]),/append-only/);
    await db.query("UPDATE tournament_matches SET nakama_match_id='exposure-new' WHERE id=$1",[id]);
    await rejected(db,()=>db.query("SELECT tournament_operations_question($1,'exposure-new',$2)",[id,variant]),/already seen/);
    await db.query('SET LOCAL session_replication_role=replica');
    await db.query('UPDATE tournaments SET content_frozen_at=now() WHERE id=$1',[f.event]);
    await db.query('SET LOCAL session_replication_role=origin');
    const preview=await replayPreview(db,f,id,'recover');assert.equal(preview.allowed,false);assert.match(preview.issue,/frozen question bank/);
    assert.equal(preview.content.freshQuestions,1);
    const issue=(await db.query("SELECT tournament_operations_content_issue($1,'The fresh question bank is exhausted; review without an attendance penalty.','exposure-new') id",[id])).rows[0].id;
    assert.ok(issue);assert.equal((await db.query('SELECT tournament_match_admission($1) result',[id])).rows[0].result.state,'held');

   }],
   ['multi-day calendar uses local hours across midnight and daylight-saving changes',async()=>{
    const settings={bracketSize:128,format:'single_elimination',questionCount:5,timePerQuestionMs:10000,overtimeEnabled:false,bestOfByRound:{default:1},grandFinalReset:false,tournamentStart:'2026-03-07T23:00:00Z'};
    const p={mode:'multi_day',timezone:'America/New_York',dayStart:'09:00',dayEnd:'18:00',roundsPerDay:2,windowMinutes:90,noShowMinutes:1,appealMinutes:0,restMinutes:10};
    const plan=(await db.query('SELECT tournament_operations_calendar_draft($1,$2) result',[settings,p])).rows[0].result;
    assert.equal(new Date(plan.windows[0].opensAt).toISOString(),'2026-03-08T13:00:00.000Z');
    assert.equal(new Date(plan.windows[2].opensAt).toISOString(),'2026-03-09T13:00:00.000Z');
    await rejected(db,()=>db.query('SELECT tournament_operations_next_window($1,90,tournament_operations_policy($2))',['2026-03-08T06:30:00Z',{...p,dayStart:'02:30',dayEnd:'06:00'}]),/daylight-saving/);
   }],
   ['releasing a held round resets readiness without an immediate forfeit',async()=>{
    const f=await fixture(db,{noShowMinutes:1});const id=await runningMatch(db,f);await openWindow(db,f.event);
    const window=(await db.query('SELECT id FROM tournament_round_windows WHERE tournament_id=$1 AND wave=1',[f.event])).rows[0].id;
    await mutate(db,f,'hold_round',{windowId:window});await mutate(db,f,'release_round',{windowId:window});
    await db.query('SELECT tournament_operations_maintenance(100)');
    assert.equal((await db.query('SELECT status FROM tournament_matches WHERE id=$1',[id])).rows[0].status,'ready');
    assert.equal(Number((await db.query('SELECT count(*) FROM tournament_cases WHERE match_id=$1',[id])).rows[0].count),0);
   }],
   ['outage recovery has a preview and preserves multi-day playing hours',async()=>{
    const f=await fixture(db,{mode:'multi_day',windowMinutes:240,dayStart:'09:00',dayEnd:'18:00',roundsPerDay:2});const id=await runningMatch(db,f);await openWindow(db,f.event);
    await db.query("UPDATE tournament_operations SET outage_at=now()-interval '10 minutes',held_reason='Connection outage' WHERE tournament_id=$1",[f.event]);
    const plan=(await db.query('SELECT tournament_operations_recovery_plan($1,15) result',[f.event])).rows[0].result;
    assert.equal(plan.windows.length,3);
    for(const w of plan.windows) {
     const hour=Number(new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Tashkent',hour:'2-digit',hourCycle:'h23'}).format(new Date(w.opensAt)));
     assert.ok(hour>=9 && hour<18);
    }
    await mutate(db,f,'recover_outage',{extendMinutes:15,asOf:plan.asOf,impactHash:plan.impactHash});
    const m=(await db.query('SELECT window_opens_at FROM tournament_matches WHERE id=$1',[id])).rows[0];assert.ok(m.window_opens_at>new Date());
   }],
   ['durable notices follow individual schedules and never duplicate on retries',async()=>{
    const f=await fixture(db,{checkinMinutes:30});const id=await runningMatch(db,f);
    assert.equal((await db.query('SELECT tournament_operations_schedule_notices($1) n',[id])).rows[0].n,6);
    assert.equal((await db.query('SELECT tournament_operations_schedule_notices($1) n',[id])).rows[0].n,0);
    await db.query('SELECT tournament_operations_maintenance(100)');
    for(let attempt=0;attempt<20;attempt++){if(Number((await db.query("SELECT count(*) FROM tournament_operations_outbox WHERE tournament_id=$1 AND kind='pairing' AND delivered_at IS NOT NULL",[f.event])).rows[0].count)===2)break;await db.query('SELECT tournament_operations_maintenance(200)');}
    let inbox=(await db.query("SELECT kind,delivered_at FROM tournament_operations_outbox WHERE tournament_id=$1 ORDER BY kind",[f.event])).rows;
    assert.equal(inbox.filter(n=>n.kind==='pairing' && n.delivered_at).length,2);
    assert.equal(inbox.filter(n=>n.kind==='window_open' && n.delivered_at).length,0);
    await mutate(db,f,'reschedule_match',{matchId:id,opensAt:new Date(Date.now()+3600_000).toISOString(),closesAt:new Date(Date.now()+9600_000).toISOString()});
    await db.query('SELECT tournament_operations_maintenance(100)');
    assert.equal(Number((await db.query("SELECT count(*) FROM tournament_operations_outbox WHERE tournament_id=$1 AND cancelled_at IS NOT NULL",[f.event])).rows[0].count),6);
    const visible=(await db.query("SELECT count(*) FROM notifications n JOIN tournament_operations_outbox o ON o.id=n.id WHERE o.tournament_id=$1 AND o.cancelled_at IS NOT NULL AND(n.expires_at IS NULL OR n.expires_at>now())",[f.event])).rows[0].count;
    assert.equal(Number(visible),0);
    const view=(await db.query('SELECT tournament_operations_detail($1,$2,true) result',[f.event,f.actor])).rows[0].result;
    assert.ok(view.delivery.telegram.pending>0);
   }],
   ['round announcements reach only the assigned audience',async()=>{
    const f=await fixture(db);const id=await runningMatch(db,f);
    const extra=randomUUID();await db.query('INSERT INTO users(id,username) VALUES($1,$2)',[extra,'ops_'+extra]);
    await db.query("INSERT INTO tournament_participants(tournament_id,user_id,mmr_at_registration,status) VALUES($1,$2,1000,'active')",[f.event,extra]);
    const windowId=(await db.query('SELECT id FROM tournament_round_windows WHERE tournament_id=$1 AND wave=1',[f.event])).rows[0].id;
    await mutate(db,f,'announce',{windowId,message:'Round one starts as scheduled'});
    const recipients=(await db.query("SELECT user_id FROM tournament_operations_outbox WHERE tournament_id=$1 AND kind='announce'",[f.event])).rows.map(r=>r.user_id).sort();
    assert.deepEqual(recipients,[...f.users].sort());assert.ok(id);
   }],
   ['replays preview downstream dates within playing hours and bind them to the decision',async()=>{
    const f=await fixture(db,{mode:'multi_day',windowMinutes:120,dayStart:'09:00',dayEnd:'21:00',roundsPerDay:2,restMinutes:10,noShowMinutes:2,disconnectSeconds:60});
    const id=await runningMatch(db,f);await openWindow(db,f.event);
    await mutate(db,f,'adjudicate',{matchId:id,winnerSlot:1});
    const win=(await db.query("SELECT ((current_date+3+time '19:00') AT TIME ZONE 'Asia/Tashkent') starts,((current_date+3+time '21:00') AT TIME ZONE 'Asia/Tashkent') ends")).rows[0];
    const impact=await replayPreview(db,f,id,'series',{opensAt:win.starts.toISOString(),closesAt:win.ends.toISOString()});
    assert.equal(impact.schedule.windows.length,2);
    assert.ok(Date.parse(impact.schedule.windows[0].opensAt)>win.ends.getTime());
    const invalid={...f.replayWindow,closesAt:new Date(win.ends.getTime()+3600_000).toISOString()};
    await rejected(db,()=>replayPreview(db,f,id,'series',invalid),/playing hours/);
    f.replayWindow={opensAt:win.starts.toISOString(),closesAt:win.ends.toISOString()};
    await mutate(db,f,'replay',{matchId:id,scope:'series',impactHash:impact.impactHash,...f.replayWindow});
    const actual=(await db.query('SELECT opens_at FROM tournament_round_windows WHERE id=$1',[impact.schedule.windows[0].id])).rows[0];
    assert.equal(actual.opens_at.toISOString(),new Date(impact.schedule.windows[0].opensAt).toISOString());
   }],
   ['replay preserves the full duration of an individually rescheduled match',async()=>{
    const f=await fixture(db,{mode:'multi_day',windowMinutes:120,dayStart:'09:00',dayEnd:'21:00',roundsPerDay:3,restMinutes:10,noShowMinutes:2,disconnectSeconds:60});
    const id=await runningMatch(db,f);await openWindow(db,f.event);await mutate(db,f,'adjudicate',{matchId:id,winnerSlot:1});
    const next=randomUUID();
    const day=(await db.query("SELECT ((current_date+3+time '09:00') AT TIME ZONE 'Asia/Tashkent') starts")).rows[0].starts;
    await db.query(`INSERT INTO tournament_matches(id,tournament_id,round_number,match_number,bracket_type,status,best_of,window_opens_at,window_closes_at)
      VALUES($1,$2,2,1,'winners','pending',3,$3::timestamptz+interval '1 hour',$3::timestamptz+interval '4 hours')`,[next,f.event,day]);
    const impact=await replayPreview(db,f,id,'series',{opensAt:day.toISOString(),closesAt:new Date(day.getTime()+2*3600_000).toISOString()});
    const moved=impact.schedule.matches.find(m=>m.id===next);
    assert.equal(Date.parse(moved.opensAt),day.getTime()+130*60_000);
    assert.equal(Date.parse(moved.closesAt)-Date.parse(moved.opensAt),3*3600_000);
    await mutate(db,f,'replay',{matchId:id,scope:'series',impactHash:impact.impactHash});
    const actual=(await db.query('SELECT window_opens_at,window_closes_at FROM tournament_matches WHERE id=$1',[next])).rows[0];
    assert.equal(actual.window_closes_at-actual.window_opens_at,3*3600_000);
   }],
   ['replay and outage recovery count later individual matches toward the daily wave limit',async()=>{
    const f=await fixture(db,{mode:'multi_day',windowMinutes:120,dayStart:'09:00',dayEnd:'21:00',roundsPerDay:1,restMinutes:10,noShowMinutes:2,disconnectSeconds:60});
    const id=await runningMatch(db,f);await openWindow(db,f.event);await mutate(db,f,'adjudicate',{matchId:id,winnerSlot:1});
    const next=randomUUID();
    const day=(await db.query("SELECT ((current_date+3+time '09:00') AT TIME ZONE 'Asia/Tashkent') starts")).rows[0].starts;
    await db.query(`INSERT INTO tournament_matches(id,tournament_id,round_number,match_number,bracket_type,status,best_of,window_opens_at,window_closes_at)
      VALUES($1,$2,2,1,'winners','pending',3,$3::timestamptz+interval '3 days',$3::timestamptz+interval '3 days 3 hours')`,[next,f.event,day]);
    const replay=await replayPreview(db,f,id,'series',{opensAt:day.toISOString(),closesAt:new Date(day.getTime()+2*3600_000).toISOString()});
    const recovery=(await db.query('SELECT tournament_operations_recovery_plan($1,0) result',[f.event])).rows[0].result;
    for(const schedule of [replay.schedule,recovery]) {
     const moved=schedule.matches.find(m=>m.id===next);
     const final=schedule.windows.find(w=>w.roundNumber===3);
     assert.equal(Date.parse(moved.closesAt)-Date.parse(moved.opensAt),3*3600_000);
     assert.equal(Date.parse(final.opensAt),day.getTime()+4*24*3600_000);
    }
   }],
   ['using more than the reserved replays requires explicit reviewed acknowledgement',async()=>{
    const f=await fixture(db,{replayBudget:0});const id=await runningMatch(db,f);await openWindow(db,f.event);
    const impact=await replayPreview(db,f,id,'recover');assert.equal(impact.replayReserve.exceeded,true);
    await rejected(db,()=>mutate(db,f,'replay',{matchId:id,scope:'recover',impactHash:impact.impactHash}),/reserved extra games/);
    await mutate(db,f,'replay',{matchId:id,scope:'recover',impactHash:impact.impactHash,acknowledgeReserve:true});
    assert.equal((await replayPreview(db,f,id,'recover')).replayReserve.used,1);
   }],
   ['legacy object best-of configurations retain a conservative content budget',async()=>{
    const f=await fixture(db,{},'double_elimination');
    await db.query(`UPDATE tournaments SET best_of_by_round='{"default":3,"winners":{"1":1,"2":3,"3":5},"losers":{"1":1},"grand_final":5}' WHERE id=$1`,[f.event]);
    const budget=(await db.query('SELECT tournament_operations_content_budget($1) result',[f.event])).rows[0].result;
    assert.equal(budget.maximumGamesPerPlayer,38);assert.equal(budget.sufficientForWorstCase,budget.availableQuestions>=budget.recommendedQuestions);
   }],
   ['a player in another live event cannot start or receive an absence penalty',async()=>{
    const a=await fixture(db),b=await fixture(db);const first=await runningMatch(db,a),second=await runningMatch(db,b);
    await db.query('UPDATE tournament_participants SET user_id=$1 WHERE id=$2',[a.users[0],b.participants[0]]);
    await openWindow(db,a.event);await openWindow(db,b.event);
    await db.query("UPDATE tournament_matches SET ready_player1=true,ready_player2=true,status='in_progress',nakama_match_id='cross-event-runtime' WHERE id=$1",[first]);
    assert.equal((await db.query('SELECT tournament_match_admission($1) result',[second])).rows[0].result.state,'player_busy');
    await rejected(db,()=>db.query("UPDATE tournament_matches SET ready_player1=true WHERE id=$1",[second]),/player_busy/);
    await db.query('SELECT tournament_operations_maintenance(100)');
    assert.equal((await db.query('SELECT status FROM tournament_matches WHERE id=$1',[second])).rows[0].status,'ready');
    assert.equal(Number((await db.query('SELECT count(*) FROM tournament_cases WHERE match_id=$1',[second])).rows[0].count),0);
   }],
   ['worker outage freezes deadlines before processing absent players',async()=>{
    const f=await fixture(db,{noShowMinutes:1});const id=await runningMatch(db,f);await openWindow(db,f.event);
    await db.query("UPDATE tournament_matches SET ready_at=now()-interval '5 minutes' WHERE id=$1",[id]);
    await db.query("UPDATE tournament_operations SET created_at=now()-interval '1 hour' WHERE tournament_id=$1",[f.event]);
    await db.query(`UPDATE tournament_operations_heartbeat SET
      last_seen_at=now()-interval '10 minutes',last_success_at=now()-interval '10 minutes'`);
    await db.query('SELECT tournament_operations_maintenance(100)');
    assert.ok((await db.query('SELECT outage_at FROM tournament_operations WHERE tournament_id=$1',[f.event])).rows[0].outage_at);
    assert.equal(Number((await db.query('SELECT count(*) FROM tournament_cases WHERE match_id=$1',[id])).rows[0].count),0);
    await rejected(db,()=>mutate(db,f,'recover_outage',{extendMinutes:1}),/full outage/);
    await mutate(db,f,'recover_outage',{extendMinutes:15});
    assert.equal((await db.query('SELECT outage_at FROM tournament_operations WHERE tournament_id=$1',[f.event])).rows[0].outage_at,null);
   }],
  ]) await t.test(name,async()=>{await db.query('BEGIN');try{await run();}finally{await db.query('ROLLBACK');}});
 } finally {await db.end();}
});

test('operations review: delayed decisions, schedules and settlement boundaries', {skip:!enabled}, async t => {
 const db=new Client({connectionString:url});await db.connect();
 try {
  for(const [name,run] of [
   ['admin match state does not require the administrator to check in as a player',async()=>{
    const f=await fixture(db,{checkinMinutes:30}),id=await runningMatch(db,f);await openWindow(db,f.event);
    await db.query(`INSERT INTO tournament_day_checkins(tournament_id,user_id,local_date)
      SELECT $1,id,(now() AT TIME ZONE 'Asia/Tashkent')::date FROM unnest($2::uuid[]) id`,[f.event,f.users]);
    const view=(await db.query('SELECT tournament_operations_detail($1,$2,true) result',[f.event,f.actor])).rows[0].result;
    assert.equal(view.matches.find(m=>m.id===id).admission.state,'ready');
   }],
   ['inactive staff assignments can be removed without granting them access',async()=>{
    const f=await fixture(db),adminId=randomUUID();
    await db.query("INSERT INTO admin_users(id,telegram_id,display_name) VALUES($1,981700002,'Inactive referee')",[adminId]);
    await mutate(db,f,'staff',{adminId,role:'referee'});
    await db.query('UPDATE admin_users SET is_active=false WHERE id=$1',[adminId]);
    await mutate(db,f,'staff',{adminId,role:'referee',remove:true});
    assert.equal((await db.query('SELECT * FROM tournament_staff WHERE tournament_id=$1',[f.event])).rowCount,0);
   }],
   ['resuming a reviewed calendar requires the scheduler role',async()=>{
    const f=await fixture(db),adminId=randomUUID();
    await db.query("INSERT INTO admin_users(id,telegram_id,display_name) VALUES($1,981700003,'Referee only')",[adminId]);
    await mutate(db,f,'staff',{adminId,role:'referee'});
    await rejected(db,()=>db.query("SELECT tournament_operations_authorize($1,$2,981700003,false,'resume_event')",[f.event,f.actor]),/scheduler/);
   }],
   ['releasing a future round restores cancelled reminders even if its dates are unchanged',async()=>{
    const f=await fixture(db,{checkinMinutes:30}),id=await runningMatch(db,f);
    const windowId=(await db.query('SELECT id FROM tournament_round_windows WHERE tournament_id=$1 AND wave=1',[f.event])).rows[0].id;
    assert.equal((await db.query('SELECT tournament_operations_schedule_notices($1) n',[id])).rows[0].n,6);
    await mutate(db,f,'hold_round',{windowId});await db.query('SELECT tournament_operations_maintenance(100)');
    await mutate(db,f,'release_round',{windowId});
    assert.equal((await db.query('SELECT tournament_operations_schedule_notices($1) n',[id])).rows[0].n,6);
    assert.equal((await db.query('SELECT tournament_operations_schedule_notices($1) n',[id])).rows[0].n,0);
   }],
   ['closing a blocking case gives both players a fresh attendance clock',async()=>{
    const f=await fixture(db,{noShowMinutes:1}),id=await runningMatch(db,f);await openWindow(db,f.event);
    await db.query("UPDATE tournament_matches SET ready_player1=true,ready_at=now()-interval '5 minutes' WHERE id=$1",[id]);
    const req={operationId:randomUUID(),tournamentId:f.event,action:'open_case',data:{matchId:id,kind:'technical',description:'Connection failed while waiting for the opponent'}};
    const opened=(await db.query('SELECT tournament_operations_player($1,$2,$3) result',[f.users[0],req,hash(req)])).rows[0].result;
    await mutate(db,f,'resolve_case',{caseId:opened.caseId,status:'resolved'});
    await db.query('SELECT tournament_operations_maintenance(100)');
    const m=(await db.query('SELECT status,ready_player1,ready_player2,ready_at>=now() fresh FROM tournament_matches WHERE id=$1',[id])).rows[0];
    assert.deepEqual(m,{status:'ready',ready_player1:false,ready_player2:false,fresh:true});
   }],
   ['an expired case requires rescheduling before attendance is released',async()=>{
    const f=await fixture(db,{noShowMinutes:2}),id=await runningMatch(db,f);await openWindow(db,f.event);
    const caseId=(await db.query(`INSERT INTO tournament_cases(tournament_id,match_id,opened_by,kind,description)
      VALUES($1,$2,$3,'technical','A long interruption needs new playing time') RETURNING id`,[f.event,id,f.users[0]])).rows[0].id;
    await db.query("UPDATE tournament_matches SET window_closes_at=now()+interval '30 seconds' WHERE id=$1",[id]);
    await rejected(db,()=>mutate(db,f,'resolve_case',{caseId,status:'resolved'}),/Reschedule/);
   }],
   ['individual rescheduling cannot overtake an unassigned later round',async()=>{
    const f=await fixture(db,{mode:'multi_day',windowMinutes:120,noShowMinutes:2,disconnectSeconds:60}),id=await runningMatch(db,f);
    const dates=(await db.query("SELECT ((current_date+7+time '09:00') AT TIME ZONE 'Asia/Tashkent') starts,((current_date+7+time '11:00') AT TIME ZONE 'Asia/Tashkent') ends")).rows[0];
    await rejected(db,()=>mutate(db,f,'reschedule_match',{matchId:id,opensAt:dates.starts.toISOString(),closesAt:dates.ends.toISOString()}),/later round|dependent/);
   }],
   ['round rescheduling respects the published daily wave limit',async()=>{
    const f=await fixture(db,{mode:'multi_day',windowMinutes:120,dayEnd:'21:00',roundsPerDay:1,noShowMinutes:2,disconnectSeconds:60});
    const windows=(await db.query('SELECT id,opens_at FROM tournament_round_windows WHERE tournament_id=$1 ORDER BY wave',[f.event])).rows;
    const starts=new Date(windows[1].opens_at.getTime()+8*3600_000),ends=new Date(starts.getTime()+2*3600_000);
    await rejected(db,()=>mutate(db,f,'reschedule_round',{windowId:windows[2].id,opensAt:starts.toISOString(),closesAt:ends.toISOString()}),/daily|waves per day/);
   }],
   ['a replay waits for the original publication and reward settlement to finish',async()=>{
    const f=await fixture(db),id=await runningMatch(db,f);await openWindow(db,f.event);
    await mutate(db,f,'adjudicate',{matchId:id,winnerSlot:1});
    await db.query('SELECT * FROM begin_tournament_finalization($1,$2)',[f.event,f.participants[0]]);
    await mutate(db,f,'publish');await db.query('SELECT * FROM begin_tournament_finalization($1,$2)',[f.event,f.participants[0]]);
    const impact=await replayPreview(db,f,id,'series');
    assert.equal(impact.allowed,false);assert.match(impact.issue,/settlement/);
   }],
   ['a stale automatic finalization cannot publish while a replay is ready',async()=>{
    const f=await fixture(db,{publication:'automatic'}),id=await runningMatch(db,f);await openWindow(db,f.event);
    const result=await db.query('SELECT * FROM begin_tournament_finalization($1,$2)',[f.event,f.participants[0]]);
    assert.equal(result.rowCount,0);
    assert.equal((await db.query('SELECT status FROM tournaments WHERE id=$1',[f.event])).rows[0].status,'in_progress');
    assert.equal((await db.query('SELECT status FROM tournament_matches WHERE id=$1',[id])).rows[0].status,'ready');
   }],
   ['an individual window cannot start the attendance clock before mandatory rest ends',async()=>{
    const f=await fixture(db,{restMinutes:10,noShowMinutes:1,windowMinutes:120}),prior=await runningMatch(db,f);await openWindow(db,f.event);
    await mutate(db,f,'adjudicate',{matchId:prior,winnerSlot:1});
    const uid=randomUUID(),pid=randomUUID(),id=randomUUID();
    await db.query('INSERT INTO users(id,username) VALUES($1,$2)',[uid,'ops_'+uid]);
    await db.query("INSERT INTO tournament_participants(id,tournament_id,user_id,mmr_at_registration,status) VALUES($1,$2,$3,1000,'active')",[pid,f.event,uid]);
    await db.query(`INSERT INTO tournament_matches(id,tournament_id,round_number,match_number,bracket_type,player1_participant_id,player2_participant_id,status,best_of,window_opens_at,window_closes_at,ready_at)
      VALUES($1,$2,2,1,'winners',$3,$4,'ready',3,now()-interval '1 minute',now()+interval '2 hours',now())`,[id,f.event,f.participants[0],pid]);
    assert.equal((await db.query("SELECT ready_at>=now()+interval '10 minutes' protected FROM tournament_matches WHERE id=$1",[id])).rows[0].protected,true);
   }],
   ['holding an event preserves the ongoing game state for reconnecting players',async()=>{
    const f=await fixture(db),id=await runningMatch(db,f);await openWindow(db,f.event);
    await db.query("UPDATE tournament_matches SET ready_player1=true,ready_player2=true,status='in_progress',nakama_match_id='review-reconnect' WHERE id=$1",[id]);
    await mutate(db,f,'hold_event');
    assert.equal((await db.query('SELECT tournament_match_admission($1,$2) result',[id,f.users[0]])).rows[0].result.state,'in_progress');
   }],
   ['provisional standings cannot silently turn a withdrawn winner back into the champion',async()=>{
    const f=await fixture(db),id=await runningMatch(db,f);await openWindow(db,f.event);
    await mutate(db,f,'adjudicate',{matchId:id,winnerSlot:1});
    await db.query('SELECT * FROM begin_tournament_finalization($1,$2)',[f.event,f.participants[0]]);
    await rejected(db,()=>mutate(db,f,'participant',{participantId:f.participants[0],status:'disqualified'}),/reopen|finished/);
   }],
  ]) await t.test(name,async()=>{await db.query('BEGIN');try{await run();}finally{await db.query('ROLLBACK');}});
 } finally {await db.end();}
});

module.exports={fixture,runningMatch,mutate,rejected,openWindow};

// These committed fixtures are confined to the explicitly opted-in disposable
// database; separate connections are necessary to verify actual lock ordering.
test('operations concurrency serializes readiness, operator holds and cross-event starts',{skip:!enabled},async t=>{
 const a=new Client({connectionString:url}),b=new Client({connectionString:url});await a.connect();await b.connect();
 try{
  await a.query("SET statement_timeout='10s'");await b.query("SET statement_timeout='10s'");
  await t.test('a queued readiness request sees the hold committed before it acquires the event lock',async()=>{
   await a.query('BEGIN');const f=await fixture(a);const id=await runningMatch(a,f);await openWindow(a,f.event);await a.query('COMMIT');
   await a.query('BEGIN');await a.query('SELECT id FROM tournaments WHERE id=$1 FOR UPDATE',[f.event]);
   const ready=b.query(`WITH ops_event_lock AS MATERIALIZED(SELECT id FROM tournaments WHERE id=$2 FOR UPDATE)
    UPDATE tournament_matches SET ready_player1=true WHERE id=$1 AND tournament_id IN(SELECT id FROM ops_event_lock)`,[id,f.event]).then(()=>({ok:true}),error=>({error}));
   await mutate(a,f,'hold_match',{matchId:id},'Hold while readiness is queued');await a.query('COMMIT');
   const result=await ready;assert.match(result.error?.message||'',/held/);
   assert.equal((await a.query('SELECT ready_player1 FROM tournament_matches WHERE id=$1',[id])).rows[0].ready_player1,false);
  });
  await t.test('opposite player order in two events permits only one simultaneous official runtime',async()=>{
   await a.query('BEGIN');const f=await fixture(a),g=await fixture(a);const first=await runningMatch(a,f),second=await runningMatch(a,g);
   await a.query('UPDATE tournament_participants SET user_id=CASE WHEN id=$1 THEN $3::uuid ELSE $4::uuid END WHERE id=ANY($2::uuid[])',[g.participants[0],g.participants,f.users[1],f.users[0]]);
   await openWindow(a,f.event);await openWindow(a,g.event);await a.query('COMMIT');
   const start=(db,event,match)=>db.query(`WITH ops_event_lock AS MATERIALIZED(SELECT id FROM tournaments WHERE id=$2 FOR UPDATE)
    UPDATE tournament_matches SET status='in_progress',nakama_match_id=$3,ready_player1=true,ready_player2=true
    WHERE id=$1 AND tournament_id IN(SELECT id FROM ops_event_lock)`,[match,event,'concurrency-'+match]);
   const outcomes=await Promise.allSettled([start(a,f.event,first),start(b,g.event,second)]);
   assert.equal(outcomes.filter(r=>r.status==='fulfilled').length,1);
   assert.match(outcomes.find(r=>r.status==='rejected').reason.message,/player_busy/);
   assert.equal(Number((await a.query("SELECT count(*) FROM tournament_matches WHERE id=ANY($1::uuid[]) AND status='in_progress'",[[first,second]])).rows[0].count),1);
  });
 }finally{await a.query('ROLLBACK').catch(()=>{});await b.query('ROLLBACK').catch(()=>{});await a.end();await b.end();}
});

test('operations maintenance worker resolves deferred departures and remains idempotent', {skip:!enabled}, async () => {
 const db=new Client({connectionString:url});await db.connect();await db.query('BEGIN');
 try {
  // Exercise the worker entry even with no departed entrants: SQL variable/alias
  // conflicts must not silently disable the rest of periodic maintenance.
  assert.ok(Number((await db.query('SELECT tournament_operations_settle_departures(100) n')).rows[0].n)>=0);
  const f=await fixture(db);const id=await runningMatch(db,f);await openWindow(db,f.event);
  await db.query("UPDATE tournament_participants SET status='forfeited' WHERE id=$1",[f.participants[0]]);
  assert.equal(Number((await db.query('SELECT tournament_operations_settle_departures(100) n')).rows[0].n),1);
  const match=(await db.query('SELECT status,winner_participant_id FROM tournament_matches WHERE id=$1',[id])).rows[0];
  assert.equal(match.winner_participant_id,f.participants[1]);assert.ok(['completed','forfeit'].includes(match.status));
  assert.equal(Number((await db.query('SELECT tournament_operations_settle_departures(100) n')).rows[0].n),0);
  assert.equal(Number((await db.query("SELECT count(*) FROM tournament_operation_receipts WHERE tournament_id=$1 AND action='adjudicate'",[f.event])).rows[0].count),1);
 } finally {await db.query('ROLLBACK');await db.end();}
});

test('durable progression commits with results and never acknowledges a newer generation',{skip:!enabled},async()=>{
 const db=new Client({connectionString:url});await db.connect();await db.query('BEGIN');
 try {
  const f=await fixture(db);const id=await runningMatch(db,f);await openWindow(db,f.event);
  await db.query('SAVEPOINT discarded_result');
  await mutate(db,f,'adjudicate',{matchId:id,winnerSlot:1});
  assert.equal((await db.query('SELECT requested_revision>completed_revision pending FROM tournament_progression_work WHERE tournament_id=$1',[f.event])).rows[0].pending,true);
  await db.query('ROLLBACK TO SAVEPOINT discarded_result');
  assert.equal((await db.query('SELECT * FROM tournament_progression_work WHERE tournament_id=$1',[f.event])).rowCount,0);
  await mutate(db,f,'adjudicate',{matchId:id,winnerSlot:1});
  const first=(await db.query('SELECT requested_revision FROM tournament_progression_work WHERE tournament_id=$1',[f.event])).rows[0].requested_revision;
  await db.query('SELECT request_tournament_progression($1)',[f.event]);
  await db.query('UPDATE tournament_progression_work SET completed_revision=$2 WHERE tournament_id=$1',[f.event,first]);
  assert.equal((await db.query('SELECT requested_revision>completed_revision pending FROM tournament_progression_work WHERE tournament_id=$1',[f.event])).rows[0].pending,true);
  await db.query("UPDATE tournament_matches SET last_activity_at=now() WHERE id=$1",[id]);
  assert.equal(Number((await db.query('SELECT requested_revision FROM tournament_progression_work WHERE tournament_id=$1',[f.event])).rows[0].requested_revision),Number(first)+1);
 }finally{await db.query('ROLLBACK');await db.end();}
});
test('worker health separates success, failures, stopped ticks and overdue progression',{skip:!enabled},async()=>{
 const db=new Client({connectionString:url});await db.connect();await db.query('BEGIN');
 try{
  const f=await fixture(db);await runningMatch(db,f);
  const health=async()=>(await db.query('SELECT tournament_operations_worker_health($1) result',[f.event])).rows[0].result;
  await db.query('UPDATE tournament_operations_heartbeat SET last_success_at=NULL,last_error_at=NULL,last_error=NULL');assert.equal((await health()).state,'starting');
  await db.query("UPDATE tournament_operations_heartbeat SET last_success_at=now()-interval '1 second'");assert.equal((await health()).state,'healthy');
  await db.query("UPDATE tournament_operations_heartbeat SET last_error_at=now(),last_error='Simulated unavailable database'");assert.equal((await health()).state,'failed');
  await db.query("UPDATE tournament_operations_heartbeat SET last_error_at=NULL,last_success_at=now()-interval '2 minutes'");assert.equal((await health()).state,'delayed');
  await db.query('UPDATE tournament_operations_heartbeat SET last_success_at=now()');
  await db.query('SELECT request_tournament_progression($1)',[f.event]);
  await db.query("UPDATE tournament_progression_work SET pending_since=now()-interval '2 minutes',last_error='Simulated contention' WHERE tournament_id=$1",[f.event]);
  const delayed=await health();assert.equal(delayed.state,'delayed');assert.equal(delayed.pendingProgression,true);assert.equal(delayed.progressionError,'Simulated contention');
  await db.query('UPDATE tournament_progression_work SET completed_revision=requested_revision,last_error=NULL WHERE tournament_id=$1',[f.event]);assert.equal((await health()).state,'healthy');
  await db.query("UPDATE tournament_operations SET created_at=now()-interval '1 hour' WHERE tournament_id=$1",[f.event]);
  await db.query("UPDATE tournament_operations_heartbeat SET last_seen_at=now(),last_success_at=now()-interval '10 minutes'");
  await db.query('SELECT tournament_operations_maintenance(100)');
  assert.ok((await db.query('SELECT outage_at FROM tournament_operations WHERE tournament_id=$1',[f.event])).rows[0].outage_at,'Failed ticks do not postpone outage protection');
 }finally{await db.query('ROLLBACK');await db.end();}
});

test('advancement SQL cannot overwrite a game or correction committed after its snapshot',{skip:!enabled},async t=>{
 const advance=require('../../build/main/tournament-advance');
 const db=new Client({connectionString:url});await db.connect();
 try{
  for(const name of ['advanceWinnersToNextRound','populateLosersRound','tryCreateGrandFinal','createGrandFinalReset']){
   // Execute the real runtime's UPDATE, after changing the row its preceding
   // SELECT observed. This tests PostgreSQL's conditional write, not a mock.
   const statement=advance[name].toString().match(/var advanced = nk\.sqlExec\(\s*`([\s\S]*?)`/);
   assert.ok(statement,'Runtime advancement UPDATE: '+name);
   for(const change of ['game_started','game_finished','operator_changed_and_restored_status'])await t.test(name+': '+change,async()=>{
    await db.query('BEGIN');
    try{
     const f=await fixture(db);const id=await runningMatch(db,f);await openWindow(db,f.event);
     const before=(await db.query('SELECT * FROM tournament_matches WHERE id=$1',[id])).rows[0];
     const values=name==='advanceWinnersToNextRound'
       ? [...f.participants,'ready',null,f.event,before.round_number,before.match_number,before.bracket_type,before.status,before.operations_revision]
       :name==='populateLosersRound'?[...f.participants,'ready',null,id,before.status,before.operations_revision]
       :name==='tryCreateGrandFinal'?[...f.participants,id,before.status,before.operations_revision,'ready',null]
       :[...f.participants,id,before.status,before.operations_revision];
     if(change==='game_started'){
      await db.query('UPDATE tournament_matches SET ready_player1=true,ready_player2=true WHERE id=$1',[id]);
      await db.query("UPDATE tournament_matches SET status='in_progress',nakama_match_id='live-runtime' WHERE id=$1",[id]);
     }else if(change==='game_finished')await mutate(db,f,'adjudicate',{matchId:id,winnerSlot:1});
     else{await mutate(db,f,'hold_match',{matchId:id});await mutate(db,f,'release_match',{matchId:id});}
     const changed=(await db.query('SELECT to_jsonb(m) row FROM tournament_matches m WHERE id=$1',[id])).rows[0].row;
     const result=await db.query(statement[1],values);assert.equal(result.rowCount,0);
     assert.deepEqual((await db.query('SELECT to_jsonb(m) row FROM tournament_matches m WHERE id=$1',[id])).rows[0].row,changed);
    }finally{await db.query('ROLLBACK');}
   });
  }
 }finally{await db.end();}
});
