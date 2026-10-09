const test=require('node:test');const assert=require('node:assert/strict');const {randomUUID}=require('node:crypto');
const {createSeasonFixture}=require('./fixture.cjs');const {setup,admit,capture,receipts,apply}=require('./scenario.cjs');
test('independent ordered replay, qualification boundaries and more than 64 opponents',{skip:!process.env.SEASON_TEST_DATABASE_URL,timeout:60000},async t=>{
 const fixture=await createSeasonFixture(),p=fixture.pool;
 try{
  await p.query("INSERT INTO users(id,username) SELECT gen_random_uuid(),'population_'||n FROM generate_series(1,10000) n");
  const began=performance.now(),f=await setup(p,{seed:{mode:'soft',base:10,floor:0,ceiling:100,carryBps:0},qualification:{games:20,opponents:5,minimumQuestions:3,answerCompletionBps:8000}});
  const setupMs=performance.now()-began;assert.equal((await p.query('SELECT count(*)::int n FROM season_seed_snapshots WHERE season_id=$1',[f.sid])).rows[0].n,10005);
  const caps=[],latencies=[];let expected=10,peak=null,qualifying=0;
  for(let i=0;i<90;i++){
   const peer=randomUUID();await p.query('INSERT INTO users(id,username) VALUES($1,$2)',[peer,'opponent_'+i]);f.users.push(peer);
   const start=performance.now(),a=await admit(p,f,0,f.users.length-1);latencies.push(performance.now()-start);
   const win=i%5>=2,draw=i%13===0,natural=i%7!==0,answers=i%11===0?2:3;
   const cap=await capture(p,f,a,{winner:draw?null:win?f.users[0]:peer,natural,answers});await receipts(p,f,cap);caps.push(cap);
   const delta=draw?0:win?30:-30;expected=Math.max(0,Math.min(100,expected+delta));peak=Math.max(peak??0,expected);
   if(natural&&answers===3)qualifying++;
  }
  // Every later owner result is blocked while the first admission is unresolved.
  for(const cap of caps.slice(1).reverse())assert.equal(await apply(p,cap.source),false);
  for(const cap of caps){assert.equal(await apply(p,cap.source),true);assert.equal(await apply(p,cap.source),true);}
  const read=async()=> (await p.query('SELECT rating,earned_peak_rating,games_played,rated_games,qualifying_games,distinct_opponents,qualified_at IS NOT NULL qualified FROM season_entries WHERE season_id=$1 AND user_id=$2',[f.sid,f.users[0]])).rows[0];
  assert.ok(qualifying>64);const projection=await read();assert.deepEqual(projection,{rating:expected,earned_peak_rating:peak,games_played:90,rated_games:90,qualifying_games:qualifying,distinct_opponents:qualifying,qualified:true});
  assert.equal((await p.query('SELECT count(*)::int n FROM season_opponents WHERE season_id=$1 AND user_id=$2',[f.sid,f.users[0]])).rows[0].n,qualifying);
  // More than 64 rated opponents are retained, while qualification opponents
  // count only the engaged natural matches required by the published contract.
  assert.equal((await p.query('SELECT count(DISTINCT CASE WHEN user_low=$2 THEN user_high ELSE user_low END)::int n FROM season_match_admissions WHERE season_id=$1 AND $2 IN(user_low,user_high)',[f.sid,f.users[0]])).rows[0].n,90);
  const rebuildStart=performance.now();assert.equal((await p.query('SELECT season_rebuild($1) n',[f.sid])).rows[0].n,90);assert.deepEqual(await read(),projection);
  assert.equal((await p.query('SELECT count(*)::int n FROM season_rating_ledger WHERE season_id=$1',[f.sid])).rows[0].n,360);
  latencies.sort((a,b)=>a-b);t.diagnostic(JSON.stringify({environment:'isolated PostgreSQL15.13 loopback',seededAccounts:10005,setupAndActivationMs:Math.round(setupMs),admissions:90,admissionConcurrency:1,admissionP50Ms:latencies[45],admissionP95Ms:latencies[85],admissionP99Ms:latencies[89],rebuild90Ms:performance.now()-rebuildStart,productionCapacityClaim:false}));
 }finally{await fixture.close();}
});
