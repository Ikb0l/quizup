const test=require('node:test');
const assert=require('node:assert/strict');
const {fixture,logger,ids}=require('./matchmaking-fixture.cjs');
const {beforeMatchmakerAdd}=require('../../build/main/matchmaker.js');
const {rpcBeginMatchmaking,rpcCancelMatchmaking,searchRange}=require('../../build/main/matchmaking-search.js');
test('queue uses server rating, authenticated identity and elapsed-time window, ignoring forged hints',()=>{
 const f=fixture({ratings:[1730,1000]});f.start(0);const t=f.ticket(0);
 assert.equal(t.numericProperties.mmr,1730);assert.equal(t.numericProperties.range,100);
 assert.ok(t.query.includes('-properties.account_id:'+ids[0]));assert.ok(t.query.includes('properties.global_band:'));
 const pattern=t.query.match(/global_band:\/(.*?)\//)[1];
 assert.ok(new RegExp('^'+pattern+'$').test('r1630w100'));assert.equal(new RegExp('^'+pattern+'$').test('r1629w100'),false);
 assert.equal(t.stringProperties.region,undefined);assert.equal(t.minCount,2);assert.equal(t.maxCount,2);
});
test('waiting widens symmetrically to100,150,200 and cannot be accelerated by client',()=>{
 const f=fixture();f.start(0);assert.equal(f.ticket(0).numericProperties.range,100);
 f.editOwner(0,v=>v.search.startedAt=Date.now()-16000);assert.equal(f.ticket(0,2).numericProperties.range,150);
 f.editOwner(0,v=>v.search.startedAt=Date.now()-31000);assert.equal(f.ticket(0,3).numericProperties.range,200);
 assert.equal(searchRange(Date.now()-1000000),200);
});
test('ticket generations and session binding reject stale replacements and other tabs',()=>{
 const f=fixture();f.start(0);f.ticket(0);
 assert.throws(()=>f.ticket(0),/Stale/);
 const e={matchmakerAdd:{stringProperties:{search_id:f.owner(0).value.search.id,search_protocol:'2'},numericProperties:{search_generation:2}}};
 assert.throws(()=>beforeMatchmakerAdd({...f.ctx(0),sessionId:'other'},logger,f.nk,e),/another session/);
 f.start(0,['biology'],{suffix:'second'});assert.equal(f.owner(0).value.search.ticketGeneration,0);
});
test('begin is idempotent, preserves wait and rejects mutation under same identity',()=>{
 const f=fixture();const first=f.start(0);f.editOwner(0,v=>v.search.startedAt-=20000);
 const again=f.start(0);assert.equal(again.startedAt,first.startedAt-20000);
 assert.throws(()=>f.start(0,['biology']),/cannot change/);
});
test('a reopened app recovers a disconnected search without its lost browser identity',()=>{
 const f=fixture();f.start(0);const oldTicket=f.ticket(0);
 f.editOwner(0,v=>v.search.startedAt-=31000);const startedAt=f.owner(0).value.search.startedAt;
 f.nk.sessions.delete('session-0');
 const result=f.start(0,['physics'],{suffix:'reopened',replacesSearchId:null});
 assert.equal(result.startedAt,startedAt,'recovery preserves the earned search window');
 assert.equal(f.owner(0).value.search.sessionId,null);
 assert.equal(f.owner(0).value.search.ticketGeneration,0);
 assert.throws(()=>beforeMatchmakerAdd(f.ctx(0),logger,f.nk,{matchmakerAdd:oldTicket}),/no longer active/);
 assert.equal(f.ticket(0).numericProperties.range,200);
});
test('a connected owner including an invisible session cannot be replaced by another app',()=>{
 const f=fixture();f.start(0);f.ticket(0);const before=f.owner(0);
 assert.throws(()=>f.start(0,['physics'],{suffix:'other-device',replacesSearchId:null}),/another session/);
 assert.deepEqual(f.owner(0),before);
 f.nk.streamUserList=()=>{throw Error('Presence unavailable');};
 assert.throws(()=>f.start(0,['physics'],{suffix:'other-device',replacesSearchId:null}),/Presence unavailable/);
 assert.deepEqual(f.owner(0),before);
});
test('an abandoned begin without a native ticket gets a bounded handshake grace period',()=>{
 const f=fixture();f.start(0);
 assert.throws(()=>f.start(0,['physics'],{suffix:'reopened',replacesSearchId:null}),/another session/);
 f.editOwner(0,v=>v.updatedAt-=10001);
 assert.ok(f.start(0,['physics'],{suffix:'reopened',replacesSearchId:null}).searchId.endsWith('reopened'));
});
test('an allocation winning the disconnected recovery CAS returns its match',()=>{
 const f=fixture();f.start(0);f.ticket(0);f.nk.sessions.delete('session-0');
 const write=f.nk.storageWrite;let raced=false;
 f.nk.storageWrite=requests=>{
  if(!raced&&requests.some(r=>r.value.phase==='searching')){
   raced=true;f.nk.matches.set('allocated-match',{matchId:'allocated-match'});
   f.editOwner(0,v=>{v.phase='matched';v.matchId='allocated-match';});
  }
  return write(requests);
 };
 assert.equal(f.start(0,['physics'],{suffix:'reopened',replacesSearchId:null}).matchId,'allocated-match');
 assert.equal(f.owner(0).value.matchId,'allocated-match');
});
test('invalid selection and mixed policy require an explicit available scope',()=>{
 const f=fixture();assert.throws(()=>f.start(0,['missing']),/outside/);
 f.nk.categories[2].rating_policy='learning';
 const {CATEGORIES_CACHE_STORE}=require('../../build/main/config.js');CATEGORIES_CACHE_STORE.cache.value=null;
 assert.throws(()=>f.start(0,[]),/Choose one rating mode/);
 const scoped=f.start(0,[],{ratingMode:'learning'});assert.deepEqual(scoped.topics,['biology']);
 assert.throws(()=>f.start(1,[],{ratingMode:'topic'}),/do not share/);
});
test('missing ratings and expired searches cannot enter the queue',()=>{
 const f=fixture();f.start(0);f.nk.put(ids[0],'player_data','global_mmr',{mmr:null});
 assert.throws(()=>f.ticket(0),/rating is unavailable/);
 f.editOwner(0,v=>v.search.expiresAt=Date.now()-1);assert.throws(()=>f.ticket(0),/no longer active/);
});
test('admission requires authentication, protocol2 and active provisioning',()=>{
 assert.throws(()=>beforeMatchmakerAdd({},logger,{},{}),e=>e.code===16);
 const f=fixture();f.start(0);assert.throws(()=>f.ticket(0,1,{search_protocol:'1'}),/refresh/);
});
test('cancellation affects only its owned search and is idempotent',()=>{
 const f=fixture();const old=f.start(0);f.start(0,['biology'],{suffix:'new'});
 assert.equal(JSON.parse(rpcCancelMatchmaking(f.ctx(0),logger,f.nk,JSON.stringify({searchId:old.searchId}))).cancelled,true);
 assert.equal(f.owner(0).value.phase,'searching');
 const current=f.owner(0).value.search.id;
 for(let i=0;i<2;i++)assert.equal(JSON.parse(rpcCancelMatchmaking(f.ctx(0),logger,f.nk,JSON.stringify({searchId:current}))).cancelled,true);
 assert.equal(f.owner(0).value.phase,'idle');
});
test('cancel before begin is durable even after a solo game changes the owner',()=>{
 const f=fixture(),searchId='late-search-identity';
 assert.equal(JSON.parse(rpcCancelMatchmaking(f.ctx(0),logger,f.nk,JSON.stringify({searchId}))).cancelled,true);
 const {setPlayerGameState}=require('../../build/main/friends.js');
 setPlayerGameState(f.nk,ids[0],'matched','practice-match');
 assert.throws(()=>f.start(0,['physics'],{searchId}),/was cancelled/);
 assert.equal(f.owner(0).value.matchId,'practice-match');
});
test('cancel between begin read and write defeats the stale begin CAS',()=>{
 const f=fixture(),searchId='racing-search-identity',write=f.nk.storageWrite;
 let intercepted=false;
 f.nk.storageWrite=requests=>{
  if(!intercepted&&requests.some(r=>r.value.phase==='searching')){
   intercepted=true;rpcCancelMatchmaking(f.ctx(0),logger,f.nk,JSON.stringify({searchId}));
  }
  return write(requests);
 };
 assert.throws(()=>f.start(0,['physics'],{searchId}),/was cancelled/);
 assert.equal(f.owner(0),undefined,'confirmed cancellation must prevent a stale begin');
});
test('cancel retry after a concurrent begin clears that exact search',()=>{
 const f=fixture(),searchId='racing-cancel-identity',write=f.nk.storageWrite;
 let intercepted=false;
 f.nk.storageWrite=requests=>{
  if(!intercepted&&requests.some(r=>r.key==='search_cancellations')){
   intercepted=true;f.start(0,['physics'],{searchId});
  }
  return write(requests);
 };
 assert.equal(JSON.parse(rpcCancelMatchmaking(f.ctx(0),logger,f.nk,JSON.stringify({searchId}))).cancelled,true);
 assert.equal(f.owner(0).value.phase,'idle');
 assert.throws(()=>f.start(0,['physics'],{searchId}),/was cancelled/);
});
test('cancellation ledger prunes expired entries without evicting live receipts',()=>{
 const f=fixture(),items=Array.from({length:512},(_,i)=>({id:'old-search-identity-'+i,expiresAt:Date.now()+60000}));
 f.nk.put(ids[0],'player_state','search_cancellations',{items});
 assert.throws(()=>rpcCancelMatchmaking(f.ctx(0),logger,f.nk,'{"searchId":"another-search-identity"}'),/Too many/);
 assert.equal(JSON.parse(rpcCancelMatchmaking(f.ctx(0),logger,f.nk,JSON.stringify({searchId:items[0].id}))).cancelled,true);
 items.forEach(item=>item.expiresAt=Date.now()-1);
 f.nk.put(ids[0],'player_state','search_cancellations',{items});
 rpcCancelMatchmaking(f.ctx(0),logger,f.nk,'{"searchId":"another-search-identity"}');
 assert.equal(f.nk.storageRead([{userId:ids[0],collection:'player_state',key:'search_cancellations'}])[0].value.items.length,1);
});
test('new search cooldown and admission maintenance are authoritative',()=>{
 const f=fixture();f.nk.put(ids[0],'player_data','ranked_conduct',{cooldownUntil:Date.now()+60000});
 assert.throws(()=>f.start(0),/RANKED_COOLDOWN/);
 const query=f.nk.sqlQuery;f.nk.sqlQuery=(sql,p)=>sql.includes('ranked_reset_control')?[{epoch:1,active:true}]:query(sql,p);
 assert.throws(()=>rpcBeginMatchmaking(f.ctx(1),logger,f.nk,'{}'),/maintenance/);
});
test('live admission flag stops new queues while cancellation stays available; read errors fail closed',()=>{
 const f=fixture();const begun=f.start(0),query=f.nk.sqlQuery;
 f.nk.sqlQuery=(sql,p)=>p?.[0]==='competition_admissions_enabled'?[{config_value:false}]:query(sql,p);
 assert.throws(()=>f.ticket(0),/paused/);
 assert.equal(JSON.parse(rpcCancelMatchmaking(f.ctx(0),logger,f.nk,JSON.stringify({searchId:begun.searchId}))).cancelled,true);
 f.nk.sqlQuery=(sql,p)=>{if(p?.[0]==='competition_admissions_enabled')throw Error('configuration unavailable');return query(sql,p);};
 assert.throws(()=>f.start(1),/configuration unavailable/);
});
test('decimal interval serialization exactly respects inclusive bounds including zero',()=>{
 const {numericRangePattern}=require('../../build/main/matchmaker.js');
 for(const center of [0,1,99,100,999,1000,1730,9800,10000])for(const radius of [25,100,150,200]){
  const regex=new RegExp('^'+numericRangePattern(center-radius,center+radius)+'$');
  for(let candidate=Math.max(0,center-radius-2);candidate<=center+radius+2;candidate++)
   assert.equal(regex.test(String(candidate)),candidate>=center-radius&&candidate<=center+radius,`${center}/${radius}/${candidate}`);
 }
});
