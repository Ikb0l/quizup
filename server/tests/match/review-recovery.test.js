const test=require('node:test');
const assert=require('node:assert/strict');
const {sendMatchStateSnapshot,revealAnswer}=require('../../build/main/match-helpers.js');
const logger={info(){},warn(){},error(){},debug(){}};
function setup(extra={}) {
 const messages=[];
 const questions=Array.from({length:3},(_,i)=>({id:'q'+i,questionText:'Round '+(i+1),options:['A','B'],correctIndex:1,explanation:'Explanation '+i,passageText:'Passage '+i}));
 const state={matchId:'match.nakama',phase:'question',tickRate:10,questionStartTick:20,timePerQuestionMs:56000,currentQuestionIndex:1,
  revealedQuestionCount:1,questions,players:{
   me:{oderId:'me',score:150,streak:1,answeredCurrent:false,answers:[{questionIndex:0,answerIndex:1,correct:true,timeMs:1400}]},
   rival:{oderId:'rival',score:0,streak:0,answeredCurrent:false,answers:[{questionIndex:0,answerIndex:0,correct:false,timeMs:1600}]}
  },...extra};
 const dispatcher={broadcastMessage:(code,data,recipients)=>messages.push({code,data:JSON.parse(data),recipients})};
 return {state,dispatcher,messages};
}
test('rejoining player recovers only completed rounds before the current question',()=>{
 const {state,dispatcher,messages}=setup();const presence={userId:'me'};
 sendMatchStateSnapshot(state,30,dispatcher,presence);
 const history=messages.find(m=>m.code===22);
 assert.ok(history,'rejoin must restore completed review');
 assert.deepEqual(history.recipients,[presence]);assert.equal(history.data.userId,'me');assert.equal(history.data.matchId,state.matchId);
 assert.equal(history.data.questions.length,1);
 assert.deepEqual(history.data.questions[0],{questionId:'q0',questionNumber:1,questionText:'Round 1',passage:'Passage 0',options:['A','B'],correctIndex:1,explanation:'Explanation 0',myAnswerIndex:1,myCorrect:true,myTimeMs:1400,opponentAnswerIndex:0,opponentCorrect:false});
 assert.equal(messages.find(m=>m.code===20).data.questionNumber,2);
 assert.equal(Object.hasOwn(messages.find(m=>m.code===20).data.question,'correctIndex'),false);
});
test('review recovery is private to participants and empty before the first reveal',()=>{
 for(const [extra,presence] of [[{}, {userId:'spectator'}],[{revealedQuestionCount:0},{userId:'me'}]]){
  const {state,dispatcher,messages}=setup(extra);sendMatchStateSnapshot(state,30,dispatcher,presence);
  assert.equal(messages.some(m=>m.code===22),false);
 }
});
test('revealed timeout answers recover, while a surrendered unrevealed question stays private',()=>{
 const {state,dispatcher,messages}=setup();revealAnswer(state,600,dispatcher,logger);
 assert.equal(state.revealedQuestionCount,2);
 state.phase='ended';state.lastMatchEnd={reason:'forfeit'};state.completionOwnershipReleased=true;state.currentQuestionIndex=2;
 sendMatchStateSnapshot(state,601,dispatcher,{userId:'me'});
 const history=messages.filter(m=>m.code===22).flatMap(m=>m.data.questions);
 assert.equal(history.length,2);assert.equal(history[1].myAnswerIndex,null);assert.equal(history[1].myCorrect,false);
 assert.equal(history.some(q=>q.questionNumber===3),false);
});
test('pending completion sends no final snapshot before player ownership is released',()=>{
 const {state,dispatcher,messages}=setup({phase:'ended',lastMatchEnd:{reason:'completed'},completionOwnershipReleased:false});
 sendMatchStateSnapshot(state,601,dispatcher,{userId:'me'});
 assert.deepEqual(messages,[]);
});
