#!/usr/bin/env node
// Opt-in, isolated rehearsal. Real RPCs, WebSockets, game acceptance and workers.
// SQL seeds prior season standings/content and compresses calendar/appeal waits;
// it never supplies a tournament score, winner, placement, medal or publication.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {randomUUID,createHash}=require('node:crypto'),{spawn}=require('node:child_process'),{Pool}=require('pg');
globalThis.window ||= globalThis;
const {Client,Session,WebSocketAdapterText}=require('../../client/node_modules/@heroiclabs/nakama-js');
const {onlineFixture}=require('../tests/seasons/online-championship-fixture.cjs');
const {end}=require('../tests/seasons/scenario.cjs');
const {operationsPreset}=require('../build/shared/tournament-operations.js');
const {secret:bridgeSecret,bridgeCredential}=require('../tests/helpers/local-bridge-credential.cjs');
assert.ok(process.argv.includes('--run'),'Pass --run to use the dedicated local rehearsal database');
const url=process.env.SEASON_OPERATIONS_RUNTIME_DATABASE_URL;
const testDb=new URL(url);
assert.equal(testDb.hostname,'127.0.0.1');
assert.equal(testDb.pathname,'/season_operations_runtime_online_championship_test');
const root=path.resolve(__dirname,'../..'),out=path.resolve(root,process.env.SEASON_OPERATIONS_REPORT_DIR||'logs/season-tournament-real-review-20261010');
const port=18670,base='http://127.0.0.1:'+port,dir='/tmp/bk-season-operations-runtime';
const pool=new Pool({connectionString:url,max:12}),sdk=new Client('season-operations-key','127.0.0.1',String(port),false);
const report={passed:false,startedAt:new Date().toISOString(),authenticatedPlayers:8,events:[],checks:[],questionMessages:0,duplicateAnswers:0,reconnects:0,compressedWaits:['prior season duration','RSVP and event start','multi-day windows','appeal deadlines after gate verification'],gameResultsSuppliedBySql:false};
const players=[],plans=new Map(),pending=new Set(),errors=[],workers=[];
let runtime,logFd,admin,stopping=false,current;
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const log=(step,detail={})=>console.log(JSON.stringify({step,...detail}));
async function until(fn,accept,label,timeout=90000){const deadline=Date.now()+timeout;while(Date.now()<deadline){if(runtime&&runtime.exitCode!==null)throw Error('Isolated runtime exited with code '+runtime.exitCode);if(errors.length)throw Error(errors.join('; '));const value=await fn();if(accept(value))return value;await sleep(250);}throw Error('Timed out: '+label);}
async function post(route,body,auth=''){const r=await fetch(base+route,{method:'POST',headers:{'Content-Type':'application/json',Authorization:auth},body:JSON.stringify(body),signal:AbortSignal.timeout(45000)});const data=await r.json();if(!r.ok)throw Error(route+': '+(data.message||data.error||r.status));return data;}
async function authenticate(id,vars={}){if(id.startsWith('quizzy_'))vars={...vars,bridgeToken:bridgeCredential(id)};const s=await post('/v2/account/authenticate/custom?create=true',{id,vars},'Basic '+Buffer.from('season-operations-key:').toString('base64'));return {...s,id:Session.restore(s.token).user_id,seen:new Set()};}
async function rpc(p,name,body={}){return JSON.parse((await post('/v2/rpc/'+name,JSON.stringify(body),'Bearer '+p.token)).payload);}
class SocketAdapter extends WebSocketAdapterText { close(){if(!this._socket)return;this._socket.onerror=null;super.close();} }
function track(task){pending.add(task);task.catch(e=>errors.push(e.stack||String(e))).finally(()=>pending.delete(task));}
async function connect(p){const s=sdk.createSocket(false,false,new SocketAdapter());p.socket=s;
 s.onerror=e=>{if(!p.reconnecting&&!stopping)errors.push('Socket: '+String(e?.message||e));};
 s.onmatchdata=m=>{if(m.op_code!==20)return;const data=JSON.parse(new TextDecoder().decode(m.data));if(!data.question||data.answersAvailable===false)return;
  const plan=plans.get(m.match_id);assert.ok(plan,'Only real game runtimes are joined');assert.ok(current.questionIds.includes(data.question.id),'Question belongs to the private final bank');
  report.questionMessages++;const key=m.match_id+':'+data.questionNumber+':'+data.question.id;
  if(plan.reconnect===p.id&&!plan.reconnected){plan.reconnected=true;plan.restoreQuestion=data.question.id;p.reconnecting=true;track((async()=>{s.disconnect(false);await sleep(500);await connect(p);await p.socket.joinMatch(m.match_id);p.reconnecting=false;report.reconnects++;})());return;}
  if(plan.restoreQuestion&&plan.reconnect===p.id){assert.equal(data.question.id,plan.restoreQuestion,'Reconnect restores the same question');plan.restoreQuestion=null;}
  if(p.seen.has(key))return;p.seen.add(key);
  track((async()=>{await sleep(1100);const correct=data.question.options.indexOf('Correct');assert.ok(correct>=0);const answer=JSON.stringify({questionNumber:data.questionNumber,questionId:data.question.id,answerIndex:p.id===plan.winner?correct:(correct+1)%data.question.options.length});await p.socket.sendMatchState(m.match_id,10,answer);await p.socket.sendMatchState(m.match_id,10,answer);report.duplicateAnswers++;})());
 };
 await s.connect(Session.restore(p.token,p.refresh_token),true);
}
async function boot(){assert.equal(await fetch(base+'/healthcheck',{signal:AbortSignal.timeout(1000)}).catch(()=>null),null,'Rehearsal port must be unused');fs.mkdirSync(dir+'/modules/build',{recursive:true});fs.copyFileSync(root+'/server/build/index.js',dir+'/modules/build/index.js');report.bundleHash=createHash('sha256').update(fs.readFileSync(dir+'/modules/build/index.js')).digest('hex');
 logFd=fs.openSync(out+'/runtime.log','a');runtime=spawn(process.env.NAKAMA_TEST_BINARY || '/tmp/nakama',['--name','season-ops','--data_dir',dir,'--config',root+'/server/local.yml','--database.address',testDb.href.replace(/^postgres(?:ql)?:\/\//,'').split('?')[0]+'?sslmode=disable','--socket.address','127.0.0.1','--socket.port',String(port),'--socket.server_key','season-operations-key','--console.address','127.0.0.1','--console.port','18671','--runtime.http_key','season-operations-http','--runtime.env','BRIDGE_AUTH_SECRET='+bridgeSecret,'--runtime.env','TELEGRAM_BOT_TOKEN=','--runtime.env','ALLOW_INSECURE_TELEGRAM_AUTH=true','--runtime.env','ADMIN_TELEGRAM_IDS=999000499','--runtime.env','ADMIN_LOGIN_TOKEN=season-operations-admin','--runtime.env','WEB_AUTH_PEPPER=season-operations-pepper','--runtime.env','AI_SECRETS_ENCRYPTION_KEY=season-operations-ai-key','--session.encryption_key','season-operations-session','--session.refresh_encryption_key','season-operations-refresh'],{cwd:root,stdio:['ignore',logFd,logFd]});
 await until(()=>fetch(base+'/healthcheck').then(r=>r.ok).catch(()=>false),Boolean,'rehearsal server boot');
 for(const file of ['tournament-cron.sh','progression-cron.sh','season-cron.sh'])workers.push(spawn('sh',[root+'/docker/'+file],{cwd:root,detached:true,stdio:['ignore',logFd,logFd],env:{...process.env,NAKAMA_HOST:'127.0.0.1',NAKAMA_PORT:String(port),NAKAMA_HTTP_KEY:'season-operations-http',TOURNAMENT_HEALTH_FILE:dir+'/tournament-heartbeat'}}));
 report.workers=['tournament-cron.sh (10s)','progression-cron.sh (1s)','season-cron.sh (3s)'];
}
async function ops(f){return rpc(admin,'admin_tournament_operations',{tournamentId:f.tid});}
async function act(f,action,data={},operationId=randomUUID(),expectedRevision){const state=await ops(f);return rpc(admin,'admin_mutate_tournament_operations',{tournamentId:f.tid,action,data,reason:'Live season-final rehearsal: '+action,operationId,expectedRevision:expectedRevision??state.revision});}
async function overview(f,p=players[0]){return rpc(p,'get_season_championship_v1',{seasonId:f.sid});}
async function noAwards(f){const c=await f.event();assert.equal((await pool.query("SELECT count(*)::int n FROM season_championship_honors WHERE championship_id=$1 AND kind IN('champion','finalist')",[c.id])).rows[0].n,0);assert.equal((await pool.query('SELECT count(*)::int n FROM season_championship_fulfillments WHERE championship_id=$1',[c.id])).rows[0].n,0);}
async function compressAppeals(f){const rows=(await pool.query('SELECT id FROM tournament_matches WHERE tournament_id=$1 AND appeal_until>now()',[f.tid])).rows;if(rows.length){f.report.appealGatesObserved+=rows.length;await pool.query("UPDATE tournament_matches SET appeal_until=now()-interval '1 second' WHERE tournament_id=$1 AND appeal_until>now()",[f.tid]);}}
async function readyRows(f){return(await pool.query("SELECT m.*,p1.user_id u1,p2.user_id u2 FROM tournament_matches m JOIN tournament_participants p1 ON p1.id=m.player1_participant_id JOIN tournament_participants p2 ON p2.id=m.player2_participant_id WHERE m.tournament_id=$1 AND m.status='ready' ORDER BY m.round_number,m.match_number",[f.tid])).rows;}
async function openWindows(f,rows){{await pool.query("UPDATE tournament_matches SET window_opens_at=now()-interval '5 seconds',window_closes_at=now()+interval '1 hour',ready_at=now() WHERE id=ANY($1::uuid[])",[rows.map(x=>x.id)]);}}
async function checkin(f,p){const detail=await rpc(p,'get_tournament_operations',{tournamentId:f.tid});const now=new Date(detail.serverNow);const date=new Intl.DateTimeFormat('en-CA',{timeZone:f.config.timezone,year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
 const req={tournamentId:f.tid,operationId:randomUUID(),action:'checkin',data:{date}};const first=await rpc(p,'tournament_operations_action',req);assert.deepEqual(await rpc(p,'tournament_operations_action',req),first);}
async function play(f,row,winnerSlot=1){const pair=[players.find(p=>p.id===row.u1),players.find(p=>p.id===row.u2)];assert.ok(pair.every(Boolean));await Promise.all(pair.map(p=>checkin(f,p)));
 await Promise.all(pair.map(p=>rpc(p,'tournament_ready_check',{tournamentId:f.tid,matchId:row.id,ready:true})));
 const starts=await Promise.all(pair.map(async p=>{
   const start=await rpc(p,'start_tournament_match',{tournamentId:f.tid,matchId:row.id});
   if(!start.queued)return start;
   const current=await until(()=>rpc(p,'get_current_tournament_action'),d=>d.action?.matchId===row.id&&d.action.kind==='rejoin_match'&&d.action.nakamaMatchId,'queued official game');
   return {matchId:current.action.nakamaMatchId};
 }));assert.equal(starts[0].matchId,starts[1].matchId);assert.ok(starts[0].matchId);
 const game=starts[0].matchId;plans.set(game,{winner:pair[winnerSlot-1].id,reconnect:!report.reconnects&&f.report.games===0&&row.round_number===1&&row.match_number===1?pair[0].id:null});
 f.report.runtimeIds.push(game);await Promise.all(pair.map(p=>p.socket.joinMatch(game)));log('game_started',{event:f.report.name,round:row.round_number,bracket:row.bracket_type,game});
}
async function playWave(f,rows,pick=()=>1){
 const calendar=await ops(f);
 for(const row of rows){const window=calendar.windows.find(w=>w.bracketType===row.bracket_type&&w.roundNumber===row.round_number&&w.finalNumber===(row.bracket_type==='grand_final'?row.match_number:0));assert.ok(window,'Every actual engine round has a calendar window');const gate=calendar.matches.find(m=>m.id===row.id).admission;assert.ok(gate.opensAt&&gate.closesAt,'Calendar exists before shortening its wait');}
 await openWindows(f,rows);await Promise.all(rows.map(r=>play(f,r,pick(r))));await Promise.all(rows.map(r=>until(()=>pool.query('SELECT status FROM tournament_matches WHERE id=$1',[r.id]),v=>v.rows[0].status==='completed','natural game completion')));f.report.games+=rows.length;f.report.waves++;log('wave_completed',{event:f.report.name,games:f.report.games});}
async function createFinal(format,mode,resultsMode){const policy={...operationsPreset(mode,'UTC'),publication:resultsMode==='review'?'manual':'automatic',windowMinutes:60,restMinutes:0,checkinMinutes:30,noShowMinutes:2,appealMinutes:1,replayBudget:2,roundsPerDay:1,dayStart:'00:00',dayEnd:'23:59'};
 const f=await onlineFixture(pool,{capacity:8,players:8,userIds:players.map(p=>p.id),finalize:false,publish:false,settings:{format,operationsPolicy:policy,resultsMode,startMode:resultsMode==='review'?'manual':'scheduled',questionCount:3,timePerQuestionMs:5000,earlyBestOf:1,semifinalBestOf:1,finalBestOf:1,minParticipants:8}});
 f.policy=policy;f.config.timezone='UTC';const date=new Date(f.config.eventStartsAtMs);date.setUTCHours(9,0,0,0);f.config.eventStartsAtMs=+date;
 f.report={name:format+' '+mode+' '+resultsMode,format,mode,resultsMode,games:0,waves:0,appealGatesObserved:0,runtimeIds:[]};report.events.push(f.report);current=f;
 f.questionIds=(await pool.query('SELECT id FROM questions WHERE category=$1',[f.bank])).rows.map(x=>x.id);
 let c=await rpc(admin,'admin_save_season_championship_v1',{seasonId:f.sid,expectedRevision:0,operationId:randomUUID(),reason:'Save real season final rehearsal',config:f.config});assert.equal(c.config.online.operationsPolicy.mode,mode);assert.ok(c.online.calendar.windows.length>=3);
 c=await rpc(admin,'admin_operate_season_championship_v1',{seasonId:f.sid,expectedRevision:c.revision,operationId:randomUUID(),operation:'publish',reason:'Publish real season final rehearsal'});assert.equal(c.state,'published');
 const publicTopics=await rpc(players[0],'get_categories');assert.ok(!JSON.stringify(publicTopics).includes(f.bank));await assert.rejects(rpc(players[0],'start_practice_match',{category:f.bank}),/Invalid.*category|available|not found/i);
 await end(pool,f.sid);await until(()=>overview(f),v=>v.state==='inviting','worker invitation qualification');
 const invitations=await Promise.all(players.map(p=>overview(f,p)));assert.ok(invitations.every(v=>v.capabilities.accept&&!v.config.online.topicKey));
 await Promise.all(players.map(async(p,i)=>{const request={seasonId:f.sid,expectedRevision:invitations[i].own.revision,operationId:randomUUID(),response:'accept'};const response=await rpc(p,'respond_season_championship_v1',request);assert.deepEqual(await rpc(p,'respond_season_championship_v1',request),response);}));
 f.standings=(await pool.query('SELECT user_id,rating,place,revision FROM season_outcomes WHERE season_id=$1 ORDER BY user_id',[f.sid])).rows;
 f.beforeMmr=(await pool.query("SELECT user_id,value FROM storage WHERE collection='player_data' AND key='global_mmr' AND user_id=ANY($1::uuid[]) ORDER BY user_id",[players.map(p=>p.id)])).rows;
 await f.closeRsvp();await until(()=>overview(f),v=>!!v.online.tournamentId,'worker bracket handoff');f.tid=(await f.event()).tournament_id;f.report.seasonId=f.sid;f.report.tournamentId=f.tid;
 if(resultsMode==='review'){assert.equal((await overview(f)).online.status,'awaiting_start');await rpc(admin,'admin_start_tournament',{tournamentId:f.tid});}
 await until(()=>overview(f),v=>v.online.status==='playing','tournament start');
 const rows=await until(()=>readyRows(f),v=>v.length===4,'first round');await openWindows(f,rows);
 const first=rows[0],player=players.find(p=>p.id===first.u1);
 await assert.rejects(rpc(player,'tournament_ready_check',{tournamentId:f.tid,matchId:first.id,ready:true}),/check.in|required/i);
 report.checks.push(f.report.name+': published policy and private bank preserved, real invitation responses, daily check-in gate enforced');log('final_started',{event:f.report.name,tournamentId:f.tid});return f;
}
async function runToProvisional(f){for(let wave=0;wave<16;wave++){
  const next=await until(async()=>({state:await ops(f),rows:await readyRows(f)}),v=>v.state.publicationState==='provisional'||v.rows.length>0,'next round or provisional final');
  if(next.state.publicationState==='provisional')return;
  if(f.report.games>0)await compressAppeals(f);
  if(f.report.games>=4&&!f.held){f.held=true;await act(f,'hold_event');assert.equal((await overview(f)).online.status,'paused');const recovery=await rpc(admin,'admin_preview_tournament_operations',{tournamentId:f.tid,kind:'recovery',extendMinutes:0});await act(f,'resume_event',{extendMinutes:0,asOf:recovery.asOf,impactHash:recovery.impactHash});assert.equal((await overview(f)).online.status,'playing');}
  await playWave(f,next.rows,row=>row.bracket_type==='grand_final'&&row.match_number===1?2:1);
  const last=next.rows.some(row=>f.config.online.format==='single_elimination'?row.round_number===3:row.bracket_type==='grand_final'&&row.match_number===2);
  if(!last)await compressAppeals(f);
 }
 throw Error('Bracket did not reach provisional results');}
async function verifyPublished(f){await until(()=>overview(f),v=>v.state==='completed','season medals following tournament publication');
 const results=await rpc(players[0],'list_season_championship_results_v1',{seasonId:f.sid,limit:30});assert.equal(results.results.length,8);assert.equal(new Set(results.results.map(x=>x.place)).size,8);
 const champion=results.results.find(x=>x.place===1);assert.equal(champion.honors.filter(h=>h.kind==='champion').length,1);const cid=(await f.event()).id;
 const prize=(await pool.query('SELECT user_id FROM season_championship_fulfillments WHERE championship_id=$1',[cid])).rows;assert.deepEqual(prize,[{user_id:champion.userId}]);
 assert.deepEqual((await pool.query('SELECT user_id,rating,place,revision FROM season_outcomes WHERE season_id=$1 ORDER BY user_id',[f.sid])).rows,f.standings);
 assert.deepEqual((await pool.query("SELECT user_id,value FROM storage WHERE collection='player_data' AND key='global_mmr' AND user_id=ANY($1::uuid[]) ORDER BY user_id",[players.map(p=>p.id)])).rows,f.beforeMmr);
 assert.equal((await ops(f)).publicationVersion,1);f.report.winnerId=champion.userId;f.report.results=results.results.length;f.report.prizes=prize.length;
 const matches=(await pool.query('SELECT * FROM tournament_matches WHERE tournament_id=$1',[f.tid])).rows;assert.ok(matches.every(m=>m.forfeit_reason===null));
 const final=matches.find(m=>f.config.online.format==='single_elimination'?m.round_number===3:m.bracket_type==='grand_final'&&m.match_number===2);
 const window={opensAt:new Date(Date.now()+60000).toISOString(),closesAt:new Date(Date.now()+3660000).toISOString()};
 const locked=await rpc(admin,'admin_preview_tournament_operations',{tournamentId:f.tid,kind:'replay',matchId:final.id,scope:'series',...window});assert.equal(locked.allowed,false);assert.match(locked.issue,/Published championship results are permanent/);
 await assert.rejects(act(f,'replay',{matchId:final.id,scope:'series',impactHash:locked.impactHash,...window}),/Published championship results are permanent/);
 log('final_published',f.report);report.checks.push(f.report.name+': 8 recorded finishes, one champion/prize, unchanged season standings and MMR, post-publication replay rejected');
}
async function manualReplay(f){assert.equal(f.report.games,7);await until(()=>ops(f),v=>v.publicationState==='provisional','manual provisional result');assert.equal((await overview(f)).online.status,'results_review');await noAwards(f);
 const final=(await pool.query("SELECT m.*,p1.user_id u1,p2.user_id u2 FROM tournament_matches m JOIN tournament_participants p1 ON p1.id=m.player1_participant_id JOIN tournament_participants p2 ON p2.id=m.player2_participant_id WHERE m.tournament_id=$1 AND round_number=3",[f.tid])).rows[0];
 await assert.rejects(act(f,'publish'),/appeals/);
 const owner=players.find(p=>p.id===final.u1);const caseResult=await rpc(owner,'tournament_operations_action',{tournamentId:f.tid,operationId:randomUUID(),action:'open_case',data:{matchId:final.id,kind:'technical',description:'Review a reported final connection incident',evidence:[]}});
 await compressAppeals(f);await assert.rejects(act(f,'publish'),/open cases/);await noAwards(f);
 await act(f,'resolve_case',{caseId:caseResult.caseId,status:'resolved'});
 const window={opensAt:new Date(Date.now()+60000).toISOString(),closesAt:new Date(Date.now()+3660000).toISOString()};
 const preview=await rpc(admin,'admin_preview_tournament_operations',{tournamentId:f.tid,kind:'replay',matchId:final.id,scope:'series',...window});assert.equal(preview.allowed,true,preview.issue);
 await act(f,'replay',{matchId:final.id,scope:'series',impactHash:preview.impactHash,...window});f.replaying=true;
 const rows=await until(()=>readyRows(f),v=>v.length===1,'replayed final');await playWave(f,rows,()=>2);await until(()=>ops(f),v=>v.publicationState==='provisional','replayed provisional result');await noAwards(f);await compressAppeals(f);
 const state=await ops(f),operationId=randomUUID();const published=await act(f,'publish',{},operationId,state.revision);assert.deepEqual(await act(f,'publish',{},operationId,state.revision),published);
 await verifyPublished(f);assert.equal(f.report.winnerId,final.u2,'Replayed game determines the actual medal and prize winner');report.checks.push('Manual final: real referee case blocks publication, real replay reverses champion, repeated publication is idempotent');
}
(async()=>{fs.mkdirSync(out,{recursive:true});await pool.query("UPDATE game_config SET config_value='\"\"'::jsonb WHERE config_key='telegram_bot_token'");await pool.query("UPDATE game_config SET config_value='true'::jsonb WHERE config_key='competition_admissions_enabled'");await boot();admin=await authenticate('admin_token_999000499',{adminToken:'season-operations-admin',adminTelegramId:'999000499'});assert.equal((await rpc(admin,'admin_verify_session')).valid,true);
 for(const c of (await pool.query("SELECT season_id,revision FROM season_championships WHERE state NOT IN('completed','cancelled')")).rows) await rpc(admin,'admin_operate_season_championship_v1',{seasonId:c.season_id,expectedRevision:Number(c.revision),operationId:randomUUID(),operation:'cancel',reason:'Close an earlier interrupted isolated rehearsal'});
 for(let i=0;i<8;i++)players.push(await authenticate('quizzy_season_real_'+randomUUID()));await Promise.all(players.map(connect));
 const manual=await createFinal('single_elimination','live','review');await runToProvisional(manual);await manualReplay(manual);
 const automatic=await createFinal('double_elimination','multi_day','automatic');await runToProvisional(automatic);assert.equal(automatic.report.games,15);assert.equal((await overview(automatic)).online.status,'results_pending');await noAwards(automatic);await compressAppeals(automatic);await verifyPublished(automatic);
 await Promise.allSettled([...pending]);assert.deepEqual(errors,[]);assert.equal(report.reconnects,1);report.passed=true;
})().catch(e=>{report.error=e.stack||String(e);console.error(report.error);process.exitCode=1;}).finally(async()=>{stopping=true;for(const p of players)p.socket?.disconnect(false);await Promise.allSettled([...pending]);for(const w of workers)if(w.exitCode===null)await new Promise(resolve=>{w.once('exit',resolve);process.kill(-w.pid,'SIGTERM');});if(runtime&&runtime.exitCode===null)await new Promise(resolve=>{runtime.once('exit',resolve);runtime.kill('SIGTERM');});if(logFd!==undefined)fs.closeSync(logFd);report.finishedAt=new Date().toISOString();fs.writeFileSync(out+'/real-report.json',JSON.stringify(report,null,2));log('rehearsal_finished',{passed:report.passed,games:report.events.reduce((n,e)=>n+e.games,0),reconnects:report.reconnects});await pool.end();});
