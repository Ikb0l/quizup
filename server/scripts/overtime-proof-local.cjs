#!/usr/bin/env node
// Disposable local runtime only. Uses the catalogue from matchmaking-proof-local --seed.
const assert=require('node:assert/strict'),fs=require('node:fs'),crypto=require('node:crypto');
const {Client}=require('../../client/node_modules/@heroiclabs/nakama-js'),{Pool}=require('../node_modules/pg');
assert.ok(process.argv.includes('--run'),'Use --run against the disposable local protocol lab');
globalThis.window=globalThis;
const root=require('node:path').resolve(__dirname,'../..');
const db=new Pool({connectionString:'postgresql://quiz_local@127.0.0.1:55439/quiz_matchmaking'});
const api=new Client('isolated-queue-test','127.0.0.1','57550',false,10000,false);
const category=JSON.parse(fs.readFileSync(root+'/logs/matchmaking-proof-fixture.json'))[0].category;
const actors=[],stages=new Set(),errors=[];
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function rpc(s,n,p){const r=await api.rpc(s,n,p);return typeof r.payload==='string'?JSON.parse(r.payload):r.payload;}
(async()=>{
 for(let i=0;i<2;i++){
  const session=await api.authenticateCustom('quizzy_otproof_'+crypto.randomUUID(),true),socket=api.createSocket(false,false);
  const actor={session,socket,questions:new Set(),end:null,matched:null};actors.push(actor);
  socket.onmatchmakermatched=m=>actor.matched=m;
  socket.onerror=e=>errors.push(String(e.message||e));
  socket.onmatchdata=message=>{
   const data=JSON.parse(new TextDecoder().decode(message.data));
   if(data.stage&&data.overtimeBlock!==undefined)stages.add(data.stage+':'+data.overtimeBlock);
   if(message.op_code===20&&data.answersAvailable!==false&&!actor.questions.has(data.questionNumber)){
    actor.questions.add(data.questionNumber);
    const answerIndex=data.question.options.findIndex(x=>x!=='Correct');
    setTimeout(()=>{void socket.sendMatchState(actor.matched.match_id,10,JSON.stringify({answerIndex,questionNumber:data.questionNumber,questionId:data.question.id})).catch(e=>errors.push(e.message));},1150+i*90);
   }
   if(message.op_code===30&&!data.completionPending&&!data.persistencePending)actor.end=data;
  };
  await socket.connect(session,true);
  const search=await rpc(session,'begin_matchmaking',{searchId:'otproof_'+crypto.randomUUID(),category,subcategories:[category+'_a'],allInCategory:false});
  await socket.addMatchmaker('*',2,2,{search_id:search.searchId,search_protocol:'2'},{search_generation:1});
 }
 let deadline=Date.now()+10000;
 while(!actors.every(a=>a.matched?.match_id)&&Date.now()<deadline)await sleep(50);
 assert.ok(actors.every(a=>a.matched?.match_id),'authoritative match allocated');
 await Promise.all(actors.map(a=>a.socket.joinMatch(a.matched.match_id,undefined,{questionSequenceVersion:'2'})));
 deadline=Date.now()+300000;let previous=0;
 while(!actors.every(a=>a.end)&&Date.now()<deadline){
  await sleep(500);
  if(actors[0].questions.size!==previous){previous=actors[0].questions.size;console.log(JSON.stringify({answeredQuestion:previous}));}
 }
 assert.deepEqual(errors,[]);
 for(const a of actors){assert.ok(a.end,'final result arrived');assert.equal(a.end.winnerId,null);assert.equal(a.questions.size,22);}
 const matchId=actors[0].matched.match_id;
 const durable=(await db.query(`SELECT completed,jsonb_array_length(input->'state'->'questions') AS questions,input->'state'->'overtimeReserveQuestions' AS reserves FROM accepted_match_results WHERE match_id=$1`,[matchId])).rows[0];
 const receipts=(await db.query(`SELECT value FROM storage WHERE collection='effect_receipts' AND key=$1`,['ranked:'+matchId])).rows;
 assert.equal(durable.completed,true);assert.equal(durable.questions,22);assert.equal(durable.reserves,null);
 assert.equal(receipts.length,2);for(const row of receipts){assert.equal(row.value.globalChange,0);assert.equal(row.value.change,0);}
 assert.deepEqual([...stages],['regulation:0','overtime:1','overtime:2','overtime:3']);
 const report={passed:true,questions:22,extraBlocks:[3,5,7],durable,pairedRatingReceipts:receipts.length,stages:[...stages],recordedAt:new Date().toISOString()};
 fs.writeFileSync(root+'/logs/overtime-runtime-proof.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report));
})().catch(e=>{console.error(e.stack||e);process.exitCode=1;}).finally(async()=>{for(const a of actors){try{a.socket.disconnect(false)}catch{}}await db.end();process.exit(process.exitCode||0);});
