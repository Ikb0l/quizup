const test=require('node:test'),assert=require('node:assert/strict');
const {drainTournamentProgression}=require('../../build/main/tournament-progression-work');
const locks=require('../../build/main/runtime-locks');
function setup(t){
 const original={...locks};t.after(()=>Object.assign(locks,original));
 const state={requested:'1',completed:'0',status:'in_progress',error:null,attempts:0,owned:true,busy:false,released:0};
 locks.tryAcquireRuntimeLock=()=>state.busy?null:{key:'job',owner:'one'};
 locks.refreshRuntimeLock=()=>state.owned;locks.releaseRuntimeLock=()=>state.released++;
 const nk={sqlQuery(sql){
  if(sql.includes('SELECT 1 FROM tournament_progression_work'))return state.requested!==state.completed?[{}]:[];
  if(sql.includes('SELECT w.requested_revision'))return state.requested!==state.completed&&state.status!=='paused'?[{revision:state.requested,status:state.status}]:[];
  throw Error(sql);
 },sqlExec(sql,p){
  if(sql.includes('SET attempts='))state.attempts++;
  else if(sql.includes('SET completed_revision=')){if(state.owned){state.completed=p[1];state.error=null;}}
  else if(sql.includes('SET last_error=')){if(state.owned)state.error=p[1];}
  else throw Error(sql);
 }};return{state,nk,logger:{error(){}}};
}
test('a simultaneous completion causes another pass before the queue is acknowledged',t=>{
 const {state,nk,logger}=setup(t);let passes=0;
 assert.equal(drainTournamentProgression(nk,logger,'event',()=>{passes++;if(passes===1)state.requested='2';}),true);
 assert.equal(passes,2);assert.equal(state.completed,'2');assert.equal(state.released,1);
});
test('a failed pass persists its error and later retry finishes the same request',t=>{
 const {state,nk,logger}=setup(t);
 drainTournamentProgression(nk,logger,'event',()=>{throw Error('Interrupted SQL');});
 assert.equal(state.completed,'0');assert.match(state.error,/Interrupted SQL/);
 drainTournamentProgression(nk,logger,'event',()=>{});assert.equal(state.completed,'1');assert.equal(state.error,null);
});
test('busy and expired owners cannot erase pending work',t=>{
 const {state,nk,logger}=setup(t);state.busy=true;let passes=0;
 drainTournamentProgression(nk,logger,'event',()=>passes++);assert.equal(passes,0);assert.equal(state.completed,'0');
 state.busy=false;drainTournamentProgression(nk,logger,'event',()=>{state.owned=false;});assert.equal(state.completed,'0');
 state.owned=true;drainTournamentProgression(nk,logger,'event',()=>{});assert.equal(state.completed,'1');
});
test('paused events retain pending results until resumed and terminal events can retire work',t=>{
 const {state,nk,logger}=setup(t);state.status='paused';let passes=0;
 drainTournamentProgression(nk,logger,'event',()=>passes++);assert.equal(state.completed,'0');assert.equal(passes,0);
 state.status='in_progress';drainTournamentProgression(nk,logger,'event',()=>passes++);assert.equal(passes,1);
 state.status='cancelled';state.requested='2';drainTournamentProgression(nk,logger,'event',()=>passes++);assert.equal(passes,1);assert.equal(state.completed,'2');
});
