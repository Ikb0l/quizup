#!/usr/bin/env node
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto'),{Pool}=require('pg');
const {Client}=require('../../client/node_modules/@heroiclabs/nakama-js'),{onlineFixture}=require('../tests/seasons/online-championship-fixture.cjs');
const url=process.env.ONLINE_CHAMPIONSHIP_TEST_DATABASE_URL;assert.match(url||'',/^postgres:\/\/[^@]+@127\.0\.0\.1:55439\/capacity_online_championship_test$/);
const p=new Pool({connectionString:url}),client=new Client('online-final-test-key','127.0.0.1','18550',false);let f;const report={passed:false,checks:[]};
(async()=>{
 const session=await client.authenticateCustom('admin_token_999000399',true,undefined,{adminToken:'online-final-test-admin',adminTelegramId:'999000399'});
 async function rpc(name,body){try{const r=await client.rpc(session,name,body);return typeof r.payload==='string'?JSON.parse(r.payload):r.payload;}catch(e){if(e.json)throw Error((await e.json()).message);throw e;}}
 async function cron(){const r=await fetch('http://127.0.0.1:18550/v2/rpc/_cron_tournament_status_sync?http_key=online-final-test-http',{method:'POST',headers:{'Content-Type':'application/json'},body:'"{}"'});assert.equal(r.status,200);}
 f=await onlineFixture(p,{players:8,settings:{startMode:'manual',resultsMode:'review'}});await Promise.all(f.ids.map(id=>f.respond(id)));await f.closeRsvp();await f.tick();const tid=(await f.event()).tournament_id;
 const status=async()=>(await p.query('SELECT status FROM tournaments WHERE id=$1',[tid])).rows[0].status;
 await cron();await cron();assert.equal(await status(),'upcoming','Scheduled worker must not start an organizer-controlled final');
 await p.query("UPDATE users SET metadata=metadata||'{\"seasonEligible\":false}' WHERE id=$1",[f.ids[0]]);await f.tick();assert.equal((await f.overview()).online.reason,'entrant_review');
 await assert.rejects(rpc('admin_start_tournament',{tournamentId:tid,operationId:randomUUID(),reason:'An ineligible entrant must block start'}),/HOLD|REVIEW|eligible/i);
 const removed=(await p.query('SELECT id FROM tournament_participants WHERE tournament_id=$1 AND user_id=$2',[tid,f.ids[0]])).rows[0].id;
 const request={tournamentId:tid,participantId:removed,operationId:randomUUID(),reason:'Disqualify ineligible entrant before the final starts'};
 const first=await rpc('admin_disqualify_participant',request);assert.deepEqual(await rpc('admin_disqualify_participant',request),first);
 assert.equal((await f.row(f.ids[0])).invitation,'disqualified');assert.equal((await f.overview()).online.reason,null);
 await rpc('admin_start_tournament',{tournamentId:tid,operationId:randomUUID(),reason:'Start reviewed eligible bracket'});assert.equal(await status(),'in_progress');
 assert.equal((await p.query("SELECT count(*)::int n FROM tournament_participants WHERE tournament_id=$1 AND status='active'",[tid])).rows[0].n,7);
 assert.equal((await p.query('SELECT count(*)::int n FROM tournament_matches WHERE tournament_id=$1 AND $2 IN(player1_participant_id,player2_participant_id)',[tid,removed])).rows[0].n,0);
 await rpc('admin_pause_tournament',{tournamentId:tid,operationId:randomUUID(),reason:'Verify organizer pause'});assert.equal(await status(),'paused');
 await rpc('admin_resume_tournament',{tournamentId:tid,operationId:randomUUID(),reason:'Verify organizer resume'});assert.equal(await status(),'in_progress');
 await rpc('admin_operate_season_championship_v1',{seasonId:f.sid,operation:'cancel',operationId:randomUUID(),expectedRevision:Number((await f.event()).revision),reason:'Complete isolated organizer-controls rehearsal'});assert.equal(await status(),'cancelled');assert.equal((await f.event()).state,'cancelled');
 report.passed=true;report.checks=['Manual final stays upcoming across worker ticks','Ineligible entrant blocks actual admin start','Audited pre-start disqualification is retryable and closes the invitation','Remaining seven eligible players start without a removed player or bot','Real admin pause, resume and linked cancellation succeed'];
})().catch(e=>{report.error=String(e.stack||e);console.error(report.error);process.exitCode=1;}).finally(async()=>{if(f&&!report.passed)try{await f.mutate('cancel',{reason:'Clean up isolated controls rehearsal'});}catch{}await p.end();fs.writeFileSync(path.resolve(__dirname,'../../logs/online-championship-20261008/real-controls-report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));});
