const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');
const {Client}=require('pg');
const notifications=require('../../build/features/notifications.js');
const telegram=require('../../build/telegram-bot.js');
const locks=require('../../build/main/runtime-locks.js');
const config=require('../../build/main/config.js');
const {dispatchNotificationCampaigns}=require('../../build/features/notification-campaigns.js');
const {rpcBlockUser,rpcUnblockUser}=require('../../build/features/block.js');
const {rpcListDirectChats}=require('../../build/main/direct-chat.js');
const {incomingLiveChallenges}=require('../../build/features/saved-challenges.js');
const friends=require('../../build/main/friends.js');
const logger={info(){},debug(){},warn(){},error(){}};

test('preference CAS retry preserves another device opt-out; unavailable preferences never enable delivery',()=>{
 let value={pushNotifications:true},version='1',writes=0;
 const nk={storageRead:()=>[{value,version}],storageWrite(records){writes++;assert.equal(records[0].version,version);if(writes===1){value={pushNotifications:false};version='2';throw new Error('version conflict')}value=records[0].value}};
 const result=JSON.parse(notifications.rpcUpdateNotificationPreferences({userId:'me'},logger,nk,JSON.stringify({categoryNotification:false})));
 assert.equal(result.preferences.pushNotifications,false);assert.equal(result.preferences.categoryNotification,false);assert.equal(writes,2);
 const unavailable={storageRead(){throw new Error('offline')}};
 assert.equal(notifications.shouldStoreNotification(unavailable,'me','category_new'),false);
 assert.equal(telegram.canSendPushNotification(unavailable,'me'),false);
 assert.throws(()=>notifications.rpcUpdateNotificationPreferences({userId:'me'},logger,unavailable,'{}'),/offline/);
});
test('quiet hours explicitly use UTC, span midnight, and equal boundaries disable the window',()=>{
 const prefs={quietHoursEnabled:true,quietHoursStart:22,quietHoursEnd:8};
 assert.equal(notifications.isWithinQuietHours(prefs,new Date('2026-09-19T03:00:00+05:00')),true);
 assert.equal(notifications.isWithinQuietHours(prefs,new Date('2026-09-19T08:00:00Z')),false);
 assert.equal(notifications.isWithinQuietHours({...prefs,quietHoursEnd:22},new Date('2026-09-19T22:00:00Z')),false);
});
test('blocking remains successful while relationship projection failure remains durably retryable',()=>{
 const calls=[];const nk={sqlQuery(sql){calls.push(sql);if(sql.includes('FROM blocked_relationship_cleanup'))return[{user_id:'me',blocked_user_id:'other'}];return[]},sqlExec(sql){calls.push(sql)},friendsDelete(){throw new Error('projection offline')}};
 const result=JSON.parse(rpcBlockUser({userId:'me'},logger,nk,JSON.stringify({userId:'other'})));
 assert.equal(result.success,true);assert.ok(calls.some(sql=>sql.includes('record_user_block')));assert.ok(calls.some(sql=>sql.includes('attempts=attempts+1')));
});
test('block cleanup uses the native username, and a failed retry keeps the block intact',()=>{
 const deleted=[];
 let offline=true, queued=true;
 const nk={
  sqlQuery(sql) {
   if(sql.includes('AS released')) {
    assert.match(sql,/user_edge WHERE state IN \(0,1,2\)/);
    assert.match(sql,/pending_challenges WHERE status='pending'/);
    return [{released:!queued}];
   }
   if(sql.includes('FROM blocked_relationship_cleanup')) {
    assert.match(sql,/u\.username/);
    return queued?[{user_id:'me',username:'Player',blocked_user_id:'peer'}]:[];
   }
   return [];
  },
  sqlExec(sql){if(sql.includes('DELETE FROM blocked_relationship_cleanup'))queued=false;},
  friendsDelete(...args){deleted.push(args);if(offline)throw Error('retry');}
 };
 const request=JSON.stringify({userId:'peer'});
 rpcBlockUser({userId:'me'},logger,nk,request);
 assert.deepEqual(deleted[0],['me','Player',['peer'],[]]);
 assert.throws(()=>rpcUnblockUser({userId:'me'},logger,nk,request),/Block cleanup pending/);
 offline=false;
 assert.equal(JSON.parse(rpcUnblockUser({userId:'me'},logger,nk,request)).success,true);
 assert.equal(queued,false);
 assert.equal(deleted.length,3);
});
test('incoming request signals point to the durable receipt and respect the account preference',()=>{
 for(const enabled of [true,false]){
  const signals=[];
  let invited=false;
  const nk={
   usersGetId:()=>[{userId:'peer'}],friendsAdd(){invited=true;},
   storageRead:()=>[{value:{friendRequestNotification:enabled}}],
   sqlQuery(sql){if(sql.includes('FROM notifications')){assert.equal(invited,true);return [{id:'receipt'}];}return [];},
   notificationSend(...args){signals.push(args);}
  };
  friends.rpcSendFriendRequest({userId:'me',username:'Me'},logger,nk,JSON.stringify({userId:'peer'}));
  assert.equal(invited,true);assert.equal(signals.length,enabled?1:0);
  if(enabled)assert.deepEqual(signals[0][2],{type:'friend_request',inbox:true,fromUserId:'me',deliveryId:'receipt'});
 }
});
test('live invitations are read from active mutual friendships even if the inbox is muted',()=>{
 const nk={sqlQuery(sql,args){
   assert.match(sql,/challenged_id=\$1 AND status='pending' AND expires_at>now\(\)/);
   assert.match(sql,/direct_chat_permission\(\$1,challenger_id\)='allowed'/);
   assert.deepEqual(args,['owner']);
   return [{id:'invite',challenger_id:'sender',category:'science',expires_ms:'1200'}];
  },usersGetId:()=>[{userId:'sender',username:'Name'}],storageRead:()=>[]};
 const [invite]=incomingLiveChallenges(nk,'owner');
 assert.equal(invite.challengeId,'invite');assert.equal(invite.fromDisplayName,'Name');assert.equal(invite.expiresAt,1200);
});
test('people and chat inbox searches accept the displayed @handle',()=>{
 let people,chat;
 const nk={sqlQuery(sql,args){
  if(sql.includes('FROM users WHERE id='))return [{id:'owner'}];
  if(sql.includes('AS conversations')){chat=args[4];return [{conversations:'[]',states:'[]',archived:0,archivedAttention:0,unread:0}];}
  people=args[2];return [];
 }};
 const query=JSON.stringify({query:' @Friend_1 '});
 friends.rpcSearchUsers({userId:'owner'},logger,nk,query);
 rpcListDirectChats({userId:'owner'},logger,nk,query);
 assert.equal(people,'friend_1');assert.equal(chat,'friend_1');
});
test('search treats wildcards literally, batches identities and exposes failures',()=>{
 let pattern,reads=0;
 const nk={sqlQuery(sql,params){pattern=params[1];assert.ok(sql.includes("ESCAPE '!'") );return[{id:'a',username:'a'},{id:'b',username:'b'}]},storageRead(requests){reads++;assert.equal(requests.length,4);return[]}};
 const result=JSON.parse(friends.rpcSearchUsers({userId:'me'},logger,nk,JSON.stringify({query:'50%_!'})));
 assert.equal(pattern,'%50!%!_!!%');assert.equal(reads,1);assert.equal(result.users.length,2);
 assert.throws(()=>friends.rpcSearchUsers({userId:'me'},logger,{sqlQuery(){throw new Error('offline')}},JSON.stringify({query:'name'})),/offline/);
});
test('search ranks an exact username first and returns a continuation cursor',()=>{
 let querySql,queryParams;
 const rows=Array.from({length:11},(_,i)=>({id:'id-'+i,username:i===0?'sam':'a'+i+'sam'}));
 const nk={sqlQuery(sql,params){querySql=sql;queryParams=params;return rows},storageRead(){return[]}};
 const first=JSON.parse(friends.rpcSearchUsers({userId:'me'},logger,nk,JSON.stringify({query:'SaM'})));
 assert.match(querySql,/LOWER\(u\.username\) = \$3/);
 assert.match(querySql,/LIMIT 11 OFFSET \$5/);
 assert.equal(queryParams[2],'sam');
 assert.equal(first.users[0].username,'sam');
 assert.equal(first.users.length,10);
 assert.equal(first.nextCursor,'10');
});

function campaignFixture(t,{failInbox=false,external=false,rateLimited=false,kind='category_new'}={}){
 t.mock.method(locks,'tryAcquireRuntimeLockWithRetry',()=>({key:'lock',owner:'owner'}));
 t.mock.method(locks,'refreshRuntimeLock',()=>true);t.mock.method(locks,'releaseRuntimeLock',()=>{});
 t.mock.method(config,'getDbConfig',(_nk,_logger,_key,fallback)=>fallback);
 let sends=0; t.mock.method(telegram,'sendPushNotification',(...args)=>{sends++;if(rateLimited) args[9]({status:'retry',retryAfterSeconds:7});return false});
 const state={status:'pending',inbox:'pending',telegram:'pending',inserted:0,cursor:null,queued:false,attempts:0,cooldown:false};
 const sqlCalls=[];
 const nk={uuidv4:()=> 'claim',storageRead:r=>r[0].collection==='settings'?[{value:{}}]:external?[{value:{telegramId:42}}]:[],notificationSend(){},
 sqlQuery(sql,params=[]){sqlCalls.push({sql,params});
  if(sql.includes('FROM blocked_relationship_cleanup'))return[];
  if(sql.includes("lock_key='telegram_campaign_backoff'"))return state.cooldown?[{exists:1}]:[];
  if(sql.startsWith('SELECT id,campaign_type'))return state.status==='completed'?[]:[{id:'campaign',campaign_type:kind,title:'New',body:'Body',payload_json:{onlineCount:2,tournamentId:'event'},action_url:null}];
  if(sql.startsWith('SELECT status,eligibility_mode FROM tournaments'))return[{status:'registration',eligibility_mode:'open'}];
  if(sql.startsWith('WITH chosen')){state.queued=true;state.cursor='user';return[{id:'campaign'}]}
  if(sql.startsWith('SELECT user_id FROM notification_campaign_deliveries'))return ['pending','failed'].includes(state.inbox)||['pending','failed'].includes(state.telegram)?[{user_id:'user'}]:[];
  if(sql.startsWith('WITH inserted')){if(failInbox){failInbox=false;throw new Error('temporary insert failure')}state.inbox='sent';if(state.inserted)return[];state.inserted++;return[{id:'notification'}]}
  if(sql.includes("telegram_status='uncertain'")){if(!['pending','failed'].includes(state.telegram))return[];state.telegram='uncertain';return[{user_id:'user'}]}
  throw new Error('Unexpected SQL '+sql);
 },sqlExec(sql){sqlCalls.push({sql,params:[]});
  if(sql.includes("VALUES('telegram_campaign_backoff'")){state.cooldown=true;return}
  if(sql.includes("SET telegram_status='pending'")){state.telegram='pending';return}
  if(sql.includes('attempts=attempts+1')){state.attempts++;if(state.inbox!=='sent')state.inbox='failed';if(state.telegram==='pending')state.telegram='failed';return}
  if(sql.includes("telegram_status='skipped'")){if(['pending','failed'].includes(state.telegram))state.telegram='skipped';return}
  if(sql.startsWith('UPDATE notification_campaigns c')){state.status=['pending','failed'].includes(state.inbox)||['pending','failed'].includes(state.telegram)?'in_progress':'completed';return}
  throw new Error('Unexpected SQL '+sql);
 }};
 return{nk,state,sqlCalls,sends:()=>sends};
}
test('campaign recipient retries after cursor advancement without duplicating the inbox',t=>{
 const f=campaignFixture(t,{failInbox:true});dispatchNotificationCampaigns(f.nk,logger);
 assert.equal(f.state.cursor,'user');assert.equal(f.state.inbox,'failed');assert.equal(f.state.status,'in_progress');
 dispatchNotificationCampaigns(f.nk,logger);dispatchNotificationCampaigns(f.nk,logger);
 assert.equal(f.state.inserted,1);assert.equal(f.state.status,'completed');
});
test('ambiguous external campaign result remains uncertain and is never automatically resent',t=>{
 const f=campaignFixture(t,{external:true});dispatchNotificationCampaigns(f.nk,logger);dispatchNotificationCampaigns(f.nk,logger);
 assert.equal(f.state.telegram,'uncertain');assert.equal(f.sends(),1);assert.equal(f.state.inserted,1);
});

test('PostgreSQL report admission rolls back quota on insert failure and concurrent duplicates consume one allowance',
 {skip:process.env.CONTENT_SQL_TESTS!=='1'},async t=>{
 const db=new Client();await db.connect();const schema='social_reliability_'+process.pid;
 await db.query('CREATE SCHEMA '+schema);await db.query('SET search_path TO '+schema+',public');
 t.after(async()=>{await db.query('DROP SCHEMA '+schema+' CASCADE');await db.end()});
 await db.query(`CREATE TABLE users(id uuid PRIMARY KEY,disable_time timestamptz);
 CREATE TABLE blocked_users(user_id uuid,blocked_user_id uuid,reason text,PRIMARY KEY(user_id,blocked_user_id));
 CREATE TABLE notifications(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid,type text,title text,body text,data jsonb,action_url text,is_read boolean,created_at timestamptz);
 CREATE UNIQUE INDEX notification_dedupe ON notifications(user_id,type,((data->>'campaignId')));
 CREATE TABLE notification_campaigns(id uuid PRIMARY KEY,campaign_type text,title text,body text,payload_json jsonb,action_url text,status text,cursor_user_id uuid,started_at timestamptz,updated_at timestamptz,created_at timestamptz DEFAULT now());
 CREATE TABLE runtime_locks(lock_key text PRIMARY KEY,owner text,expires_at timestamptz);
 CREATE TABLE storage(user_id uuid,collection text,key text,value jsonb);`);
 await db.query(fs.readFileSync(path.join(__dirname,'../../migrations/053_moderation_reports.sql'),'utf8'));
 await db.query(fs.readFileSync(path.join(__dirname,'../../migrations/067_notifications_social_reliability.sql'),'utf8'));
 const me=randomUUID(),other=randomUUID();await db.query('INSERT INTO users(id)VALUES($1),($2)',[me,other]);
 const params=[me,randomUUID(),'player','target-one',other,'spam',JSON.stringify({en:'Spam'}),'Note',JSON.stringify({target:{displayName:'Rival'}})];
 const sql='SELECT * FROM submit_report_receipt($1,$2,$3,$4,$5,$6,$7,$8,$9)';
 const peer=new Client();await peer.connect();await peer.query('SET search_path TO '+schema+',public');t.after(()=>peer.end());
 const receipts=await Promise.all([db.query(sql,params),peer.query(sql,params)]);
 assert.equal(receipts[0].rows[0].report_id,receipts[1].rows[0].report_id);
 assert.equal((await db.query('SELECT attempts FROM moderation_report_limits')).rows[0].attempts,1);
 assert.equal(receipts.filter(r=>!r.rows[0].duplicate).length,1);
 await assert.rejects(db.query(sql,[me,randomUUID(),'player','target-two',other,'spam','{}','x'.repeat(1001),'{}']),/check constraint/);
 assert.equal((await db.query('SELECT attempts FROM moderation_report_limits')).rows[0].attempts,1);
 await db.query('SELECT record_user_block($1,$2,NULL)',[me,other]);
 assert.equal((await db.query('SELECT count(*) FROM blocked_users')).rows[0].count,'1');
 assert.equal((await db.query('SELECT count(*) FROM blocked_relationship_cleanup')).rows[0].count,'1');
 // Capture production campaign enumeration SQL and execute it against real tables.
 const f=campaignFixture(t);dispatchNotificationCampaigns(f.nk,logger);
 const enumeration=f.sqlCalls.find(call=>call.sql.startsWith('WITH chosen')).sql;
 const campaign=randomUUID();await db.query("INSERT INTO notification_campaigns(id,status)VALUES($1,'pending')",[campaign]);
 await db.query("INSERT INTO runtime_locks VALUES('lock','owner',now()+interval '1 minute')");
 await db.query(enumeration,[campaign,10,'lock','owner']);
 assert.equal((await db.query('SELECT count(*) FROM notification_campaign_deliveries')).rows[0].count,'2');
 assert.equal((await db.query('SELECT enumeration_done FROM notification_campaigns')).rows[0].enumeration_done,true);
 // The newest event from friend 21 participates in the same bounded feed query.
 let feedSql,feedParams;const ids=Array.from({length:21},()=>randomUUID());
 friends.rpcGetFriendActivity({userId:me},logger,{friendsList:()=>({friends:ids.map(id=>({state:0,user:{id}}))}),sqlQuery:(sql,p)=>{feedSql=sql;feedParams=p;return[]}},'{}');
 for(let i=0;i<ids.length;i++)await db.query("INSERT INTO storage VALUES($1,'player_data','recent_activity',$2)",[ids[i],JSON.stringify({activities:[{id:String(i),timestamp:i+1,type:'streak'}]})]);
 const feed=await db.query(feedSql,feedParams);assert.equal(feed.rows.length,20);assert.equal(JSON.parse(feed.rows[0].activity).id,'20');
});

test('a confirmed Telegram rate limit stays retryable and pauses later campaign sends', t => {
 const f=campaignFixture(t,{external:true,rateLimited:true});
 dispatchNotificationCampaigns(f.nk,logger);
 assert.equal(f.state.telegram,'pending');assert.equal(f.state.cooldown,true);
 assert.equal(f.sends(),1);assert.equal(f.state.status,'in_progress');
 dispatchNotificationCampaigns(f.nk,logger);
 assert.equal(f.sends(),1,'another worker cycle respects the persisted cooldown');
 assert.equal(f.state.inserted,1,'the inbox is not duplicated on external retry');
 f.state.cooldown=false;
 dispatchNotificationCampaigns(f.nk,logger);
 assert.equal(f.sends(),2);
});

test('a slow Telegram call ends the batch before another recipient risks the HTTP deadline',t=>{
 let now=10000;t.mock.method(Date,'now',()=>now);
 const f=campaignFixture(t,{external:true});
 const query=f.nk.sqlQuery;
 f.nk.sqlQuery=(sql,args)=>sql.startsWith('SELECT user_id FROM notification_campaign_deliveries')?[{user_id:'one'},{user_id:'two'}]:query(sql,args);
 t.mock.method(telegram,'sendPushNotification',()=>{now+=10000;return false;});
 dispatchNotificationCampaigns(f.nk,logger);
 assert.equal(f.sqlCalls.filter(call=>call.sql.startsWith('WITH inserted')).length,1);
 assert.equal(f.state.attempts,0,'unclaimed recipients do not consume retry attempts');
});

test('Telegram distinguishes confirmed rate limits from ambiguous timeouts without logging the token',()=>{
 const messages=[],log={...logger,warn:m=>messages.push(m),error:m=>messages.push(m)};
 let result;
 const token='fixture-secret-do-not-log';
 const message={chat_id:42,text:'Fixture'};
 assert.equal(telegram.sendTelegramMessage({httpRequest:()=>({code:429,body:JSON.stringify({ok:false,error_code:429,parameters:{retry_after:9}})})},log,token,message,r=>result=r),false);
 assert.deepEqual(result,{status:'retry',retryAfterSeconds:9});
 result=undefined;
 assert.equal(telegram.sendTelegramMessage({httpRequest(){throw new Error('https://api.telegram.org/bot'+token+'/sendMessage')}},log,token,message,r=>result=r),false);
 assert.equal(result,undefined,'a transport failure never claims a safe retry');
 assert.ok(messages.every(m=>!m.includes(token)));
 assert.equal(telegram.sendTelegramMessage({httpRequest:()=>({code:200,body:'{"ok":true}'})},log,token,message,r=>result=r),true);
 assert.equal(result.status,'sent');
});

for (const [kind, localized] of [['online_threshold','Hamjamiyat faollashdi'],['category_new','Yangi kategoriya ishga tushdi'],['tournament_new','Yangi turnir ochildi']]) {
 for (const locale of ['en','uz']) test(kind + ' inbox copy uses ' + locale, t => {
  const fixture=campaignFixture(t,{kind});
  t.mock.method(telegram,'getUserLocale',()=>locale);
  dispatchNotificationCampaigns(fixture.nk,logger);
  const message=fixture.sqlCalls.find(c=>c.sql.startsWith('WITH inserted')).params;
  assert.equal(message[2],locale==='en'?'New':localized);
  assert.equal(JSON.parse(message[4]).title,message[2]);
  assert.equal(fixture.sends(),0);
 });
}
