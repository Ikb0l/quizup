#!/usr/bin/env node
// Isolated native Nakama rehearsal. Never accepts a remote host or production DB.
const assert=require('node:assert/strict');const {randomUUID}=require('node:crypto');
const fs=require('node:fs');const path=require('node:path');
const {Client:PgClient}=require('pg');
globalThis.window ||= globalThis;
const {Client:NakamaClient,Session}=require('../../client/node_modules/@heroiclabs/nakama-js');
const {createDefaultSeasonRules}=require('../build/shared/seasons.js');
const {bridgeCredential}=require('../tests/helpers/local-bridge-credential.cjs');
const root=path.resolve(__dirname,'../..'),base='http://127.0.0.1:18360';
const databaseUrl=new URL(process.env.SEASON_REHEARSAL_DATABASE_URL||'postgres://season_test@127.0.0.1:55439/capacity_season_runtime_verify');
assert.equal(databaseUrl.hostname,'127.0.0.1');assert.equal(databaseUrl.pathname,'/capacity_season_runtime_verify');
const db=new PgClient({connectionString:databaseUrl.toString()});
const nakama=new NakamaClient('season-test-key','127.0.0.1','18360',false),sockets=[],evidence=[];
const report=path.resolve(root,process.env.SEASON_REHEARSAL_REPORT||'logs/season-implementation-20261007/live-season-rehearsal.json');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function request(route,body,authorization){
 const res=await fetch(base+route,{method:'POST',headers:{'Content-Type':'application/json',...(authorization?{Authorization:authorization}:{})},body:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
 const data=await res.json();if(!res.ok)throw Error(route+': '+(data.message||data.error||res.status));return data;
}
async function auth(id,vars={}){if(id.startsWith('quizzy_'))vars={...vars,bridgeToken:bridgeCredential(id)};const session=await request('/v2/account/authenticate/custom?create=true',{id,vars},'Basic '+Buffer.from('season-test-key:').toString('base64'));return {...session,userId:JSON.parse(Buffer.from(session.token.split('.')[1],'base64url')).uid};}
async function rpc(user,name,payload={}){const r=await request('/v2/rpc/'+name,JSON.stringify(payload),'Bearer '+user.token);return JSON.parse(r.payload||'{}');}
async function cron(){const r=await request('/v2/rpc/_cron_seasons_v2?http_key=season-test-http','{}');return JSON.parse(r.payload||'{}');}
async function until(read,predicate,label,timeout=60000){const untilAt=Date.now()+timeout;let latest;while(Date.now()<untilAt){latest=await read();if(predicate(latest))return latest;await wait(250);}throw Error('Timed out '+label+': '+JSON.stringify(latest).slice(0,500));}
function passed(label,details={}){evidence.push({label,...details});console.log('PASS '+label);}
async function ranked(users,category){
 const actors=await Promise.all(users.map(async(user,index)=>{const socket=nakama.createSocket(false,false);await socket.connect(Session.restore(user.token,user.refresh_token),false);sockets.push(socket);return {user,index,socket,answers:new Set(),errors:[],ended:null,matched:null,seasonSeen:false};}));
 for(const a of actors){a.socket.onerror=e=>a.errors.push(String(e));a.socket.onmatchmakermatched=m=>{a.matched=m.match_id;a.socket.joinMatch(m.match_id).catch(e=>a.errors.push(String(e)));};
  a.socket.onmatchdata=m=>{const d=JSON.parse(new TextDecoder().decode(m.data));if(d.season)a.seasonSeen=true;
   if(m.op_code===20&&d.answersAvailable&&d.question?.options?.length){const key=d.question.id+':'+d.questionNumber;if(a.answers.has(key))return;a.answers.add(key);
    const correct=d.question.options.indexOf('Correct season answer');assert.ok(correct>=0);
    const answerIndex=a.index===0?correct:(correct+1)%d.question.options.length;
    setTimeout(()=>a.socket.sendMatchState(m.match_id,10,JSON.stringify({answerIndex,questionNumber:d.questionNumber,questionId:d.question.id})).catch(e=>a.errors.push(String(e))),1050);
   }
   if(m.op_code===30&&d.resultRevision!==0)a.ended=d;
  };
 }
 const searches=await Promise.all(actors.map(a=>rpc(a.user,'begin_matchmaking',{searchId:randomUUID(),category,subcategories:[],allInCategory:true})));
 await Promise.all(actors.map((a,index)=>a.socket.addMatchmaker('*',2,2,{search_id:searches[index].searchId,search_protocol:'2'},{search_generation:1})));
 await until(()=>actors,a=>a.every(x=>x.ended),'ranked completion',90000);
 for(const a of actors){assert.deepEqual(a.errors,[]);assert.equal(a.answers.size,3);await a.socket.leaveMatch(a.matched);}
 assert.equal(actors[0].matched,actors[1].matched);return {id:actors[0].matched,actors};
}
async function main(){
 fs.mkdirSync(path.dirname(report),{recursive:true});
 await db.connect();assert.equal((await db.query("SELECT current_database() name")).rows[0].name,'capacity_season_runtime_verify');
 assert.equal((await db.query("SELECT stack_id FROM local_season_rehearsal_guard WHERE stack_id='isolated-season-20261007'")).rowCount,1);
 const suffix=randomUUID().slice(0,8),admin=await auth('admin_token_999000199',{adminToken:'season-local-admin',adminTelegramId:'999000199'});
 assert.equal((await rpc(admin,'admin_verify_session')).valid,true);
 const users=[];for(let i=0;i<12;i++)users.push(await auth('quizzy_season_'+suffix+'_'+i));
 await db.query("UPDATE users SET metadata=metadata||'{\"isQA\":true}' WHERE id=$1",[admin.userId]);
 const hidden=await rpc(users[0],'get_season_overview_v2');assert.equal(hidden.available,false);
 await assert.rejects(rpc(users[0],'admin_list_seasons_v2'),/Admin|admin|Unauthorized|permission|Forbidden/);
 passed('real authenticated endpoints and disabled-state access');
 await cron();let control=await rpc(admin,'admin_get_season_control_v2');
 control=await rpc(admin,'admin_update_season_control_v2',{operationId:randomUUID(),expectedRevision:control.revision,reason:'Isolated complete season rehearsal',admissionsEnabled:true,applicationEnabled:true,grantsEnabled:true,deliveryEnabled:false,uiEnabled:true,publicationEnabled:true});
 assert.equal(control.publicationReady,true);
 const category='season_live_'+suffix;
 await rpc(admin,'admin_create_category',{category:{categoryKey:category,name:'Season local rehearsal',minQuestionsRequired:3,questionsPerMatch:3,useGlobalQuestionCount:false,timePerQuestion:5,useGlobalAnswerTime:false,isActive:true}});
 await db.query("UPDATE categories SET rating_policy='global' WHERE category_key=$1",[category]);
 await db.query("INSERT INTO questions(category,difficulty,question_text,options,correct_index) SELECT $1,'easy','Season fixture question '||n,'[\"Correct season answer\",\"Incorrect season answer\"]',0 FROM generate_series(1,15) n",[category]);
 await rpc(admin,'admin_refresh_question_cache',{category});
 const topic=(await db.query('SELECT id,rating_policy_version FROM categories WHERE category_key=$1',[category])).rows[0];
 const rules=createDefaultSeasonRules();rules.name={en:'Isolated season rehearsal',uz:'Mavsum sinovi'};
 rules.startsAtMs=Date.now()+60000;rules.endsAtMs=rules.startsAtMs+7*86400000;rules.topics=[{id:topic.id,key:category,label:{en:'Fixture',uz:'Sinov'},revision:topic.rating_policy_version}];
 rules.qualification={games:1,opponents:1,minimumQuestions:3,answerCompletionBps:8000};rules.minimumPlacementField=2;rules.pairDailyCap=1;
 rules.rewards=[['rehearsal_title','title',null],['rehearsal_frame','frame','/assets/progression/laurel.svg'],['rehearsal_cover','cover','/assets/progression/open_library.svg']].map(([id,kind,asset])=>({id,kind,asset,version:1,name:{en:'Season '+kind,uz:'Mavsum '+kind},description:{en:'Isolated fixture reward',uz:'Sinov mukofoti'}}));
 rules.rewardRules=[{id:'participation',family:'participation',basis:'participation',rewardId:'rehearsal_title',minimumGames:1,minimumOpponents:1},{id:'earned',family:'tier',basis:'earned_tier',rewardId:'rehearsal_frame',minimumRating:0},{id:'winner',family:'placement',basis:'placement',rewardId:'rehearsal_cover',maximumPlace:1}];rules.notifications={start:false,results:false,rewards:false};
 let detail=await rpc(admin,'admin_save_season_v2',{operationId:randomUUID(),expectedRevision:0,rules});const seasonId=detail.season.id;
 const preview=await rpc(admin,'admin_preview_season_v2',{seasonId,expectedRevision:detail.season.revision});assert.equal(preview.validation.valid,true,JSON.stringify(preview.validation));
 const publish={operationId:randomUUID(),seasonId,expectedRevision:detail.season.revision,previewId:preview.previewId,reason:'Isolated rehearsal publication'};
 detail=await rpc(admin,'admin_publish_season_v2',publish);assert.equal(detail.season.state,'scheduled');assert.deepEqual(await rpc(admin,'admin_publish_season_v2',publish),detail);
 // Only fixture clocks move. Frozen public rules retain their original hash.
 await db.query("UPDATE seasons SET start_date=now()-interval '1 second' WHERE id=$1",[seasonId]);
 await db.query("UPDATE season_jobs SET next_attempt_at=now() WHERE season_id=$1 AND kind='lifecycle'",[seasonId]);await cron();
 assert.equal((await rpc(users[0],'get_season_overview_v2')).state,'active');
 assert.equal((await db.query('SELECT count(*)::int n FROM season_seed_snapshots WHERE season_id=$1',[seasonId])).rows[0].n,12);
 passed('draft, preview, idempotent publication, automatic activation and 12-player seed snapshot',{seasonId});
 const match=await ranked(users.slice(0,2),category);assert.ok(match.actors.every(a=>a.seasonSeen));
 const receipts=await until(async()=>{await cron();return Promise.all(users.slice(0,2).map(u=>rpc(u,'get_season_match_result_v2',{matchId:match.id})));},r=>r.every(x=>x.season?.status==='applied'),'paired seasonal receipts');
 assert.deepEqual(receipts.map(x=>x.season.delta),[30,-30]);assert.ok(receipts.every(x=>x.season.qualified&&x.season.qualificationCredit));
 const ordinary=await rpc(users[0],'get_match_result',{matchId:match.id});assert.equal(ordinary.accepted,true);
 passed('real matchmaking, three answered rounds, ordinary receipts and paired seasonal accounting',{matchId:match.id,deltas:receipts.map(x=>x.season.delta)});
 const capped=await ranked(users.slice(0,2),category);await cron();const cap=await rpc(users[0],'get_season_match_result_v2',{matchId:capped.id});assert.equal(cap.season.rated,false);assert.equal(cap.season.exclusionReason,'pair_daily_cap');
 passed('repeat-pair cap preserves ordinary gameplay without season rating');
 detail=await rpc(admin,'admin_get_season_v2',{seasonId});detail=await rpc(admin,'admin_season_operation_v2',{operationId:randomUUID(),seasonId,expectedRevision:detail.season.revision,operation:'pause',reason:'Verify ordinary games during seasonal pause'});
 const paused=await ranked(users.slice(2,4),category);assert.equal((await rpc(users[2],'get_season_match_result_v2',{matchId:paused.id})).season,null);
 passed('paused season leaves ordinary ranked play available');
 await db.query("UPDATE seasons SET end_date=now()-interval '1 millisecond' WHERE id=$1",[seasonId]);
 detail=await until(async()=>{await cron();return rpc(admin,'admin_get_season_v2',{seasonId});},d=>d.season.state==='finalized'&&d.season.delivery==='complete','automatic finalization and grants');
 const rewards=await rpc(users[0],'list_season_rewards_v2',{seasonId});assert.equal(rewards.rewards.filter(x=>x.state==='granted').length,3);
 const inventory=await rpc(users[0],'list_my_rewards',{ownedOnly:true,limit:50});const owned=inventory.items.filter(x=>x.permanent);assert.equal(owned.length,3);
 let profile=await rpc(users[0],'get_my_progression');assert.equal(profile.enabled,false);assert.equal(profile.collectionEnabled,true);
 const selections={titleId:owned.find(x=>x.kind==='title').instanceId,frameId:owned.find(x=>x.kind==='frame').instanceId,coverId:owned.find(x=>x.kind==='cover').instanceId,showcaseIds:[]};
 profile=await rpc(users[0],'update_progression_profile',{requestId:randomUUID(),expectedRevision:profile.revision,selections,preferences:{showPublicProgression:false}});assert.deepEqual(profile.selections,selections);
 await db.query("UPDATE progression_control SET epoch_id='season-rehearsal-next'");
 profile=await rpc(users[0],'get_my_progression');assert.deepEqual(profile.selections,selections);assert.equal(profile.preferences.showPublicProgression,false);
 const exported=await rpc(users[0],'export_my_progression');assert.equal(exported.seasons.outcomes.length,1);assert.equal(exported.seasons.ledger.length,2);
 passed('automatic grants, permanent inventory, equip with XP off, epoch independence and private export');
 detail=await rpc(admin,'admin_season_operation_v2',{operationId:randomUUID(),seasonId,expectedRevision:detail.season.revision,operation:'archive',reason:'Complete isolated lifecycle rehearsal'});assert.equal(detail.season.state,'archived');
 assert.equal((await rpc(users[0],'get_season_outcome_v2',{seasonId})).ownStanding.place,1);
 passed('archive preserves final result and permanent ownership');
 const database=(await db.query('SELECT version() AS version')).rows[0].version;
 fs.writeFileSync(report,JSON.stringify({status:'passed',runtime:'Nakama3.21.1',database,syntheticAccounts:12,realHumans:0,evidence},null,2)+'\n');
}
if(!process.argv.includes('--run'))console.log('No changes made. Use --run with the isolated native season rehearsal stack on127.0.0.1:18360/55439.');
else main().catch(error=>{console.error(error);fs.writeFileSync(report,JSON.stringify({status:'failed',error:String(error),evidence},null,2)+'\n');process.exitCode=1;}).finally(async()=>{for(const socket of sockets)socket.disconnect(false);await db.end();});
