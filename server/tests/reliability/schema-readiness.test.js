const test=require('node:test');
const assert=require('node:assert/strict');
const {assertApplicationSchema}=require('../../build/main/schema-readiness');
const {REQUIRED_MIGRATIONS}=require('../../build/main/schema-manifest.generated');
const {rpcHealthCheck,rpcGetOnlineStats}=require('../../build/main/rpc-core');
const logger={warn(){},error(){}};
const receipts=()=>REQUIRED_MIGRATIONS.map(row=>({...row,status:'applied'}));

test('startup accepts exact applied or reviewed baseline receipts and refuses missing, drifted or unfinished schema',()=>{
  const complete=receipts();complete[0].status='baselined';
  assert.doesNotThrow(()=>assertApplicationSchema({sqlQuery:()=>complete}));
  for(const rows of [complete.slice(1),complete.map((row,i)=>i?row:{...row,checksum:'changed'}),[...complete,{name:'future.sql',status:'applying'}]]) {
    assert.throws(()=>assertApplicationSchema({sqlQuery:()=>rows}),/schema|unfinished/i);
  }
  const unavailable={sqlQuery(){throw Error('database down');}};
  assert.equal(JSON.parse(rpcHealthCheck({},logger,unavailable,'')).status,'degraded');
});

test('online statistics disclose the presence window and capped matches, and never fabricate zero on failure',()=>{
  const result=JSON.parse(rpcGetOnlineStats({},logger,{matchList:()=>Array(1000).fill({}),sqlQuery:()=>[{count:'1234'}]},''));
  assert.equal(result.playersOnline,1234);assert.equal(result.onlineWindowSeconds,120);
  assert.equal(result.activeMatchesIsLowerBound,true);assert.equal(result.activeMatchesSampleLimit,1000);
  assert.throws(()=>rpcGetOnlineStats({},logger,{matchList(){throw Error('unavailable');}},''),/unavailable/);
});
