const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID,createHash}=require('node:crypto');
const {withVerifiedAdmin}=require('../helpers/verified-admin.js');
const {rpcAdminOperateSeasonChampionshipV1:operate}=require('../../build/main/seasons/championship.js');
const logger={info(){},warn(){},error(){}};
function fixture(role='super_admin') {
  const actor=randomUUID(),writes=[];
  const nk=withVerifiedAdmin({sha256Hash:s=>createHash('sha256').update(s).digest('hex'),sqlQuery(sql,params){
    if(sql.includes('FROM admin_users'))return [{admin_level:role}];
    if(sql.includes('FROM user_bans'))return [];
    if(sql.includes('season_championship_mutate')){writes.push(params);return [{result:JSON.stringify({state:'completed'})}];}
    throw Error('Unexpected SQL: '+sql);
  }},actor,42);
  const request={seasonId:randomUUID(),operationId:randomUUID(),expectedRevision:6,operation:'publish_frozen_results',expectedSourceRevision:3,reason:'Reviewed corrected standings and original qualification'};
  const call=body=>operate({userId:actor,env:{}},logger,nk,JSON.stringify(body));
  return {writes,request,call};
}
test('source review publication checks administrator permission before reaching the database',()=>{
  const f=fixture('admin');assert.throws(()=>f.call(f.request),/seasons.review/);assert.equal(f.writes.length,0);
});
test('source review requires an exact positive revision and rejects manually supplied online finishes',()=>{
  const f=fixture();
  for(const revision of [undefined,null,0,-1,1.5,'3',Number.MAX_SAFE_INTEGER+1])assert.throws(()=>f.call({...f.request,expectedSourceRevision:revision}),/revision/i);
  assert.throws(()=>f.call({...f.request,results:[{userId:randomUUID(),place:1}]}),/Results are only accepted/);
  assert.throws(()=>f.call({...f.request,operation:'sync_online_results'}),/Source revision is only accepted/);
  assert.equal(f.writes.length,0);
  assert.equal(JSON.parse(f.call(f.request)).state,'completed');assert.equal(f.writes.length,1);
  assert.equal(f.writes[0][4],'publish_frozen_results');assert.equal(JSON.parse(f.writes[0][5]).expectedSourceRevision,3);
});
