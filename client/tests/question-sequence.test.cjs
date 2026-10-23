const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const zustand = require('zustand');
const milestones={};vm.runInNewContext(ts.transpileModule(fs.readFileSync(require.resolve('../src/lib/gameplay/streakMilestones.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:milestones,require:()=>require('./helpers/match-feedback.cjs')});
const source = fs.readFileSync(require.resolve('../src/stores/gameStore.ts'),'utf8');
const compiled = ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
function fixture(options={}) {
 const exports={}, audio=[], audioCalls=[], submitted=[], mediaReady=[];
 const nakama={getSession:()=>({user_id:'me'}),getConnectionState:()=> 'connected', submitAnswer:async(...args)=>submitted.push(args),reportMediaReadiness:async(...args)=>mediaReady.push(args)};
 vm.runInNewContext(compiled,{exports,console:{warn(){},error(){}},setTimeout,clearTimeout,setInterval,clearInterval,
  require(id) {
   if(id.endsWith('/streakMilestones')) return milestones;
   if(id.endsWith('/matchFeedback')) return require('./helpers/match-feedback.cjs');
   if(id==='zustand') return zustand;
   if(id.includes('/nakama')) return {default:nakama};
   if(id.includes('/questionImageCache')) return {preloadQuestionImage:options.preload || (async()=> 'data:image/jpeg;base64,AA==')};
   if(id.includes('/audio')) return {gameSounds:new Proxy({},{get:(_,key)=>(...args)=>{audio.push(key);audioCalls.push({name:key,args});}})};
   if(id.includes('/notifications')) return {notifyIfAllowed(){}};
   if(id.endsWith('/authStore')) return {useAuthStore:{subscribe(){}}};
   if(id.endsWith('Store')) {const name=id.split('/').at(-1);return {['use'+name[0].toUpperCase()+name.slice(1)]:{getState:()=>({})}};}
   throw new Error(id);
  }
 });
 const store=exports.useGameStore;
 store.setState({matchId:'current.nakama',phase:'countdown',connectionState:'connected',players:[{userId:'me',score:0}],questionHistory:[]});
 return {store,audio,audioCalls,submitted,mediaReady};
}
test('essential image preflight acknowledges a decoded asset before question delivery',async()=>{
 const {store,mediaReady}=fixture();
 store.getState().handleRoundIntro({questionNumber:1,totalQuestions:7,category:'science',startsAtMs:Date.now(),endsAtMs:Date.now()+2000,scores:{me:0}});
 await store.getState().handleMediaPreflight({questionNumber:1,questionId:'q1',imageId:'image-1',waitLimitMs:10000});
 assert.equal(store.getState().phase,'round_intro');
 assert.deepEqual(mediaReady,[[1,'q1','ready']]);
 store.getState().handleQuestion(reading());
 assert.equal(store.getState().mediaPreflight,null);
});
test('essential image decode failure acknowledges failure before the answer clock',async()=>{
 const {store,mediaReady}=fixture({preload:async()=>{throw new Error('decode failed');}});
 store.getState().handleRoundIntro({questionNumber:1,totalQuestions:7,category:'science',startsAtMs:Date.now(),endsAtMs:Date.now()+2000,scores:{me:0}});
 await store.getState().handleMediaPreflight({questionNumber:1,questionId:'q1',imageId:'image-1',waitLimitMs:10000});
 assert.deepEqual(mediaReady,[[1,'q1','failed']]);
 assert.equal(store.getState().phase,'round_intro');
});
function reading(number=1) {
 const now=Date.now();
 return {questionNumber:number,totalQuestions:7,category:'science',question:{id:'q'+number,text:'Read this question',options:[],difficulty:'easy'},timeLimit:15,timeLimitMs:15000,questionStartTimeMs:now+2000,questionShownAtMs:now,answersOpenAtMs:now+2000,answersAvailable:false,serverTimeMs:now,scores:{me:0}};
}
const released = data => ({...data,answersAvailable:true,question:{...data.question,options:['A','B']}});
test('cancelled games are void outcomes while a completed tie remains a draw',()=>{
 const {store,audio}=fixture();
 const base={matchId:'current.nakama',winnerId:null,finalScores:{me:0},mmrChanges:{},playerStats:{}};
 store.getState().handleMatchEnd({...base,reason:'insufficient_questions',mode:'practice'});
 assert.equal(store.getState().matchResult.outcome,'cancelled_void');
 assert.equal(store.getState().matchResult.isDraw,false);
 assert.equal(audio.length,0);
 const second=fixture().store;
 second.setState({isSpectator:true});
 second.getState().handleMatchEnd({...base,reason:'completed',mode:'ranked'});
 assert.equal(second.getState().matchResult.outcome,'completed_draw');
 assert.equal(second.getState().matchResult.isDraw,true);
});
test('reading packets render immediately but cannot submit an answer or consume the timer',async()=>{
 const {store,submitted}=fixture();const data=reading();store.getState().handleQuestion(data);
 assert.equal(store.getState().phase,'question');assert.equal(store.getState().currentQuestion.question.text,data.question.text);
 assert.equal(store.getState().questionStartServerMs,data.answersOpenAtMs);assert.equal(store.getState().timeLimitMs,15000);
 await store.getState().submitAnswer(0);assert.equal(submitted.length,0);assert.equal(store.getState().answerSubmitted,false);
});
test('same-round option release keeps the clock and plays question sound once',()=>{
 const {store,audio}=fixture();const data=reading();store.getState().handleQuestion(data);
 const offset=store.getState().serverTimeOffsetMs;
 store.getState().handleQuestion(released(data));
 assert.equal(store.getState().currentQuestion.answersAvailable,true);assert.equal(store.getState().currentQuestion.question.options.length,2);
 assert.equal(store.getState().questionStartServerMs,data.answersOpenAtMs);assert.equal(store.getState().serverTimeOffsetMs,offset);
 assert.deepEqual(audio,['onQuestionReveal']);
});
test('recovered snapshots and already elapsed reading phases do not replay question cues',()=>{
 const {store,audio}=fixture();
 store.getState().handleQuestion({...reading(1),authoritativeSnapshot:true});
 const late=reading(2); late.questionShownAtMs-=5000; late.questionStartTimeMs-=5000; late.answersOpenAtMs-=5000;
 store.getState().handleQuestion(late);
 assert.deepEqual(audio,[]);
 assert.equal(store.getState().currentQuestion.questionNumber,2);
});
test('a duplicate release or delayed reading packet cannot clear a submitted answer',()=>{
 const {store}=fixture();const data=reading();store.getState().handleQuestion(data);store.getState().handleQuestion(released(data));
 store.setState({selectedAnswer:1,answerSubmitted:true});
 store.getState().handleQuestion(released(data));store.getState().handleQuestion(data);
 assert.equal(store.getState().selectedAnswer,1);assert.equal(store.getState().answerSubmitted,true);assert.equal(store.getState().currentQuestion.answersAvailable,true);
});
test('round packets advance a reveal immediately and reject prior-round question packets',()=>{
 const {store}=fixture();store.getState().handleQuestion(reading(1));store.setState({phase:'reveal'});
 const now=Date.now();store.getState().handleRoundIntro({questionNumber:2,totalQuestions:7,category:'science',startsAtMs:now,endsAtMs:now+1200,serverTimeMs:now,scores:{me:100}});
 assert.equal(store.getState().phase,'round_intro');assert.equal(store.getState().players[0].score,100);
 store.getState().handleQuestion(released(reading(1)));assert.equal(store.getState().phase,'round_intro');
 store.getState().handleQuestion(reading(2));assert.equal(store.getState().phase,'question');assert.equal(store.getState().roundIntro,null);
});
test('intro and question packets identify the same round to the audio coordinator',()=>{
 const {store,audioCalls}=fixture();const now=Date.now();
 store.getState().handleRoundIntro({questionNumber:1,totalQuestions:7,category:'science',startsAtMs:now,endsAtMs:now+1200,serverTimeMs:now,scores:{me:0}});
 store.getState().handleQuestion(reading(1));
 assert.deepEqual(audioCalls,[{name:'onRoundIntro',args:['current.nakama:round:1']},{name:'onQuestionReveal',args:['current.nakama:round:1']}]);
});
test('a reconnect with already-open options and an answered snapshot preserves the lock',async()=>{
 const {store,submitted}=fixture();const data=released(reading());data.answersOpenAtMs=Date.now()-3000;data.questionStartTimeMs=data.answersOpenAtMs;data.answeredBy={me:true};
 store.getState().handleQuestion(data);assert.equal(store.getState().answerSubmitted,true);
 await store.getState().submitAnswer(0);assert.equal(submitted.length,0);
});

test('overtime carries its authoritative stage, plays one opening cue, and rejects late regulation packets',()=>{
 const {store,audio}=fixture();
 const now=Date.now();
 const overtime={questionNumber:8,totalQuestions:10,category:'science',startsAtMs:now,endsAtMs:now+1200,serverTimeMs:now,scores:{me:700},stage:'overtime',overtimeBlock:1,blockQuestionNumber:1,blockLength:3,regulationQuestions:7};
 store.getState().handleRoundIntro(overtime);store.getState().handleRoundIntro(overtime);
 assert.deepEqual(audio,['onDecisiveRound']);
 store.getState().handleQuestion(reading(7));assert.equal(store.getState().phase,'round_intro');
 store.getState().handleQuestion({...reading(8),...overtime});
 assert.equal(store.getState().currentQuestion.overtimeBlock,1);
 assert.equal(store.getState().currentQuestion.questionNumber,8);
});

test('recovered overtime and final-question intros do not replay their cue',()=>{
 for(const metadata of [{stage:'overtime',overtimeBlock:2,blockQuestionNumber:1},{stage:'regulation',lastQuestionOfStage:true}]) {
  const {store,audio}=fixture();const now=Date.now();
  store.getState().handleRoundIntro({questionNumber:7,totalQuestions:10,category:'science',startsAtMs:now,endsAtMs:now+1200,serverTimeMs:now,scores:{me:100},authoritativeSnapshot:true,...metadata});
  assert.deepEqual(audio,[]);
 }
});

test('a fresh recovered reveal restores results without replaying answer or streak sounds',()=>{
 const {store,audio}=fixture();
 store.getState().handleQuestion({...released(reading(1)),authoritativeSnapshot:true});
 store.getState().handleReveal({questionNumber:1,correctIndex:0,explanation:'',authoritativeSnapshot:true,playerResults:{me:{answerIndex:0,correct:true,scoreGained:125,totalScore:125,streak:3,timeMs:500}}});
 assert.equal(store.getState().phase,'reveal');
 assert.equal(store.getState().players[0].score,125);
 assert.deepEqual(audio,[]);
});

test('question reconnect restores a topic-only rating policy and correct tournament mode',()=>{
 const {store}=fixture();
 const policy={version:1,mode:'topic',category:'science',global:false,topic:true,seasonId:'legacy-v1',formulaVersion:'fixed-30-v1'};
 store.getState().handleQuestion({...reading(1),authoritativeSnapshot:true,mode:'tournament',ratingPolicy:policy});
 assert.equal(store.getState().matchMode,'tournament');
 assert.equal(store.getState().matchRatingPolicy,policy);
});
test('same-round authoritative snapshots reconcile accepted and unanswered submissions',()=>{
 const {store}=fixture();const data=released(reading());data.answersOpenAtMs=Date.now()-1000;data.questionStartTimeMs=data.answersOpenAtMs;
 store.getState().handleQuestion(data);
 store.setState({selectedAnswer:1,answerSubmitted:true,answerSentAtServerMs:data.serverTimeMs-1});
 store.getState().handleQuestion({...data,authoritativeSnapshot:true,answeredBy:{me:true},scores:{me:150}});
 assert.equal(store.getState().answerSubmitted,true);assert.equal(store.getState().players[0].score,150);
 store.getState().handleQuestion({...data,authoritativeSnapshot:true,answeredBy:{me:false}});
 assert.equal(store.getState().answerSubmitted,true,'an older unanswered packet cannot reverse acceptance');
 const second=fixture().store;second.getState().handleQuestion(data);
 second.setState({selectedAnswer:1,answerSubmitted:true,answerSentAtServerMs:data.serverTimeMs-1});
 second.getState().handleQuestion({...data,authoritativeSnapshot:true,answeredBy:{me:false}});
 assert.equal(second.getState().answerSubmitted,false);assert.equal(second.getState().selectedAnswer,null);
});
test('reveal reconnect does not queue the completed question',()=>{
 const {store}=fixture();const data=released(reading());store.getState().handleQuestion(data);
 store.setState({phase:'reveal'});
 store.getState().handleQuestion({...data,authoritativeSnapshot:true});
 assert.equal(store.getState().pendingQuestion,null);
 store.getState().consumePendingQuestion();
 assert.equal(store.getState().phase,'reveal');
});
test('future answer boundary and expired deadlines remain authoritative even when options have arrived',async()=>{
 const {store,submitted}=fixture();const data=released(reading());store.getState().handleQuestion(data);
 await store.getState().submitAnswer(0);assert.equal(submitted.length,0);
 store.setState({currentQuestion:{...data,answersOpenAtMs:Date.now()-20000},serverTimeOffsetMs:0});
 await store.getState().submitAnswer(0);assert.equal(submitted.length,0);
});

test('a delayed question preserves its expired deadline and accepts an authoritative zero score',()=>{
 const {store}=fixture();const data=released(reading());
 store.setState({serverTimeOffsetMs:0,players:[{userId:'me',score:250}]});
 data.answersOpenAtMs=Date.now()-20000;data.questionStartTimeMs=data.answersOpenAtMs;
 store.getState().handleQuestion(data);
 assert.equal(store.getState().questionTimeRemaining,0);
 assert.equal(store.getState().players[0].score,0);
 assert.equal(store.getState().serverTimeOffsetMs,0);
});
test('time synchronization preserves large valid device clock offsets',()=>{
 for(const skew of [-300000,-120000,120000,300000]){
  const {store}=fixture();const clientNow=Date.now();const serverNow=clientNow-skew;
  store.getState().handleTimeSync({clientTimeMs:clientNow,serverReceiveTimeMs:serverNow,serverSendTimeMs:serverNow});
  assert.ok(Math.abs(store.getState().serverTimeOffsetMs-skew)<1000);
  const data=released(reading());data.serverTimeMs=serverNow;data.answersOpenAtMs=serverNow;
  data.questionStartTimeMs=serverNow;
  store.getState().handleQuestion(data);
  assert.ok(store.getState().questionTimeRemaining>=14,'new round must not appear expired');
 }
});
