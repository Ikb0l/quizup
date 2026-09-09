const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const ts=require('typescript');
const zustand=require('zustand');
const source=fs.readFileSync(require.resolve('../src/stores/gameStore.ts'),'utf8');
const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
function fixture(){
 const exports={};const audio=[];
 const nk={getSession:()=>({user_id:'me'}),getConnectionState:()=> 'connected'};
 vm.runInNewContext(compiled,{exports,console:{warn(){},error(){}},setTimeout,clearTimeout,setInterval,clearInterval,
  require(id){
   if(id==='zustand')return zustand;
   if(id.includes('/nakama'))return{default:nk};
   if(id.includes('/audio'))return{gameSounds:new Proxy({},{get:(_,key)=>()=>audio.push(key)})};
   if(id.includes('/notifications'))return{notifyIfAllowed(){}};
   if(id.endsWith('Store')){const name=id.split('/').at(-1);return{['use'+name[0].toUpperCase()+name.slice(1)]:{getState:()=>({})}};}
   throw new Error(id);
  }
 });
 const store=exports.useGameStore;
 store.setState({matchId:'match.nakama',phase:'question',players:[{userId:'me',score:150}],questionHistory:[]});
 return {store,audio};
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
