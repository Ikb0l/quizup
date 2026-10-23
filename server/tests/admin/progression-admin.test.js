const { withVerifiedAdmin } = require('../helpers/verified-admin');
const test = require('node:test');
const assert = require('node:assert/strict');
const admin = require('../../build/main/progression/admin.js');
const { INITIAL_PROGRESSION_CATALOGUE: initial } = require('../../build/main/progression/catalogue.js');
const clone = value => JSON.parse(JSON.stringify(value));
const logger = { info() {}, warn() {}, error() {}, debug() {} };
const userId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ctx = { userId, env: {} };
function fixture(level = 'admin', failedBanLookup = false) {
  const sql = [];
  return { sql, nk: withVerifiedAdmin({
    storageRead: () => [{ value: { telegramId: 42 } }],
    sqlQuery(query, params) {
      sql.push({ query, params });
      if (query.includes('FROM admin_users')) return [{ admin_level: level }];
      if (query.includes('FROM user_bans')) { if (failedBanLookup) throw new Error('Database unavailable'); return []; }
      throw new Error('Unexpected application query');
    },
  }, userId, 42) };
}

test('progression writes enforce their server capabilities for a normal admin', () => {
  for (const name of ['rpcAdminProgressionDraftSave','rpcAdminProgressionPublish','rpcAdminProgressionRetry','rpcAdminProgressionCorrect','rpcAdminProgressionReconcile']) {
    const f = fixture(); assert.throws(() => admin[name](ctx,logger,f.nk,'{}'), /Missing required admin capability/);
    assert.equal(f.sql.some(s => s.query.includes('progression_')), false);
  }
  const f = fixture(); assert.throws(() => admin.rpcAdminProgressionPreview(ctx,logger,f.nk,JSON.stringify({kind:'correction'})), /progression.correct/);
});
test('progression inspection fails closed when the live ban check cannot run', () => {
  const f = fixture('admin', true);
  assert.throws(() => admin.rpcAdminProgressionPlayer(ctx,logger,f.nk,JSON.stringify({userId})), /Admin access could not be verified/);
  assert.equal(f.sql.some(s => s.query.includes('FROM users')),false);
});
test('unknown caller and malformed correction requests never reach accounting SQL', () => {
  const f = fixture('super_admin');
  assert.throws(() => admin.rpcAdminProgressionCorrect({...ctx,userId:undefined},logger,f.nk,'{}'), /Authentication required/);
  for (const payload of [
    {requestId:'request-valid',operation:'grant',userId,reason:'Support',expectedRevision:0,overallDelta:1.5,previewHash:'x'},
    {requestId:'request-valid',operation:'grant',userId,reason:'Support',expectedRevision:0,overallDelta:10,topics:[{topicId:userId,delta:11}],previewHash:'x'},
    {requestId:'request-valid',operation:'invalidate',sourceId:"';select",reason:'Support',expectedRevision:0,previewHash:'x'},
  ]) assert.throws(() => admin.rpcAdminProgressionCorrect(ctx,logger,f.nk,JSON.stringify(payload)), /Invalid|exceeds/);
  assert.equal(f.sql.some(s => s.query.includes('progression_correct_source')),false);
});
test('publication validator preserves epoch thresholds, stable requirements and curated assets', () => {
  const valid=clone(initial); valid.version='identity-v2'; valid.rewards[0].name.uz='Sinov nomi'; valid.rewards[0].retired=true;
  assert.equal(admin.validateAdminProgressionCatalogue(valid,initial),valid);
  const broken=[];
  let c=clone(initial);c.overallThresholds[1]+=1;broken.push(c);
  c=clone(initial);c.achievements[0].threshold=999;broken.push(c);
  c=clone(initial);c.rewards[0].asset='https://external.test/image';broken.push(c);
  c=clone(initial);c.rules.secondaryMultiplier=0.77;broken.push(c);
  c=clone(initial);c.rewards[0].name.uz=' ';broken.push(c);
  for (const value of broken) assert.throws(() => admin.validateAdminProgressionCatalogue(value,initial), /INVALID|UNSUPPORTED/);
});
test('admin JSON scalar requests use SQL text and preserve Uzbek UTF-8 on byte fallback', () => {
  const f=fixture('super_admin');
  const base=f.nk.sqlQuery;
  f.nk.sqlQuery=(query,params)=>{
    if(query.includes('progression_retry_source')) {
      assert.match(query,/result::text/);
      return [{result:Array.from(Buffer.from(JSON.stringify({success:true,message:'Oʻzbekcha: oʻsish va yutuqlar — ғолиб'}),'utf8'))}];
    }
    return base(query,params);
  };
  const result=JSON.parse(admin.rpcAdminProgressionRetry(ctx,logger,f.nk,JSON.stringify({sourceId:userId,requestId:'retry-utf8-example',reason:'Verified retry'})));
  assert.equal(result.message,'Oʻzbekcha: oʻsish va yutuqlar — ғолиб');
});
