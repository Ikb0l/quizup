const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const ts=require('typescript');
const zustand=require('zustand');
const milestones={};vm.runInNewContext(ts.transpileModule(fs.readFileSync(require.resolve('../src/lib/gameplay/streakMilestones.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:milestones,require:()=>require('./helpers/match-feedback.cjs')});
const source=fs.readFileSync(require.resolve('../src/stores/gameStore.ts'),'utf8');
const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
function fixture(options = {}){
 const exports={};const audio=[];
 const nk={getSession:()=>({user_id:'me'}),getConnectionState:()=> 'connected',clearMatchEventCallbacks(){},beginMatchmaking:async()=>({mode:'global',startedAt:Date.now()}),cancelMatchmaking:async()=>({}), ...options.nakama};
 const auth=zustand.create(()=>({user:{userId:'me'},isAuthenticated:true,refreshProfile:async()=>{},...options.authStore}));
 const values=new Map();
 const localStorage=options.localStorage || {getItem:key=>values.get(key)||null,setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key)};
 vm.runInNewContext(compiled,{exports,window:{localStorage},console:{warn(){},error(){}},Error,Date:options.Date || Date,setTimeout:options.setTimeout || setTimeout,clearTimeout:options.clearTimeout || clearTimeout,setInterval,clearInterval,
  require(id){
   if(id.endsWith('/streakMilestones')) return milestones;
   if(id.endsWith('/matchFeedback')) return require('./helpers/match-feedback.cjs');
   if(id==='zustand')return zustand;
   if(id.includes('/nakama'))return{default:nk};
   if(id.includes('/questionImageCache'))return{preloadQuestionImage:async()=> 'data:image/jpeg;base64,AA=='};
   if(id.includes('/audio'))return{gameSounds:new Proxy({},{get:(_,key)=>()=>audio.push(key)})};
   if(id.includes('/notifications'))return{notifyIfAllowed(){}};
   if(id.endsWith('authStore'))return{useAuthStore:auth};
   if(id.endsWith('leaderboardStore')){const state={invalidateMatch(){},...options.leaderboardStore};return{useLeaderboardStore:{getState:()=>state}};}
   if(id.endsWith('Store')){const name=id.split('/').at(-1);return{['use'+name[0].toUpperCase()+name.slice(1)]:{getState:()=>options[name] || ({})}};}
   throw new Error(id);
  }
 });
 const store=exports.useGameStore;
 store.setState({matchId:'match.nakama',phase:'question',players:[{userId:'me',score:150}],questionHistory:[]});
 return {store,audio,nk,auth,localStorage,loadStoredMatch:exports.loadStoredMatch,checkStoredMatchRecovery:exports.checkStoredMatchRecovery,resetGameSession:exports.resetGameSession};
}
const question=n=>({questionNumber:n,questionText:'Round '+n,options:['A','B'],correctIndex:1,explanation:'',myAnswerIndex:1,myCorrect:true,myTimeMs:1400,opponentAnswerIndex:null,opponentCorrect:false});
const review=questions=>({matchId:'match.nakama',userId:'me',questions});
test('the first options release adopts a delayed server window; replay cannot move it again', async () => {
 let now=100000, sends=0;
 class Clock extends Date { static now(){return now;} }
 const {store}=fixture({Date:Clock,nakama:{submitAnswer:async()=>{sends++}}});
 store.setState({connectionState:'connected',serverTimeOffsetMs:0});
 const reading={questionNumber:1,question:{id:'q1',text:'Question',options:[]},scores:{me:0},serverTimeMs:now,
  questionShownAtMs:now,questionStartTimeMs:102000,answersOpenAtMs:102000,answerDeadlineMs:117000,timeLimitMs:15000,answersAvailable:false};
 store.getState().handleQuestion(reading);
 now=105000;
 const release={...reading,serverTimeMs:now,question:{...reading.question,options:['A','B']},
  questionStartTimeMs:105000,answersOpenAtMs:105000,answerDeadlineMs:120000,answersAvailable:true};
 store.getState().handleQuestion(release);
 assert.equal(store.getState().currentQuestion.answerDeadlineMs,120000);
 assert.equal(store.getState().questionStartServerMs,105000);
 store.getState().handleQuestion({...release,answerDeadlineMs:130000});
 assert.equal(store.getState().currentQuestion.answerDeadlineMs,120000);
 now=118000;await store.getState().submitAnswer(0);assert.equal(sends,1);
});

test('Home clears old rematch negotiations before another match ends', async () => {
 let sends=0;
 const {store}=fixture({nakama:{clearMatchEventCallbacks(){},leaveMatch:async()=>{},requestRematch:async()=>{sends++}}});
 store.setState({phase:'ended',rematchRequested:true,opponentRematchRequested:true,rematchFailed:true,rematchMatchId:'old-rematch'});
 store.getState().returnToHome();
 assert.equal(store.getState().rematchRequested,false);assert.equal(store.getState().opponentRematchRequested,false);
 assert.equal(store.getState().rematchFailed,false);assert.equal(store.getState().rematchMatchId,null);
 store.setState({phase:'ended',matchId:'next.match',matchResult:{rematchAvailable:true,rematchExpiresAt:Date.now()+60000}});await store.getState().requestRematch();assert.equal(sends,1);
});

test('Resume retains its identity through network failure and retry restores the match', async () => {
 let fail=true;
 const {store,loadStoredMatch}=fixture({nakama:{getSocket:()=>({}),getCurrentMatchId:()=>null,setMatchEventCallbacks(){},
  joinMatch:async()=>{if(fail)throw new Error('Could not connect to match: network unavailable');},rpc:async()=>({accepted:false,result:null}),requestTimeSync:async()=>{}}});
 store.setState({phase:'idle',matchId:null,queueParentCategory:null});
 await assert.rejects(store.getState().joinDirectMatch('resume.match'),/network/);
 assert.equal(loadStoredMatch('me').matchId,'resume.match');assert.equal(store.getState().lastMatchId,'resume.match');
 assert.equal(store.getState().leftIntentionally,false);assert.ok(store.getState().lastDisconnectAt);
 fail=false;await store.getState().joinDirectMatch('resume.match');
 assert.equal(store.getState().phase,'matched');assert.equal(store.getState().matchId,'resume.match');
});

test('Resume recovers a durable result after its live runtime is gone', async () => {
 const result={matchId:'resume.match',mode:'ranked',winnerId:null,finalScores:{me:0},mmrChanges:{},playerStats:{}};
 const {store}=fixture({setTimeout:()=>0,nakama:{getSocket:()=>({}),getCurrentMatchId:()=>null,setMatchEventCallbacks(){},
  joinMatch:async()=>{throw new Error('Match not found');},rpc:async()=>({accepted:true,result})}});
 store.setState({phase:'idle',matchId:null});await store.getState().joinDirectMatch('resume.match');
 assert.equal(store.getState().phase,'ended');assert.equal(store.getState().matchId,'resume.match');
});

test('a failed result lookup cannot turn a transient Resume failure into terminal data loss', async () => {
 const {store,loadStoredMatch}=fixture({nakama:{getSocket:()=>({}),getCurrentMatchId:()=>null,setMatchEventCallbacks(){},
  joinMatch:async()=>{throw new Error('Match not found');},rpc:async()=>{throw new Error('network');}}});
 store.setState({phase:'idle',matchId:null});await assert.rejects(store.getState().joinDirectMatch('resume.match'));
 assert.equal(loadStoredMatch('me').matchId,'resume.match');
});

test('Resume clears a definitively expired runtime only after checking durable results', async () => {
 let lookups=0;
 const {store,loadStoredMatch}=fixture({nakama:{getSocket:()=>({}),getCurrentMatchId:()=>null,setMatchEventCallbacks(){},
  joinMatch:async()=>{throw new Error('Match not found');},rpc:async()=>{lookups++;return {accepted:false,result:null};}}});
 store.setState({phase:'idle',matchId:null});await assert.rejects(store.getState().joinDirectMatch('resume.match'));
 assert.equal(lookups,1);assert.equal(loadStoredMatch('me'),null);assert.equal(store.getState().lastMatchId,null);
});
test('plain Nakama socket rejections clear missing matches while authentication failures preserve recovery', async () => {
 for(const message of ['Match not found','Match no longer exists','Reconnect allowance has expired','Unauthorized: session expired']) {
  const f=fixture({nakama:{getSocket:()=>({}),getCurrentMatchId:()=>null,setMatchEventCallbacks(){},joinMatch:async()=>{throw {code:4,message}},rpc:async()=>({accepted:false,result:null})}});
  f.store.setState({phase:'idle',matchId:null});await assert.rejects(f.store.getState().joinDirectMatch('resume.match'));
  assert.equal(!!f.loadStoredMatch('me'),message.includes('Unauthorized'),message);
  assert.equal(f.store.getState().error,message);
 }
});
test('sign-in preflight forgets finished/missing records but retains long active matches and pending results', async () => {
 for(const [reply,status,kept] of [[{accepted:false,active:false,pending:false},'none',false],[{accepted:true,pending:false,active:true},'none',false],[{accepted:false,pending:false,active:true},'active',true],[{accepted:true,pending:true,active:false},'pending',true],[{accepted:false,pending:false},'unknown',true]]) {
  const f=fixture({nakama:{rpc:async()=>reply}});f.store.setState({phase:'idle',matchId:null,lastMatchId:'previous.match'});
  f.localStorage.setItem('iqb:active_match',JSON.stringify({matchId:'previous.match',userId:'me',savedAt:Date.now()-86400000}));
  assert.equal((await f.checkStoredMatchRecovery('me')).status,status);
  assert.equal(!!f.loadStoredMatch('me'),kept);
  if(!kept){assert.equal(f.store.getState().lastMatchId,null);assert.equal((await f.checkStoredMatchRecovery('me')).status,'none');}
 }
});
test('network/auth preflight failures preserve recovery and never claim the game is live', async () => {
 for(const error of [new Error('Failed to fetch'),{status:401,message:'Session expired'}]) {
  const f=fixture({nakama:{rpc:async()=>{throw error}}});f.store.setState({phase:'idle',matchId:null});
  f.localStorage.setItem('iqb:active_match',JSON.stringify({matchId:'previous.match',userId:'me',savedAt:1}));
  assert.equal((await f.checkStoredMatchRecovery('me')).status,'unknown');assert.ok(f.loadStoredMatch('me'));
 }
});
test('slow preflight cannot erase a new assignment or another signed-in account', async () => {
 for(const replaceAccount of [false,true]) {
  let resolve,owner='me';const f=fixture({nakama:{getSession:()=>({user_id:owner}),rpc:()=>new Promise(done=>{resolve=done})}});
  f.store.setState({phase:'idle',matchId:null});f.localStorage.setItem('iqb:active_match',JSON.stringify({matchId:'previous.match',userId:'me',savedAt:1}));
  const pending=f.checkStoredMatchRecovery('me');
  if(replaceAccount){owner='other';f.auth.setState({user:{userId:owner}})}
  f.localStorage.setItem('iqb:active_match',JSON.stringify({matchId:'new.match',userId:owner,savedAt:2}));
  resolve({accepted:false,active:false,pending:false});assert.equal((await pending).status,'none');
  assert.equal(f.loadStoredMatch(owner).matchId,'new.match');
 }
});
test('logout/login clears old Results and rematch state without cancelling an owned active match', () => {
 let owner='me',remote=0;const f=fixture({nakama:{getSession:()=>owner?{user_id:owner}:null,surrender:async()=>{remote++},leaveMatch:async()=>{remote++},cancelMatchmaking:async()=>{remote++}}});
 f.localStorage.setItem('iqb:active_match',JSON.stringify({matchId:'active.match',userId:'me',savedAt:1}));
 f.store.setState({phase:'ended',matchResult:{rematchAvailable:true},rematchRequested:true,opponentRematchRequested:true,rematchMatchId:'stale.rematch'});
 owner=null;f.auth.setState({user:null,isAuthenticated:false});
 assert.equal(f.store.getState().phase,'idle');assert.equal(f.store.getState().matchResult,null);assert.equal(f.store.getState().rematchMatchId,null);
 owner='me';f.auth.setState({user:{userId:owner},isAuthenticated:true});
 assert.equal(f.store.getState().lastMatchId,'active.match');assert.equal(f.store.getState().rematchRequested,false);assert.equal(remote,0);
 owner='other';f.auth.setState({user:{userId:owner}});
 assert.equal(f.store.getState().matchId,null);assert.equal(f.store.getState().lastMatchId,null);assert.equal(f.loadStoredMatch(owner),null);assert.equal(remote,0);
});
test('expired offers and late negotiation failures cannot change a newer game', async () => {
 let fail,sends=0;const f=fixture({nakama:{requestRematch:()=>{sends++;return new Promise((_,reject)=>{fail=reject})}}});
 f.store.setState({phase:'ended',matchResult:{rematchAvailable:true,rematchExpiresAt:Date.now()-1}});
 await f.store.getState().requestRematch();f.store.getState().handleRematchRequested({requesterId:'other',requesterUsername:'Other'});
 assert.equal(sends,0);assert.equal(f.store.getState().opponentRematchRequested,false);
 f.store.setState({matchResult:{rematchAvailable:true,rematchExpiresAt:Date.now()+60000}});const requesting=f.store.getState().requestRematch();
 f.store.setState({phase:'question',matchId:'new.match',rematchRequested:false});fail(new Error('Old request failed'));await requesting;
 f.store.getState().handleRematchMatchCreated({matchId:'obsolete.rematch',category:'old'});
 assert.equal(f.store.getState().rematchFailed,false);assert.equal(f.store.getState().matchId,'new.match');assert.equal(f.store.getState().rematchMatchId,null);
});
test('a mutually accepted rematch can arrive just after the original offer expires', async () => {
 let now=1000,joined;class Clock extends Date{static now(){return now}}
 const f=fixture({Date:Clock,nakama:{requestRematch:async()=>{},leaveMatch:async()=>{},joinMatch:async id=>{joined=id},requestTimeSync:async()=>{}}});
 f.store.setState({phase:'ended',matchResult:{rematchAvailable:true,rematchExpiresAt:1100},serverTimeOffsetMs:0});
 await f.store.getState().requestRematch();now=1200;
 f.store.getState().handleRematchMatchCreated({matchId:'accepted.rematch',category:'science'});
 for(let i=0;i<10;i++)await Promise.resolve();
 assert.equal(joined,'accepted.rematch');assert.equal(f.store.getState().matchId,'accepted.rematch');
 assert.equal(f.store.getState().phase,'joining_rematch');
 f.store.getState().handleCountdown({countdown:3,startsAtMs:now,endsAtMs:now+3000,serverTimeMs:now});
 assert.equal(f.store.getState().phase,'countdown');
});
test('a rematch countdown received during join is never overwritten by its completion', async () => {
 let finishJoin;const join=new Promise(resolve=>{finishJoin=resolve});
 const f=fixture({nakama:{requestRematch:async()=>{},leaveMatch:async()=>{},joinMatch:()=>join,requestTimeSync:async()=>{}}});
 f.store.setState({phase:'ended',matchResult:{rematchAvailable:true,rematchExpiresAt:Date.now()+60000},serverTimeOffsetMs:0});
 await f.store.getState().requestRematch();
 f.store.getState().handleRematchMatchCreated({matchId:'counted.rematch',category:'science'});
 for(let i=0;i<4;i++)await Promise.resolve();
 assert.equal(f.store.getState().phase,'joining_rematch');
 const now=Date.now();
 f.store.getState().handleCountdown({countdown:1,startsAtMs:now-2000,endsAtMs:now+1000,serverTimeMs:now});
 finishJoin();for(let i=0;i<10;i++)await Promise.resolve();
 assert.equal(f.store.getState().phase,'countdown');
 assert.equal(f.store.getState().countdown,1);
 assert.equal(f.store.getState().countdownStartedAtMs,now-2000);
 assert.equal(f.store.getState().countdownEndsAtMs,now+1000);
 assert.equal(f.store.getState().matchId,'counted.rematch');
 assert.equal(f.store.getState().matchJoinInProgress,false);
});
test('rematch packets replace the previous final round before the socket acknowledges the join', async () => {
 let finishJoin;
 const {store}=fixture({nakama:{leaveMatch:async()=>{},joinMatch:()=>new Promise(resolve=>{finishJoin=resolve}),requestTimeSync:async()=>{}}});
 store.setState({phase:'ended',rematchMatchId:'second',rematchRequested:true,currentQuestion:{questionNumber:7},questionHistory:[question(7)],matchSeason:{seasonId:'old'}});
 const joining=store.getState().joinRematch();
 for(let i=0;i<10 && !finishJoin;i++)await Promise.resolve();
 const now=Date.now();
 const first={questionNumber:1,question:{id:'first',text:'New question',options:['A','B']},answeredBy:{me:true},scores:{me:42},
   serverTimeMs:now,questionStartTimeMs:now,answersOpenAtMs:now,answerDeadlineMs:now+7000,timeLimitMs:7000,answersAvailable:true,matchPacing:{countdownSeconds:5}};
 store.getState().handleQuestion(first);
 finishJoin();await joining;
 const current=store.getState();
 assert.equal(current.phase,'question');assert.equal(current.currentQuestion,first);
 assert.equal(current.matchPacing.countdownSeconds,5);assert.equal(current.questionStartServerMs,now);
 assert.equal(current.timeLimitMs,7000);assert.equal(current.answerSubmitted,true);assert.equal(current.players[0].score,42);
 assert.equal(current.matchSeason,null);assert.equal(current.questionHistory.length,0);assert.equal(current.matchJoinInProgress,false);
});
test('rejected rematch preserves the previous result and question review', async () => {
 const {store}=fixture({nakama:{leaveMatch:async()=>{},joinMatch:async()=>{
   store.setState({serverTimeOffsetMs:42, estimatedRttMs:15});
   throw Error('failed');
 }}});
 const result={winnerId:'me'};
 store.setState({phase:'ended',matchResult:result,rematchMatchId:'second',rematchRequested:true,questionHistory:[question(7)]});
 await store.getState().joinRematch();
 assert.equal(store.getState().matchId,'match.nakama');assert.equal(store.getState().matchResult,result);
 assert.equal(store.getState().serverTimeOffsetMs,42);assert.equal(store.getState().estimatedRttMs,15);
 assert.equal(store.getState().questionHistory.length,1);assert.equal(store.getState().rematchFailed,true);
});
test('completed review restores after reload without replaying score, sound or phase',()=>{
 const {store,audio}=fixture();store.getState().handleMatchReview(review([question(1)]));
 assert.equal(store.getState().questionHistory.length,1);assert.equal(store.getState().phase,'question');
 assert.equal(store.getState().players[0].score,150);assert.equal(audio.length,0);
});
test('replayed and overlapping snapshot batches retain new live rounds in order',()=>{
 const {store}=fixture();store.setState({questionHistory:[question(3)]});
 store.getState().handleMatchReview(review([question(2),question(1)]));store.getState().handleMatchReview(review([question(1)]));
 assert.deepEqual(Array.from(store.getState().questionHistory,q=>q.questionNumber),[1,2,3]);
});
test('another account, another match and spectators cannot populate personal review',()=>{
 const {store}=fixture();
 for(const data of [{...review([question(1)]),userId:'other'},{...review([question(1)]),matchId:'previous.nakama'}])store.getState().handleMatchReview(data);
 store.setState({isSpectator:true});store.getState().handleMatchReview(review([question(1)]));assert.equal(store.getState().questionHistory.length,0);
});
test('resume accepts a snapshot arriving before join resolves its current match id',()=>{
 const {store}=fixture();store.setState({matchId:null,lastMatchId:'match.nakama'});store.getState().handleMatchReview(review([question(1)]));assert.equal(store.getState().questionHistory.length,1);
});
test('a repeated live reveal does not replay answer sounds or add points twice',()=>{
 const {store,audio}=fixture();
 store.setState({currentQuestion:{questionNumber:1,question:{id:'q',text:'Question',options:['one','two']}},lastReveal:null});
 const data={questionNumber:1,correctIndex:0,playerResults:{me:{correct:true,answerIndex:0,scoreGained:100}}};
 store.getState().handleReveal(data);store.getState().handleReveal(data);
 assert.deepEqual(audio,['onAnswerCorrect']);assert.equal(store.getState().players[0].score,250);
});

test('confirmed streak milestones get one cue instead of stacked correct sounds',()=>{
 const {store,audio}=fixture();
 for(const streak of [2,3,4,5,6,7,10,15]) {
  store.setState({phase:'question',currentQuestion:{questionNumber:streak,totalQuestions:15,question:{id:'q'+streak,text:'Question',options:['one','two']}}});
  const data={questionNumber:streak,correctIndex:0,playerResults:{me:{correct:true,answerIndex:0,scoreGained:150,totalScore:streak*150,streak}}};
  store.getState().handleReveal(data);store.getState().handleReveal({...data});
 }
 assert.deepEqual(audio,['onAnswerCorrect','onStreak','onAnswerCorrect','onStreak','onAnswerCorrect','onStreak','onStreak','onStreak']);
 assert.equal(store.getState().players[0].score,2250);
});

test('spectators receive exact streak scores without personal feedback sounds',()=>{
 const {store,audio}=fixture();
 store.setState({isSpectator:true,currentQuestion:{questionNumber:3,question:{id:'q3',text:'Question',options:['one','two']}}});
 store.getState().handleReveal({questionNumber:3,correctIndex:0,playerResults:{me:{correct:true,answerIndex:0,scoreGained:175,totalScore:425,streak:3}}});
 assert.deepEqual(audio,[]);assert.equal(store.getState().players[0].score,425);
});


test('manual recovery reconnects a disconnected socket despite retained match identity',async()=>{
 let connected=false, connects=0, joins=0;
 const {store}=fixture({nakama:{getConnectionState:()=>connected?'connected':'disconnected',getSocket:()=>connected?{}:null,getCurrentMatchId:()=> 'match.nakama',connect:async()=>{connects++;connected=true},joinMatch:async()=>{joins++},setMatchEventCallbacks(){},requestTimeSync:async()=>{}}});
 store.setState({lastDisconnectAt:Date.now()-30000,lastMatchUserId:'me',leftIntentionally:false});
 await store.getState().manualReconnect();
 assert.equal(connects,1);assert.equal(joins,1);assert.equal(store.getState().lastDisconnectAt,null);
});
test('a resume record remains discoverable after several minutes of active play',()=>{
 const {localStorage,loadStoredMatch}=fixture();
 localStorage.setItem('iqb:active_match',JSON.stringify({matchId:'match.nakama',userId:'me',savedAt:Date.now()-300000}));
 assert.equal(loadStoredMatch('me').matchId,'match.nakama');
 assert.equal(loadStoredMatch('other'),null);
});
test('cancelling during bot creation ignores the late match without losing the newer screen',async()=>{
 const timers=[];let resolveBot;let joins=0;const abandoned=[];
 const {store,localStorage}=fixture({setTimeout:(fn,ms)=>{timers.push({fn,ms});return timers.length},categoryStore:{fetchCategories:async()=>{},categories:[{id:'science',parentId:null}]},nakama:{getSocket:()=>({}),setMatchEventCallbacks(){},findMatch:async()=>({ticket:'ticket'}),cancelMatchmaking:async()=>{},startBotMatch:()=>new Promise(resolve=>{resolveBot=resolve}),abandonMatchStartup:async(...args)=>{abandoned.push(args)},joinMatch:async()=>{joins++}}});
 store.setState({phase:'selecting',queueParentCategory:'science'});
 await store.getState().startSearching();void store.getState().startBotFromSearch();
 for(let i=0;i<10;i++)await Promise.resolve();
 assert.equal(typeof resolveBot,'function',store.getState().error);
 await store.getState().cancelSearching();resolveBot('late-bot');
 for(let i=0;i<10;i++)await Promise.resolve();
 assert.equal(store.getState().phase,'idle');assert.equal(joins,0);assert.equal(localStorage.getItem('iqb:active_match'),null);
 assert.equal(abandoned.length,1);assert.equal(abandoned[0][1],'late-bot');assert.ok(abandoned[0][0].length>=12);
});

test('leaving during practice creation abandons only its late unjoined startup',async()=>{
 let resolvePractice;const abandoned=[];let joins=0;
 const {store}=fixture({categoryStore:{fetchCategories:async()=>{},categories:[{id:'science',parentId:null}]},nakama:{getSocket:()=>({}),setMatchEventCallbacks(){},clearMatchEventCallbacks(){},leaveMatch:async()=>{},cancelMatchmaking:async()=>{},startPracticeMatch:()=>new Promise(resolve=>{resolvePractice=resolve}),abandonMatchStartup:async(...args)=>{abandoned.push(args)},joinMatch:async()=>{joins++}}});
 store.setState({phase:'selecting',queueParentCategory:'science'});
 const startup=store.getState().startPractice();for(let i=0;i<10;i++)await Promise.resolve();
 assert.equal(typeof resolvePractice,'function');store.getState().returnToHome();resolvePractice('late-practice');await startup;
 assert.equal(store.getState().phase,'idle');assert.equal(joins,0);assert.equal(abandoned.length,1);assert.equal(abandoned[0][1],'late-practice');
});

test('explicit bot choice persists a resumable match and its mode',async()=>{
 const timers=[];
 const {store,localStorage}=fixture({setTimeout:(fn,ms)=>{timers.push({fn,ms});return timers.length},categoryStore:{fetchCategories:async()=>{},categories:[{id:'science',parentId:null}]},nakama:{getSocket:()=>({}),setMatchEventCallbacks(){},findMatch:async()=>({ticket:'ticket'}),cancelMatchmaking:async()=>{},startBotMatch:async()=> 'bot-match',joinMatch:async()=>{},requestTimeSync:async()=>{}}});
 store.setState({phase:'selecting',queueParentCategory:'science'});await store.getState().startSearching();
 assert.equal(timers.some(t=>t.ms===60000),false,'never silently substitute a bot');
 await store.getState().startBotFromSearch();
 assert.equal(store.getState().matchMode,'bot');
 assert.equal(JSON.parse(localStorage.getItem('iqb:active_match')).matchId,'bot-match');
});
test('result modes survive replay and rematch reason packets unlock the pending request',()=>{
 const {store,audio}=fixture();store.setState({isSpectator:true,matchMode:'challenge'});
 const result={mode:'challenge',winnerId:null,finalScores:{me:0},mmrChanges:{},playerStats:{}};
 store.getState().handleMatchEnd(result);store.getState().handleMatchEnd(result);
 assert.equal(store.getState().matchResult.mode,'challenge');assert.equal(audio.length,0);
 store.setState({rematchRequested:true});store.getState().handleRematchFailed({reason:'opponent_left'});
 assert.equal(store.getState().rematchRequested,false);assert.equal(store.getState().rematchFailed,true);
});

test('a committed result replaces a pending result once and preserves tournament navigation', () => {
 const {store,audio}=fixture({setTimeout:()=>0});
 store.setState({lastMatchMetadata:{tournamentId:'tournament'},matchMode:'tournament'});
 const pending={matchId:'match.nakama',mode:'tournament',winnerId:'me',finalScores:{me:1},mmrChanges:{},playerStats:{},resultRevision:0,ratingPending:true};
 store.getState().handleMatchEnd(pending);
 assert.deepEqual(audio,[],'a pending result must not announce a winner');
 const final={...pending,resultRevision:1,ratingPending:false,mmrChanges:{me:{change:30}}};
 store.getState().handleMatchEnd(final);store.getState().handleMatchEnd(pending);
 assert.equal(store.getState().matchResult.ratingPending,false);
 assert.equal(store.getState().matchResult.mmrChanges.me.change,30);
 assert.equal(store.getState().matchResult.tournamentId,'tournament');
 assert.deepEqual(audio,['onVictory']);
});

test('answer receipt is personal, neutral, and acknowledged only once',()=>{
 const {store,audio}=fixture();
 store.setState({currentQuestion:{questionNumber:1,question:{id:'q',text:'Q',options:['A','B']}},selectedAnswer:0,answerSubmitted:true});
 store.getState().handleOpponentAnswered({userId:'other',questionNumber:1});
 assert.deepEqual(audio,[]);
 store.getState().handleOpponentAnswered({userId:'me',questionNumber:1});
 store.getState().handleOpponentAnswered({userId:'me',questionNumber:1});
 assert.deepEqual(audio,['onAnswerReceived']);
 assert.equal(store.getState().lastReveal,null);
});

test('timeout and wrong choice use distinct cues after the confirmed reveal',()=>{
 const {store,audio}=fixture();
 for(const [number,answerIndex] of [[1,null],[2,1]]){
  store.setState({phase:'question',currentQuestion:{questionNumber:number,question:{id:'q'+number,text:'Q',options:['A','B']}}});
  const reveal={questionNumber:number,correctIndex:0,playerResults:{me:{correct:false,answerIndex,scoreGained:0,totalScore:150,streak:0}}};
  store.getState().handleReveal(reveal);store.getState().handleReveal(reveal);
 }
 assert.deepEqual(audio,['onTimeout','onAnswerWrong']);
 assert.equal(store.getState().players[0].score,150);
});

test('a confirmed draw gets one cue and a repeated countdown cannot stack sound',()=>{
 const {store,audio}=fixture({setTimeout:()=>0});
 store.setState({phase:'matched'});
 const countdown={countdown:3,startsAtMs:Date.now(),endsAtMs:Date.now()+3000,serverTimeMs:Date.now()};
 store.getState().handleCountdown(countdown);store.getState().handleCountdown(countdown);
 assert.deepEqual(audio,['onCountdown']);
 const result={matchId:'match.nakama',mode:'ranked',winnerId:null,finalScores:{me:150},mmrChanges:{},playerStats:{},resultRevision:1};
 store.getState().handleMatchEnd(result);store.getState().handleMatchEnd(result);
 assert.deepEqual(audio,['onCountdown','onDraw']);
});

test('a malformed final result exposes recovery without overwriting the last result', () => {
 const {store}=fixture({setTimeout:()=>0});
 store.getState().handleMatchEnd({winnerId:null,finalScores:{me:'invalid'},mmrChanges:{},playerStats:{}});
 assert.equal(store.getState().phase,'error');assert.equal(store.getState().matchResult,null);
 assert.match(store.getState().error,/reconnect/);
});

test('an account change during reconnect cannot restore the previous account match', async () => {
 let user='me', finishJoin;
 const {store}=fixture({nakama:{getSession:()=>({user_id:user}),getCurrentMatchId:()=>null,getSocket:()=>({}),setMatchEventCallbacks(){},joinMatch:()=>new Promise(resolve=>{finishJoin=resolve})}});
 store.setState({lastMatchUserId:'me',leftIntentionally:false,lastDisconnectAt:Date.now()-1000});
 const reconnect=store.getState().manualReconnect();
 user='other';store.setState({matchId:null,lastMatchId:null,phase:'idle'});finishJoin();
 await reconnect;assert.equal(store.getState().phase,'idle');assert.equal(store.getState().matchId,null);
});

const flushSearch = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

test('failed surrender preserves match recovery and duplicate clicks send one request', async () => {
 let reject, calls = 0;
 const {store,localStorage}=fixture({nakama:{surrender:()=>{calls++;return new Promise((_,r)=>{reject=r});}}});
 localStorage.setItem('iqb:active_match',JSON.stringify({matchId:'match.nakama',userId:'me',savedAt:Date.now()}));
 store.getState().confirmLeaveMatch();store.getState().confirmLeaveMatch();
 assert.equal(calls,1);assert.equal(store.getState().leaveInProgress,true);
 reject(Error('Network lost'));await flushSearch();
 assert.equal(store.getState().matchId,'match.nakama');assert.equal(store.getState().phase,'question');
 assert.equal(store.getState().leftIntentionally,false);assert.equal(store.getState().leavePromptOpen,true);
 assert.equal(store.getState().manualReconnectError,'rankedConduct.leaveFailed');
 assert.ok(localStorage.getItem('iqb:active_match'));assert.equal(store.getState().leaveInProgress,false);
});
test('successful surrender clears recovery only after server acknowledgement', async () => {
 let acknowledge;
 const {store,localStorage}=fixture({nakama:{surrender:()=>new Promise(resolve=>{acknowledge=resolve}),clearMatchEventCallbacks(){},leaveMatch:async()=>{}}});
 localStorage.setItem('iqb:active_match','saved');store.getState().confirmLeaveMatch();
 assert.equal(localStorage.getItem('iqb:active_match'),'saved');acknowledge();await flushSearch();
 assert.equal(store.getState().phase,'idle');assert.equal(localStorage.getItem('iqb:active_match'),null);
});

function leavingFixture() {
 const requests=[],timers=[],refreshes=[],invalidations=[];
 const f=fixture({setTimeout:(fn,delay)=>{timers.push({fn,delay});return timers.length;},clearTimeout(){},
  authStore:{refreshProfile:async()=>refreshes.push('account')},
  profileStore:{fetchProfile:async()=>refreshes.push('profile')},
  leaderboardStore:{currentQuery:{scope:'global',timeframe:'all'},invalidateMatch:category=>invalidations.push(category),fetchCurrentLeaderboard:async()=>refreshes.push('current'),fetchLeaderboard:async query=>refreshes.push(query.categoryId || 'global')},
  nakama:{surrender:()=>new Promise((resolve,reject)=>requests.push({resolve,reject})),clearMatchEventCallbacks(){},leaveMatch:async()=>{}}});
 f.store.setState({matchMode:'ranked',matchCategory:'english',lastMatchId:'match.nakama'});
 f.localStorage.setItem('iqb:active_match','saved');
 return {...f,requests,timers,refreshes,invalidations};
}
const finalLeaveResult=(overrides={})=>({matchId:'match.nakama',winnerId:'other',finalScores:{me:0,other:100},mmrChanges:{},playerStats:{},reason:'surrender',mode:'ranked',resultRevision:1,...overrides});
test('late confirmed ratings refresh the account and detailed profile once per accepted revision',async()=>{
 const timers=[],invalidations=[],reads=[];
 let serverMmr=1200,detailedMmr=1200;
 const {store,auth}=fixture({setTimeout:(fn,delay)=>{timers.push({fn,delay});return timers.length;},clearTimeout(){},
  profileStore:{fetchProfile:async()=>{reads.push('detailed');detailedMmr=serverMmr;}},
  leaderboardStore:{invalidateMatch:category=>invalidations.push(category)}});
 auth.setState({user:{userId:'me',profile:{mmr:1200}},refreshProfile:async()=>{
  reads.push('account');auth.setState({user:{userId:'me',profile:{mmr:serverMmr}}});
 }});
 store.setState({matchMode:'ranked',matchCategory:'english'});
 const runRefreshes=async()=>{for(const timer of timers.splice(0))if(timer.delay===0)timer.fn();await Promise.resolve();};
 store.getState().handleMatchEnd(finalLeaveResult({reason:'completed',resultRevision:0,ratingPending:true}));
 await runRefreshes();assert.deepEqual(reads,[],'provisional results must not fetch an outdated rating');
 serverMmr=1230;
 const final=finalLeaveResult({reason:'completed',resultRevision:1,ratingPending:false});
 store.getState().handleMatchEnd(final);await runRefreshes();
 assert.equal(auth.getState().user.profile.mmr,1230);assert.equal(detailedMmr,1230);
 assert.deepEqual([...reads].sort(),['account','detailed']);assert.deepEqual(invalidations,['english']);
 store.getState().handleMatchEnd(final);await runRefreshes();assert.equal(reads.length,2,'duplicate final packets do not refetch');
 serverMmr=1260;store.getState().handleMatchEnd({...final,resultRevision:2});await runRefreshes();
 assert.equal(auth.getState().user.profile.mmr,1260);assert.equal(detailedMmr,1260);assert.equal(reads.length,4);
});
for(const order of ['socket-first','http-first']) test(`surrender ${order} goes directly home once without Results or outcome audio`,async()=>{
 const {store,audio,requests,timers,refreshes,invalidations,localStorage}=leavingFixture(),phases=[];
 store.subscribe(state=>phases.push(state.phase));store.getState().confirmLeaveMatch();
 if(order==='socket-first') store.getState().handleMatchEnd(finalLeaveResult());
 requests[0].resolve();await flushSearch();
 store.getState().handleMatchEnd(finalLeaveResult());
 assert.equal(store.getState().phase,'idle');assert.equal(phases.includes('ended'),false);assert.deepEqual(audio,[]);
 assert.equal(store.getState().leaveInProgress,false);assert.equal(localStorage.getItem('iqb:active_match'),null);
 for(const timer of timers) if(timer.delay===0) timer.fn();
 assert.deepEqual(refreshes,['account','profile'],'both profiles refresh once without mounting Results');
 assert.deepEqual(invalidations,['english'],'only the played topic and global boards are marked stale');
});
test('provisional or unidentified results cannot acknowledge surrender; newest result remains recoverable on failure',async()=>{
 const {store,requests,localStorage}=leavingFixture();store.getState().confirmLeaveMatch();
 store.getState().handleMatchEnd(finalLeaveResult({resultRevision:0,ratingPending:true}));
 assert.equal(store.getState().phase,'question');assert.equal(localStorage.getItem('iqb:active_match'),'saved');
 store.getState().handleMatchEnd(finalLeaveResult({matchId:undefined,resultRevision:2}));
 assert.equal(store.getState().phase,'question');
 store.getState().handleMatchEnd(finalLeaveResult({resultRevision:0,ratingPending:true}));
 requests[0].reject(Error('Lost HTTP response'));await flushSearch();
 assert.equal(store.getState().phase,'ended');assert.equal(store.getState().matchResult.resultRevision,2);
 assert.equal(store.getState().leaveInProgress,false);
});
test('late HTTP failure after final socket acknowledgement cannot reopen surrender',async()=>{
 const {store,requests}=leavingFixture();store.getState().confirmLeaveMatch();store.getState().handleMatchEnd(finalLeaveResult());
 requests[0].reject(Error('Response lost'));await flushSearch();
 assert.equal(store.getState().phase,'idle');assert.equal(store.getState().leavePromptOpen,false);
});
for(const oldReply of ['resolve','reject']) test(`old surrender ${oldReply} cannot alter a new match or its pending surrender`,async()=>{
 const {store,requests}=leavingFixture();store.getState().confirmLeaveMatch();
 store.getState().handleMatchEnd(finalLeaveResult());
 store.setState({phase:'question',matchId:'new-match',lastMatchId:'new-match',matchMode:'ranked',matchCategory:'science'});
 store.getState().confirmLeaveMatch();requests[0][oldReply](Error('Old response'));await flushSearch();
 assert.equal(store.getState().phase,'question');assert.equal(store.getState().matchId,'new-match');assert.equal(store.getState().leaveInProgress,true);
 store.getState().handleMatchEnd(finalLeaveResult());assert.equal(store.getState().leaveInProgress,true);
 requests[1].resolve();await flushSearch();assert.equal(store.getState().phase,'idle');
});
test('account change invalidates both surrender callbacks and delayed rating refreshes',async()=>{
 const {store,requests,nk,timers,refreshes}=leavingFixture();store.getState().confirmLeaveMatch();
 nk.getSession=()=>({user_id:'other'});store.setState({phase:'idle',matchId:null,lastMatchId:null,leaveInProgress:false});
 requests[0].resolve();await flushSearch();assert.equal(timers.length,0);
 nk.getSession=()=>({user_id:'me'});store.setState({phase:'question',matchId:'match.nakama'});store.getState().confirmLeaveMatch();
 requests[1].resolve();await flushSearch();nk.getSession=()=>({user_id:'other'});
 for(const timer of timers) if([500,1000].includes(timer.delay)) timer.fn();assert.deepEqual(refreshes,[]);
});
test('late conduct responses cannot overwrite another match or a newer snapshot', () => {
 const {store}=fixture();store.setState({lastMatchId:'old-match'});
 const current={matchId:'match.nakama',serverTimeMs:100,rated:true,reconnectRemainingMs:18000,afkWarning:true};
 store.getState().handleMatchConduct(current);
 store.getState().handleMatchConduct({...current,matchId:'old-match',serverTimeMs:200});
 store.getState().handleMatchConduct({...current,serverTimeMs:99,afkWarning:false});
 assert.equal(store.getState().matchConduct.matchId,'match.nakama');
 assert.equal(store.getState().matchConduct.afkWarning,true);
});
test('repeated socket failures preserve the start of the disconnect allowance', () => {
 const {store}=fixture();store.setState({lastDisconnectAt:Date.now()-20000});
 const start=store.getState().lastDisconnectAt;store.getState().handleDisconnect();store.getState().handleDisconnect();
 assert.equal(store.getState().lastDisconnectAt,start);
});
function searchClock() {
 let now = 1_000_000, nextId = 0;
 const pending = new Map();
 return {
  Date: class extends Date { static now() { return now; } },
  setTimeout(fn, ms) { const id = ++nextId; pending.set(id, { fn, at: now + ms }); return id; },
  clearTimeout(id) { pending.delete(id); },
  pending,
  now: () => now,
  async next() {
   const first = Array.from(pending.entries()).sort((a, b) => a[1].at - b[1].at)[0];
   assert.ok(first, 'a renewed search must have another timer');
   pending.delete(first[0]); now = first[1].at; first[1].fn(); await flushSearch();
  },
 };
}
function searchFixture(overrides = {}) {
 const clock = searchClock(), calls = [];
 const { store, nk, localStorage } = fixture({
  Date: clock.Date, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
  categoryStore: { fetchCategories: async () => {}, categories: [
   { id: 'science', parentId: null }, { id: 'physics', parentId: 'science' }, { id: 'biology', parentId: 'science' },
  ] },
  settingsStore: { settings: { matchFoundNotification: false, soundEffectsEnabled: true } },
  nakama: {
   getSocket: () => ({}), getCurrentMatchId: () => null, setMatchEventCallbacks() {},
   beginMatchmaking: async () => ({ mode: 'global', startedAt: clock.now() }),
   findMatch: async (...args) => { calls.push({ at: clock.now(), args }); return { ticket: 'ticket-' + calls.length }; },
   cancelMatchmaking: async () => ({}), joinMatch: async () => {}, requestTimeSync: async () => {},
   ...overrides,
  },
 });
 store.setState({ phase: 'selecting', matchId: null, queueParentCategory: 'science',
  queueSubcategories: ['physics'], queueAllInCategory: false });
 return { store, nk, clock, calls, localStorage };
}

test('loaded topics start searching without awaiting a slow background catalogue refresh', async () => {
 let refreshCalls = 0, started = 0;
 const { store } = fixture({
  categoryStore: { categories: [{ id: 'science', parentId: null }], fetchCategories: () => { refreshCalls++; return new Promise(() => {}); } },
  nakama: { getSocket: () => ({}), setMatchEventCallbacks() {}, beginMatchmaking: async () => { started++; return {}; }, findMatch: async () => ({ ticket: 'fast' }) },
  setTimeout: () => 1, clearTimeout() {},
 });
 store.setState({ phase: 'selecting', queueParentCategory: 'science' });
 const request = store.getState().startSearching();
 assert.equal(store.getState().phase, 'searching');
 await flushSearch();
 assert.equal(started, 1); assert.equal(refreshCalls, 1);
 await request;
 assert.equal(store.getState().matchmakerTicket, 'fast');
});

test('search is immediately visible and cancellable before the first catalogue finishes', async () => {
 let finish, started = 0;
 const categoryStore = { categories: [], fetchCategories: () => new Promise(resolve => { finish = resolve; }) };
 const { store } = fixture({ categoryStore, nakama: { setMatchEventCallbacks() {}, beginMatchmaking: async () => { started++; return {}; } } });
 store.setState({ phase: 'selecting', queueParentCategory: 'science' });
 const request = store.getState().startSearching();
 assert.equal(store.getState().phase, 'searching');
 await store.getState().cancelSearching();
 categoryStore.categories = [{ id: 'science', parentId: null }]; finish(); await request;
 assert.equal(started, 0); assert.equal(store.getState().phase, 'idle');
});

test('cancellation during socket connection prevents later matchmaking admission', async () => {
 let connected, started = 0;
 const { store } = searchFixture({ getSocket: () => null, connect: () => new Promise(resolve => { connected = resolve; }), beginMatchmaking: async () => { started++; return {}; } });
 const request = store.getState().startSearching();
 assert.equal(store.getState().phase, 'searching');
 await flushSearch(); await store.getState().cancelSearching(); connected(); await request;
 assert.equal(started, 0); assert.equal(store.getState().phase, 'idle');
});

test('server eligibility rejection remains visible when using cached topics', async () => {
 const { store } = searchFixture({ beginMatchmaking: async () => { throw new Error('Selected topic is no longer public'); } });
 await store.getState().startSearching();
 assert.equal(store.getState().phase, 'error');
 assert.equal(store.getState().matchmakingRequested, false);
 assert.equal(store.getState().error, 'Selected topic is no longer public');
});

test('search renews beyond thirty seconds without expanding an explicit topic or resetting its age', async () => {
 const { store, clock, calls } = searchFixture();
 await store.getState().startSearching();
 const started = store.getState().searchStartTime;
 for (let i = 0; i < 4; i++) await clock.next();
 assert.deepEqual(calls.map(call => call.at - started), [0, 15000, 30000, 50000, 70000]);
 assert.equal(store.getState().phase, 'searching');
 assert.equal(store.getState().searchStartTime, started);
 assert.equal(store.getState().searchBroadenedToAllInCategory, false);
 for (const call of calls) {
  assert.deepEqual(Array.from(call.args[4]), ['physics']);
  assert.equal(call.args[5], false);
 }
 await store.getState().cancelSearching();
 assert.equal(clock.pending.size, 0);
 assert.equal(store.getState().phase, 'idle');
});

test('cancelling a search recovers a committed allocation instead of abandoning its opponent', async () => {
 const joined = [];
 const { store, localStorage } = searchFixture({
  cancelMatchmaking: async () => ({ matchId: 'already-allocated' }),
  joinMatch: async id => joined.push(id),
 });
 await store.getState().startSearching();
 await store.getState().cancelSearching();
 assert.deepEqual(joined, ['already-allocated']);
 assert.equal(store.getState().phase, 'matched');
 assert.equal(store.getState().matchId, 'already-allocated');
 assert.equal(store.getState().matchmakingRequested, false);
 assert.equal(store.getState().leftIntentionally, false);
 assert.equal(JSON.parse(localStorage.getItem('iqb:active_match')).matchId, 'already-allocated');
});

test('cancellation failure shows a retryable error instead of an expired search with no renewals', async () => {
 const { store, clock } = searchFixture({ cancelMatchmaking: async () => { throw new Error('Cancellation unavailable'); } });
 await store.getState().startSearching();
 await store.getState().cancelSearching();
 assert.equal(store.getState().phase, 'error');
 assert.equal(store.getState().matchmakingRequested, false);
 assert.match(store.getState().error, /Cancellation unavailable/);
 assert.equal(clock.pending.size, 0);
});

test('token-only allocation failures retry twice, never join relay tokens, and then expose a fresh search', async () => {
 let joins = 0, cancellations = 0;
 const { store, calls, clock } = searchFixture({
  joinMatch: async () => { joins++; },
  cancelMatchmaking: async () => { cancellations++; return {}; },
 });
 await store.getState().startSearching();
 for (let i = 0; i < 3; i++) await store.getState().handleMatchFound({ token: 'relay-only-' + i, users: [] });
 assert.equal(calls.length, 3, 'initial native ticket and two bounded authoritative allocation retries');
 assert.equal(joins, 0);
 assert.equal(cancellations, 1);
 assert.equal(store.getState().phase, 'error');
 assert.equal(store.getState().matchmakingRequested, false);
 assert.match(store.getState().error, /compatible match/);
 assert.equal(clock.pending.size, 0);
});

test('a cancelled token-only retry cannot overwrite the later idle screen when its request fails', async () => {
 let rejectRetry;
 const { store, nk } = searchFixture();
 await store.getState().startSearching();
 nk.findMatch = () => new Promise((_, reject) => { rejectRetry = reject; });
 const recovery = store.getState().handleMatchFound({ token: 'relay-only', users: [] });
 await flushSearch();
 await store.getState().cancelSearching();
 assert.equal(store.getState().phase, 'idle');
 rejectRetry(new Error('Obsolete ticket request failed'));
 await recovery;
 assert.equal(store.getState().phase, 'idle');
 assert.equal(store.getState().error, null);
});

test('a slow cancellation cannot replace a newer search with the old allocation', async () => {
 let resolveCancellation;
 const joined = [];
 const { store, nk } = searchFixture({ joinMatch: async id => joined.push(id) });
 await store.getState().startSearching();
 nk.cancelMatchmaking = () => new Promise(resolve => { resolveCancellation = resolve; });
 const cancelling = store.getState().cancelSearching();
 store.setState({ queueSubcategories: ['biology'] });
 await store.getState().startSearching();
 resolveCancellation({ matchId: 'old-allocation' });
 await cancelling;
 assert.deepEqual(joined, []);
 assert.equal(store.getState().phase, 'searching');
 assert.deepEqual(Array.from(store.getState().queueSubcategories), ['biology']);
});

test('practice double tap waits for one confirmed cancellation before one startup',async()=>{
 let resolveCancellation,creates=0,cancellations=0;
 const {store}=searchFixture({cancelMatchmaking:()=>{cancellations++;return new Promise(r=>resolveCancellation=r);},startPracticeMatch:async()=>{creates++;return 'practice';}});
 const first=store.getState().startPractice();await flushSearch();
 await store.getState().startPractice();
 assert.equal(cancellations,1);assert.equal(creates,0);assert.equal(store.getState().matchJoinInProgress,true);
 resolveCancellation({});await first;
 assert.equal(creates,1);assert.equal(store.getState().matchId,'practice');
});
test('practice never creates a game after cancellation fails and unlocks retry',async()=>{
 let creates=0;
 const {store}=searchFixture({cancelMatchmaking:async()=>{throw new Error('Cancellation unconfirmed');},startPracticeMatch:async()=>{creates++;return 'practice';}});
 await store.getState().startPractice();
 assert.equal(creates,0);assert.equal(store.getState().phase,'error');assert.equal(store.getState().matchJoinInProgress,false);
});
test('human allocation wins over a bot or practice request in flight',async()=>{
 for(const choice of ['startBotFromSearch','startPractice']){
  let creates=0;const joined=[];
  const {store}=searchFixture({cancelMatchmaking:async()=>({matchId:'human-match'}),joinMatch:async id=>joined.push(id),startBotMatch:async()=>{creates++;},startPracticeMatch:async()=>{creates++;}});
  await store.getState().startSearching();await store.getState()[choice]();
  assert.equal(creates,0);assert.deepEqual(joined,['human-match']);assert.equal(store.getState().matchId,'human-match');
 }
});
test('returning home cancels the search and a late result cannot overwrite a later intent',async()=>{
 let resolveCancellation,cancellations=0;
 const {store,localStorage}=searchFixture({clearMatchEventCallbacks(){},leaveMatch:async()=>{},cancelMatchmaking:()=>{cancellations++;return new Promise(r=>resolveCancellation=r);}});
 await store.getState().startSearching();store.getState().returnToHome();
 assert.equal(cancellations,1);assert.equal(store.getState().phase,'idle');
 await store.getState().startSearching();resolveCancellation({matchId:'old-match'});await flushSearch();
 assert.equal(store.getState().phase,'searching');assert.equal(localStorage.getItem('iqb:active_match'),null);
});
test('a renewal failure recovers a concurrently committed authoritative match', async () => {
 const joined = [];
 const { store, nk, clock } = searchFixture({
  cancelMatchmaking: async () => ({ matchId: 'committed-during-renewal' }),
  joinMatch: async id => joined.push(id),
 });
 await store.getState().startSearching();
 nk.findMatch = async () => { throw new Error('Ticket superseded by allocation'); };
 await clock.next();
 assert.deepEqual(joined, ['committed-during-renewal']);
 assert.equal(store.getState().phase, 'matched');
 assert.equal(store.getState().matchId, 'committed-during-renewal');
 assert.equal(clock.pending.size, 0);
});


function pendingResultFixture(options = {}) {
 const timers=new Map(), reads=[], invalidations=[];
 let sequence=0, reply={result:null};
 const f=fixture({ ...options,
  setTimeout:(fn,delay)=>{const id=++sequence;timers.set(id,{fn,delay});return id;},clearTimeout:id=>timers.delete(id),
  authStore:{refreshProfile:async()=>reads.push('account'),...options.authStore},
  profileStore:{fetchProfile:async()=>reads.push('profile')},
  leaderboardStore:{invalidateMatch:category=>invalidations.push(category)},
  categoryStore:{categories:[{id:'english',parentId:null}],fetchCategories:async()=>{}},
  nakama:{leaveMatch:async()=>{},setMatchEventCallbacks(){},getSocket:()=>({}),findMatch:async()=>({ticket:'next-ticket'}),
   rpc:async()=>reply,...options.nakama}});
 f.store.setState({matchMode:'ranked',matchCategory:'english',queueParentCategory:'english',queueAllInCategory:true,queueMode:'ranked'});
 const pending=finalLeaveResult({reason:'completed',resultRevision:0,ratingPending:true});
 const final={...pending,resultRevision:1,ratingPending:false,mmrChanges:{me:{change:30}}};
 const run=async delay=>{
  for(const [id,timer] of [...timers])if(timer.delay===delay){timers.delete(id);timer.fn();}
  await flushSearch();
 };
 return {...f,timers,reads,invalidations,pending,final,run,setReply:value=>{reply=value}};
}
for(const action of ['returnToHome','playAgain']) test(`a pending rating refresh survives ${action} without reopening Results`,async()=>{
 const f=pendingResultFixture();
 f.store.getState().handleMatchEnd(f.pending);f.setReply({result:f.pending});
 await f.run(3000);
 f.store.getState()[action]();await flushSearch();
 const phase=f.store.getState().phase;
 assert.equal(phase,action==='returnToHome'?'idle':'searching');
 f.setReply({result:f.final});await f.run(5000);await f.run(0);
 assert.deepEqual(f.reads,['account','profile']);assert.deepEqual(f.invalidations,['english']);
 assert.equal(f.store.getState().phase,phase);assert.equal(f.store.getState().matchResult,null);
 assert.equal(f.audio.includes('onVictory')||f.audio.includes('onDefeat'),false);
 assert.equal(f.localStorage.getItem('iqb:pending_results:me'),null);
});
test('a late pending-game result cannot replace a new game or clear its recovery record',async()=>{
 const f=pendingResultFixture();f.store.getState().handleMatchEnd(f.pending);
 f.store.getState().playAgain();await flushSearch();
 f.store.setState({phase:'question',matchId:'new.match',matchCategory:'science',players:[{userId:'me',score:40}]});
 f.localStorage.setItem('iqb:active_match',JSON.stringify({matchId:'new.match',userId:'me',savedAt:Date.now()}));
 f.store.getState().handleMatchEnd(f.final);await f.run(0);
 assert.deepEqual(f.reads,['account','profile']);assert.deepEqual(f.invalidations,['english']);
 assert.equal(f.store.getState().phase,'question');assert.equal(f.store.getState().matchId,'new.match');
 assert.equal(f.store.getState().players[0].score,40);assert.equal(f.loadStoredMatch('me').matchId,'new.match');
 f.store.getState().handleMatchEnd(f.final);await f.run(3000);await f.run(0);
 assert.equal(f.reads.length,2,'duplicate late packets and the cancelled poll do not refresh again');
});
test('socket confirmation fences an in-flight result poll after navigation',async()=>{
 let resolve;
 const f=pendingResultFixture({nakama:{rpc:()=>new Promise(done=>{resolve=done;})}});
 f.store.getState().handleMatchEnd(f.pending);await f.run(3000);
 f.store.getState().returnToHome();f.store.getState().handleMatchEnd(f.final);await f.run(0);
 resolve({result:f.final});await flushSearch();await f.run(0);
 assert.deepEqual(f.reads,['account','profile']);assert.equal(f.store.getState().phase,'idle');
 assert.equal(f.timers.size,0);
});
test('pending result recovery retries network failures and rejects a result for another match',async()=>{
 let attempt=0;
 const f=pendingResultFixture({nakama:{rpc:async()=>{
  attempt++;if(attempt===1)throw Error('Network unavailable');
  return {result:attempt===2?{...f.final,matchId:'unrelated.match'}:f.final};
 }}});
 f.store.getState().handleMatchEnd(f.pending);f.store.getState().returnToHome();
 await f.run(3000);await f.run(5000);assert.deepEqual(f.reads,[]);
 await f.run(10000);await f.run(0);assert.deepEqual(f.reads,['account','profile']);
 assert.equal(attempt,3);assert.equal(f.store.getState().phase,'idle');
});
test('pending results survive a reload independently of the active-match record',async()=>{
 const first=pendingResultFixture();first.store.getState().handleMatchEnd(first.pending);first.store.getState().returnToHome();
 assert.equal(first.localStorage.getItem('iqb:active_match'),null);
 const reloaded=pendingResultFixture({localStorage:first.localStorage});
 reloaded.store.setState({phase:'idle',matchId:null});reloaded.setReply({result:reloaded.final});
 await reloaded.run(3000);await reloaded.run(0);
 assert.deepEqual(reloaded.reads,['account','profile']);assert.equal(reloaded.store.getState().phase,'idle');
 assert.equal(reloaded.localStorage.getItem('iqb:pending_results:me'),null);
});
test('account changes pause result recovery and fence replies even after the same owner signs back in',async()=>{
 let owner='me';const requests=[];
 const f=pendingResultFixture({nakama:{getSession:()=>owner?{user_id:owner}:null,rpc:()=>new Promise(resolve=>requests.push(resolve))}});
 f.store.getState().handleMatchEnd(f.pending);await f.run(3000);
 owner='other';f.auth.setState({user:{userId:owner},isAuthenticated:true});
 requests.shift()({result:f.final});await flushSearch();await f.run(0);
 assert.deepEqual(f.reads,[]);assert.ok(f.localStorage.getItem('iqb:pending_results:me'));
 owner='me';f.auth.setState({user:{userId:owner},isAuthenticated:true});await f.run(3000);
 const stale=requests.shift();
 owner=null;f.auth.setState({user:null,isAuthenticated:false});
 owner='me';f.auth.setState({user:{userId:owner},isAuthenticated:true});
 stale({result:f.final});await flushSearch();await f.run(0);assert.deepEqual(f.reads,[]);
 await f.run(3000);requests.shift()({result:f.final});await flushSearch();await f.run(0);
 assert.deepEqual(f.reads,['account','profile']);assert.equal(f.store.getState().phase,'idle');
});

test('late rejoin reconstructs players, topic and every page of the signed-in player’s review', async () => {
 const result = { matchId: 'done.match', mode: 'ranked', category: 'physics', winnerId: 'me',
  finalScores: { friend: 0, me: 150 }, mmrChanges: {}, playerStats: { me: { totalAnswers: 2 } } };
 const requests = [];
 const {store,audio} = fixture({ profileStore:{fetchProfile:async()=>{}}, authStore: { user: { userId: 'me', displayName: 'A learner' } },
  categoryStore: { categories: [{id:'science'}, {id:'physics', parentId:'science', effectiveRatingPolicy:'topic'}] },
  nakama: { getSocket:()=>({}), getCurrentMatchId:()=>null, setMatchEventCallbacks(){},
   joinMatch:async()=>{throw new Error('Match not found');},
   rpc:async(id,args)=>{
    if(id==='get_match_result') return {accepted:true, result};
    requests.push([id,args.matchId,args.offset]);
    return {matchId:args.matchId, summary:{opponentId:'friend',opponentName:'Rival'},
     questions:[question(args.offset + 1)], nextOffset:args.offset ? null : 1};
   } } });
 store.setState({phase:'idle', matchId:null, players:[], queueParentCategory:null});
 await store.getState().joinDirectMatch(result.matchId);
 await flushSearch();
 const state=store.getState();
 assert.equal(state.phase,'ended');
 assert.equal(state.matchResult.recovered,true);
 assert.deepEqual(audio,['prepareMatch'],'Archived victories do not replay live match audio');
 assert.equal(state.players.find(p=>p.userId==='me').score,150);
 assert.equal(state.players.find(p=>p.userId==='me').username,'A learner');
 assert.equal(state.players.find(p=>p.userId==='friend').username,'Rival');
 assert.equal(state.opponentId,'friend');
 assert.equal(state.queueParentCategory,'science');
 assert.deepEqual(Array.from(state.queueSubcategories),['physics']);
 assert.equal(state.queueRatingMode,'topic');
 assert.deepEqual(requests,[['get_match_review','done.match',0],['get_match_review','done.match',1]]);
 assert.deepEqual(Array.from(state.questionHistory,item=>item.questionNumber),[1,2]);
});

test('a late archive cannot replace another match’s players or answer review', async () => {
 let resolve;
 const {store}=fixture({profileStore:{fetchProfile:async()=>{}},nakama:{rpc:()=>new Promise(r=>{resolve=r;})}});
 store.setState({players:[]});
 store.getState().handleMatchEnd({matchId:'match.nakama',winnerId:'me',mode:'ranked',
  finalScores:{me:150,other:0},mmrChanges:{},playerStats:{}});
 store.setState({matchId:'another', players:[{userId:'other',username:'Current'}]});
 resolve({matchId:'match.nakama',summary:{opponentId:'other',opponentName:'Late'},questions:[question(1)]});
 await flushSearch();
 assert.equal(store.getState().players[0].username,'Current');
 assert.equal(store.getState().questionHistory.length,0);
});

test('a friend game replaces the canceled queue’s topic and uses the new public rating scope', async () => {
 const {store}=searchFixture();
 store.setState({phase:'matched',queueParentCategory:'old', queueRatingMode:'learning'});
 store.getState().handlePlayersJoined({mode:'challenge',category:'physics',parentCategory:'science',
  ratingPolicy:{mode:'learning'},players:[{userId:'me',username:'Me'},{userId:'friend',username:'Rival'}]});
 assert.equal(store.getState().queueParentCategory,'science');
 assert.deepEqual(Array.from(store.getState().queueSubcategories),['physics']);
 assert.equal(store.getState().queueRatingMode,null);
 assert.equal(store.getState().queueAllInCategory,false);
});

test('a live allocation delivered while Cancel is unconfirmed is joined exactly once',async()=>{
 let rejectCancellation;
 const joined=[];
 const {store}=searchFixture({cancelMatchmaking:()=>new Promise((_,reject)=>{rejectCancellation=reject;}),
  joinMatch:async id=>joined.push(id)});
 await store.getState().startSearching();
 const pending=store.getState().cancelSearching();
 await store.getState().handleMatchFound({matchId:'won-race',users:[],token:''});
 rejectCancellation(new Error('Lost acknowledgement'));
 await pending;
 assert.deepEqual(joined,['won-race']);
 assert.equal(store.getState().matchId,'won-race');
 assert.equal(store.getState().phase,'matched');
 assert.equal(store.getState().cancellationPending,false);
});

test('Retry after a failed cancellation confirms that same cancellation without requeueing',async()=>{
 let attempted=0;
 const {store,calls}=searchFixture({cancelMatchmaking:async()=>{
  if(!attempted++)throw new Error('Failed to fetch');
  return {cancelled:true};
 }});
 await store.getState().startSearching();
 await store.getState().cancelSearching();
 assert.equal(store.getState().phase,'error');
 assert.equal(store.getState().cancellationPending,true);
 await store.getState().cancelSearching();
 assert.equal(store.getState().phase,'idle');
 assert.equal(store.getState().cancellationPending,false);
 assert.equal(store.getState().error,null);
 assert.equal(calls.length,1);
});

test('a missing parent cannot silently retarget a retry in either queue', async () => {
 for (const method of ['startPractice','startSearching']) {
  const {store,calls}=searchFixture();
  store.setState({queueParentCategory:'removed',queueSubcategories:['old-child'],queueAllInCategory:false});
  for(let attempt=0;attempt<2;attempt++) {
   await store.getState()[method]();
   const state=store.getState();
   assert.equal(state.phase,'error');
   assert.equal(state.queueParentCategory,'removed');
   assert.deepEqual(Array.from(state.queueSubcategories),['old-child']);
   assert.equal(state.queueAllInCategory,false);
   assert.equal(calls.length,0);
  }
 }
});
