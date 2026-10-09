#!/usr/bin/env node
// Explicitly isolated Nakama RPC/SQL fixture. No production endpoint is accepted.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {Pool}=require('pg');globalThis.window ||= globalThis;
const {Client,Session}=require('../../client/node_modules/@heroiclabs/nakama-js');
const url=process.env.TOURNAMENT_OPERATIONS_TEST_DATABASE_URL;
assert.equal(url,'postgresql://ikbol@127.0.0.1:55418/tournament_operations_runtime_test','Use the owned disposable operations database');
const db=new Pool({connectionString:url,max:8}),base='http://127.0.0.1:18650',sdk=new Client('operations-test-key','127.0.0.1','18650',false);
const out=path.resolve(__dirname,'../../logs/tournament-operations-20261009');
const report={passed:false,events:[],checks:[],realGames:0,questionMessages:0};const sockets=[];
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function post(route,data,auth){const r=await fetch(base+route,{method:'POST',headers:{'Content-Type':'application/json',Authorization:auth||''},body:JSON.stringify(data),signal:AbortSignal.timeout(30000)});const v=await r.json();if(!r.ok)throw Error(route+': '+(v.message||v.error));return v;}
async function auth(id,vars={}){const s=await post('/v2/account/authenticate/custom?create=true',{id,vars},'Basic '+Buffer.from('operations-test-key:').toString('base64'));return{...s,id:Session.restore(s.token).user_id};}
async function rpc(session,name,data={}){return JSON.parse((await post('/v2/rpc/'+name,JSON.stringify(data),'Bearer '+session.token)).payload);}
async function until(fn,condition,label,timeout=30000){const end=Date.now()+timeout;while(Date.now()<end){const value=await fn();if(condition(value))return value;await sleep(200);}throw Error('Timeout: '+label);}
const iso=ms=>new Date(Date.now()+ms).toISOString();
let admin,category,players=[];
async function operations(id){return rpc(admin,'admin_tournament_operations',{tournamentId:id});}
async function action(id,name,data={},extra={}){const o=await operations(id);return rpc(admin,'admin_mutate_tournament_operations',{tournamentId:id,operationId:randomUUID(),expectedRevision:o.revision,action:name,reason:'Isolated runtime verification: '+name,data,...extra});}
async function create(name,format='single_elimination',size=128,best=1){const o={mode:'live',timezone:'Asia/Tashkent',windowMinutes:240,restMinutes:0,checkinMinutes:0,noShowMinutes:60,disconnectSeconds:30,appealMinutes:0,replayBudget:2,publication:'manual'};
 const r=await rpc(admin,'admin_create_tournament',{name,format,bracketSize:size,category,questionCount:1,timePerQuestionMs:5000,
 registrationStart:iso(-60000),registrationEnd:iso(3600000),tournamentStart:iso(7200000),seedingMode:'mmr',eligibilityMode:'open',ratingSource:'global',matchRatingMode:'unrated',overtimeEnabled:false,
 bestOfByRound:{default:best,winners:Array(Math.log2(size)).fill(best),losers:Array(2*(Math.log2(size)-1)).fill(best),grand_final:best},grandFinalReset:format==='double_elimination',
 botPolicy:{enabled:false,fillOnStart:false,replaceMissingBeforeMatch:false},rewards:{'1st':{coins:25},'2nd':{coins:10}},operationsPolicy:o});
 assert.ok(r.tournamentId);return r.tournamentId;}
async function register(id,entrants){for(let at=0;at<entrants.length;at+=10)await Promise.all(entrants.slice(at,at+10).map(p=>rpc(p,'register_for_tournament',{tournamentId:id})));await rpc(admin,'admin_start_tournament',{tournamentId:id});}
async function openReady(id){await db.query("UPDATE tournament_matches SET window_opens_at=now()-interval '5 seconds',window_closes_at=now()+interval '4 hours',ready_at=now() WHERE tournament_id=$1 AND status='ready'",[id]);}
async function bracket(format){const id=await create('Operations 100 entrants '+format,format);report.events.push({id,format,entrants:100});await register(id,players);
 let rows=(await db.query("SELECT * FROM tournament_matches WHERE tournament_id=$1 AND round_number=1 AND bracket_type='winners'",[id])).rows;
 assert.equal(rows.length,64);assert.equal(rows.filter(m=>m.status==='bye').length,28);
 let decisions=0;const seen=new Set();
 for(let iteration=0;iteration<250;iteration++){
  const o=await operations(id);if(o.publicationState==='provisional')break;
  const match=o.matches.find(m=>m.status==='ready');assert.ok(match,'Bracket must expose the next undecided series');assert.ok(!seen.has(match.id));seen.add(match.id);
  await action(id,'adjudicate',{matchId:match.id,winnerSlot:match.bracketType==='grand_final'&&match.matchNumber===1?2:1});decisions++;
 }
 const provisional=await operations(id);assert.equal(provisional.publicationState,'provisional');assert.equal(provisional.publicationVersion,0);
 assert.equal(decisions,format==='single_elimination'?99:199);
 await action(id,'publish');let published=await operations(id);assert.equal(published.publicationVersion,1);assert.equal(published.publicationState,'published');
 const placed=(await db.query('SELECT status,final_placement FROM tournament_participants WHERE tournament_id=$1',[id])).rows;
 assert.equal(placed.filter(p=>p.status==='winner').length,1);assert.equal(new Set(placed.map(p=>p.final_placement)).size,100);
 const before=(await db.query('SELECT user_id,reward_key,grant_status FROM tournament_reward_claims WHERE tournament_id=$1 ORDER BY user_id,reward_key',[id])).rows;
 assert.ok(before.some(c=>c.grant_status==='granted'));
 // Reopen already-paid finals and prove historical awards are reconciled by
 // versioned receipts, without granting the original prize a second time.
 const root=published.matches.find(m=>format==='double_elimination'?m.bracketType==='grand_final'&&m.matchNumber===1:m.bracketType==='winners'&&m.roundNumber===7);
 const correctionWindow={opensAt:iso(60000),closesAt:iso(241*60000)};
 const impact=await rpc(admin,'admin_preview_tournament_operations',{tournamentId:id,kind:'replay',matchId:root.id,scope:'cascade',...correctionWindow});
 assert.equal(impact.allowed,true);if(format==='double_elimination')assert.equal(impact.matches.length,2);
 await action(id,'replay',{matchId:root.id,scope:'cascade',impactHash:impact.impactHash,...correctionWindow});
 await action(id,'adjudicate',{matchId:root.id,winnerSlot:format==='double_elimination'?1:2});
 await action(id,'publish');published=await operations(id);assert.equal(published.publicationVersion,2);assert.equal(published.publications.length,2);
 assert.ok(published.rewardAdjustments.length>=2,'A changed paid winner must require award reconciliation');
 await action(id,'resolve_reward',{adjustmentId:published.rewardAdjustments[0].id,status:'waived'});
 report.checks.push(format+': post-payment correction preserves both publications and original reward claims, produces adjustment receipts'+(format==='double_elimination'?' and removes the obsolete grand-final reset':''));
 await action(id,'archive');published=await operations(id);assert.ok(published.archivedAt);
 const listing=await rpc(admin,'get_tournaments',{limit:100,offset:0});assert.ok(!(listing.tournaments||[]).some(t=>t.id===id));
 await action(id,'unarchive');assert.deepEqual((await db.query('SELECT user_id,reward_key,grant_status FROM tournament_reward_claims WHERE tournament_id=$1 ORDER BY user_id,reward_key',[id])).rows,before);
 report.events.at(-1).decisions=decisions;report.events.at(-1).byes=28;report.checks.push(format+': 100 real registrations, 28 byes, complete recorded bracket, reviewed publication, unique placements, idempotent rewards, archive');
 console.log(JSON.stringify({format,decisions,passed:true}));
}
async function realGames(){const id=await create('Operations real game and replay','single_elimination',8,1);report.events.push({id,kind:'runtime-replay'});await register(id,players.slice(0,2));await openReady(id);
 const row=(await db.query("SELECT m.*,p1.user_id u1,p2.user_id u2 FROM tournament_matches m JOIN tournament_participants p1 ON p1.id=m.player1_participant_id JOIN tournament_participants p2 ON p2.id=m.player2_participant_id WHERE m.tournament_id=$1 AND m.status='ready'",[id])).rows[0];assert.ok(row);
 const pair=[players.find(p=>p.id===row.u1),players.find(p=>p.id===row.u2)],seen=[new Set(),new Set()],errors=[];
 const pending=new Set();const track=p=>{pending.add(p);p.catch(e=>errors.push(String(e))).finally(()=>pending.delete(p));};
 for(let i=0;i<pair.length;i++){const socket=sdk.createSocket(false,false);sockets.push(socket);pair[i].socket=socket;await socket.connect(Session.restore(pair[i].token,pair[i].refresh_token),true);
  socket.onmatchdata=m=>{const data=JSON.parse(new TextDecoder().decode(m.data));if(m.op_code!==20||data.answersAvailable===false||!data.question)return;const key=m.match_id+':'+data.question.id;if(seen[i].has(key))return;seen[i].add(key);report.questionMessages++;
   track((async()=>{await sleep(1100);const correct=data.question.options.indexOf('Correct');assert.ok(correct>=0);await socket.sendMatchState(m.match_id,10,JSON.stringify({questionNumber:data.questionNumber,questionId:data.question.id,answerIndex:i===0?correct:(correct+1)%2}));})());};
 }
 async function play(){await Promise.all(pair.map(p=>rpc(p,'tournament_ready_check',{tournamentId:id,matchId:row.id,ready:true})));
  const starts=await Promise.all(pair.map(p=>rpc(p,'start_tournament_match',{tournamentId:id,matchId:row.id})));assert.equal(starts[0].matchId,starts[1].matchId);
  await Promise.all(pair.map(p=>p.socket.joinMatch(starts[0].matchId)));await until(()=>db.query('SELECT status FROM tournament_matches WHERE id=$1',[row.id]),r=>r.rows[0].status==='completed','real game finish',60000);report.realGames++;return starts[0].matchId;
 }
 const runtime=await play();await Promise.allSettled([...pending]);assert.deepEqual(errors,[]);
 const first=(await db.query('SELECT * FROM tournament_game_attempts WHERE match_id=$1',[row.id])).rows;assert.equal(first.length,1);
 // Force future windows through reviewed RPCs, then advance only the isolated
 // fixture's clock boundaries so the test need not wait real calendar hours.
 const window={opensAt:iso(60000),closesAt:iso(241*60000)};
 const preview=await rpc(admin,'admin_preview_tournament_operations',{tournamentId:id,kind:'replay',matchId:row.id,scope:'last_game',...window});assert.equal(preview.allowed,true);
 await action(id,'replay',{matchId:row.id,scope:'last_game',impactHash:preview.impactHash,...window});
 await openReady(id);const replay=await play();assert.notEqual(runtime,replay);
 const exposures=(await db.query('SELECT user_id,selection_key FROM tournament_question_exposures WHERE tournament_id=$1',[id])).rows;assert.equal(exposures.length,4);
 const attempts=(await db.query('SELECT ordinal FROM tournament_game_attempts WHERE match_id=$1 ORDER BY ordinal',[row.id])).rows;assert.deepEqual(attempts.map(a=>a.ordinal),[1,2]);
 assert.equal(Number((await db.query('SELECT count(*) FROM tournament_attempt_supersessions s JOIN tournament_game_attempts a ON a.id=s.attempt_id WHERE a.match_id=$1',[row.id])).rows[0].count),1);
 report.checks.push('Two real WebSocket games with parallel readiness/start, immutable game receipts, fresh replay questions, monotonic accepted ordinals');
 console.log(JSON.stringify({realGames:report.realGames,questionExposures:exposures.length,passed:true}));
}
(async()=>{
 assert.ok((await fetch(base+'/healthcheck')).ok);assert.equal((await db.query("SELECT coalesce(config_value#>>'{}','') token FROM game_config WHERE config_key='telegram_bot_token'")).rows[0]?.token||'','');
 admin=await auth('admin_token_999000399',{adminToken:'operations-test-admin',adminTelegramId:'999000399'});assert.equal((await rpc(admin,'admin_verify_session')).valid,true);
 const suffix=randomUUID().slice(0,8);category='ops_fixture_'+suffix;
 await rpc(admin,'admin_create_category',{category:{categoryKey:category,name:'Operations private test bank',isActive:true,tournamentOnly:true,ratingPolicy:'learning',minQuestionsRequired:1,questionsPerMatch:1,timePerQuestion:5,useGlobalQuestionCount:false}});
 await db.query(`INSERT INTO questions(category,difficulty,question_text,options,correct_index) SELECT $1,'easy','Operations fresh fixture '||$2||' question '||v,'["Correct","Wrong"]'::jsonb,0 FROM generate_series(1,200) v`,[category,suffix]);
 for(let i=0;i<100;i+=10)players.push(...await Promise.all(Array.from({length:10},(_,j)=>auth('quizzy_operations_'+suffix+'_'+(i+j)))));
 console.log('Provisioned 100 real player sessions and private bank');
 if(process.env.OPERATIONS_RUNTIME_ONLY!=='1'){await bracket('single_elimination');await bracket('double_elimination');}
 await realGames();report.passed=true;
})().catch(e=>{report.error=String(e.stack||e);console.error(report.error);process.exitCode=1;}).finally(async()=>{for(const socket of sockets)socket.disconnect(false);fs.writeFileSync(path.join(out,'real-operations-report.json'),JSON.stringify(report,null,2));await db.end();});
