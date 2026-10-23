const {withVerifiedAdmin}=require('../helpers/verified-admin.js');
const test=require('node:test');const assert=require('node:assert/strict');const {randomUUID,createHash}=require('node:crypto');const {execFileSync}=require('node:child_process');const fs=require('node:fs');const path=require('node:path');
const {createChampionshipFixture,advanceChampionshipRsvpDeadline}=require('./championship-fixture.cjs');const {setup,end}=require('./scenario.cjs');const {createDefaultChampionshipConfig}=require('../../build/shared/championship.js');
const rpc=require('../../build/main/seasons/championship.js');
const logger={info(){},warn(){},error(){}};
function literal(v){if(v===null||v===undefined)return 'NULL';if(typeof v==='boolean')return v?'true':'false';if(typeof v==='number'){assert.ok(Number.isFinite(v));return String(v);}if(Array.isArray(v))return 'ARRAY['+v.map(literal).join(',')+']';return "'"+(typeof v==='object'?JSON.stringify(v):String(v)).replaceAll("'","''")+"'";}
function bridge(fx){const url=process.env.SEASON_TEST_DATABASE_URL;
 const nk={uuidv4:randomUUID,sha256Hash:s=>createHash('sha256').update(s).digest('hex'),
  storageRead:requests=>requests.filter(r=>r.key==='global_mmr').map(r=>({...r,value:{telegramId:1}})),
  usersGetId:ids=>ids.map(id=>({userId:id,displayName:'Championship fixture player'})),
  sqlQuery(sql,params=[]){const replaced=sql.replace(/\$(\d+)/g,(_,n)=>literal(params[Number(n)-1]));const output=execFileSync('psql',['-X','-q','-t','-A','-v','ON_ERROR_STOP=1',url,'-c','SET search_path='+fx.schema+',public; WITH result_rows AS ('+replaced+") SELECT coalesce(json_agg(result_rows),'[]')::text FROM result_rows"],{encoding:'utf8',stdio:['ignore','pipe','pipe']});return JSON.parse(output.trim()).map(row=>{for(const k of ['result','document'])if(typeof row[k]==='string')row[k]={data:Array.from(Buffer.from(row[k]))};return row;});},
  sqlExec(sql,params){nk.sqlQuery(sql,params);return {rowsAffected:1};}};return nk;
}
test('championship RPC authorization, revisions, owner privacy, stable result cursors and actual response contracts',{skip:!process.env.SEASON_TEST_DATABASE_URL},async()=>{
 const fx=await createChampionshipFixture(),p=fx.pool,fixtures=[];
 try{
  await p.query('ALTER TABLE user_bans ADD COLUMN id uuid DEFAULT gen_random_uuid(), ADD COLUMN telegram_id bigint');await p.query('CREATE TABLE admin_users(telegram_id bigint,admin_level text,is_active boolean)');
  const f=await setup(p);const nk=withVerifiedAdmin(bridge(fx),f.users[0],1),ctx={userId:f.users[0],env:{ADMIN_TELEGRAM_IDS:'1'}},sid={seasonId:f.sid};
  const call=(endpoint,fn,body={},label=endpoint,context=ctx)=>{const response=JSON.parse(fn(context,logger,nk,JSON.stringify(body)));fixtures.push({endpoint,label,response});return response;};
  const operation=(operation,extra={})=>{const event=JSON.parse(rpc.rpcAdminGetSeasonChampionshipV1(ctx,logger,nk,JSON.stringify(sid)));return call('admin_operate_season_championship_v1',rpc.rpcAdminOperateSeasonChampionshipV1,{...sid,operationId:randomUUID(),expectedRevision:event.revision,operation,reason:'Isolated RPC fixture administrative operation',...extra},operation);};
  const candidate=userId=>(p.query('SELECT revision FROM season_championship_candidates WHERE championship_id=(SELECT id FROM season_championships WHERE season_id=$1) AND user_id=$2',[f.sid,userId])).then(r=>Number(r.rows[0].revision));
  assert.throws(()=>rpc.rpcGetSeasonChampionshipV1({},logger,nk,JSON.stringify(sid)),/Authentication required/);
  assert.throws(()=>rpc.rpcAdminGetSeasonChampionshipV1({userId:f.users[0],env:{}},logger,nk,JSON.stringify(sid)),/Admin access required|Access denied|not authorized/);
  call('get_season_championship_v1',rpc.rpcGetSeasonChampionshipV1,sid,'optional unconfigured season');
  const config=createDefaultChampionshipConfig();config.capacity=2;config.venue={en:'Fixture finals hall',uz:'Sinov final zali'};config.rules={en:'Official verified offline final rules.',uz:'Tasdiqlangan oflayn final qoidalari.'};config.prizes=[{id:'trophy',name:{en:'Trophy',uz:'Kubok'},description:{en:'Winner trophy',uz:'G‘olib kubogi'},maximumPlace:1}];
  const save={...sid,expectedRevision:0,operationId:randomUUID(),config,reason:'Create isolated RPC contract configuration'};
  const saved=call('admin_save_season_championship_v1',rpc.rpcAdminSaveSeasonChampionshipV1,save,'save draft');assert.equal(saved.state,'draft');
  call('admin_get_season_championship_v1',rpc.rpcAdminGetSeasonChampionshipV1,sid,'saved draft detail');
  assert.equal(call('get_season_championship_v1',rpc.rpcGetSeasonChampionshipV1,sid,'draft configuration private').available,false);
  assert.throws(()=>rpc.rpcAdminSaveSeasonChampionshipV1(ctx,logger,nk,JSON.stringify({...save,operationId:randomUUID()})),/CHAMPIONSHIP_REVISION_CONFLICT/);
  operation('publish');assert.deepEqual(call('admin_save_season_championship_v1',rpc.rpcAdminSaveSeasonChampionshipV1,save,'exact save retry after publish'),saved);
  await p.query(`INSERT INTO season_entries(season_id,user_id,seed_rating,rating,games_played,rated_games,qualifying_games,distinct_opponents,qualified_at)
    SELECT $1,id::uuid,1000,1500,30,30,20,10,now() FROM unnest($2::text[]) id`,[f.sid,f.users.slice(0,3)]);
  call('get_season_championship_v1',rpc.rpcGetSeasonChampionshipV1,sid,'provisional cutoff');await end(p,f.sid);
  const accounting=async()=> (await p.query(`SELECT jsonb_build_object('storage',(SELECT jsonb_agg(to_jsonb(x) ORDER BY user_id,collection,key) FROM storage x),
   'entries',(SELECT jsonb_agg(to_jsonb(x) ORDER BY user_id) FROM season_entries x WHERE season_id=$1),
   'outcomes',(SELECT jsonb_agg(to_jsonb(x) ORDER BY user_id,revision) FROM season_outcomes x WHERE season_id=$1),
   'grants',(SELECT jsonb_agg(to_jsonb(x) ORDER BY instance_id) FROM season_cosmetic_grants x WHERE season_id=$1)) value`,[f.sid])).rows[0].value;
  const beforeAccounting=await accounting();operation('qualify');
  const candidates=call('admin_list_season_championship_candidates_v1',rpc.rpcAdminListSeasonChampionshipCandidatesV1,{...sid,limit:2});assert.equal(candidates.candidates.length,2);assert.ok(candidates.nextCursor);
  call('admin_list_season_championship_candidates_v1',rpc.rpcAdminListSeasonChampionshipCandidatesV1,{...sid,limit:2,cursor:candidates.nextCursor},'second candidate page');
  const selected=candidates.candidates.map(c=>c.userId);
  await p.query("INSERT INTO admin_users VALUES(1,'admin',true)");
  assert.throws(()=>rpc.rpcAdminReviewSeasonChampionshipCandidateV1({userId:f.users[0],env:{}},logger,nk,JSON.stringify({...sid,userId:selected[0],expectedRevision:2,operationId:randomUUID(),decision:'verified',reason:'Regular admin must not review'})),/capability|permission|Access denied/i);
  for(const userId of selected){call('admin_review_season_championship_candidate_v1',rpc.rpcAdminReviewSeasonChampionshipCandidateV1,{...sid,userId,expectedRevision:await candidate(userId),operationId:randomUUID(),decision:'verified',reason:'Private review evidence and verified identity'},'verified candidate');
   const owner={userId,env:{}};const view=call('get_season_championship_v1',rpc.rpcGetSeasonChampionshipV1,sid,'own verified invitation',owner);assert.equal(view.own.reviewReason,null);assert.equal(view.capabilities.accept,true);
   assert.throws(()=>rpc.rpcRespondSeasonChampionshipV1(owner,logger,nk,JSON.stringify({...sid,userId:selected[1],expectedRevision:view.own.revision,operationId:randomUUID(),response:'accept'})),/Unsupported season request field/);
   const request={...sid,expectedRevision:view.own.revision,operationId:randomUUID(),response:'accept'};
   const accepted=call('respond_season_championship_v1',rpc.rpcRespondSeasonChampionshipV1,request,'accept own invitation',owner);assert.equal(accepted.own.invitation,'accepted');assert.equal(accepted.own.reviewReason,null);
   assert.deepEqual(call('respond_season_championship_v1',rpc.rpcRespondSeasonChampionshipV1,request,'exact response retry',owner),accepted);
  }
  await advanceChampionshipRsvpDeadline(p,f.sid);operation('open_check_in');for(const userId of selected)call('admin_check_in_season_championship_v1',rpc.rpcAdminCheckInSeasonChampionshipV1,{...sid,userId,expectedRevision:await candidate(userId),operationId:randomUUID(),reason:'Identity and accepted invitation checked at venue'});
  operation('publish_results',{results:selected.map((userId,i)=>({userId,place:i+1,note:'Verified physical final finish'}))});
  const results=call('list_season_championship_results_v1',rpc.rpcListSeasonChampionshipResultsV1,{...sid,limit:1},'published first result page');assert.ok(results.nextCursor);
  const prizes=call('admin_list_season_championship_fulfillments_v1',rpc.rpcAdminListSeasonChampionshipFulfillmentsV1,sid);assert.equal(prizes.fulfillments.length,1);
  const prize=prizes.fulfillments[0];call('admin_record_season_championship_fulfillment_v1',rpc.rpcAdminRecordSeasonChampionshipFulfillmentV1,{...sid,fulfillmentId:prize.id,expectedRevision:prize.revision,operationId:randomUUID(),state:'fulfilled',reason:'Physical trophy handed to verified winner'});
  call('list_season_championship_results_v1',rpc.rpcListSeasonChampionshipResultsV1,{...sid,limit:1,cursor:results.nextCursor},'result cursor survives prize fulfillment');
  assert.throws(()=>rpc.rpcListSeasonChampionshipResultsV1(ctx,logger,nk,JSON.stringify({...sid,cursor:'999:1'})),/CHAMPIONSHIP_CURSOR_STALE/);
  const honors=call('list_own_championship_honors_v1',rpc.rpcListOwnChampionshipHonorsV1,{limit:2},'own permanent earned medals',{userId:selected[0]});assert.equal(honors.honors.length,2);assert.ok(honors.nextCursor);
  const remainder=call('list_own_championship_honors_v1',rpc.rpcListOwnChampionshipHonorsV1,{limit:2,cursor:honors.nextCursor},'own medal next page',{userId:selected[0]});assert.equal(remainder.honors.length,1);
  call('admin_list_season_championship_audit_v1',rpc.rpcAdminListSeasonChampionshipAuditV1,{...sid,limit:3},'bounded nonempty audit');
  assert.deepEqual(await accounting(),beforeAccounting,'Offline review, invitation, check-in, final publication and prize fulfillment preserve existing rating/XP storage, season accounting and cosmetic grants byte for byte');
  const target=path.resolve(__dirname,'../../../logs/championship-implementation-20261008/rpc-contract-fixtures.json');fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,JSON.stringify(fixtures,null,2)+'\n');
 }finally{await fx.close();}
});
