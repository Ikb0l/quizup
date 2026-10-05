const test = require('node:test');
const assert = require('node:assert/strict');
const { rpcAcceptChallenge } = require('../../build/features/challenges.js');
const { rpcConfirmStarsPayment } = require('../../build/features/telegram-stars.js');
const logger = { info() {}, warn() {}, error() {}, debug() {} };
const challenge = { id: 'challenge', challenger_id: 'sender', challenged_id: 'recipient', status: 'pending', category: 'general', expires_at: new Date(Date.now()+60000).toISOString(), expired: false };
function nkFixture(overrides={}) {
  let open = false; let creations = 0; let releases = 0;
  const nk = {
    storageRead: requests => requests.some(r=>r.key==='provisioning')?[{key:'provisioning',value:{status:'complete',schemaVersion:1}}]:[],
    sqlQuery(sql,p=[]) {
      if(sql.includes('FROM saved_challenge_attempts'))return [];
      if(sql.includes('INSERT INTO runtime_locks')) return [{owner:p[1]}];
      if(sql.includes('FROM blocked_users'))return [];
      if(sql.includes('FROM pending_challenges')) return [{...challenge}];
      throw new Error('Unexpected query '+sql);
    },
    sqlExec(sql) { if(sql.trim()==='BEGIN')open=true; else if(['ROLLBACK','COMMIT'].includes(sql.trim()))open=false; else if(sql.includes('DELETE FROM runtime_locks'))releases++; else throw new Error('Unexpected write '+sql); },
    matchCreate() { creations++; return 'runtime.nakama'; },
    ...overrides,
  };
  const gameState = new Map(), read = nk.storageRead;
  nk.storageRead = requests => requests[0]?.collection === 'player_state' && gameState.has(requests[0].userId)
    ? [gameState.get(requests[0].userId)] : read(requests);
  nk.storageWrite = writes => { for (const w of writes) gameState.set(w.userId, {...w,version:'1'}); return []; };
  nk.matchGet = () => ({});
  return {nk, gameState, stats:()=>({open,creations,releases})};
}
test('busy challenge recipient returns without leaving a transaction open',()=>{
  const f=nkFixture({storageRead:requests=>requests.some(r=>r.key==='provisioning')?[{key:'provisioning',value:{status:'complete',schemaVersion:1}}]:[{value:{phase:'question',updatedAt:Date.now()}}]});
  assert.equal(JSON.parse(rpcAcceptChallenge({userId:'recipient'},logger,f.nk,'{"challengeId":"challenge"}')).success,false);
  assert.equal(f.stats().open,false);
  assert.equal(f.stats().creations,0);
});
test('a concurrent challenge accept cannot create a second runtime',()=>{
  const f=nkFixture({sqlQuery:(sql)=>sql.includes('INSERT INTO runtime_locks')?[]:[challenge]});
  assert.throws(()=>rpcAcceptChallenge({userId:'recipient'},logger,f.nk,'{"challengeId":"challenge"}'),/progress|busy|retry/i);
  assert.equal(f.stats().creations,0);
});
function starsFixture(status='pending',tx={}) {
  let completed=0;
  const donation={user_id:'payer',amount_cents:100,currency:'XTR',payment_provider:'telegram_stars',payment_status:status,created_at:new Date().toISOString()};
  const f=nkFixture({
    storageRead:()=>[{value:{telegramId:123}}],
    sqlQuery(sql,p=[]) {
      if(sql.includes('INSERT INTO runtime_locks')) return [{owner:p[1]}];
      if(sql.includes('config_value'))return[{config_value:'test-bot-token'}];
      if(sql.includes('WITH confirmed')){completed++;return[{id:'donation'}];}
      if(sql.includes("UPDATE donations SET payment_status = 'processing'"))return status==='pending'?[donation]:[];
      if(sql.includes('FROM donations')&&sql.includes('id <>'))return[];
      if(sql.includes('FROM donations'))return[donation];
      throw new Error('Unexpected query '+sql);
    },
    httpRequest:()=>({code:200,body:JSON.stringify({ok:true,result:{transactions:[{id:'verified',amount:100,date:Math.floor(Date.now()/1000),source:{type:'user',transaction_type:'invoice_payment',user:{id:123},invoice_payload:JSON.stringify({donation_id:'donation',user_id:'payer',tier:'custom'})},...tx}]}})}),
    sqlExec(sql){ if(sql.includes("SET payment_status = 'completed'"))completed++; },
  });
  return {...f,completed:()=>completed};
}
test('failed Stars donation is not reported as successfully processed',()=>{
  const f=starsFixture('failed');
  assert.throws(()=>rpcConfirmStarsPayment({userId:'payer'},logger,f.nk,'{"donationId":"donation"}'),/failed|confirm|pending/i);
  assert.equal(f.completed(),0);
});
test('Stars confirmation rejects a transaction with missing payer and invoice identity',()=>{
  const f=starsFixture('pending',{source:{type:'user'}});
  assert.throws(()=>rpcConfirmStarsPayment({userId:'payer'},logger,f.nk,'{"donationId":"donation"}'),/verified|matching/i);
  assert.equal(f.completed(),0);
});

test('a verified Stars invoice completes only after the atomic write',()=>{
  const f=starsFixture();
  assert.equal(JSON.parse(rpcConfirmStarsPayment({userId:'payer'},logger,f.nk,'{"donationId":"donation"}')).success,true);
  assert.equal(f.completed(),1);
});
test('legacy processing Stars row can be retried and verified after a crashed request',()=>{
  const f=starsFixture('processing');
  assert.equal(JSON.parse(rpcConfirmStarsPayment({userId:'payer'},logger,f.nk,'{"donationId":"donation"}')).success,true);
  assert.equal(f.completed(),1);
});
test('failed challenge persistence discards its unjoined runtime and releases the lease',()=>{
 let discarded=0;
 const f=nkFixture();const query=f.nk.sqlQuery;
 f.nk.sqlQuery=(sql,p)=>{if(sql.startsWith('WITH accepted'))throw new Error('receipt unavailable');return query(sql,p);};
 f.nk.matchSignal=(id,data)=>{assert.equal(id,'runtime.nakama');assert.equal(data,'discard_unjoined_challenge');discarded++;};
 assert.throws(()=>rpcAcceptChallenge({userId:'recipient'},logger,f.nk,'{"challengeId":"challenge"}'),/receipt unavailable/);
 assert.equal(discarded,1);assert.equal(f.stats().releases,1);
});
test('committed challenge remains successful if realtime notification delivery fails',()=>{
 const f=nkFixture();const query=f.nk.sqlQuery;
 f.nk.sqlQuery=(sql,p)=>sql.startsWith('WITH accepted')?[{id:'challenge'}]:sql.includes('FROM pending_challenges')||sql.includes('runtime_locks')?query(sql,p):[];
 f.nk.notificationSend=()=>{throw new Error('socket unavailable');};
 assert.equal(JSON.parse(rpcAcceptChallenge({userId:'recipient'},logger,f.nk,'{"challengeId":"challenge"}')).success,true);
 assert.equal(f.stats().releases,1);
});
test('challenge cleanup signal cannot terminate an active or joined game',()=>{
 const {matchSignal}=require('../../build/main/match-handlers.js');
 for(const state of [{isChallenge:true,phase:'question',players:{}},{isChallenge:true,phase:'waiting',players:{user:{}}},{isChallenge:false,phase:'waiting',players:{}}]){
   assert.equal(matchSignal({},logger,{}, {},0,state,'discard_unjoined_challenge').state,state);
 }
 assert.equal(matchSignal({},logger,{}, {},0,{isChallenge:true,phase:'waiting',players:{}},'discard_unjoined_challenge'),null);
});

test('Stars confirmation scans later pages and uses environment fallback for an empty configured token',()=>{
 const {setTelegramBotToken}=require('../../build/main/constants.js');
 setTelegramBotToken('environment-fixture');
 const f=starsFixture(), query=f.nk.sqlQuery, http=f.nk.httpRequest, offsets=[];
 f.nk.sqlQuery=(sql,p)=>sql.includes('config_value')?[{config_value:''}]:query(sql,p);
 f.nk.httpRequest=(url,method,headers,body)=>{
   assert.ok(url.includes('botenvironment-fixture/'));
   const offset=JSON.parse(body).offset;offsets.push(offset);
   return offset===0?{code:200,body:JSON.stringify({ok:true,result:{transactions:Array.from({length:100},(_,i)=>({id:'unrelated-'+i,amount:1}))}})}:http();
 };
 assert.equal(JSON.parse(rpcConfirmStarsPayment({userId:'payer'},logger,f.nk,'{"donationId":"donation"}')).success,true);
 assert.deepEqual(offsets,[0,100]);assert.equal(f.completed(),1);
 setTelegramBotToken('');
});


test('challenge acceptance owns both players before the SQL receipt is committed',()=>{
 const f=nkFixture(),query=f.nk.sqlQuery;
 f.nk.sqlQuery=(sql,p)=>{
  if(sql.startsWith('WITH accepted')){
   for(const id of ['sender','recipient']) assert.equal(f.gameState.get(id).value.matchId,'runtime.nakama');
   return[{id:'challenge'}];
  }
  return query(sql,p);
 };
 f.nk.notificationSend=()=>{};
 assert.equal(JSON.parse(rpcAcceptChallenge({userId:'recipient'},logger,f.nk,'{"challengeId":"challenge"}')).success,true);
});
test('challenge retry adopts its pending runtime and keeps owners after an ambiguous committed receipt',()=>{
 const f=nkFixture(),query=f.nk.sqlQuery;let committed=false,discarded=0;
 for(const id of ['sender','recipient']) f.gameState.set(id,{version:'1',value:{phase:'matched',matchId:'existing.nakama'}});
 f.nk.sqlQuery=(sql,p)=>{
  if(sql.includes('FROM pending_challenges'))return[{...challenge,status:committed?'accepted':'pending',match_id:committed?'existing':null,runtime_match_id:'existing.nakama'}];
  if(sql.startsWith('WITH accepted')){committed=true;throw new Error('ack lost')}
  return query(sql,p);
 };
 f.nk.matchSignal=()=>{discarded++};
 assert.throws(()=>rpcAcceptChallenge({userId:'recipient'},logger,f.nk,'{"challengeId":"challenge"}'),/ack lost/);
 assert.equal(discarded,0);assert.equal(f.stats().creations,0);
 assert.equal(JSON.parse(rpcAcceptChallenge({userId:'recipient'},logger,f.nk,'{"challengeId":"challenge"}')).alreadyAccepted,true);
 for(const id of ['sender','recipient'])assert.equal(f.gameState.get(id).value.matchId,'existing.nakama');
});
