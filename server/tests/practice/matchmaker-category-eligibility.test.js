const test=require('node:test');
const assert=require('node:assert/strict');
const {fixture,logger}=require('./matchmaking-fixture.cjs');
const {onMatchmakerMatched}=require('../../build/main/matchmaker.js');
const {rpcCancelMatchmaking,readMatchmakingRatings,compatibleSearchTopics}=require('../../build/main/matchmaking-search.js');
function pair(f,a=['physics'],b=['physics']){f.start(0,a);f.start(1,b);return [f.entry(0,f.ticket(0)),f.entry(1,f.ticket(1))];}
test('a ranked ticket rechecks changed question caps after the search starts', () => {
  const f = fixture({ counts: { physics: 5 } });
  let max_normal = 5;
  const query = f.nk.sqlQuery;
  f.nk.sqlQuery = (sql, params = []) => params[0] === 'question_counts'
    ? [{ config_value: { default_normal: 5, max_normal } }] : query(sql, params);
  f.start(0);
  max_normal = 7; // This topic overrides the default with seven questions.
  assert.throws(() => f.ticket(0), /no longer playable/);
  assert.equal(f.owner(0).value.search.ticketGeneration, 0);
  max_normal = 5;
  assert.ok(f.ticket(0));
});
test('all-topics filters insufficient content and creates one mutually owned match',()=>{
 const f=fixture({counts:{physics:40,biology:0}}),entries=pair(f,[],[]);
 const id=onMatchmakerMatched({},logger,f.nk,[{users:entries}]);
 assert.equal(f.nk.creates.length,1);assert.equal(f.nk.creates[0].category,'physics');
 assert.equal(f.nk.creates[0].overtimeEnabled,'true');
 assert.equal(f.owner(0).value.matchId,id);assert.equal(f.owner(1).value.matchId,id);
 assert.throws(()=>onMatchmakerMatched({},logger,f.nk,entries),/ownership/);assert.equal(f.nk.creates.length,1);
});
test('same global rating cannot hide a huge established topic mismatch',()=>{
 const f=fixture({topics:[1800,200]});const entries=pair(f);
 assert.throws(()=>onMatchmakerMatched({},logger,f.nk,entries),/compatible/);assert.equal(f.nk.creates.length,0);
});
test('topic-only queue ignores global rating while learning ignores all rating',()=>{
 for(const mode of ['topic','learning']){
  const f=fixture({mode,ratings:[200,1800],topics:mode==='learning'?[200,1800]:[1000,1000]});
  assert.ok(onMatchmakerMatched({},logger,f.nk,pair(f))); }
});
test('both waiting windows are enforced with fresh ratings at allocation',()=>{
 const f=fixture({ratings:[1000,1150]});const entries=pair(f);
 f.editOwner(0,v=>v.search.startedAt-=31000);
 assert.throws(()=>onMatchmakerMatched({},logger,f.nk,entries),/compatible/);
 f.editOwner(1,v=>v.search.startedAt-=31000);
 assert.ok(onMatchmakerMatched({},logger,f.nk,entries));
});
test('provisional global topics do not use an invented established topic skill',()=>{
 const f=fixture({topics:[1800,200],games:0});assert.ok(onMatchmakerMatched({},logger,f.nk,pair(f)));
});
test('nonoverlapping selections, duplicate accounts and changed policy never allocate',()=>{
 let f=fixture();assert.throws(()=>onMatchmakerMatched({},logger,f.nk,pair(f,['physics'],['biology'])),/compatible/);
 f=fixture();const e=pair(f);assert.throws(()=>onMatchmakerMatched({},logger,f.nk,[e[0],e[0]]),/itself/);
 f.nk.categories[1].rating_policy='topic';const {CATEGORIES_CACHE_STORE}=require('../../build/main/config.js');CATEGORIES_CACHE_STORE.cache.value=null;
 assert.throws(()=>onMatchmakerMatched({},logger,f.nk,e),/rules changed/);
});
test('cancellation before pair claim prevents allocation; allocation before cancellation returns the match',()=>{
 let f=fixture(),e=pair(f),id=f.owner(0).value.search.id;
 rpcCancelMatchmaking(f.ctx(0),logger,f.nk,JSON.stringify({searchId:id}));
 assert.throws(()=>onMatchmakerMatched({},logger,f.nk,e),/ownership/);assert.equal(f.nk.creates.length,0);
 f=fixture();e=pair(f);id=f.owner(0).value.search.id;
 let during;const create=f.nk.matchCreate;
 f.nk.matchCreate=(...args)=>{during=JSON.parse(rpcCancelMatchmaking(f.ctx(0),logger,f.nk,JSON.stringify({searchId:id})));return create(...args);};
 const matchId=onMatchmakerMatched({},logger,f.nk,e);assert.equal(during.pending,true);
 const after=JSON.parse(rpcCancelMatchmaking(f.ctx(0),logger,f.nk,JSON.stringify({searchId:id})));assert.equal(after.matchId,matchId);
});
test('failed creation releases only the reservation and preserves the search wait',()=>{
 const f=fixture(),e=pair(f),started=f.owner(0).value.search.startedAt;
 f.nk.matchCreate=()=>{throw Error('creation unavailable');};
 assert.throws(()=>onMatchmakerMatched({},logger,f.nk,e),/unavailable/);
 for(let i=0;i<2;i++)assert.equal(f.owner(i).value.phase,'searching');
 assert.equal(f.owner(0).value.search.startedAt,started);
});
test('single transaction CAS conflict never partially claims the other player',()=>{
 const f=fixture(),e=pair(f),write=f.nk.storageWrite;
 f.nk.storageWrite=rows=>{if(rows.length===2)throw Error('version conflict');return write(rows);};
 assert.throws(()=>onMatchmakerMatched({},logger,f.nk,e),/version conflict/);
 assert.equal(f.owner(0).value.phase,'searching');assert.equal(f.owner(1).value.phase,'searching');assert.equal(f.nk.creates.length,0);
});
test('compatible subset selects the closest mutually eligible topic without silently widening',()=>{
 const f=fixture({topics:[1000,1100]}),e=pair(f,[],[]);onMatchmakerMatched({},logger,f.nk,e);
 assert.equal(f.nk.creates[0].category,'biology');
});
