const test = require('node:test');
const { withVerifiedAdmin } = require('../helpers/verified-admin');
const assert = require('node:assert/strict');
const admin = require('../../build/main/admin.js');
const home = require('../../build/main/home-page.js');
const ai = require('../../build/main/ai-questions.js');
const { RateLimiter } = require('../../build/rate-limiter.js');
const logger = { debug(){}, info(){}, warn(){}, error(){} };
const actor = '11111111-1111-4111-8111-111111111111';
const player = '22222222-2222-4222-8222-222222222222';
const ctx = { userId: actor, env:{ ADMIN_TELEGRAM_IDS:'1' } };

function storageFixture(rating=1700) {
  const records = new Map();
  const key = r => [r.collection,r.userId,r.key].join(':');
  const put = r => records.set(key(r),JSON.parse(JSON.stringify(r)));
  put({collection:'player_data',userId:player,key:'global_mmr',value:{mmr:rating,peakMmr:rating},version:'1'});
  put({collection:'player_data',userId:player,key:'category_mmr',value:{math:{mmr:0}},version:'1'});
  let ratingWrites=0;
  const nk = {
    storageRead: reads => reads.flatMap(r => records.has(key(r)) ? [JSON.parse(JSON.stringify(records.get(key(r))))] : []),
    storageWrite(writes) {
      for (const row of writes) {
        const current=records.get(key(row));
        if (row.version==='*' ? Boolean(current) : current && row.version!==current.version) throw new Error('CAS conflict');
      }
      for(const row of writes) { if(row.key==='global_mmr') ratingWrites++; put({...row,version:String(Number(records.get(key(row))?.version || 0)+1)}); }
    },
    sqlQuery: () => [], leaderboardRecordWrite(){}, uuidv4: () => 'generated-operation',
  };
  withVerifiedAdmin(nk,actor,1);
  return { nk, records, ratingWrites: () => ratingWrites, rating: () => records.get('player_data:'+player+':global_mmr').value };
}

test('zero global, peak and category MMR remain visible in the Admin user response', () => {
  const {nk}=storageFixture(0);
  const result=JSON.parse(admin.rpcAdminGetUser(ctx,logger,nk,JSON.stringify({userId:player}))).user;
  assert.equal(result.mmr,0); assert.equal(result.peakMmr,0); assert.equal(result.categoryStats.math.mmr,0);
});

test('Admin user lists preserve zero MMR and default only absent ratings', () => {
  const nk=withVerifiedAdmin({ sqlQuery(sql) {
    if (sql.includes('SELECT s.user_id, s.value')) return [
      { user_id:player, value:{mmr:0} },
      { user_id:'missing-rating', value:JSON.stringify({}) },
    ];
    if (sql.includes('COUNT(*)')) return [{count:'2'}];
    return [];
  } },actor,1);
  const result=JSON.parse(admin.rpcAdminListUsers(ctx,logger,nk,'{}'));
  assert.deepEqual(result.items.map(user=>user.mmr),[0,1000]);
});

test('MMR rejection writes an immutable receipt without changing rating, then permits a corrected operation', () => {
  const state=storageFixture();
  const request={userId:player,newMmr:4000,reason:'Correction',operationId:'rejected'};
  const submit = input => admin.rpcAdminUpdateUserMmr(ctx,logger,state.nk,JSON.stringify(input));
  assert.throws(()=>submit(request),/ADMIN_MMR_REJECTED/);
  assert.equal(state.rating().mmr,1700); assert.equal(state.ratingWrites(),0);
  const rejected=state.records.get('effect_receipts:'+player+':mmr_adjust:rejected');
  assert.equal(rejected.value.rejected,true);
  assert.equal(rejected.permissionRead,0);
  // A later rating change must not make an old rejected request applicable.
  state.rating().mmr=3500;
  assert.throws(()=>submit(request),/ADMIN_MMR_REJECTED/);
  assert.equal(state.ratingWrites(),0);
  const corrected={...request,newMmr:3600,operationId:'corrected'};
  submit(corrected);
  assert.equal(state.rating().mmr,3600); assert.equal(state.ratingWrites(),1);
  state.rating().mmr=5000;
  submit(corrected); // replay the receipt before reevaluating the mutable +/-1000 limit
  assert.equal(state.rating().mmr,5000); assert.equal(state.ratingWrites(),1);
});

test('Home snapshot retries when a concurrent writer changes its revision between reads', t => {
  t.mock.method(admin,'requireAdminCapability',()=>({telegramId:1}));
  t.mock.method(admin,'rpcAdminListCategories',()=>JSON.stringify({categories:[]}));
  let reads=0;
  const revisions=[1,2,2,2];
  const nk={sqlQuery(sql){
    if(sql.includes('FROM home_control_revision')) return [{revision:revisions[reads++]}];
    if(sql.includes('FROM home_banners')) return [{id:'banner',title:reads===1?'Old':'New',action_type:'url',is_active:true}];
    return [];
  }};
  const result=JSON.parse(home.rpcAdminGetHomeControlSnapshot(ctx,logger,nk,'{}'));
  assert.equal(reads,4); assert.equal(result.revision,2); assert.equal(result.banners[0].title,'New');
});

test('AI definitive rejection requires its durable receipt; committed retries bypass mutable validation', t => {
  t.mock.method(admin,'requireAdminCapability',()=>({telegramId:1}));
  t.mock.method(RateLimiter,'isRateLimited',()=>({limited:false}));
  let saved=null, writes=0;
  const request={operationId:'attempt',categoryKey:''};
  const nk={sqlQuery(sql,params){
    if(sql.includes('FROM ai_generation_requests')) return saved ? [saved] : [];
    if(sql.includes('reject_ai_generation_request')) { writes++; saved={same_intent:true,rejection_reason:params[3]}; return [{result:{rejected:true,reason:params[3]}}]; }
    throw new Error('Unexpected SQL '+sql);
  }};
  const submit=()=>ai.rpcAdminGenerateAiQuestions(ctx,logger,nk,JSON.stringify(request));
  assert.throws(submit,/AI_GENERATION_REJECTED: Valid categoryKey/);
  assert.throws(submit,/AI_GENERATION_REJECTED: Valid categoryKey/);
  assert.equal(writes,1);
  saved={same_intent:true,payload:{intent:request},job_ids:'["job-one"]',rejection_reason:null};
  nk.sqlQuery=(sql)=>sql.includes('FROM ai_generation_requests')?[saved]:[{status:'pending',stats:{}}];
  const replay=JSON.parse(submit());
  assert.equal(replay.replayed,true); assert.equal(replay.jobId,'job-one');
});
