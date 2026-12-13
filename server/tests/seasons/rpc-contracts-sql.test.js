const {withVerifiedAdmin}=require('../helpers/verified-admin.js');
const test=require('node:test');const assert=require('node:assert/strict');const {randomUUID,createHash}=require('node:crypto');const {execFileSync}=require('node:child_process');const fs=require('node:fs');const path=require('node:path');
const {createSeasonFixture}=require('./fixture.cjs');const {setup,admit,capture,receipts,apply,end}=require('./scenario.cjs');
const admin=require('../../build/main/seasons/admin.js');const queries=require('../../build/main/seasons/queries.js');
const logger={info(){},warn(){},error(){}};
function literal(v){if(v===null||v===undefined)return 'NULL';if(typeof v==='boolean')return v?'true':'false';if(typeof v==='number'){assert.ok(Number.isFinite(v));return String(v);}if(Array.isArray(v))return 'ARRAY['+v.map(literal).join(',')+']';return "'"+(typeof v==='object'?JSON.stringify(v):String(v)).replaceAll("'","''")+"'";}
function bridge(fx,timezone='UTC'){const url=process.env.SEASON_TEST_DATABASE_URL;
 const nk={uuidv4:randomUUID,sha256Hash:s=>createHash('sha256').update(s).digest('hex'),
  storageRead:requests=>requests.filter(r=>r.key==='global_mmr').map(r=>({...r,value:{telegramId:1}})),
  usersGetId:ids=>ids.map(id=>({userId:id,displayName:'Fixture player'})),
  sqlQuery(sql,params=[]){const replaced=sql.replace(/\$(\d+)/g,(_,n)=>literal(params[Number(n)-1]));const output=execFileSync('psql',['-X','-q','-t','-A','-v','ON_ERROR_STOP=1',url,'-c','SET TIME ZONE '+literal(timezone)+'; SET search_path='+fx.schema+',public; WITH result_rows AS ('+replaced+') SELECT coalesce(json_agg(result_rows),\'[]\')::text FROM result_rows'],{encoding:'utf8'});return JSON.parse(output.trim());},
  sqlExec(sql,params){nk.sqlQuery(sql,params);return {rowsAffected:1};}};return nk;
}
test('archived cancellation RPCs retain unqualified personal progress without inventing a final result',{skip:!process.env.SEASON_TEST_DATABASE_URL},async()=>{
 const fx=await createSeasonFixture(),p=fx.pool;
 try{
  await p.query('ALTER TABLE user_bans ADD COLUMN id uuid DEFAULT gen_random_uuid(), ADD COLUMN telegram_id bigint');
  const f=await setup(p),a=await admit(p,f),cap=await capture(p,f,a);
  await receipts(p,f,cap);await apply(p,cap.source);
  for(const operation of ['cancel','archive']){
   const revision=(await p.query('SELECT revision FROM seasons WHERE id=$1',[f.sid])).rows[0].revision;
   await p.query('SELECT season_operation($1,$2,$3,$4,$5,$6,$7)',[f.users[0],randomUUID(),f.sid,revision,operation,{reason:'Verified cancelled history fixture'},randomUUID()]);
  }
  const nk=bridge(fx),ctx={userId:f.users[0]},payload=JSON.stringify({seasonId:f.sid});
  const overview=JSON.parse(queries.rpcGetSeasonOverviewV2(ctx,logger,nk,payload));
  assert.equal(overview.state,'archived');assert.equal(overview.season.outcomeRevision,0);
  assert.equal(overview.admissionsPaused,false);assert.equal(overview.season.admissionsPaused,false);
  assert.equal(overview.notices.some(n=>n.code==='admissions_paused'),false);
  assert.equal(overview.season.cancellationReason,'Verified cancelled history fixture');
  assert.equal(overview.ownStanding.rating,1030);assert.equal(overview.ownStanding.qualified,false);
  assert.equal(overview.qualification.games,1);assert.equal(overview.capabilities.play,false);
  const board=JSON.parse(queries.rpcListSeasonStandingsV2(ctx,logger,nk,payload));
  assert.equal(board.final,false);assert.ok(board.snapshotId);assert.ok(board.createdAtMs>0);
  assert.equal(JSON.parse(queries.rpcListMySeasonResultsV2(ctx,logger,nk,'{}')).results.length,0);
  assert.throws(()=>queries.rpcGetSeasonOutcomeV2(ctx,logger,nk,payload),/Season result unavailable/);
 }finally{await fx.close();}
});
test('current season lookup skips finished history unless the season is requested explicitly',{skip:!process.env.SEASON_TEST_DATABASE_URL},async()=>{
 const fx=await createSeasonFixture(),p=fx.pool;
 try{
  const f=await setup(p),nk=bridge(fx),ctx={userId:f.users[0]};
  await p.query('ALTER TABLE seasons ADD COLUMN IF NOT EXISTS removed_from_app_at timestamptz');
  const active=JSON.parse(queries.rpcGetSeasonOverviewV2(ctx,logger,nk,'{}'));
  assert.equal(active.season.id,f.sid);
  await p.query("UPDATE seasons SET lifecycle='archived' WHERE id=$1",[f.sid]);
  const current=JSON.parse(queries.rpcGetSeasonOverviewV2(ctx,logger,nk,'{}'));
  assert.equal(current.available,true);assert.equal(current.season,null);assert.equal(current.state,'unavailable');
  const archived=JSON.parse(queries.rpcGetSeasonOverviewV2(ctx,logger,nk,JSON.stringify({seasonId:f.sid})));
  assert.equal(archived.season.id,f.sid);assert.equal(archived.state,'archived');
 }finally{await fx.close();}
});
test('the default overview prefers the nearest scheduled start in either creation order', {skip:!process.env.SEASON_TEST_DATABASE_URL}, async()=>{
 const fx=await createSeasonFixture(),p=fx.pool;
 try {
  const f=await setup(p),nk=bridge(fx),ctx={userId:f.users[0]};
  const overview=()=>JSON.parse(queries.rpcGetSeasonOverviewV2(ctx,logger,nk,'{}')).seasonId;
  const later=(await p.query(`INSERT INTO seasons(season_number,name,start_date,end_date,schema_version,lifecycle,rules_revision)
   SELECT 2,'Later season',now()+interval '10 days',now()+interval '20 days',1,'scheduled',1 FROM seasons WHERE id=$1 RETURNING id`,[f.sid])).rows[0].id;
  await p.query("INSERT INTO season_rule_revisions(season_id,revision,rules,rules_hash) VALUES($1,1,$2,'next-rules')",[later,f.rules]);
  assert.equal(overview(),f.sid);
  await p.query("UPDATE seasons SET lifecycle='settling' WHERE id=$1",[f.sid]);assert.equal(overview(),f.sid);
  await p.query("UPDATE seasons SET lifecycle='scheduled',start_date=now()+interval '1 day' WHERE id=$1",[f.sid]);assert.equal(overview(),f.sid);
  await p.query("UPDATE seasons SET start_date=now()+interval '30 days',end_date=now()+interval '40 days' WHERE id=$1",[f.sid]);
  assert.equal(overview(),later);
 } finally {await fx.close();}
});
test('real SQL RPC responses preserve strict public/admin contracts and correction preview shape',{skip:!process.env.SEASON_TEST_DATABASE_URL},async()=>{
 const fx=await createSeasonFixture();const p=fx.pool;const fixtures=[];
 try{
  await p.query('ALTER TABLE user_bans ADD COLUMN id uuid DEFAULT gen_random_uuid(), ADD COLUMN telegram_id bigint');
  const reward={id:'fixture_title',version:1,kind:'title',name:{en:'Winner',uz:'G‘olib'},description:{en:'Fixture title',uz:'Sinov unvoni'},asset:null};
  const f=await setup(p,{seed:{mode:'soft',base:1000,floor:0,ceiling:10000,carryBps:0},qualification:{games:1,opponents:1,minimumQuestions:3,answerCompletionBps:8000},minimumPlacementField:2,rewards:[reward],rewardRules:[{id:'champion',family:'placement',basis:'placement',rewardId:reward.id,maximumPlace:1}]});
  const nk=withVerifiedAdmin(bridge(fx),f.users[0],1),ctx={userId:f.users[0],env:{ADMIN_TELEGRAM_IDS:'1'}};
  function call(endpoint,fn,payload={},label=endpoint){const response=JSON.parse(fn(ctx,logger,nk,JSON.stringify(payload)));fixtures.push({endpoint,label,response});return response;}
  const payload={seasonId:f.sid};
  call('admin_get_season_control_v2',admin.rpcAdminGetSeasonControlV2);
  call('admin_list_seasons_v2',admin.rpcAdminListSeasonsV2,{});
  call('admin_get_season_v2',admin.rpcAdminGetSeasonV2,payload,'active detail');
  const a=await admit(p,f),cap=await capture(p,f,a,{winner:null});await receipts(p,f,cap);await apply(p,cap.source);
  const overview=call('get_season_overview_v2',queries.rpcGetSeasonOverviewV2,payload,'active qualified owner');assert.equal(overview.ownStanding.place,1);
  call('get_season_rules_v2',queries.rpcGetSeasonRulesV2,payload);
  const board=call('list_season_standings_v2',queries.rpcListSeasonStandingsV2,{...payload,limit:1});assert.ok(board.nextCursor);
  call('list_season_standings_v2',queries.rpcListSeasonStandingsV2,{...payload,limit:1,cursor:board.nextCursor},'live second page');
  call('admin_list_season_participants_v2',admin.rpcAdminListSeasonParticipantsV2,payload);
  const person=call('admin_get_season_participant_v2',admin.rpcAdminGetSeasonParticipantV2,{...payload,userId:f.users[0]});assert.equal(person.results[0].qualificationCredit,true);
  call('admin_get_season_job_v2',admin.rpcAdminGetSeasonJobV2,payload);
  call('admin_list_season_audit_v2',admin.rpcAdminListSeasonAuditV2,payload);
  let revision=(await p.query('SELECT revision FROM seasons WHERE id=$1',[f.sid])).rows[0].revision;
  call('admin_create_season_case_v2',admin.rpcAdminCreateSeasonCaseV2,{...payload,operationId:randomUUID(),expectedRevision:Number(revision),userId:f.users[0],reason:'Fixture review evidence',['evidence']:['fixture:evidence']});
  const cases=call('admin_list_season_cases_v2',admin.rpcAdminListSeasonCasesV2,payload);assert.equal(cases.cases.length,1);
  call('admin_get_season_case_v2',admin.rpcAdminGetSeasonCaseV2,{...payload,caseId:cases.cases[0].id});
  revision=(await p.query('SELECT revision FROM seasons WHERE id=$1',[f.sid])).rows[0].revision;
  call('admin_review_season_case_v2',admin.rpcAdminReviewSeasonCaseV2,{...payload,caseId:cases.cases[0].id,decision:'release',reason:'Fixture evidence cleared',expectedRevision:Number(revision),operationId:randomUUID()});
  await end(p,f.sid);await p.query('SELECT season_grant_entitlement(id) FROM season_reward_entitlements WHERE season_id=$1',[f.sid]);
  const final=call('get_season_overview_v2',queries.rpcGetSeasonOverviewV2,payload,'final frozen overview');assert.equal(final.placePending,false);assert.equal(final.ownStanding.place,1);
  assert.equal(final.admissionsPaused,false);assert.equal(final.season.admissionsPaused,false);
  assert.equal(final.notices.some(n=>n.code==='admissions_paused'),false);
  call('admin_get_season_v2',admin.rpcAdminGetSeasonV2,payload,'finalized detail');
  call('get_season_outcome_v2',queries.rpcGetSeasonOutcomeV2,payload);
  call('list_my_season_results_v2',queries.rpcListMySeasonResultsV2,{});
  const rewards=call('list_season_rewards_v2',queries.rpcListSeasonRewardsV2,payload);assert.equal(rewards.rewards[0].state,'granted');
  call('ack_season_receipt_v2',queries.rpcAckSeasonReceiptV2,{receiptId:rewards.rewards[0].receiptId});
  revision=(await p.query('SELECT revision FROM seasons WHERE id=$1',[f.sid])).rows[0].revision;
  call('admin_preview_season_correction_v2',admin.rpcAdminPreviewSeasonCorrectionV2,{...payload,expectedRevision:Number(revision),reason:'Fixture stable correction preview'});
  const detail=call('admin_get_season_v2',admin.rpcAdminGetSeasonV2,payload,'detail after correction preview');assert.equal(detail.latestPreview,null);
  call('admin_list_season_control_audit_v2',admin.rpcAdminListSeasonControlAuditV2,{});
  const secondRules=JSON.parse(JSON.stringify(f.rules));secondRules.name={en:'Second fixture season',uz:'Ikkinchi sinov mavsumi'};secondRules.startsAtMs=Date.now()+8*86400000;secondRules.endsAtMs=secondRules.startsAtMs+7*86400000;secondRules.predecessorId=f.sid;
  const createRequest={operationId:randomUUID(),expectedRevision:0,rules:secondRules};
  const created=call('admin_save_season_v2',admin.rpcAdminSaveSeasonV2,createRequest,'create second future draft');const secondId=created.season.id;
  const changedRules=JSON.parse(JSON.stringify(secondRules));changedRules.description={en:'Updated saved description',uz:'Yangilangan saqlangan tavsif'};
  const updateRequest={operationId:randomUUID(),seasonId:secondId,expectedRevision:1,rules:changedRules};
  const updated=call('admin_save_season_v2',admin.rpcAdminSaveSeasonV2,updateRequest,'update second draft');assert.equal(updated.season.revision,2);
  const createRetry=call('admin_save_season_v2',admin.rpcAdminSaveSeasonV2,createRequest,'retry original create after newer save');assert.deepEqual(createRetry,created,'operation retry returns its exact original committed response');
  assert.throws(()=>admin.rpcAdminSaveSeasonV2(ctx,logger,nk,JSON.stringify({...updateRequest,operationId:randomUUID(),expectedRevision:1})),/SEASON_REVISION_CONFLICT/);
  call('admin_validate_season_v2',admin.rpcAdminValidateSeasonV2,{seasonId:secondId,expectedRevision:2});
  const preview=call('admin_preview_season_v2',admin.rpcAdminPreviewSeasonV2,{seasonId:secondId,expectedRevision:2});assert.equal(preview.scenarios.length,11);
  const publishRequest={seasonId:secondId,expectedRevision:2,previewId:preview.previewId,operationId:randomUUID()};
  const published=call('admin_publish_season_v2',admin.rpcAdminPublishSeasonV2,publishRequest);assert.equal(published.season.state,'scheduled');assert.deepEqual(call('admin_publish_season_v2',admin.rpcAdminPublishSeasonV2,publishRequest,'publication retry'),published);
  const controlBefore=call('admin_get_season_control_v2',admin.rpcAdminGetSeasonControlV2);
  const controlRequest={operationId:randomUUID(),expectedRevision:controlBefore.revision,reason:'Fixture control audit update',admissionsEnabled:true,applicationEnabled:true,grantsEnabled:true,deliveryEnabled:false,uiEnabled:true,publicationEnabled:false};
  const control=call('admin_update_season_control_v2',admin.rpcAdminUpdateSeasonControlV2,controlRequest);assert.deepEqual(call('admin_update_season_control_v2',admin.rpcAdminUpdateSeasonControlV2,controlRequest,'control exact retry'),control);
  const controlAudit=call('admin_list_season_control_audit_v2',admin.rpcAdminListSeasonControlAuditV2,{});assert.equal(controlAudit.audit.length,1);
  const target=path.resolve(__dirname,'../../../logs/season-implementation-20261007/admin/contract-fixtures.json');fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,JSON.stringify(fixtures,null,2)+'\n');
 }finally{await fx.close();}
});

test('real season identities and admission availability remain correct across timezones and global switches',{skip:!process.env.SEASON_TEST_DATABASE_URL},async()=>{
 const fx=await createSeasonFixture(),p=fx.pool;
 try{
  const f=await setup(p);
  await p.query('INSERT INTO blocked_users(user_id,blocked_user_id) VALUES($1,$2)',[f.users[0],f.users[1]]);
  await p.query('INSERT INTO user_bans(user_id,is_active,is_permanent) VALUES($1,true,true)',[f.users[2]]);
  await p.query('UPDATE users SET disable_time=now() WHERE id=$1',[f.users[3]]);
  for(const timezone of ['UTC','Asia/Tashkent','America/New_York']){
   const rows=queries.enrichSeasonRows(bridge(fx,timezone),f.users[0],f.users.map(userId=>({userId})));
   assert.deepEqual(rows.map(r=>r.displayName),['Fixture player','Player','Player','Player','Fixture player'],timezone);
  }
  const nk=bridge(fx,'Asia/Tashkent'),ctx={userId:f.users[0]};
  const overview=()=>JSON.parse(queries.rpcGetSeasonOverviewV2(ctx,logger,nk,JSON.stringify({seasonId:f.sid})));
  assert.equal(overview().capabilities.play,true);
  await p.query('UPDATE season_control SET admissions_enabled=false,publication_enabled=false');
  let paused=overview();assert.equal(paused.state,'active');assert.equal(paused.admissionsPaused,true);assert.equal(paused.season.admissionsPaused,true);assert.equal(paused.capabilities.play,false);assert.ok(paused.notices.some(n=>n.code==='admissions_paused'));
  assert.equal((await admit(p,f,0,4)).exclusionReason,'admissions_disabled');
  await p.query('UPDATE season_control SET admissions_enabled=true');
  assert.equal(overview().admissionsPaused,false);assert.equal(overview().capabilities.play,true);
  await p.query("UPDATE seasons SET admissions_paused=true,pause_reason='Fixture emergency pause' WHERE id=$1",[f.sid]);
  paused=overview();assert.equal(paused.admissionsPaused,true);assert.equal(paused.capabilities.play,false);
  assert.equal((await admit(p,f,0,4)).exclusionReason,'admissions_paused');
 }finally{await fx.close();}
});

test('unseen reward RPC recovers only owner grants across seasons, paginates and acknowledges durably',{skip:!process.env.SEASON_TEST_DATABASE_URL},async()=>{
 const fx=await createSeasonFixture(),p=fx.pool;
 try {
  const {SEASON_COSMETICS,seasonCosmeticDefinition}=require('../../build/shared/season-cosmetics.js');
  const {createDefaultSeasonRules}=require('../../build/shared/seasons.js');
  const owner=randomUUID(),stranger=randomUUID(),seasons=[randomUUID(),randomUUID()];
  await p.query("INSERT INTO users(id,username) VALUES($1,'reveal-owner'),($2,'reveal-stranger')",[owner,stranger]);
  await p.query('UPDATE season_control SET grants_enabled=true');
  const rules=createDefaultSeasonRules(); rules.rewards=SEASON_COSMETICS.slice(0,18).map(seasonCosmeticDefinition);
  for(let i=0;i<2;i++){
   await p.query("INSERT INTO seasons(id,season_number,name,start_date,end_date,schema_version,lifecycle,rules_revision) VALUES($1,$2,'Reveal fixture',now()-interval '8 days',now()-interval '1 day',1,$3,1)",[seasons[i],i+1,i?'archived':'finalized']);
   await p.query("INSERT INTO season_rule_revisions(season_id,revision,rules,rules_hash,published_at) VALUES($1,1,$2,'reveal_fixture',now())",[seasons[i],rules]);
  }
  const entitlements=[];
  for(let i=0;i<18;i++){
   const sid=seasons[i%2],definition=rules.rewards[i];
   const e=(await p.query("INSERT INTO season_reward_entitlements(season_id,user_id,instance_id,definition,reward_rule,outcome_revision) VALUES($1,$2,$3,$4,'{}',1) RETURNING id,receipt_id",[sid,owner,'season:'+sid+':'+definition.id+':v1',definition])).rows[0];
   entitlements.push(e); await p.query('SELECT season_grant_entitlement($1)',[e.id]);
  }
  await p.query('UPDATE season_cosmetic_grants SET valid=false WHERE entitlement_id=$1',[entitlements[15].id]);
  await p.query("UPDATE season_reward_entitlements SET state='review' WHERE id=$1",[entitlements[16].id]);
  await p.query("UPDATE season_reward_entitlements SET state='pending' WHERE id=$1",[entitlements[17].id]);
  const nk=bridge(fx),ctx={userId:owner},read=(payload={})=>JSON.parse(queries.rpcListUnseenSeasonRewardsV1(ctx,logger,nk,JSON.stringify(payload)));
  const first=read(); assert.equal(first.items.length,12); assert.equal(first.hasMore,true);
  assert.equal(new Set(first.items.map(i=>i.seasonId)).size,2); assert.ok(first.items.every(i=>i.state==='granted'&&i.grantedAtMs>0));
  assert.equal(read({limit:1}).items.length,1); assert.equal(read({limit:100}).items.length,12);
  assert.deepEqual(read().items,first.items,'reading does not acknowledge');
  assert.equal(JSON.parse(queries.rpcListUnseenSeasonRewardsV1({userId:stranger},logger,nk,'{}')).items.length,0);
  assert.throws(()=>queries.rpcListUnseenSeasonRewardsV1({},logger,nk,'{}'));
  assert.throws(()=>read({userId:stranger}));
  const receiptId=first.items[0].receiptId;
  assert.throws(()=>queries.rpcAckSeasonReceiptV2({userId:stranger},logger,nk,JSON.stringify({receiptId})),/not found/);
  const acknowledged=new Set();
  for(const item of first.items){ const payload=JSON.stringify({receiptId:item.receiptId}); queries.rpcAckSeasonReceiptV2(ctx,logger,nk,payload); queries.rpcAckSeasonReceiptV2(ctx,logger,nk,payload); acknowledged.add(item.receiptId); }
  const next=read(); assert.equal(next.items.length,3); assert.equal(next.hasMore,false); assert.ok(next.items.every(item=>!acknowledged.has(item.receiptId)));
  assert.equal((await p.query('SELECT count(*) FROM season_reward_entitlements WHERE acknowledged_at IS NOT NULL')).rows[0].count,'12');
 }finally{await fx.close();}
});
