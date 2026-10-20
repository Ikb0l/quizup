#!/usr/bin/env node
// Synthetic fixtures on an isolated clone of the explicitly local rehearsal DB.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {Client}=require('pg'),{randomUUID,createHash}=require('node:crypto'),{execFileSync}=require('node:child_process');
const runtime=require('../build/main/fair-play.js');
const root=path.resolve(__dirname,'../..'),port=Number(process.env.FAIR_PLAY_PROOF_PORT || 55451),template=process.env.FAIR_PLAY_PROOF_TEMPLATE || 'fair_play_integrity_test';
const database='fair_play_proof_'+randomUUID().replaceAll('-',''),config={host:'127.0.0.1',port,user:'postgres'};
const report={passed:false,syntheticOnly:true,database,checks:[]},logger={warn:msg=>report.checks.push({warning:msg}),error:msg=>report.checks.push({warning:msg}),info(){},debug(){}};
let control,client;
function literal(x){if(x===null || x===undefined)return 'NULL';if(Array.isArray(x))return 'ARRAY['+x.map(literal).join(',')+']';if(typeof x==='boolean'||typeof x==='number')return String(x);return "'"+String(x).replaceAll("'","''")+"'";}
function bound(sql,params=[]){return sql.replace(/\$([1-9][0-9]*)/g,(_,i)=>literal(params[Number(i)-1]));}
function command(sql){return execFileSync('/usr/bin/psql',['-X','-qAt','-v','ON_ERROR_STOP=1','-h','127.0.0.1','-p',String(port),'-U','postgres','-d',database,'-c',sql],{encoding:'utf8',timeout:15000,stdio:['ignore','pipe','pipe']}).trim();}
const nk={uuidv4:randomUUID,sha256Hash:s=>createHash('sha256').update(s).digest('hex'),
 sqlQuery:(sql,p=[])=>JSON.parse(command('WITH proof_query AS ('+bound(sql,p)+") SELECT coalesce(json_agg(proof_query),'[]'::json) FROM proof_query")||'[]'),
 sqlExec:(sql,p=[])=>{command(bound(sql,p));return {rowsAffected:1};},
 storageRead:req=>req.flatMap(r=>nk.sqlQuery('SELECT collection,key,user_id::text AS "userId",value,version FROM storage WHERE collection=$1 AND key=$2 AND user_id=$3::uuid',[r.collection,r.key,r.userId]))};
const now=Date.now(),DAY=86400000,a=randomUUID(),b=randomUUID(),first=randomUUID(),second=randomUUID(),superId=randomUUID();
const ctx=id=>({userId:id,env:{},executionMode:'rpc'});
async function check(name,fn){await fn();report.checks.push({name,passed:true});}
async function storage(id,key,value,collection='effect_receipts'){
 await client.query('INSERT INTO storage(collection,key,user_id,value,version,read,write) VALUES($1,$2,$3,$4::jsonb,$5,0,0) ON CONFLICT(collection,key,user_id) DO UPDATE SET value=excluded.value,version=excluded.version',[collection,key,id,JSON.stringify(value),randomUUID().replaceAll('-','')]);
}
function receipt(id,delta){return {oldMmr:1000,newMmr:1000+delta,change:delta,globalOldMmr:9985,globalNewMmr:9985+delta,globalChange:delta,
 category:'science',opponentId:id===a?b:a,result:id===a?'win':'loss',appliedAt:now,updateFailed:false};}
async function source(name,{completed=true,delay=false,acceptedOld=false,malformed=false,loss=false}={}){
 const input=malformed?{bad:true}:{state:{matchId:name,questionsAsked:2,completedAtMs:now-1000,category:'science',players:{[a]:{},[b]:{}}}};
 const result=malformed?{}:{mode:'ranked',reason:'forfeit',winnerId:loss?b:a};
 await client.query('INSERT INTO accepted_match_results(match_id,input,result,completed,accepted_at) VALUES($1,$2::jsonb,$3::jsonb,$4,$5)',[name,JSON.stringify(input),JSON.stringify(result),completed,new Date(now-(acceptedOld?8*DAY:1000))]);
 if(!malformed){const ra=receipt(a,loss?-30:15),rb=receipt(b,loss?15:-30);ra.result=loss?'loss':'win';rb.result=loss?'win':'loss';await storage(a,'ranked:'+name,ra);if(!delay)await storage(b,'ranked:'+name,rb);}
}
function scan(){return runtime.scanFairPlay(nk,logger,Date.now()+55000);}
function get(id){return JSON.parse(runtime.rpcAdminFairPlayGet(ctx(first),logger,nk,JSON.stringify({id})));}
function req(detail,action,patch={}){return {id:detail.case.id,operationId:randomUUID(),expectedRevision:detail.case.revision,expectedEvidenceRevision:detail.case.evidenceRevision,action,reason:'Synthetic review verification',...patch};}
function review(actor,p){return JSON.parse(runtime.rpcAdminFairPlayReview(ctx(actor),logger,nk,JSON.stringify(p)));}
async function main(){
 assert.ok(Number.isInteger(port)&&port>0);assert.match(template,/^[a-z_0-9]+$/);
 control=new Client({...config,database:'postgres'});await control.connect();await control.query('CREATE DATABASE '+database+' TEMPLATE '+template);
 client=new Client({...config,database});await client.connect();await client.query(fs.readFileSync(path.join(root,'server/migrations/169_fair_play.sql'),'utf8'));
 await client.query('TRUNCATE accepted_match_results CASCADE');
 for(const [id,name,age] of [[a,'subject',40],[b,'opponent',3],[first,'reviewer_one',40],[second,'reviewer_two',40],[superId,'super_reviewer',40]])await client.query('INSERT INTO users(id,username,display_name,create_time) VALUES($1,$2,$3,$4)',[id,'fp_'+name+'_'+id.slice(0,8),name,new Date(now-age*DAY)]);
 for(const [id,tg,level]of [[first,81001,'admin'],[second,81002,'admin'],[superId,81003,'super_admin']]){
 await client.query('INSERT INTO admin_users(telegram_id,admin_level,is_active) VALUES($1,$2,true) ON CONFLICT(telegram_id) DO UPDATE SET admin_level=excluded.admin_level,is_active=true',[tg,level]);await storage(id,'telegram',{telegramId:tg},'player_data');}
 const ratingsBefore=(await client.query("SELECT count(*) n FROM storage WHERE collection='player_data' AND key IN ('global_mmr','category_mmr')")).rows[0].n;
 const seasonsBefore=(await client.query('SELECT count(*) n FROM season_cases')).rows[0].n;
 await check('malformed row isolated; paired missing receipt pending; initial bounded backfill and actual clamped gain',async()=>{
 await source('fp_bad_source',{malformed:true});await source('fp_one');await source('fp_two');await source('fp_three',{delay:true});
 await client.query("UPDATE fair_play_sources SET retry_at=now()-interval '1 second' WHERE match_id='fp_bad_source'");
 let r=scan();assert.equal(r.processed,4);assert.equal((await client.query("SELECT state FROM fair_play_sources WHERE match_id='fp_bad_source'")).rows[0].state,'error');
 assert.equal((await client.query("SELECT state FROM fair_play_sources WHERE match_id='fp_three'")).rows[0].state,'pending_receipts');
 assert.equal((await client.query('SELECT count(*)::int n FROM fair_play_cases')).rows[0].n,0);
 await storage(b,'ranked:fp_three',receipt(b,-30));await client.query("UPDATE fair_play_sources SET retry_at=now() WHERE match_id='fp_three'");
 // The corrupted source belongs to no known subject and cannot block valid pairs.
 await client.query('UPDATE fair_play_subject_work SET retry_at=now()');r=scan();assert.equal(r.failures,0);
 const c=(await client.query('SELECT id FROM fair_play_cases WHERE user_id=$1',[a])).rows[0];assert.ok(c);report.caseId=c.id;
 let d=get(c.id);assert.equal(d.evidence.matches.length,3);assert.equal(d.evidence.matches[0].actualGain,15);assert.equal(d.evidence.signals[0].gain,45);
 });
 await check('source replay and duplicate-worker lease cannot duplicate evidence',async()=>{
 const before=(await client.query('SELECT count(*)::int n FROM fair_play_events')).rows[0].n;scan();assert.equal((await client.query('SELECT count(*)::int n FROM fair_play_events')).rows[0].n,before);
 await client.query("UPDATE fair_play_worker SET lease_until=now()+interval '30 seconds'");assert.equal(scan().busy,true);await client.query('UPDATE fair_play_worker SET lease_until=NULL');
 await client.query("UPDATE accepted_match_results SET completed=true WHERE match_id='fp_one'");assert.equal((await client.query("SELECT count(*)::int n FROM fair_play_sources WHERE match_id='fp_one'")).rows[0].n,1);
 });
 let d=get(report.caseId),claim=req(d,'claim'),saved;
 await check('claim contention and CAS reject another reviewer and stale forms',async()=>{
 saved=review(first,claim);assert.equal(saved.ok,true);assert.equal(saved.detail.case.assignedTo,first);
 assert.equal(review(second,req(saved.detail,'claim')).error.code,'conflict');assert.equal(review(first,req(d,'note')).error.code,'conflict');
 });
 await check('lost acknowledgement replay returns original receipt and changed payload reuse is rejected',async()=>{
 assert.deepEqual(review(first,claim),saved);assert.equal(review(first,{...claim,reason:'Different request reuse'}).error.code,'operation_reused');
 assert.equal(review(second,claim).error.code,'operation_reused');
 assert.equal((await client.query('SELECT count(*)::int n FROM admin_audit_log WHERE target_id=$1',[report.caseId])).rows[0].n,1);
 });
 await check('late completion from old accepted intent invalidates exact evidence revision without replacing ownership',async()=>{
 const previous=saved.detail;await source('fp_late',{completed:false,acceptedOld:true});await client.query("UPDATE accepted_match_results SET completed=true WHERE match_id='fp_late'");scan();d=get(report.caseId);
 assert.equal(d.case.evidenceRevision,2);assert.equal(d.case.assignedTo,first);assert.equal(review(first,req(previous,'clear')).error.code,'conflict');assert.equal(d.evidence.matches.length,4);
 });
 await check('loss counterevidence updates immutable revision and prevents a stale finding',async()=>{
 const before=d;await source('fp_counter_one',{loss:true});await source('fp_counter_two',{loss:true});scan();d=get(report.caseId);
 assert.equal(d.case.evidenceRevision,3);assert.equal(d.case.assignedTo,first);assert.equal(d.case.status,'reviewing');
 assert.equal(d.evidence.signals.length,0);assert.equal(d.evidence.matches.length,6);assert.match(d.case.reasonSummary,/no longer meets thresholds/);
 assert.equal(review(first,req(before,'confirm')).error.code,'conflict');
 });
 await check('note append and monitor validation; super override; close records no sanctions',async()=>{
 const bad=review(first,req(d,'monitor',{monitorUntil:new Date(now-1000).toISOString()}));assert.equal(bad.error.code,'validation');
 d=review(first,req(d,'note',{reason:'Independent reviewer note'})).detail;assert.equal(d.events.at(-1).action,'note');
 d=review(second,req(d,'note',{reason:'Second reviewer context without stealing ownership'})).detail;assert.equal(d.case.assignedTo,first);
 d=review(first,req(d,'monitor',{monitorUntil:new Date(now+DAY).toISOString()})).detail;assert.equal(d.case.status,'monitoring');
 const monitored=d;await client.query("UPDATE fair_play_cases SET monitor_until=now()-interval '1 second' WHERE id=$1",[d.case.id]);
 const awakened=scan();assert.equal(awakened.woken,1);d=get(d.case.id);assert.equal(d.case.status,'reviewing');assert.equal(d.case.assignedTo,first);assert.equal(d.case.revision,monitored.case.revision+1);assert.equal(d.events.at(-1).action,'monitoring_due');
 d=review(superId,req(d,'claim',{reason:'Authorized ownership override'})).detail;assert.equal(d.case.assignedTo,superId);
 d=review(superId,req(d,'clear')).detail;assert.equal(d.case.status,'closed');assert.equal(d.case.resolution,'cleared');
 const closedRevision=d.case.revision;assert.equal(scan().woken,0);assert.equal(get(d.case.id).case.revision,closedRevision);
 d=review(second,req(d,'note',{reason:'Post-decision context without reopening'})).detail;assert.equal(d.case.status,'closed');assert.equal(d.case.resolution,'cleared');
 assert.equal((await client.query("SELECT count(*) n FROM storage WHERE collection='player_data' AND key IN ('global_mmr','category_mmr')")).rows[0].n,ratingsBefore);
 assert.equal((await client.query('SELECT count(*) n FROM season_cases')).rows[0].n,seasonsBefore);
 assert.equal((await client.query('SELECT count(*)::int n FROM user_bans WHERE user_id=$1',[a])).rows[0].n,0);
 });
 await check('cleared same evidence cannot reopen; genuinely new evidence creates linked follow-up',async()=>{
 const closed=d;await client.query('INSERT INTO fair_play_subject_work(user_id) VALUES($1) ON CONFLICT(user_id) DO UPDATE SET retry_at=now()',[a]);scan();assert.equal((await client.query('SELECT count(*)::int n FROM fair_play_cases WHERE user_id=$1',[a])).rows[0].n,1);
 for(let i=0;i<4;i++)await source('fp_new_material_'+i);scan();const next=(await client.query("SELECT id,previous_case_id FROM fair_play_cases WHERE user_id=$1 AND status<>'closed'",[a])).rows[0];assert.equal(next.previous_case_id,closed.case.id);assert.notEqual(next.id,closed.case.id);
 assert.equal(review(superId,req(closed,'reopen')).error.code,'conflict');
 assert.equal(get(closed.case.id).evidence.matches.length,6);report.followupId=next.id;
 });
 await check('simultaneous reviewers serialize claims; concurrent identical operations create one receipt',async()=>{
 const c2=new Client({...config,database});await c2.connect();
 try{
 const detail=get(report.followupId),p=req(detail,'claim');
 const sql='SELECT fair_play_review($1::uuid,$2::bigint,false,$3::jsonb) result';
 const pair=await Promise.all([client.query(sql,[first,81001,JSON.stringify(p)]),c2.query(sql,[second,81002,JSON.stringify({...p,operationId:randomUUID()})])]);
 const outcomes=pair.map(r=>r.rows[0].result);assert.equal(outcomes.filter(r=>r.ok).length,1);assert.equal(outcomes.find(r=>!r.ok).error.code,'conflict');
 let current=get(report.followupId);current=review(superId,req(current,'release')).detail;
 const note=req(current,'note');const retries=await Promise.all([client.query(sql,[first,81001,JSON.stringify(note)]),c2.query(sql,[first,81001,JSON.stringify(note)])]);
 assert.deepEqual(retries[0].rows[0].result,retries[1].rows[0].result);
 assert.equal((await client.query('SELECT count(*)::int n FROM fair_play_events WHERE metadata->>\'operationId\'=$1',[note.operationId])).rows[0].n,1);
 }finally{await c2.end();}
 });
 await check('stale subject generation and reclaimed lease cannot publish; analysis backlog is visible',async()=>{
 const current=get(report.followupId),token=randomUUID();
 await client.query('INSERT INTO fair_play_subject_work(user_id,generation,claimed_generation,lease_token,retry_at) VALUES($1,2,1,$2,now()) ON CONFLICT(user_id) DO UPDATE SET generation=2,claimed_generation=1,lease_token=$2,retry_at=now()',[a,token]);
 const candidate={...current.evidence,sourceMatchIds:[],reasonSummary:'Stale snapshot'};
 const r=await client.query('SELECT fair_play_publish_work($1,$2,$3,$4,$5::jsonb,$6,1) id',[a,'ranked_gain_patterns','combined-patterns-v1','stale-fingerprint',JSON.stringify(candidate),token]);assert.equal(r.rows[0].id,null);
 assert.equal(get(report.followupId).case.evidenceRevision,current.case.evidenceRevision);
 await client.query("UPDATE fair_play_subject_work SET error_code='facts_truncated' WHERE user_id=$1",[a]);
 let h=(await client.query('SELECT fair_play_health() h')).rows[0].h;assert.equal(h.failedSubjects,1);assert.equal(h.pendingSubjects,1);assert.equal(h.status,'unavailable');
 await client.query('UPDATE fair_play_subject_work SET lease_token=$2,claimed_generation=2 WHERE user_id=$1',[a,randomUUID()]);
 const reclaimed=await client.query('SELECT fair_play_publish_work($1,$2,$3,$4,$5::jsonb,$6,2) id',[a,'ranked_gain_patterns','combined-patterns-v1','stale-fingerprint',JSON.stringify(candidate),token]);assert.equal(reclaimed.rows[0].id,null);
 await client.query('DELETE FROM fair_play_subject_work WHERE user_id=$1',[a]);
 });
 await check('case event, audit, and operation receipt roll back together on audit failure',async()=>{
 await client.query("CREATE FUNCTION fp_proof_fail_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action_type LIKE 'fair_play_%' THEN RAISE EXCEPTION 'synthetic audit outage'; END IF; RETURN NEW; END $$; CREATE TRIGGER fp_proof_audit_failure BEFORE INSERT ON admin_audit_log FOR EACH ROW EXECUTE FUNCTION fp_proof_fail_audit()");
 const before=get(report.followupId),p=req(before,'note'),eventsBefore=(await client.query('SELECT count(*)::int n FROM fair_play_events WHERE case_id=$1',[before.case.id])).rows[0].n;const result=review(first,p);assert.equal(result.error.code,'unavailable');assert.equal(get(report.followupId).case.revision,before.case.revision);
 assert.equal((await client.query('SELECT count(*)::int n FROM fair_play_events WHERE case_id=$1',[before.case.id])).rows[0].n,eventsBefore);
 assert.equal((await client.query('SELECT count(*)::int n FROM fair_play_operations WHERE operation_id=$1',[p.operationId])).rows[0].n,0);
 await client.query('DROP TRIGGER fp_proof_audit_failure ON admin_audit_log');assert.equal(review(first,p).ok,true);
 });
 await check('super-only reopen, confirmed finding and unassigned monitoring wake have no punishment side effects',async()=>{
 let current=get(report.followupId);current=review(first,req(current,'confirm')).detail;assert.equal(current.case.resolution,'confirmed');
 assert.equal(review(first,req(current,'reopen')).error.code,'permission');
 current=review(superId,req(current,'reopen')).detail;assert.equal(current.case.status,'open');assert.equal(current.case.resolution,null);
 current=review(first,req(current,'monitor',{monitorUntil:new Date(now+DAY).toISOString()})).detail;assert.equal(current.case.assignedTo,null);
 await client.query("UPDATE fair_play_cases SET monitor_until=now()-interval '1 second' WHERE id=$1",[current.case.id]);scan();
 assert.equal(get(current.case.id).case.status,'open');assert.equal((await client.query('SELECT count(*)::int n FROM user_bans WHERE user_id=$1',[a])).rows[0].n,0);
 });
 await check('private lists paginate with bounded cursors and immutable evidence/events reject updates',async()=>{
 const page=JSON.parse(runtime.rpcAdminFairPlayList(ctx(first),logger,nk,JSON.stringify({limit:1})));assert.equal(page.items.length,1);assert.ok(page.nextCursor);
 const next=JSON.parse(runtime.rpcAdminFairPlayList(ctx(first),logger,nk,JSON.stringify({limit:1,cursor:page.nextCursor})));assert.equal(next.items.length,1);assert.notEqual(next.items[0].id,page.items[0].id);
 const closed=JSON.parse(runtime.rpcAdminFairPlayList(ctx(first),logger,nk,JSON.stringify({status:'closed'})));assert.equal(closed.items.length,1);
 assert.throws(()=>runtime.rpcAdminFairPlayList(ctx(first),logger,nk,JSON.stringify({limit:51})));
 await assert.rejects(client.query('UPDATE fair_play_evidence SET fingerprint=$2 WHERE case_id=$1',[report.caseId,'tampered']),/immutable/);
 await assert.rejects(client.query('DELETE FROM fair_play_events WHERE case_id=$1',[report.caseId]),/immutable/);
 await assert.rejects(client.query('UPDATE fair_play_facts SET fact=\'{}\' WHERE user_id=$1',[a]),/immutable/);
 });
 await check('fresh read/mutation permission and service-only scanner; invalid actors never receive evidence',async()=>{
 assert.throws(()=>runtime.rpcAdminFairPlayList(ctx(a),logger,nk,'{}'));
 assert.throws(()=>runtime.rpcCronFairPlayScan(ctx(first),logger,nk,'{}'));
 const detail=get(report.followupId);await client.query('UPDATE admin_users SET is_active=false WHERE telegram_id=81001');assert.equal(review(first,req(detail,'note')).error.code,'permission');
 });
 // Previous check intentionally uses revoked caller only for the mutation.
 await check('discovery checkpoints and worker batches remain bounded; abandoned source and worker leases recover',async()=>{
 await client.query('ALTER TABLE accepted_match_results DISABLE TRIGGER fair_play_completed_source');
 for(let i=0;i<105;i++)await client.query('INSERT INTO accepted_match_results(match_id,input,result,completed,accepted_at) VALUES($1,$2::jsonb,$3::jsonb,true,$4)',['fp_bounded_'+i,JSON.stringify({state:{practiceMode:true}}),JSON.stringify({mode:'practice'}),new Date(now-500)]);
 await client.query('ALTER TABLE accepted_match_results ENABLE TRIGGER fair_play_completed_source');
 await client.query("UPDATE fair_play_worker SET backfill_finished=false,backfill_after_at=now()-interval '7 days',backfill_after_id='',backfill_started_at=now(),lease_until=now()-interval '1 second'");
 const discovered=(await client.query('SELECT fair_play_discover(5000) n')).rows[0].n;assert.equal(discovered,100);
 const r=scan();assert.equal(r.processed,20);assert.ok(r.analyzed<=10);
 const id=(await client.query("SELECT match_id FROM fair_play_sources WHERE state='pending' LIMIT 1")).rows[0].match_id;
 await client.query("UPDATE fair_play_sources SET retry_at=now()-interval '2 seconds',lease_token=$2 WHERE match_id=$1",[id,randomUUID()]);
 scan();assert.equal((await client.query('SELECT state FROM fair_play_sources WHERE match_id=$1',[id])).rows[0].state,'excluded');
 });
 report.passed=true;
}
if(!process.argv.includes('--run')) console.log('No changes made. Run --run against local 127.0.0.1:'+port+' with template '+template+'.');
else main().catch(e=>{report.error=String(e.stack||e);process.exitCode=1;}).finally(async()=>{
 if(client)await client.end();if(control){await control.query('DROP DATABASE IF EXISTS '+database);await control.end();}
 const output=path.join(root,'logs/ranked-integrity-fair-play-proof.json');fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));
});
