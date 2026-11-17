const test = require('node:test');
const assert = require('node:assert/strict');
const {withVerifiedAdmin}=require('../helpers/verified-admin');
const crypto = require('node:crypto');
const c = require('../../build/main/ranked-conduct.js');
const {liftRankedRestriction,rpcAdminGetRankedConduct,rpcAdminLiftRankedRestriction} = require('../../build/main/ranked-conduct-admin.js');
const {matchJoinAttempt} = require('../../build/main/match-handlers.js');
const {handleAnswer} = require('../../build/main/match-helpers.js');
const {fixture,ids,logger} = require('../practice/matchmaking-fixture.cjs');
const {onMatchmakerMatched} = require('../../build/main/matchmaker.js');
const policy = c.DEFAULT_CONDUCT_POLICY;
function database() {
  const rows=new Map();let version=0;
  const key=r=>[r.collection,r.userId,r.key].join(':');
  return {rows,storageRead:requests=>requests.flatMap(r=>rows.has(key(r))?[structuredClone(rows.get(key(r)))]:[]),
    storageWrite(writes){for(const w of writes){const old=rows.get(key(w));if(w.version==='*'&&old||w.version&&w.version!=='*'&&w.version!==old?.version)throw Error('conflict');}
      for(const w of writes)rows.set(key(w),structuredClone({...w,version:String(++version)}));},
    get(id,name='ranked_conduct'){return this.storageRead([{collection:'player_data',userId:id,key:name}])[0]?.value;},
  };
}
function state(extra={}) {return {matchId:'conduct-match',category:'science',phase:'question',tickRate:5,timePerQuestionMs:15000,
  questionsAsked:1,currentQuestionIndex:0,ratingPolicy:{global:true,topic:true},conductPolicy:structuredClone(policy),expectedPlayers:['a','b'],
  players:{a:{oderId:'a',connected:true,answers:[],score:0,streak:0},b:{oderId:'b',connected:true,answers:[],score:0,streak:0}},...extra};}
const dispatcher={broadcastMessage(){}};

test('Nakama empty-runtime retention covers all configured reconnect windows',()=>{
  const fs=require('node:fs'),path=require('node:path');
  for(const name of ['local.yml','production.yml']) {
    const config=fs.readFileSync(path.resolve(__dirname,'../..',name),'utf8');
    const seconds=Number(config.match(/max_empty_sec:\s*(\d+)/)[1]);
    assert.ok(seconds>=300, name+' must retain empty tournament and ranked matches beyond every no-show and reconnect window');
  }
});

test('conduct settings reject zero, fractional, reversed and excessive penalties',()=>{
  assert.deepEqual(c.validateConductPolicy(policy),policy);
  for(const patch of [{reconnectSeconds:0},{totalDisconnectSeconds:30},{incidentWindowDays:1.5},
    {afkForfeitQuestions:2},{cooldownMinutes:[5,1,60,360,1440]},{cooldownMinutes:[5,15,60,360,10081]}]) {
    assert.throws(()=>c.validateConductPolicy({...policy,...patch}));
  }
});
test('all five escalation tiers apply without modifying ratings; replay is exactly once',()=>{
  const db=database(), now=Date.now();
  for(let i=0;i<6;i++) {
    c.applyRankedAbandonment(db,'a','game-'+i,now+i,policy,'surrender','b');
    const before=structuredClone(db.get('a'));
    assert.equal(before.cooldownUntil,now+i+policy.cooldownMinutes[Math.min(i,4)]*60000);
    c.applyRankedAbandonment(db,'a','game-'+i,now+i,policy,'surrender','b');
    assert.deepEqual(db.get('a'),before);
  }
  assert.equal(db.get('a').reviewRequired,true);
  assert.equal(db.get('a','global_mmr'),undefined);
});
test('lost acknowledgement of committed penalty retries the receipt without another incident',()=>{
  const db=database(), write=db.storageWrite.bind(db);let failed=false;
  db.storageWrite=writes=>{write(writes);if(!failed){failed=true;throw Error('ack lost');}};
  c.applyRankedAbandonment(db,'a','once',Date.now());
  assert.equal(db.get('a').incidents.length,1);
});
test('old legacy incidents are not escalated retroactively; seven-day events expire',()=>{
  const db=database(), now=Date.now();
  db.storageWrite([{collection:'player_data',userId:'a',key:'ranked_conduct',value:{incidents:[now-1000,now-2000],cooldownUntil:now+1000}}]);
  c.applyRankedAbandonment(db,'a','new',now);
  assert.equal(db.get('a').incidents.length,1);assert.equal(db.get('a').cooldownUntil,now+300000);
  const before=structuredClone(db.get('a'));c.applyRankedAbandonment(db,'a','expired',now-8*86400000);
  assert.deepEqual(db.get('a'),before);
});
test('current disconnected interval counts toward total allowance at 5 and 10 ticks',()=>{
  for(const rate of [5,10]) {
    const s=state({tickRate:rate}), p=s.players.a;
    p.connected=false;p.totalDisconnectedTicks=rate*70;p.lastDisconnectTick=rate*100;
    assert.equal(c.disconnectRemainingMs(s,p,rate*110),10000);
    assert.equal(c.disconnectRemainingMs(s,p,rate*120),0);
    p.totalDisconnectedTicks=0;
    assert.equal(c.disconnectRemainingMs(s,p,rate*159),1000);
    assert.equal(c.disconnectRemainingMs(s,p,rate*160),0);
  }
});
test('expired reconnect cannot evade forfeit by joining before the next match loop',()=>{
  const s=state();s.players.a.connected=false;s.players.a.lastDisconnectTick=0;
  const result=matchJoinAttempt({},logger,{},dispatcher,300,s,{userId:'a'},{});
  assert.equal(result.accept,false);assert.match(result.rejectMessage,/expired/);
});
test('AFK requires continuous connected answer opportunities and both thresholds',()=>{
  const s=state();
  for(let i=0;i<4;i++) {
    s.currentQuestionIndex=i;c.beginAnswerOpportunity(s);
    s.players.a.answers.push({questionIndex:i,timeout:true});s.players.b.answers.push({questionIndex:i,answerIndex:0});
    assert.deepEqual(c.observeAfkRound(s,100+i,dispatcher),i===3?['a']:[]);
    assert.equal(c.conductSnapshot(s,100+i,'a').afkWarning,i>=1);
  }
  s.currentQuestionIndex=4;c.beginAnswerOpportunity(s);s.players.a.conductOpportunity=null;
  s.players.a.answers.push({questionIndex:4,timeout:true});
  assert.deepEqual(c.observeAfkRound(s,110,dispatcher),[]);assert.equal(s.players.a.afkMissedQuestions,0);
});
test('a real answer resets AFK but stale/invalid inputs do not',()=>{
  const s=state({questionStartTick:0,questionReadMs:0,questions:[{id:'q',options:['a','b'],correctIndex:0}],optionsBroadcast:true});
  s.players.a.afkMissedQuestions=2;s.players.a.afkAnswerMs=30000;
  handleAnswer(s,'a',999,10,dispatcher,logger,1,'q');assert.equal(s.players.a.afkMissedQuestions,2);
  handleAnswer(s,'a',0,10,dispatcher,logger,2,'old');assert.equal(s.players.a.afkMissedQuestions,2);
  handleAnswer(s,'a',0,10,dispatcher,logger,1,'q');assert.equal(s.players.a.afkMissedQuestions,0);
});
test('server stalls, natural finishes and content failures cannot charge abandonment',()=>{
  for(const reason of ['completed','media_unavailable','terminated','insufficient_questions','ranked_reset']) {
    const s=state();c.addConductIncident(s,'a','disconnect');c.prepareConductOutcome(s,reason,'b');assert.deepEqual(s.conductIncidents,{});
  }
  const s=state();c.observeConductClock(s,1000);c.observeConductClock(s,12000);
  c.addConductIncident(s,'a','disconnect');c.prepareConductOutcome(s,'forfeit','b');assert.deepEqual(s.conductIncidents,{});
});
test('only acknowledged no-shows are penalized; explicit pre-start leave does not blame the other player',()=>{
  const s=state({conductAcknowledged:{a:true,b:true}});c.prepareConductOutcome(s,'no_show','b');assert.deepEqual(s.conductIncidents,{a:'no_show'});
  const missing=state();c.prepareConductOutcome(missing,'no_show','b');assert.deepEqual(missing.conductIncidents||{},{});
  const leaving=state({conductAcknowledged:{a:true,b:true}});c.addConductIncident(leaving,'a','surrender');c.prepareConductOutcome(leaving,'no_show',null);
  assert.deepEqual(leaving.conductIncidents,{a:'surrender'});
});
test('practice, bots, challenges, tournaments and learning matches never receive queue strikes',()=>{
  for(const patch of [{practiceMode:true},{botMatch:true},{isChallenge:true},{isTournament:true},{ratingPolicy:{global:false,topic:false}}]) {
    const s=state(patch);c.addConductIncident(s,'a','surrender');assert.deepEqual(s.conductIncidents||{},{});
  }
});
test('a new penalty blocks existing tickets and allocation while learning stays available',()=>{
  const f=fixture();f.start(0);f.start(1);const a=f.ticket(0),b=f.ticket(1);
  f.nk.put(ids[0],'player_data','ranked_conduct',{cooldownUntil:Date.now()+300000});
  assert.throws(()=>f.ticket(0,2),/RANKED_COOLDOWN/);
  assert.throws(()=>onMatchmakerMatched({},logger,f.nk,[f.entry(0,a),f.entry(1,b)]),/RANKED_COOLDOWN/);
  assert.equal(f.nk.creates.length,0);assert.doesNotThrow(()=>c.assertRankedConduct(f.nk,ids[0],'learning'));
});
test('administrator lift is audited, retriable and cannot overwrite a newer incident',()=>{
  const db=database(), id=crypto.randomUUID(), now=Date.now();c.applyRankedAbandonment(db,id,'left',now);
  const request={userId:id,expectedRevision:1,reason:'Confirmed provider outage',operationId:crypto.randomUUID()};
  liftRankedRestriction(db,'admin',request);const lifted=structuredClone(db.get(id));
  assert.equal(lifted.cooldownUntil,0);assert.equal(lifted.incidents.length,1);assert.equal(lifted.lifts[0].actorId,'admin');
  liftRankedRestriction(db,'admin',request);assert.deepEqual(db.get(id),lifted);
  c.applyRankedAbandonment(db,id,'late-old',now-1000);assert.equal(db.get(id).cooldownUntil,0,'delayed historical settlement undid the lift');
  c.applyRankedAbandonment(db,id,'newer',Date.now()+1000);
  assert.throws(()=>liftRankedRestriction(db,'admin',{...request,operationId:crypto.randomUUID()}),/changed/);
  assert.ok(db.get(id).cooldownUntil>Date.now());
});
test('admin conduct status and evidence use one snapshot even when an incident arrives during the read',()=>{
  const db=database(), id=crypto.randomUUID(), now=Date.now();
  c.applyRankedAbandonment(db,id,'original',now);
  const snapshot=structuredClone(db.get(id));
  const read=db.storageRead.bind(db);
  let conductReads=0;
  db.sqlQuery=()=>[];
  db.storageRead=requests=>{
    if(requests[0].userId==='admin') return [{value:{telegramId:123}}];
    const result=read(requests);
    if(requests.some(r=>r.key==='ranked_conduct')) {
      conductReads++;
      if(conductReads===1) db.storageWrite([{collection:'player_data',userId:id,key:'ranked_conduct',
        value:{...snapshot,revision:2,cooldownUntil:now+900000,incidents:[...snapshot.incidents,{matchId:'new',at:now+1,reason:'afk'}]}}]);
    }
    return result;
  };
  withVerifiedAdmin(db,'admin',123);
  const result=JSON.parse(rpcAdminGetRankedConduct({userId:'admin',env:{ADMIN_TELEGRAM_IDS:'123'}},logger,db,JSON.stringify({userId:id})));
  assert.equal(conductReads,1);
  assert.equal(result.revision,1);
  assert.equal(result.cooldownUntil,snapshot.cooldownUntil);
  assert.equal(result.history.length,1);
  assert.equal(result.incidents,1);
});
test('conduct admin endpoints reject anonymous and non-admin callers before accessing player conduct',()=>{
  for(const rpc of [rpcAdminGetRankedConduct,rpcAdminLiftRankedRestriction]) {
    let writes=0;
    const nk={storageRead:()=>[{value:{telegramId:123}}],sqlQuery:()=>[],storageWrite:()=>{writes++;}};
    withVerifiedAdmin(nk,'ordinary-player',123);
    assert.throws(()=>rpc({env:{}},logger,nk,'{}'),/Authentication required/);
    assert.throws(()=>rpc({userId:'ordinary-player',env:{}},logger,nk,'{}'),/Admin access required/);
    assert.equal(writes,0);
  }
});
test('an admin without users.unban cannot remove ranked restrictions',()=>{
  const nk={storageRead:()=>[{value:{telegramId:123}}],
    sqlQuery:sql=>sql.includes('FROM admin_users')?[{admin_level:'admin'}]:[],
    storageWrite:()=>assert.fail('Unauthorized restriction write')};
  withVerifiedAdmin(nk,'viewer',123);
  assert.throws(()=>rpcAdminLiftRankedRestriction({userId:'viewer',env:{}},logger,nk,'{}'),/Missing required admin capability: users.unban/);
});
test('match control cannot operate on another account and completed retries are harmless',()=>{
  const nk={...database(),sqlQuery:()=>[],matchSignal(){throw Error('unauthorized signal');}};
  assert.throws(()=>c.rpcMatchControl({userId:'a'},logger,nk,JSON.stringify({matchId:'other',action:'leave'})),/not owned/);
  nk.sqlQuery=()=>[{completed:true}];
  assert.equal(JSON.parse(c.rpcMatchControl({userId:'a'},logger,nk,JSON.stringify({matchId:'finished',action:'leave'}))).phase,'ended');
});

test('pending leave is an RPC error without throwing from the match callback',()=>{
  const nk={...database(),matchGet:()=>({}),
    matchSignal:()=>JSON.stringify({phase:'ended',leavePending:true})};
  nk.storageWrite([{collection:'player_state',key:'game_state',userId:'a',value:{matchId:'saving',phase:'playing'}}]);
  assert.throws(()=>c.rpcMatchControl({userId:'a'},logger,nk,JSON.stringify({matchId:'saving',action:'leave'})),/still saving/);
});

test('excessive status polling is limited without blocking leave control',()=>{
  const nk=database(),id=crypto.randomUUID();
  nk.storageWrite([{collection:'player_state',key:'game_state',userId:id,value:{matchId:'owned',phase:'playing'}}]);
  nk.matchGet=()=>({});nk.matchSignal=()=>JSON.stringify({matchId:'owned',phase:'question'});
  const request=action=>c.rpcMatchControl({userId:id},logger,nk,JSON.stringify({matchId:'owned',action}));
  for(let i=0;i<60;i++)request('status');
  assert.throws(()=>request('status'),/rate limit/i);
  assert.doesNotThrow(()=>request('leave'));
});
