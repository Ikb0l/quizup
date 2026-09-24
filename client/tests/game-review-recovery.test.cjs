const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const ts=require('typescript');
const zustand=require('zustand');
const source=fs.readFileSync(require.resolve('../src/stores/gameStore.ts'),'utf8');
const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
function fixture(options = {}){
 const exports={};const audio=[];
 const nk={getSession:()=>({user_id:'me'}),getConnectionState:()=> 'connected', ...options.nakama};
 const values=new Map();
 const localStorage={getItem:key=>values.get(key)||null,setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key)};
 vm.runInNewContext(compiled,{exports,window:{localStorage},console:{warn(){},error(){}},setTimeout:options.setTimeout || setTimeout,clearTimeout,setInterval,clearInterval,
  require(id){
   if(id==='zustand')return zustand;
   if(id.includes('/nakama'))return{default:nk};
   if(id.includes('/questionImageCache'))return{preloadQuestionImage:async()=> 'data:image/jpeg;base64,AA=='};
   if(id.includes('/audio'))return{gameSounds:new Proxy({},{get:(_,key)=>()=>audio.push(key)})};
   if(id.includes('/notifications'))return{notifyIfAllowed(){}};
   if(id.endsWith('Store')){const name=id.split('/').at(-1);return{['use'+name[0].toUpperCase()+name.slice(1)]:{getState:()=>options[name] || ({})}};}
   throw new Error(id);
  }
 });
 const store=exports.useGameStore;
 store.setState({matchId:'match.nakama',phase:'question',players:[{userId:'me',score:150}],questionHistory:[]});
 return {store,audio,nk,localStorage,loadStoredMatch:exports.loadStoredMatch};
}
const question=n=>({questionNumber:n,questionText:'Round '+n,options:['A','B'],correctIndex:1,explanation:'',myAnswerIndex:1,myCorrect:true,myTimeMs:1400,opponentAnswerIndex:null,opponentCorrect:false});
const review=questions=>({matchId:'match.nakama',userId:'me',questions});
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
 for(const streak of [2,3,4,5,6,10]) {
  store.setState({phase:'question',currentQuestion:{questionNumber:streak,question:{id:'q'+streak,text:'Question',options:['one','two']}}});
  const data={questionNumber:streak,correctIndex:0,playerResults:{me:{correct:true,answerIndex:0,scoreGained:150,totalScore:streak*150,streak}}};
  store.getState().handleReveal(data);store.getState().handleReveal({...data});
 }
 assert.deepEqual(audio,['onAnswerCorrect','onStreak','onAnswerCorrect','onStreak','onAnswerCorrect','onStreak']);
 assert.equal(store.getState().players[0].score,1500);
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
 await store.getState().startSearching();timers.find(t=>t.ms===60000).fn();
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

test('successful bot fallback persists a resumable match and its mode',async()=>{
 const timers=[];
 const {store,localStorage}=fixture({setTimeout:(fn,ms)=>{timers.push({fn,ms});return timers.length},categoryStore:{fetchCategories:async()=>{},categories:[{id:'science',parentId:null}]},nakama:{getSocket:()=>({}),setMatchEventCallbacks(){},findMatch:async()=>({ticket:'ticket'}),cancelMatchmaking:async()=>{},startBotMatch:async()=> 'bot-match',joinMatch:async()=>{},requestTimeSync:async()=>{}}});
 store.setState({phase:'selecting',queueParentCategory:'science'});await store.getState().startSearching();
 timers.find(t=>t.ms===60000).fn();for(let i=0;i<15;i++)await Promise.resolve();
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
 const final={...pending,resultRevision:1,ratingPending:false,mmrChanges:{me:{change:30}}};
 store.getState().handleMatchEnd(final);store.getState().handleMatchEnd(pending);
 assert.equal(store.getState().matchResult.ratingPending,false);
 assert.equal(store.getState().matchResult.mmrChanges.me.change,30);
 assert.equal(store.getState().matchResult.tournamentId,'tournament');
 assert.deepEqual(audio,['onVictory']);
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
