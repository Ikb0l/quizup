const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const zustand = require('zustand');
const source = fs.readFileSync(require.resolve('../src/stores/gameStore.ts'),'utf8');
const compiled = ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
function fixture() {
 const exports={}, audio=[], submitted=[];
 const nakama={getSession:()=>({user_id:'me'}),getConnectionState:()=> 'connected', submitAnswer:async(...args)=>submitted.push(args)};
 vm.runInNewContext(compiled,{exports,console:{warn(){},error(){}},setTimeout,clearTimeout,setInterval,clearInterval,
  require(id) {
   if(id==='zustand') return zustand;
   if(id.includes('/nakama')) return {default:nakama};
   if(id.includes('/audio')) return {gameSounds:new Proxy({},{get:(_,key)=>()=>audio.push(key)})};
   if(id.includes('/notifications')) return {notifyIfAllowed(){}};
   if(id.endsWith('Store')) {const name=id.split('/').at(-1);return {['use'+name[0].toUpperCase()+name.slice(1)]:{getState:()=>({})}};}
   throw new Error(id);
  }
 });
 const store=exports.useGameStore;
 store.setState({matchId:'current.nakama',phase:'countdown',connectionState:'connected',players:[{userId:'me',score:0}],questionHistory:[]});
 return {store,audio,submitted};
}
function reading(number=1) {
 const now=Date.now();
 return {questionNumber:number,totalQuestions:7,category:'science',question:{id:'q'+number,text:'Read this question',options:[],difficulty:'easy'},timeLimit:15,timeLimitMs:15000,questionStartTimeMs:now+2000,questionShownAtMs:now,answersOpenAtMs:now+2000,answersAvailable:false,serverTimeMs:now,scores:{me:0}};
}
const released = data => ({...data,answersAvailable:true,question:{...data.question,options:['A','B']}});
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
test('a reconnect with already-open options and an answered snapshot preserves the lock',async()=>{
 const {store,submitted}=fixture();const data=released(reading());data.answersOpenAtMs=Date.now()-3000;data.questionStartTimeMs=data.answersOpenAtMs;data.answeredBy={me:true};
 store.getState().handleQuestion(data);assert.equal(store.getState().answerSubmitted,true);
 await store.getState().submitAnswer(0);assert.equal(submitted.length,0);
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
