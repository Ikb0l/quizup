const test=require('node:test'),assert=require('node:assert/strict');
const {validateOperationsData}=require('../../build/features/tournament-operations');
const uuid='11111111-1111-4111-8111-111111111111';
test('operations payload validation rejects unknown, missing and malformed fields',()=>{
 assert.throws(()=>validateOperationsData('announce',{message:'hello',adminId:uuid}),/Unknown operation field/);
 assert.throws(()=>validateOperationsData('announce',{}),/Required/);
 assert.throws(()=>validateOperationsData('__proto__',{}),/Unknown tournament operation/);
 assert.throws(()=>validateOperationsData('replay',{matchId:uuid,scope:'series',opensAt:'2026-10-11T10:00:00',closesAt:'2026-10-11T11:00:00Z',impactHash:'a'.repeat(64)}),/timezone/);
 assert.throws(()=>validateOperationsData('staff',{adminId:uuid,role:'referee',remove:'true'}),/flag/);
 assert.throws(()=>validateOperationsData('open_case',{matchId:uuid,kind:'technical',description:'Connection lost',evidence:['javascript:alert(1)']},true),/HTTPS/);
 assert.throws(()=>validateOperationsData('availability',{windows:[{startsAt:'bad',endsAt:'bad'}]},true),/availability/);
 assert.throws(()=>validateOperationsData('availability',{windows:[{startsAt:'2026-10-11T10:00:00',endsAt:'2026-10-11T11:00:00'}]},true),/timezone/);
 assert.throws(()=>validateOperationsData('availability',{windows:[{startsAt:'2026-10-11T12:00:00Z',endsAt:'2026-10-11T11:00:00Z'}]},true),/ordered/);
 assert.throws(()=>validateOperationsData('announce',{message:{text:'Wrong value type'}}),/string/);
 assert.throws(()=>validateOperationsData('adjudicate',{matchId:uuid,winnerSlot:0}),/winner slot/);
 assert.throws(()=>validateOperationsData('staff',{adminId:uuid,role:'owner'}),/role/);
 assert.doesNotThrow(()=>validateOperationsData('replay',{matchId:uuid,scope:'recover',opensAt:'2026-10-11T10:00:00Z',closesAt:'2026-10-11T12:00:00Z',impactHash:'a'.repeat(64),acknowledgeReserve:true}));
 assert.doesNotThrow(()=>validateOperationsData('announce',{message:'Round starts tomorrow',windowId:uuid,matchId:null}));
});
const locks=require('../../build/main/runtime-locks'),telegram=require('../../build/telegram-bot'),preferences=require('../../build/features/notifications');
const {dispatchTournamentOperationsNotices}=require('../../build/main/tournament-operations-delivery');
function setup(t,outcome,allowed=true,token='fake-test-token'){
 const originals=[];const stub=(object,key,value)=>{originals.push([object,key,object[key]]);object[key]=value;};
 t.after(()=>originals.forEach(([object,key,value])=>{object[key]=value;}));
 const state={realtime_status:'pending',telegram_status:'pending',attempts:0,realtime:0,push:0,released:0,backoff:false};
 stub(locks,'tryAcquireRuntimeLock',()=>({key:'queue',owner:'worker'}));stub(locks,'releaseRuntimeLock',()=>state.released++);
 stub(telegram,'getBotToken',()=>token);stub(telegram,'getUserLocale',()=> 'en');stub(telegram,'getUserTelegramId',()=>123);stub(telegram,'canSendPushNotification',()=>allowed);
 stub(preferences,'shouldSendRealtimeNotification',()=>allowed);
 stub(telegram,'sendPushNotification',(...args)=>{state.push++;assert.equal(state.telegram_status,'uncertain');args.at(-1)(outcome);});
 const nk={uuidv4:()=>uuid,notificationSend(){assert.equal(state.realtime_status,'uncertain');state.realtime++;},
 sqlQuery(sql,p=[]){
  if(sql.includes('SELECT o.*'))return state.realtime_status==='pending'||token&&state.telegram_status==='pending'?[{id:uuid,user_id:uuid,tournament_id:uuid,kind:'checkin',title:'Check in',notification_body:'Open event',notification_data:'{}',action_url:'/tournament/'+uuid,telegram_next_attempt_at:'2000-01-01T00:00:00Z',telegram_attempts:state.attempts,...state}]:[];
  if(sql.includes('SET realtime_status=$2')){state.realtime_status=p[1];return[{id:uuid}];}
  if(sql.includes("SET telegram_status='uncertain'")){state.telegram_status='uncertain';state.attempts++;return[{id:uuid}];}
  throw Error(sql);
 },sqlExec(sql,p=[]){
  if(sql.includes("SET realtime_status='sent'"))state.realtime_status='sent';
  else if(sql.includes("SET telegram_status='skipped'"))state.telegram_status='skipped';
  else if(sql.includes('SET telegram_status=$3'))state.telegram_status=p[2];
  else if(sql.includes('SET telegram_status=CASE'))state.telegram_status='pending';
  else if(sql.includes('UPDATE runtime_locks'))state.backoff=true;
  else throw Error(sql);
 }};
 return{nk,state,logger:{warn(){},info(){},error(){},debug(){}}};
}
test('provider sends are claimed once and subsequent maintenance does not duplicate them',t=>{
 const {nk,state,logger}=setup(t,{status:'sent'});dispatchTournamentOperationsNotices(nk,logger);dispatchTournamentOperationsNotices(nk,logger);
 assert.equal(state.push,1);assert.equal(state.realtime,1);assert.equal(state.telegram_status,'sent');
});
test('ambiguous provider outcomes remain unconfirmed instead of blindly retrying',t=>{
 const {nk,state,logger}=setup(t,{status:'uncertain'});dispatchTournamentOperationsNotices(nk,logger);dispatchTournamentOperationsNotices(nk,logger);
 assert.equal(state.push,1);assert.equal(state.telegram_status,'uncertain');
});
test('explicit Telegram rate limiting backs off the entire delivery worker',t=>{
 const {nk,state,logger}=setup(t,{status:'retry',retryAfterSeconds:30});dispatchTournamentOperationsNotices(nk,logger);
 assert.equal(state.telegram_status,'pending');assert.equal(state.backoff,true);assert.equal(state.released,0);
});
test('notification preferences skip both providers',t=>{
 const {nk,state,logger}=setup(t,{status:'sent'},false);dispatchTournamentOperationsNotices(nk,logger);
 assert.equal(state.push,0);assert.equal(state.realtime,0);assert.equal(state.telegram_status,'skipped');assert.equal(state.realtime_status,'skipped');
});
test('in-app notices can be sent while Telegram is unconfigured',t=>{
 const {nk,state,logger}=setup(t,{status:'sent'},true,'');dispatchTournamentOperationsNotices(nk,logger);
 assert.equal(state.push,0);assert.equal(state.realtime,1);assert.equal(state.telegram_status,'pending');
});

test('failed maintenance cannot report a successful cron heartbeat',t=>{
 const experience=require('../../build/features/tournament-experience').tournamentExperienceHelpers;
 const {rpcCronTournamentNoshowCheck}=require('../../build/main/cron');
 const original=experience.autoForfeitNoShowMatches;t.after(()=>{experience.autoForfeitNoShowMatches=original;});
 experience.autoForfeitNoShowMatches=()=>false;const writes=[];
 const nk={sqlExec:(sql,args)=>writes.push({sql,args})};
 assert.throws(()=>rpcCronTournamentNoshowCheck({}, {debug(){}},nk,''),/maintenance failed/);
 assert.equal(writes.length,1);assert.match(writes[0].sql,/last_error_at=now/);assert.doesNotMatch(writes[0].sql,/last_success_at=now/);
});
