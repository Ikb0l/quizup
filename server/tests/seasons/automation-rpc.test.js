const {withVerifiedAdmin}=require('../helpers/verified-admin.js');
const test=require('node:test');const assert=require('node:assert/strict');const {randomUUID,createHash}=require('node:crypto');
const rpc=require('../../build/main/seasons/workflow.js');
const {createSeasonSetupRules}=require('../../build/shared/season-automation.js');
const logger={info(){},warn(){},error(){}};
function fixture(role='super_admin') {
  const writes=[];
  const nk={storageRead:()=>[{value:{telegramId:123}}],sha256Hash:s=>createHash('sha256').update(s).digest('hex'),
    sqlQuery(sql,args){
      if(sql.includes('FROM admin_users'))return role?[{admin_level:role}]:[];
      if(sql.includes('FROM user_bans'))return [];
      writes.push({sql,args});return [{result:JSON.stringify({accepted:true})}];
    }};
  const ctx={userId:randomUUID(),env:{}};
  return {nk:withVerifiedAdmin(nk,ctx.userId,123),writes,ctx};
}
function input(){const rules=createSeasonSetupRules();rules.topics=[{id:randomUUID(),key:'english',label:{en:'English',uz:'Ingliz tili'},revision:1}];return {operationId:randomUUID(),expectedRevision:0,expectedFinalRevision:0,rules,finalConfig:null,rewardMode:'automatic',recurring:false};}
test('new season workflow RPCs enforce capabilities before reading competition data or writing',()=>{
  const endpoints=[['rpcAdminSeasonSetupOptionsV1',{}],['rpcAdminGetSeasonWorkflowV1',{seasonId:randomUUID()}],['rpcAdminReviewSeasonSetupV1',input()],
    ['rpcAdminScheduleSeasonSetupV1',{operationId:randomUUID(),seasonId:randomUUID(),expectedRevision:1,reviewId:randomUUID()}],
    ['rpcAdminControlSeasonSeriesV1',{operationId:randomUUID(),seriesId:randomUUID(),expectedRevision:1,paused:true}]];
  for(const [name,body] of endpoints){const f=fixture(null);assert.throws(()=>rpc[name](f.ctx,logger,f.nk,JSON.stringify(body)),/Admin access required/);assert.equal(f.writes.length,0);}
  const regular=fixture('admin');
  assert.equal(JSON.parse(rpc.rpcAdminReviewSeasonSetupV1(regular.ctx,logger,regular.nk,JSON.stringify(input()))).accepted,true);
  for(const [name,body] of endpoints.slice(3)){const f=fixture('admin');assert.throws(()=>rpc[name](f.ctx,logger,f.nk,JSON.stringify(body)),/Missing required admin capability/);assert.equal(f.writes.length,0);}
  const f=fixture('admin');assert.throws(()=>rpc.rpcAdminControlSeasonSeriesV1(f.ctx,logger,f.nk,JSON.stringify({operationId:randomUUID(),seriesId:randomUUID(),expectedRevision:1,paused:false})),/seasons.publish/);
});
test('setup RPC rejects unknown fields, malformed identities, invalid rules and missing final revisions',()=>{
  const f=fixture();
  for(const patch of [{actorId:randomUUID()},{expectedFinalRevision:undefined},{operationId:'bad-id'},{recurring:'yes'},{rewardMode:'random'},{finalConfig:undefined},
    {rules:{...input().rules,qualification:{games:0,opponents:1,minimumQuestions:3,answerCompletionBps:8000}}}]){
    assert.throws(()=>rpc.rpcAdminReviewSeasonSetupV1(f.ctx,logger,f.nk,JSON.stringify({...input(),...patch})));assert.equal(f.writes.length,0);
  }
});
test('schedule and review each use one transactional SQL call and actor-bound request hashes',()=>{
  const f=fixture(),body=input();rpc.rpcAdminReviewSeasonSetupV1(f.ctx,logger,f.nk,JSON.stringify(body));
  assert.equal(f.writes.length,1);assert.match(f.writes[0].sql,/season_workflow_review/);assert.equal(f.writes[0].args[0],f.ctx.userId);assert.equal(f.writes[0].args[1],body.operationId);
  const hash=f.writes[0].args[3];const reversed=Object.fromEntries(Object.entries(body).reverse());rpc.rpcAdminReviewSeasonSetupV1(f.ctx,logger,f.nk,JSON.stringify(reversed));assert.equal(f.writes[1].args[3],hash);
  const g=fixture();rpc.rpcAdminScheduleSeasonSetupV1(g.ctx,logger,g.nk,JSON.stringify({operationId:randomUUID(),seasonId:randomUUID(),expectedRevision:2,reviewId:randomUUID()}));
  assert.equal(g.writes.length,1);assert.match(g.writes[0].sql,/season_workflow_publish/);
});
