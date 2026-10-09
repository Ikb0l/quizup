#!/usr/bin/env node
// Opt-in real Nakama/SQL/WebSocket scenario; hard-fenced to the isolated local DB.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {Pool}=require('pg');globalThis.window ||= globalThis;
const {Client}=require('../../client/node_modules/@heroiclabs/nakama-js');
const {onlineFixture}=require('../tests/seasons/online-championship-fixture.cjs');
const {end}=require('../tests/seasons/scenario.cjs');
const url=process.env.ONLINE_CHAMPIONSHIP_TEST_DATABASE_URL;
assert.ok(url && /^postgres:\/\/[^@]+@127\.0\.0\.1:55439\/capacity_online_championship_test$/.test(url),'Only the isolated loopback test DB is allowed');
const p=new Pool({connectionString:url,max:12}),client=new Client('online-final-test-key','127.0.0.1','18550',false);
const out=path.resolve(__dirname,'../../logs/online-championship-20261008');fs.mkdirSync(out,{recursive:true});
const double = process.env.ONLINE_FINAL_FORMAT === 'double_elimination';
const reportName = double ? 'real-double-runtime-report.json' : 'real-runtime-report.json';
const actors=new Map(),errors=[],started=new Set(),pending=new Set();
const report={passed:false,format:double?'double_elimination':'single_elimination',realSocketClients:8,runtimes:[],questionMessages:0,answers:0,reconnects:0,checks:[]};
let fixture,stopping=false;
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const log=(step,details={})=>console.log(JSON.stringify({step,...details}));
async function rpc(session,name,payload={}){try{const r=await client.rpc(session,name,payload);return typeof r.payload==='string'?JSON.parse(r.payload):r.payload;}catch(e){if(e.json){const body=await e.json();throw Error(name+': '+(body.message||body.error));}throw e;}}
async function cron(name){const r=await fetch('http://127.0.0.1:18550/v2/rpc/'+name+'?http_key=online-final-test-http',{method:'POST',headers:{'Content-Type':'application/json'},body:'"{}"'});const body=await r.json();if(!r.ok)throw Error(name+': '+body.message);return JSON.parse(body.payload||'{}');}
function track(work){pending.add(work);work.catch(e=>errors.push(String(e.message||e))).finally(()=>pending.delete(work));}
async function connect(actor){const socket=client.createSocket(false,false,undefined,20000);actor.socket=socket;socket.onmatchdata=m=>onData(actor,m);socket.onerror=e=>{if(!actor.recovering&&!stopping)errors.push('Socket error: '+String(e.message||e));};await socket.connect(actor.session,true,20000);}
function onData(actor,message){const g=actor.games.get(message.match_id);if(!g||stopping)return;const data=JSON.parse(new TextDecoder().decode(message.data));
 if(message.op_code===20){report.questionMessages++;const key=data.questionNumber+':'+data.question?.id;
  assert.ok(fixture.questionIds.includes(data.question?.id),'Question must belong to the reserved final bank');
  if(g.reconnect && !g.reconnectDone && data.answersAvailable!==false){g.reconnectDone=true;g.restoreKey=key;actor.recovering=true;
   track((async()=>{actor.socket.disconnect(false);await sleep(500);await connect(actor);await actor.socket.joinMatch(message.match_id);actor.recovering=false;report.reconnects++;})());return;}
  if(g.restoreKey){assert.equal(key,g.restoreKey,'Reconnect must restore the same question');g.restoreKey=null;}
  if(data.answersAvailable===false||g.answers.has(key))return;g.answers.add(key);
  track((async()=>{await sleep(1050);if(g.end||stopping)return;const correct=data.question.options.indexOf('Correct');assert.ok(correct>=0);const answerIndex=g.win?correct:(correct+1)%data.question.options.length;
   const payload=JSON.stringify({questionNumber:data.questionNumber,questionId:data.question.id,answerIndex});await actor.socket.sendMatchState(message.match_id,10,payload);await actor.socket.sendMatchState(message.match_id,10,payload);report.answers++;})());
 } else if(message.op_code===30){g.end=data;}
}
async function until(fn,accept,timeout=30000){const until=Date.now()+timeout;while(Date.now()<until){const value=await fn();if(accept(value))return value;if(errors.length)throw Error(errors.join('; '));await sleep(200);}throw Error('Timed out waiting for expected state');}
async function play(row){const pair=[actors.get(row.p1_user),actors.get(row.p2_user)];assert.ok(pair.every(Boolean));
 await Promise.all(pair.map(a=>rpc(a.session,'tournament_ready_check',{tournamentId:fixture.tid,matchId:row.id,ready:true})));
 const starts=await Promise.all(pair.map(a=>rpc(a.session,'start_tournament_match',{tournamentId:fixture.tid,matchId:row.id})));
 assert.ok(starts[0].matchId);assert.equal(starts[0].matchId,starts[1].matchId);const id=starts[0].matchId;
 report.runtimes.push(id);pair.forEach((a,i)=>a.games.set(id,{win:i===0,answers:new Set(),end:null,reconnect:row.bracket_type==='winners'&&row.round_number===1&&row.match_number===1&&i===0}));
 await Promise.all(pair.map(a=>a.socket.joinMatch(id)));log('match_started',{bracket:row.bracket_type,round:row.round_number,match:row.match_number});
}
(async()=>{assert.ok((await fetch('http://127.0.0.1:18550/healthcheck')).ok);
 for(let i=0;i<8;i++){const telegramId=880000000+Math.floor(Math.random()*90000000);const initData=new URLSearchParams({user:JSON.stringify({id:telegramId,first_name:'Final',last_name:'Tester '+i,username:'ofqa_'+randomUUID().slice(0,8)}),auth_date:String(Math.floor(Date.now()/1000)),hash:'local-test'}).toString();const session=await client.authenticateCustom('telegram_'+telegramId,true,undefined,{initData});const actor={session,id:session.user_id,games:new Map()};actors.set(actor.id,actor);await connect(actor);}
 fixture=await onlineFixture(p,{capacity:8,players:8,userIds:[...actors.keys()],finalize:false,settings:{format:double?'double_elimination':'single_elimination',questionCount:3,timePerQuestionMs:5000,earlyBestOf:1,semifinalBestOf:1,finalBestOf:1,allowSpectators:false}});
 report.seasonId=fixture.sid;fixture.questionIds=(await p.query('SELECT id FROM questions WHERE category=$1',[fixture.bank])).rows.map(r=>r.id);
 const first=[...actors.values()][0];const categories=await rpc(first.session,'get_categories');assert.ok(!JSON.stringify(categories).includes(fixture.bank));
 await assert.rejects(rpc(first.session,'start_practice_match',{category:fixture.bank}),/Invalid.*category|available|not found/i);
 report.checks.push('Private bank absent from public catalogue and rejected by direct practice RPC');
 const mmr=async()=> (await p.query("SELECT user_id,value FROM storage WHERE collection='player_data' AND key='global_mmr' AND user_id=ANY($1) ORDER BY user_id",[[...actors.keys()]])).rows;
 const beforeMmr=await mmr();await end(p,fixture.sid);
 await until(async()=>{await cron('_cron_seasons_v2');return fixture.event();},v=>v.state==='inviting');
 const views=await Promise.all([...actors.values()].map(a=>rpc(a.session,'get_season_championship_v1',{seasonId:fixture.sid})));
 assert.ok(views.every(v=>v.capabilities.accept && !v.config.online.topicKey));
 await Promise.all([...actors.values()].map((a,i)=>rpc(a.session,'respond_season_championship_v1',{seasonId:fixture.sid,expectedRevision:views[i].own.revision,operationId:randomUUID(),response:'accept'})));
 assert.equal((await fixture.overview()).online.entrants,8);assert.equal((await fixture.event()).tournament_id,null);
 await fixture.closeRsvp();await until(async()=>{await cron('_cron_seasons_v2');return fixture.event();},v=>!!v.tournament_id);
 fixture.tid=(await fixture.event()).tournament_id;report.tournamentId=fixture.tid;
 await until(async()=>{await cron('_cron_tournament_status_sync');return(await p.query('SELECT status FROM tournaments WHERE id=$1',[fixture.tid])).rows[0];},v=>v.status==='in_progress');
 log('automated_bracket_started',{seasonId:fixture.sid,tournamentId:fixture.tid});
 const deadline=Date.now()+(double?480000:240000);let done=false;
 while(Date.now()<deadline){if(errors.length)throw Error(errors.join('; '));
  const t=(await p.query('SELECT status,finalization_completed_at FROM tournaments WHERE id=$1',[fixture.tid])).rows[0];if(t.status==='completed'&&t.finalization_completed_at){done=true;break;}
  const rows=(await p.query(`SELECT m.*,p1.user_id p1_user,p2.user_id p2_user FROM tournament_matches m LEFT JOIN tournament_participants p1 ON p1.id=m.player1_participant_id LEFT JOIN tournament_participants p2 ON p2.id=m.player2_participant_id WHERE m.tournament_id=$1 AND m.status IN('ready','in_progress')`,[fixture.tid])).rows;
  const ready=rows.filter(r=>r.p1_user&&r.p2_user&&!started.has(r.id));ready.forEach(r=>started.add(r.id));await Promise.all(ready.map(play));await sleep(400);
 }
 assert.ok(done,'Online bracket must finish through real games');
 await until(async()=>{await cron('_cron_seasons_v2');return fixture.overview();},v=>v.state==='completed');
 const results=await rpc(first.session,'list_season_championship_results_v1',{seasonId:fixture.sid,limit:30});assert.equal(results.results.length,8);assert.equal(new Set(results.results.map(r=>r.place)).size,8);
 const played=(await p.query("SELECT count(*)::int n FROM tournament_matches WHERE tournament_id=$1 AND status='completed' AND forfeit_reason IS NULL AND started_at IS NOT NULL",[fixture.tid])).rows[0].n;assert.equal(played,double?14:7);assert.equal(report.reconnects,1);
 assert.deepEqual(await mmr(),beforeMmr,'Final games must not change global MMR');
 const champ=results.results.find(r=>r.place===1);assert.equal(champ.honors.filter(h=>h.kind==='champion').length,1);
 const prizes=(await p.query('SELECT count(*)::int n FROM season_championship_fulfillments WHERE championship_id=$1',[(await fixture.event()).id])).rows[0].n;assert.equal(prizes,1);
 await cron('_cron_seasons_v2');await cron('_cron_seasons_v2');assert.equal((await p.query('SELECT count(*)::int n FROM season_championship_fulfillments WHERE championship_id=$1',[(await fixture.event()).id])).rows[0].n,1);
 report.checks.push('Worker automatically qualifies, hands off, starts and publishes','Eight real WebSocket clients finish all recorded bracket matches','Duplicate readiness/start/answer requests remain idempotent','Mid-question reconnect restores the same runtime and question','One champion, eight recorded finishes, one physical prize record','Final games leave global MMR unchanged');report.playedMatches=played;report.winnerId=champ.userId;report.passed=true;
 fs.writeFileSync(path.join(out,'browser-sessions.private.json'),JSON.stringify({seasonId:fixture.sid,tournamentId:fixture.tid,users:[...actors.values()].map(a=>({id:a.id,session:a.session}))},null,2),{mode:0o600});log('live_final_passed',{playedMatches:played,reconnects:report.reconnects,prizeRecords:prizes});
})().catch(e=>{report.error=String(e.stack||e);console.error(report.error);process.exitCode=1;}).finally(async()=>{stopping=true;if(fixture&&!report.passed){try{await end(p,fixture.sid);const c=await fixture.event();if(!['completed','cancelled'].includes(c.state))await fixture.mutate('cancel',{reason:'Clean up failed isolated runtime fixture'});}catch(cleanup){report.cleanupError=String(cleanup.message);}}for(const a of actors.values())a.socket?.disconnect(false);await Promise.allSettled([...pending]);fs.writeFileSync(path.join(out,reportName),JSON.stringify(report,null,2));await p.end();});
