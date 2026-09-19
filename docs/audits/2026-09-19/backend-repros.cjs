const assert = require('node:assert/strict');
const ROOT=require('node:path').resolve(__dirname,'../../../server');
const {endMatch, selectQuestionsFromList, updateRecentQuestions}=require(ROOT+'/build/main/match-helpers.js');
const {getRecentQuestionIds}=require(ROOT+'/build/main/match-handlers.js');
const {repairStuckTournamentMatchStarts}=require(ROOT+'/build/features/tournament-experience.js');
const {autoReportTournamentResult}=require(ROOT+'/build/main/tournament-advance.js');
const logger={info(){},warn(){},error(){},debug(){}};
const copy=x=>JSON.parse(JSON.stringify(x));
class NK {
 constructor(){this.data=new Map();this.sql=[];this.mmrWrites=[];}
 storageRead(reads){return reads.flatMap(r=>{const x=this.data.get(r.userId+':'+r.key);return x?[{...r,value:copy(x),version:'v'}]:[]})}
 storageWrite(writes){for(const w of writes){this.data.set(w.userId+':'+w.key,copy(w.value));if(w.key==='global_mmr')this.mmrWrites.push(w.userId)}return []}
 sqlQuery(sql,params=[]){this.sql.push({sql,params});return []}
 sqlExec(sql,params=[]){this.sql.push({sql,params});return {rowsAffected:1}}
 leaderboardRecordWrite(){}
 accountGetId(id){return {user:{userId:id,displayName:id,username:id}}}
}
function player(id,score){return {oderId:id,username:id,score,mmr:1000,rd:350,volatility:.06,globalMmr:1000,globalRd:350,globalVolatility:.06,answers:[{questionIndex:0,answerIndex:0,timeMs:1000,correct:score>0}],streak:score>0?1:0,answeredCurrent:true,connected:true};}
function state(id,opponent='other'){return {phase:'reveal',category:'science',matchId:id,tickRate:10,questionStartTick:0,matchStartTick:0,timePerQuestionMs:15000,currentQuestionIndex:0,questionsAsked:1,revealedQuestionCount:1,questions:[{id:'q1',questionText:'Q?',options:['a','b'],correctIndex:0,explanation:''}],players:{user:player('user',100),[opponent]:player(opponent,0)}};}
const dispatcher={broadcastMessage(){}};
const results={};
{
 const nk=new NK();const a=state('one'),b=state('two','third');
 endMatch(a,150,dispatcher,nk,logger);endMatch(b,150,dispatcher,nk,logger);
 const rating=nk.data.get('user:global_mmr');assert.equal(rating.mmr,1030);assert.equal(rating.wins,2);
 results.parallelMatches={afterTwoWins:rating.mmr,expected:1060,wins:rating.wins};
}
{
 const nk=new NK();const questions=Array.from({length:7},(_,i)=>({id:'q'+i,difficulty:'medium'}));
 updateRecentQuestions(nk,logger,'user','science',questions.map(q=>q.id));
 const excludes=getRecentQuestionIds(nk,logger,['user'],'science');
 const selected=selectQuestionsFromList('science',questions,nk,logger,excludes,7,false);
 updateRecentQuestions(nk,logger,'user','science',[]);
 const retry=selectQuestionsFromList('science',questions,nk,logger,getRecentQuestionIds(nk,logger,['user'],'science'),7,false);
 assert.equal(selected.length,0);assert.equal(retry.length,0);
 results.practiceExhaustion={bank:questions.length,excluded:excludes.length,selected:selected.length,selectedNextAttempt:retry.length};
}
{
 const nk=new NK();let liveChecks=0;nk.matchGet=()=>{liveChecks++;return {size:2}};
 nk.sqlQuery=(sql,params=[])=>sql.includes("INTERVAL '45 seconds'")?[{id:'live',tournament_id:'t',player1_participant_id:'p1',player2_participant_id:'p2',p1_bot:false,p2_bot:false,p1_uid:'u1',p2_uid:'u2',p1_status:'active',p2_status:'active',stale_seconds:60}]:[];
 repairStuckTournamentMatchStarts(nk,logger);
 const reset=nk.sql.find(x=>x.params[0]==='live'&&x.sql.includes("status = 'ready'"));assert.ok(reset);assert.equal(liveChecks,0);
 results.liveTournamentRecovery={livePlayers:2,lastJoinSecondsAgo:60,livenessChecks:liveChecks,resetSql:reset.sql};
}
{
 let row={id:'tm',tournament_id:'t',round_number:1,match_number:1,player1_participant_id:'p1',player2_participant_id:'p2',bracket_type:'winners',status:'in_progress',best_of:3,series_wins_player1:0,series_wins_player2:0,series_game_count:0,player1_id:'human',player2_id:null,player1_is_bot:false,player2_is_bot:true,player1_seed:1,player2_seed:2,player1_losses:0,player2_losses:0,total_rounds:3,format:'single_elimination',bracket_size:8,tournament_status:'in_progress'};
 let selectedWins;
 const nk={sqlQuery(sql,args){if(sql.includes('SELECT tm.id'))return [copy(row)];if(sql.includes('UPDATE tournament_matches')){selectedWins={human:args[2],bot:args[3]};return [{id:'tm'}]}return []},sqlExec(){return {rowsAffected:1}}};
 autoReportTournamentResult(nk,logger,'tm',null,100,0,true,false,false,1);
 assert.equal(selectedWins.human,1);assert.equal(selectedWins.bot,0);
 results.botSurrenderReport={reportedBotWinnerId:null,humanScore:100,botScore:0,seriesWinsAfter:selectedWins};
}
{
 const row={id:'tm',tournament_id:'t',round_number:1,match_number:1,player1_participant_id:'p1',player2_participant_id:'p2',bracket_type:'winners',status:'in_progress',best_of:1,series_wins_player1:0,series_wins_player2:0,series_game_count:0,player1_id:'u1',player2_id:'u2',player1_is_bot:false,player2_is_bot:false,player1_seed:1,player2_seed:2,player1_losses:0,player2_losses:0,total_rounds:3,format:'double_elimination',bracket_size:8,tournament_status:'in_progress'};
 let participantWrites=0;
 const nk={sqlQuery(sql,args){if(sql.includes('SELECT tm.id'))return [copy(row)];if(sql.includes('UPDATE tournament_matches')){row.status='completed';row.series_game_count=1;return [{id:'tm'}]}return []},sqlExec(){participantWrites++;throw new Error('injected network failure after match commit')}};
 assert.throws(()=>autoReportTournamentResult(nk,logger,'tm','u1',100,0,true,false,false,1),/injected/);
 autoReportTournamentResult(nk,logger,'tm','u1',100,0,true,false,false,1);
 assert.equal(participantWrites,1);
 results.partialTournamentResult={matchStatus:row.status,gameCount:row.series_game_count,participantWriteAttempts:participantWrites,retryPerformedParticipantWrites:false};
}

{
 const nk=new NK();const s=state('history-failure');let broadcasts=0;
 const write=nk.storageWrite.bind(nk);
 nk.storageWrite=(writes)=>{if(writes.some(w=>w.key==='match_history'))throw new Error('injected history timeout');return write(writes)};
 assert.throws(()=>endMatch(s,150,{broadcastMessage(){broadcasts++}},nk,logger),/injected history timeout/);
 const {persistCompletedMatchArchive}=require(ROOT+'/build/main/match-history.js');
 persistCompletedMatchArchive(s,nk,logger,151);
 assert.equal(s.phase,'ended');assert.equal(s.lastMatchEnd,undefined);assert.equal(broadcasts,0);
 results.historyFailure={phase:s.phase,winnerRating:nk.data.get('user:global_mmr').mmr,loserRating:nk.data.get('other:global_mmr').mmr,hasResultPayload:!!s.lastMatchEnd,broadcasts,archiveSaved:!!s.archiveSaved};
}
{
 const {rpcRegisterForTournament}=require(ROOT+'/build/features/tournaments.js');
 const nk=new NK();let waitlistWrites=0;
 nk.sqlQuery=(sql,args)=>{if(sql.includes('FROM tournaments t')&&sql.includes('current_count'))return [{id:'t',status:'registration',min_mmr:0,max_mmr:3000,bracket_size:8,current_count:8,registration_start:new Date(Date.now()-10000).toISOString(),registration_end:new Date(Date.now()+10000).toISOString()}];if(sql.includes('INSERT INTO tournament_waitlist'))waitlistWrites++;return []};
 assert.throws(()=>rpcRegisterForTournament({userId:'u'},logger,nk,JSON.stringify({tournamentId:'t'})),/Tournament is full/);
 assert.equal(waitlistWrites,0);results.fullTournamentWaitlist={throws:'Tournament is full',waitlistWrites};
}
{
 const nk=new NK();let currentStatus='in_progress';
 nk.sqlQuery=(sql)=>sql.includes("INTERVAL '45 seconds'")?[{id:'dead',tournament_id:'t',player1_participant_id:'p1',player2_participant_id:'p2',p1_bot:false,p2_bot:false,p1_uid:'u1',p2_uid:'u2',p1_status:'active',p2_status:'active',stale_seconds:601}]:[];
 const exec=nk.sqlExec.bind(nk);nk.sqlExec=(sql,args)=>{if(sql.includes("SET status = 'forfeit'"))currentStatus='forfeit';return exec(sql,args)};
 repairStuckTournamentMatchStarts(nk,logger);
 const {isRoundComplete}=require(ROOT+'/build/main/tournament-advance.js');
 const roundComplete=isRoundComplete({sqlQuery(sql){assert.ok(sql.includes("status NOT IN ('completed', 'bye')"));return [{total:1,pending:['completed','bye'].includes(currentStatus)?0:1}]}},'t',1,'winners');
 assert.equal(currentStatus,'forfeit');assert.equal(roundComplete,false);
 results.doubleAbandoned={status:currentStatus,roundComplete};
}

{
 const {distributeTournamentRewards}=require(ROOT+'/build/main/tournament-advance.js');
 const nk=new NK();nk.data.set('user:global_mmr',{mmr:1000,rankTier:'bronze'});
 let claimed=false,attempts=0;
 nk.sqlQuery=(sql,args)=>{
  if(sql.includes('SELECT id, user_id, final_placement'))return [{id:'p',user_id:'user',final_placement:1,is_bot:false,bot_influenced:false}];
  if(sql.includes('INSERT INTO tournament_reward_claims')){if(claimed)return [];claimed=true;return [{id:'claim'}]}
  return [];
 };
 nk.storageWrite=(writes)=>{attempts++;throw new Error('injected payout failure')};
 const rewards={'1st':{mmr_bonus:100}};
 distributeTournamentRewards(nk,logger,'t',rewards);
 distributeTournamentRewards(nk,logger,'t',rewards);
 assert.equal(claimed,true);assert.equal(attempts,1);assert.equal(nk.data.get('user:global_mmr').mmr,1000);
 results.rewardFailure={claimed,attemptsAfterReplay:attempts,mmrAfterReplay:1000,expected:1100};
}
{
 const {parseJsonb}=require(ROOT+'/build/features/helpers.js');
 const options=['O‘zbek','Китоб','📘'];
 const parsed=parseJsonb(Array.from(Buffer.from(JSON.stringify(options),'utf8')),[]);
 assert.notDeepEqual(parsed,options);results.jsonbByteArray={input:options,actual:parsed};
}

{
 const nk=new NK(),s=state('partial-ranked');nk.data.set('other:global_mmr',{mmr:1000});let failedWrites=0;
 const write=nk.storageWrite.bind(nk);
 nk.storageWrite=(writes)=>{if(writes.some(w=>w.key==='global_mmr'&&w.userId==='other')){failedWrites++;throw new Error('injected second-player failure')}return write(writes)};
 endMatch(s,150,dispatcher,nk,logger);endMatch(s,151,dispatcher,nk,logger);
 assert.equal(nk.data.get('user:global_mmr').mmr,1030);assert.equal(nk.data.get('other:global_mmr').mmr,1000);assert.equal(failedWrites,1);
 results.partialRankedResult={winner:1030,loser:1000,expectedLoser:970,failedWriteAttemptsAfterReplay:failedWrites,finished:!!s.lastMatchEnd};
}
{
 const config=require(ROOT+'/build/main/config.js');const original=config.getTimePerQuestionMs;
 config.getTimePerQuestionMs=()=>90000;
 try {
  const {matchInit}=require(ROOT+'/build/main/match-handlers.js');
  const runtime=matchInit({matchId:'timer'},logger,new NK(),{});
  assert.equal(runtime.state.timePerQuestionMs,60000);results.timerClamp={configured:90000,actual:runtime.state.timePerQuestionMs};
 } finally {config.getTimePerQuestionMs=original;}
}
console.log(JSON.stringify(results,null,2));
