#!/usr/bin/env node
// Runs only against the disposable protocol lab; never accept arbitrary remote URLs.
const assert=require('node:assert/strict'),fs=require('node:fs'),crypto=require('node:crypto');
const {Pool}=require('../node_modules/pg');
const {Client}=require('../../client/node_modules/@heroiclabs/nakama-js');
globalThis.window=globalThis;
const root=require('node:path').resolve(__dirname,'../..');
assert.ok(process.argv.includes('--seed')||process.argv.includes('--run'),'Use --seed then --run on the isolated local lab');
const db=new Pool({connectionString:'postgresql://quiz_local@127.0.0.1:55439/quiz_matchmaking'});
const api=new Client('isolated-queue-test','127.0.0.1','57550',false,10000,false),sockets=[],searches=[];
const file=root+'/logs/matchmaking-proof-fixture.json';
const scenarios=[
 {name:'global_gap',mode:'global',global:[1000,1400],expected:false},
 {name:'topic_guard',mode:'global',topic:[1800,200],expected:false},
 {name:'provisional_topic',mode:'global',topic:[1800,200],games:0,expected:true},
 {name:'topic_only',mode:'topic',global:[200,1800],expected:true},
 {name:'topic_gap',mode:'topic',topic:[1000,1400],expected:false},
 {name:'learning',mode:'learning',global:[200,1800],topic:[200,1800],expected:true},
 {name:'mutual_window',mode:'global',global:[1000,1150],age:[31000,0],expected:false},
 {name:'wide_windows',mode:'global',global:[1000,1150],age:[31000,31000],expected:true},
 {name:'disjoint_topics',mode:'topic',selection:[['a'],['b']],expected:false},
 {name:'all_single_overlap',mode:'global',selection:[[],['b']],expected:true},
 {name:'crossed_topics',mode:'topic',topic:[1000,1400],otherTopic:[1400,1000],selection:[[],[]],expected:false},
 {name:'boundary_equal',mode:'topic',topic:[1000,1100],expected:true},
];
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function rpc(s,name,p={}){const r=await api.rpc(s,name,p);return typeof r.payload==='string'?JSON.parse(r.payload):r.payload;}
async function seed(){
 const prefix='qproof_'+crypto.randomBytes(4).toString('hex');
 for(const item of scenarios){
  item.category=prefix+'_'+item.name;
  const result=await db.query(`INSERT INTO categories(category_key,name,is_active,min_questions_required,questions_per_match,rating_policy) VALUES($1,$1,true,3,7,$2) RETURNING id`,[item.category,item.mode]);
  for(const leaf of ['a','b']){
   const category=item.category+'_'+leaf;
   const child=await db.query(`INSERT INTO categories(category_key,name,parent_id,is_active,min_questions_required,questions_per_match,rating_policy) VALUES($1,$1,$2,true,3,7,'inherit') RETURNING id`,[category,result.rows[0].id]);
   await db.query(`INSERT INTO questions(category,category_id,difficulty,question_text,options,correct_index,is_active) SELECT $1,$2,'easy','Protocol fixture '||i,'["Correct","Wrong","Other"]'::jsonb,0,true FROM generate_series(1,22)i`,[category,child.rows[0].id]);
  }
 }
 fs.mkdirSync(root+'/logs',{recursive:true});fs.writeFileSync(file,JSON.stringify(scenarios,null,2));
 console.log(JSON.stringify({seeded:scenarios.length,fixture:file,restartLocalRuntimeToRefreshCatalog:true}));
}
async function run(){
 const cases=JSON.parse(fs.readFileSync(file)),results=[];
 for(const c of cases){
  const actors=[];
  for(let i=0;i<2;i++){
   const session=await api.authenticateCustom('quizzy_qproof_'+crypto.randomUUID(),true);
   const topicRating=(c.topic||[1000,1000])[i],otherRating=(c.otherTopic||[1000,1000])[i];
   await db.query(`UPDATE storage SET value=jsonb_set(value,'{mmr}',$2::jsonb),version=md5(random()::text) WHERE collection='player_data' AND key='global_mmr' AND user_id=$1`,[session.user_id,JSON.stringify((c.global||[1000,1000])[i])]);
   const topicValue={};for(const [suffix,rating]of [['a',topicRating],['b',otherRating]])topicValue[c.category+'_'+suffix]={mmr:rating,gamesPlayed:c.games??10};
   await db.query(`INSERT INTO storage(collection,key,user_id,value,version,read,write) VALUES('player_data','category_mmr',$1,$2::jsonb,md5(random()::text),2,0) ON CONFLICT(collection,key,user_id) DO UPDATE SET value=EXCLUDED.value,version=EXCLUDED.version`,[session.user_id,JSON.stringify(topicValue)]);
   const selected=(c.selection||[['a'],['a']])[i];
   const begin=await rpc(session,'begin_matchmaking',{searchId:'proof_'+crypto.randomUUID(),category:c.category,allInCategory:selected.length===0,subcategories:selected.map(x=>c.category+'_'+x)});
   searches.push({session,id:begin.searchId});
   if(c.age?.[i])await db.query(`UPDATE storage SET value=jsonb_set(value,'{search,startedAt}',to_jsonb(($2::bigint))) ,version=md5(random()::text) WHERE collection='player_state' AND key='game_state' AND user_id=$1`,[session.user_id,Date.now()-c.age[i]]);
   const socket=api.createSocket(false,false);sockets.push(socket);await socket.connect(session,true);
   const actor={socket,session,matched:null,packets:[],startedAt:Date.now()};
   socket.onmatchmakermatched=data=>actor.matched=data;
   socket.onmatchdata=data=>actor.packets.push(JSON.parse(new TextDecoder().decode(data.data)));
   await socket.addMatchmaker('*',2,2,{search_id:begin.searchId,search_protocol:'2'},{search_generation:1});actors.push(actor);
  }
  const deadline=Date.now()+(c.expected?6000:2600);
  while(Date.now()<deadline&&!actors.every(a=>a.matched))await sleep(50);
  assert.equal(actors.every(a=>a.matched),c.expected,c.name+' candidate validity');
  if(c.expected){
   assert.ok(actors[0].matched.match_id,c.name+' must allocate authoritative match');
   assert.equal(actors[0].matched.match_id,actors[1].matched.match_id);
   await Promise.all(actors.map(a=>a.socket.joinMatch(a.matched.match_id)));
   await sleep(100);
   for(const actor of actors)assert.equal(actor.packets.find(p=>p.ratingPolicy)?.ratingPolicy.mode,c.mode,'frozen visible scope');
  }
  results.push({case:c.name,expected:c.expected,passed:true,queueMs:c.expected?Date.now()-actors[1].startedAt:null});
  console.log(JSON.stringify(results.at(-1)));
  for(const actor of actors){
   const search=searches.find(s=>s.session===actor.session);await rpc(actor.session,'cancel_matchmaking',{searchId:search.id});
   actor.socket.disconnect(false);
  }
 }
 const report={nakama:'3.21.1',intervalSeconds:1,cases:results,passed:results.length,recordedAt:new Date().toISOString()};
 fs.writeFileSync(root+'/logs/matchmaking-runtime-proof.json',JSON.stringify(report,null,2));
}
(async()=>{if(process.argv.includes('--seed'))await seed();else await run();})().catch(e=>{console.error(e.message||e);process.exitCode=1;}).finally(async()=>{
 for(const socket of sockets){try{socket.disconnect(false)}catch{}}
 await db.end();process.exit(process.exitCode||0);
});
