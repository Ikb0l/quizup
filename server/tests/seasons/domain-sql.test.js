const test=require('node:test');const assert=require('node:assert/strict');const {randomUUID}=require('node:crypto');
const {createSeasonFixture}=require('./fixture.cjs');const {createDefaultSeasonRules}=require('../../build/shared/seasons.js');
const enabled=!!process.env.SEASON_TEST_DATABASE_URL;
const {setup,admit,capture,receipts,apply,entries,end}=require('./scenario.cjs');
test('season PostgreSQL15 lifecycle, accounting, immutable boards, corrections and grants',{skip:!enabled},async t=>{
 let fx,p;t.beforeEach(async()=>{fx=await createSeasonFixture();p=fx.pool;});t.afterEach(async()=>{await fx.close();});
 await t.test('seed snapshot is fixed; late account takes base and QA is excluded',async()=>{
  await p.query("INSERT INTO users(id,username) VALUES('00000000-0000-0000-0000-000000000000','')");
  const f=await setup(p);assert.equal((await p.query("SELECT season_account_eligible('00000000-0000-0000-0000-000000000000') eligible")).rows[0].eligible,false);const initial=(await p.query('SELECT count(*)::int n FROM season_seed_snapshots WHERE season_id=$1',[f.sid])).rows[0].n;assert.equal(initial,5);
  await p.query("UPDATE storage SET value='{"+'"mmr":9999'+"}' WHERE user_id=$1 AND key='global_mmr'",[f.users[0]]);
  const a=await admit(p,f);assert.equal((await p.query('SELECT seed_rating FROM season_entries WHERE season_id=$1 AND user_id=$2',[f.sid,f.users[0]])).rows[0].seed_rating,1000);
  const late=randomUUID();await p.query('INSERT INTO users(id,username) VALUES($1::uuid,$1::text)',[late]);await p.query("INSERT INTO storage VALUES('player_data','global_mmr',$1,'{\"mmr\":9999}','v1',now())",[late]);f.users.push(late);
  await admit(p,f,5,2);assert.equal((await p.query('SELECT rating FROM season_entries WHERE season_id=$1 AND user_id=$2',[f.sid,late])).rows[0].rating,1000);
  await p.query("UPDATE users SET metadata='{"+'"isTestAccount":true'+"}' WHERE id=$1",[f.users[3]]);assert.equal((await admit(p,f,3,4)).exclusionReason,'account_ineligible');
  await p.query("UPDATE seasons SET lifecycle='cancelled' WHERE id=$1",[f.sid]);
 });
 await t.test('pair cap serializes concurrent admissions and releases only unstarted reservations',async()=>{
  const f=await setup(p,{pairDailyCap:1});const [a,b]=await Promise.all([admit(p,f),admit(p,f)]);assert.equal([a,b].filter(x=>x.context.rated).length,1);
  const rated=a.context.rated?a:b,overflow=a.context.rated?b:a;
  assert.equal(overflow.exclusionReason,'pair_daily_cap');await p.query('SELECT season_cancel_admission($1,$2)',[rated.context.admissionId,'preplay_cancel']);
  const retry=await admit(p,f);assert.equal(retry.context.rated,true);assert.equal((await admit(p,f,0,1,overflow.match)).context.rated,false);
  await p.query('SELECT season_start_admission($1)',[retry.context.admissionId]);await p.query('SELECT season_cancel_admission($1,$2)',[retry.context.admissionId,'server_fault']);assert.equal((await admit(p,f)).context.rated,false);
  await p.query("UPDATE seasons SET lifecycle='cancelled' WHERE id=$1",[f.sid]);
 });
 await t.test('atomic paired accounting waits for ordinary receipts; retry and conflicting capture stay safe',async()=>{
  const f=await setup(p,{seed:{mode:'soft',base:1000,floor:0,ceiling:10000,carryBps:0},qualification:{games:1,opponents:1,minimumQuestions:3,answerCompletionBps:8000}});const a=await admit(p,f),cap=await capture(p,f,a);
  assert.equal(await apply(p,cap.source),false);assert.deepEqual((await entries(p,f.sid)).map(x=>x.rated_games),[0,0]);
  await receipts(p,f,cap);assert.equal(await apply(p,cap.source),true);assert.equal(await apply(p,cap.source),true);
  const rows=await entries(p,f.sid);for(const row of rows){assert.equal(row.rating,row.seed_rating+(row.user_id===f.users[0]?30:-30));assert.equal(row.qualifying_games,1);assert.equal(row.distinct_opponents,1);assert.ok(row.qualified_at);}
  assert.equal((await p.query('SELECT count(*)::int n FROM season_rating_ledger WHERE source_id=$1',[cap.source])).rows[0].n,2);
  await p.query('SELECT accept_season_match_completion($1,$2,$3)',[a.match,cap.input,cap.facts]);
  await assert.rejects(p.query('SELECT accept_season_match_completion($1,$2,$3)',[a.match,cap.input,{...cap.facts,winnerId:f.users[1]}]),/SEASON_SOURCE_CONFLICT/);
  await assert.rejects(p.query("UPDATE season_result_sources SET facts='{}' WHERE id=$1",[cap.source]),/SEASON_IMMUTABLE_SOURCE/);
  await p.query("UPDATE seasons SET lifecycle='cancelled' WHERE id=$1",[f.sid]);
 });
 await t.test('admission order preserves clamped projections and natural engagement is separate',async()=>{
  const f=await setup(p,{seed:{mode:'soft',base:1000,floor:0,ceiling:1000,carryBps:0},qualification:{games:1,opponents:1,minimumQuestions:3,answerCompletionBps:8000}});
  const a=await admit(p,f,0,1),b=await admit(p,f,0,2);const capb=await capture(p,f,b);await receipts(p,f,capb);assert.equal(await apply(p,capb.source),false);
  const capa=await capture(p,f,a,{winner:f.users[1],natural:false});await receipts(p,f,capa);assert.equal(await apply(p,capa.source),true);assert.equal(await apply(p,capb.source),true);
  const own=(await p.query('SELECT * FROM season_entries WHERE season_id=$1 AND user_id=$2',[f.sid,f.users[0]])).rows[0];assert.equal(own.rating,1000);assert.equal(own.qualifying_games,1);assert.equal(own.rated_games,2);
  await p.query("UPDATE seasons SET lifecycle='cancelled' WHERE id=$1",[f.sid]);
 });
 await t.test('preplay cancellation captures one terminal source, releases cap and creates no false review',async()=>{
  const f=await setup(p,{pairDailyCap:1}),a=await admit(p,f),cap=await capture(p,f,a,{reason:'media_unavailable',started:false,required:false});
  assert.equal((await p.query('SELECT status FROM season_result_sources WHERE id=$1',[cap.source])).rows[0].status,'ineligible');
  assert.equal((await p.query('SELECT count(*)::int n FROM season_cases WHERE season_id=$1',[f.sid])).rows[0].n,0);assert.equal((await admit(p,f)).context.rated,true);
  await p.query("UPDATE seasons SET lifecycle='cancelled' WHERE id=$1",[f.sid]);
 });
 await t.test('cancelled seasons terminalize pending work and archived cancellation still captures started ordinary completions',async()=>{
  const f=await setup(p),a=await admit(p,f),b=await admit(p,f,2,3);const cap=await capture(p,f,a);
  await p.query('SELECT season_start_admission($1)',[b.context.admissionId]);
  await p.query('SELECT season_operation($1,$2,$3,3,$4,$5,$6)',[f.users[0],randomUUID(),f.sid,'cancel',{reason:'Fixture exceptional cancellation'},'cancel_hash']);
  assert.equal((await p.query('SELECT status FROM season_result_sources WHERE id=$1',[cap.source])).rows[0].status,'ineligible');
  await p.query('SELECT season_operation($1,$2,$3,4,$4,$5,$6)',[f.users[0],randomUUID(),f.sid,'archive',{reason:'Preserve cancelled fixture history'},'archive_hash']);
  const late=await capture(p,f,b,{winner:f.users[2]});assert.equal((await p.query('SELECT status FROM season_result_sources WHERE id=$1',[late.source])).rows[0].status,'ineligible');assert.equal((await p.query('SELECT count(*)::int n FROM accepted_match_results')).rows[0].n,2);
 });
 await t.test('start notices and recorded seed snapshot are durable, atomic and idempotent',async()=>{
  const f=await setup(p,{notifications:{start:true,results:false,rewards:false}});const rows=(await p.query('SELECT * FROM season_seed_snapshots WHERE season_id=$1',[f.sid])).rows;
  assert.equal(new Set(rows.map(x=>x.database_snapshot)).size,1);assert.equal(new Set(rows.map(x=>x.captured_at.toISOString())).size,1);
  const actual=(await p.query('SELECT actual_starts_at FROM seasons WHERE id=$1',[f.sid])).rows[0].actual_starts_at;assert.equal(rows[0].captured_at.toISOString(),actual.toISOString());
  assert.equal((await p.query('SELECT count(*)::int n FROM season_delivery_outbox WHERE season_id=$1',[f.sid])).rows[0].n,5);
  await p.query('SELECT season_activate($1)',[f.sid]);assert.equal((await p.query('SELECT count(*)::int n FROM season_delivery_outbox WHERE season_id=$1',[f.sid])).rows[0].n,5);
  assert.equal((await p.query('SELECT count(*)::int n FROM notifications')).rows[0].n,0,'delivery remains off; no notification reaches a person');
 });
 await t.test('deliberate pause and switch-off preserve ordinary ranked; safe content count changes preserve dependency identity',async()=>{
  const f=await setup(p);const before=(await p.query('SELECT season_hash(season_dependency_manifest(season_rules($1))) h',[f.sid])).rows[0].h;
  await p.query('INSERT INTO questions(category) VALUES($1)',[f.key]);const after=(await p.query('SELECT season_hash(season_dependency_manifest(season_rules($1))) h',[f.sid])).rows[0].h;assert.equal(after,before);
  await p.query('UPDATE seasons SET admissions_paused=true WHERE id=$1',[f.sid]);let response=await admit(p,f);assert.equal(response.context,null);assert.equal(response.exclusionReason,'admissions_paused');
  await p.query('UPDATE seasons SET admissions_paused=false WHERE id=$1',[f.sid]);await p.query('UPDATE season_control SET admissions_enabled=false');response=await admit(p,f);assert.equal(response.context,null);assert.equal(response.exclusionReason,'admissions_disabled');
  await p.query('UPDATE season_control SET admissions_enabled=true');response=await admit(p,f);assert.ok(response.context);
 });
 await t.test('parallel paired applications avoid seal-lock upgrades; stale worker generations cannot commit',async()=>{
  const f=await setup(p),a=await admit(p,f,0,1),b=await admit(p,f,2,3);
  const ca=await capture(p,f,a),cb=await capture(p,f,b,{winner:f.users[2]});await receipts(p,f,ca);await receipts(p,f,cb);
  const applied=await Promise.all([apply(p,ca.source),apply(p,cb.source)]);assert.deepEqual(applied,[true,true]);
  await p.query("UPDATE season_jobs SET state='complete' WHERE season_id=$1",[f.sid]);
  await p.query("INSERT INTO season_jobs(season_id,kind) VALUES($1,'apply')",[f.sid]);
  const old=(await p.query("SELECT season_claim_job('old-worker','apply') j")).rows[0].j;
  await p.query("UPDATE season_jobs SET lease_expires_at=now()-interval '1 second' WHERE id=$1",[old.id]);
  const fresh=(await p.query("SELECT season_claim_job('new-worker','apply') j")).rows[0].j;assert.equal(fresh.generation,old.generation+1);
  await assert.rejects(p.query('SELECT season_run_job($1,$2,$3,10)',[old.id,'old-worker',old.generation]),/SEASON_STALE_LEASE/);
  assert.equal((await p.query('SELECT season_run_job($1,$2,$3,10) j',[fresh.id,'new-worker',fresh.generation])).rows[0].j.complete,true);
 });
 await t.test('blocked admission chains and missing receipts cannot starve unrelated worker results',async()=>{
  const f=await setup(p);for(let i=0;i<16;i++){const a=await admit(p,f,0,1);await capture(p,f,a);}
  const ready=await admit(p,f,2,3),cap=await capture(p,f,ready,{winner:f.users[2]});await receipts(p,f,cap);
  await p.query("UPDATE season_jobs SET state='complete' WHERE season_id=$1",[f.sid]);await p.query("INSERT INTO season_jobs(season_id,kind) VALUES($1,'apply')",[f.sid]);
  const job=(await p.query("SELECT season_claim_job('independent-worker','apply') j")).rows[0].j;
  const run=(await p.query('SELECT season_run_job($1,$2,$3,15) result',[job.id,'independent-worker',job.generation])).rows[0].result;
  assert.equal(run.processed,1);assert.equal((await p.query('SELECT status FROM season_result_sources WHERE id=$1',[cap.source])).rows[0].status,'applied');
  assert.equal((await p.query("SELECT count(*)::int n FROM season_result_sources WHERE season_id=$1 AND status='pending'",[f.sid])).rows[0].n,16);
 });
 await t.test('control configuration is revisioned/idempotent and publication stays gated by heartbeat/schema',async()=>{
  const actor=randomUUID(),op=randomUUID();await p.query('INSERT INTO users(id,username) VALUES($1,$2)',[actor,'fixture_admin']);
  const changes={admissionsEnabled:true,applicationEnabled:true,grantsEnabled:true,deliveryEnabled:false,uiEnabled:true,publicationEnabled:true};
  await assert.rejects(p.query('SELECT season_update_control($1,$2,0,$3,$4,$5,false)',[actor,op,changes,'Configure fixture deployment','control_hash']),/PREREQUISITES_UNREADY/);
  await p.query('UPDATE season_control SET worker_heartbeat_at=now()');
  await assert.rejects(p.query('SELECT season_update_control($1,$2,0,$3,$4,$5,false)',[actor,op,changes,'Configure fixture deployment','control_hash']),/PREREQUISITES_UNREADY/);
  const first=(await p.query('SELECT season_update_control($1,$2,0,$3,$4,$5,true) c',[actor,op,changes,'Configure fixture deployment','control_hash'])).rows[0].c;
  const retry=(await p.query('SELECT season_update_control($1,$2,0,$3,$4,$5,true) c',[actor,op,changes,'Configure fixture deployment','control_hash'])).rows[0].c;assert.deepEqual(retry,first);
  assert.equal((await p.query('SELECT count(*)::int n FROM season_control_audit')).rows[0].n,1);
  await assert.rejects(p.query('SELECT season_update_control($1,$2,1,$3,$4,$5,true)',[actor,op,changes,'Configure fixture deployment','different_hash']),/OPERATION_CONFLICT/);
  const none=(await p.query("SELECT season_admit('large_ordinary_match',$1,$2,'ranked',999999999) a",[[actor,randomUUID()],randomUUID()])).rows[0].a;assert.equal(none.context,null);assert.equal(none.exclusionReason,'no_active_season');
 });
 await t.test('correction preview counts entitlement changes, not pending backlog or previously revoked grants',async()=>{
  const reward={id:'preview_title',version:1,kind:'title',name:{en:'Winner',uz:'G‘olib'},description:{en:'Preview title',uz:'Sinov unvoni'},asset:null};
  const f=await setup(p,{seed:{mode:'soft',base:1000,floor:0,ceiling:10000,carryBps:0},qualification:{games:1,opponents:1,minimumQuestions:3,answerCompletionBps:8000},minimumPlacementField:2,rewards:[reward],rewardRules:[{id:'champion',family:'placement',basis:'placement',rewardId:reward.id,maximumPlace:1}]});
  const a=await admit(p,f),cap=await capture(p,f,a,{winner:null});await receipts(p,f,cap);await apply(p,cap.source);await end(p,f.sid);
  const preview=async()=>{const revision=Number((await p.query('SELECT revision FROM seasons WHERE id=$1',[f.sid])).rows[0].revision);return(await p.query('SELECT season_correction_preview($1,$2,$3) value',[f.sid,revision,'Review exact entitlement delta'])).rows[0].value;};
  const pending=(await p.query('SELECT id,state FROM season_reward_entitlements WHERE season_id=$1 ORDER BY id',[f.sid])).rows;
  assert.equal(pending.length,2);assert.ok(pending.every(e=>e.state==='pending'));
  for(let i=0;i<2;i++){const v=await preview();assert.equal(v.affectedPlayers,0);assert.equal(v.grantsAdded,0);assert.equal(v.grantsRevoked,0);}
  assert.deepEqual((await p.query('SELECT id,state FROM season_reward_entitlements WHERE season_id=$1 ORDER BY id',[f.sid])).rows,pending);
  await p.query("UPDATE season_reward_entitlements SET state='revoked' WHERE id=$1",[pending[0].id]);
  const restored=await preview();assert.equal(restored.grantsAdded,1);assert.equal(restored.grantsRevoked,0);
  assert.equal((await p.query('SELECT state FROM season_reward_entitlements WHERE id=$1',[pending[0].id])).rows[0].state,'revoked','preview rolls back re-entitlement');
  await p.query("UPDATE season_reward_entitlements SET state='pending' WHERE id=$1",[pending[0].id]);
  const rev=Number((await p.query('SELECT revision FROM seasons WHERE id=$1',[f.sid])).rows[0].revision);
  await p.query('SELECT season_open_case($1,$2,$3,$4,$5,NULL,$6,$7,$8)',[f.users[0],randomUUID(),f.sid,rev,f.users[0],'Review recorded eligibility concern',JSON.stringify(['fixture:preview']),'open_preview']);
  const caseId=(await p.query('SELECT id FROM season_cases WHERE season_id=$1',[f.sid])).rows[0].id;
  await p.query('SELECT season_review_case($1,$2,$3,$4,$5,$6,$7,$8)',[f.users[0],randomUUID(),f.sid,rev+1,caseId,'disqualify','Disqualify after recorded review','review_preview']);
  const changed=await preview();assert.equal(changed.grantsAdded,0);assert.equal(changed.grantsRevoked,2);assert.equal(changed.affectedPlayers,1);
  await p.query('SELECT season_operation($1,$2,$3,$4,$5,$6,$7)',[f.users[0],randomUUID(),f.sid,changed.revision,'correct_outcome',{reason:'Apply exact previewed correction',correctionPreviewId:changed.previewId},'apply_preview']);
  const again=await preview();assert.equal(again.grantsAdded,0);assert.equal(again.grantsRevoked,0);assert.equal(again.affectedPlayers,0);
 });
 await t.test('correction preview detects changed rated-game counts even when rating and qualification are unchanged',async()=>{
  const f=await setup(p),a=await admit(p,f),cap=await capture(p,f,a,{winner:null,natural:false});await receipts(p,f,cap);await apply(p,cap.source);await end(p,f.sid);
  const rev=Number((await p.query('SELECT revision FROM seasons WHERE id=$1',[f.sid])).rows[0].revision);
  await p.query('SELECT season_open_case($1,$2,$3,$4,NULL,$5,$6,$7,$8)',[f.users[0],randomUUID(),f.sid,rev,a.match,'Review nonqualifying drawn game',JSON.stringify(['fixture:draw']),'open_draw']);
  const caseId=(await p.query('SELECT id FROM season_cases WHERE season_id=$1',[f.sid])).rows[0].id;
  await p.query('SELECT season_review_case($1,$2,$3,$4,$5,$6,$7,$8)',[f.users[0],randomUUID(),f.sid,rev+1,caseId,'exclude','Void confirmed invalid draw','void_draw']);
  const v=(await p.query('SELECT season_correction_preview($1,$2,$3) value',[f.sid,rev+2,'Review nonqualifying draw correction'])).rows[0].value;
  assert.equal(v.affectedPlayers,2);assert.equal(v.grantsAdded,0);assert.equal(v.grantsRevoked,0);
 });
 await t.test('finalization blocks unresolved evidence; ties expand awards; grants survive history and corrections',async()=>{
  const reward={id:'fixture_title',version:1,kind:'title',name:{en:'Winner',uz:'G‘olib'},description:{en:'Fixture title',uz:'Sinov unvoni'},asset:null};
  const f=await setup(p,{seed:{mode:'soft',base:1000,floor:0,ceiling:10000,carryBps:0},qualification:{games:1,opponents:1,minimumQuestions:3,answerCompletionBps:8000},minimumPlacementField:2,rewards:[reward],rewardRules:[{id:'champion',family:'placement',basis:'placement',rewardId:reward.id,maximumPlace:1}]});
  const a=await admit(p,f);await assert.rejects(end(p,f.sid),/SEASON_UNRESOLVED_EVIDENCE/);
  const cap=await capture(p,f,a,{winner:null});await receipts(p,f,cap);await apply(p,cap.source);
  const final=await end(p,f.sid);assert.equal(final.qualifiedField,2);
  const ranks=(await p.query('SELECT place FROM season_outcomes WHERE season_id=$1',[f.sid])).rows;assert.deepEqual(ranks.map(x=>x.place),[1,1]);
  const board=(await p.query('SELECT season_board($1,$2,NULL,0,1,false) b',[f.sid,f.users[0]])).rows[0].b;assert.ok(board.nextCursor);assert.equal(board.ownStanding.place,1);
  const ent=(await p.query('SELECT id FROM season_reward_entitlements WHERE season_id=$1',[f.sid])).rows;assert.equal(ent.length,2);
  const grants=await Promise.all([p.query('SELECT season_grant_entitlement($1) g',[ent[0].id]),p.query('SELECT season_grant_entitlement($1) g',[ent[0].id])]);assert.equal(grants[0].rows[0].g.receiptId,grants[1].rows[0].g.receiptId);
  await p.query('SELECT season_grant_entitlement($1)',[ent[1].id]);assert.equal((await p.query('SELECT count(*)::int n FROM season_cosmetic_grants WHERE season_id=$1 AND valid',[f.sid])).rows[0].n,2);
  const before=await p.query('SELECT * FROM season_outcomes WHERE season_id=$1 ORDER BY user_id',[f.sid]);
  const operation=randomUUID();await p.query('SELECT season_open_case($1,$2,$3,$4,$5,NULL,$6,$7,$8)',[f.users[0],operation,f.sid,4,f.users[0],'Fixture reviewed integrity concern',JSON.stringify(['fixture:evidence']),'open_hash']);
  const c=(await p.query('SELECT id FROM season_cases WHERE season_id=$1',[f.sid])).rows[0].id;
  await p.query('SELECT season_review_case($1,$2,$3,5,$4,$5,$6,$7)',[f.users[0],randomUUID(),f.sid,c,'disqualify','Fixture explicit disqualification','review_hash']);
  const preview=(await p.query('SELECT season_correction_preview($1,6,$2) p',[f.sid,'Correct reviewed fixture result'])).rows[0].p;
  const correctionDetail=(await p.query('SELECT season_admin_detail($1) d',[f.sid])).rows[0].d;assert.equal(correctionDetail.latestPreview,null,'correction diff is not a draft/player preview');
  assert.ok(preview.affectedPlayers>=1);assert.deepEqual((await p.query('SELECT * FROM season_outcomes WHERE season_id=$1 ORDER BY user_id',[f.sid])).rows,before.rows,'preview changes no published outcome');
  await p.query('SELECT season_operation($1,$2,$3,6,$4,$5,$6)',[f.users[0],randomUUID(),f.sid,'correct_outcome',{reason:'Correct reviewed fixture result',correctionPreviewId:preview.previewId},'correct_hash']);
  assert.equal((await p.query('SELECT count(*)::int n FROM season_cosmetic_grants WHERE season_id=$1 AND valid',[f.sid])).rows[0].n,0,'both placement grants revoked below min field');
  const stale=(await p.query('SELECT season_board($1,$2,$3,1,1,false) b',[f.sid,f.users[0],board.snapshotId])).rows[0].b;assert.equal(stale.refreshRequired,true);
  assert.equal((await p.query('SELECT count(*)::int n FROM season_outcomes WHERE season_id=$1',[f.sid])).rows[0].n,4,'both outcome revisions retained');
 });
});
