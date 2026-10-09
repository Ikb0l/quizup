const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {Pool}=require('pg');
const {reliabilityTestConnection}=require('./helpers/test-database.cjs');
const {rpcGetNotifications,rpcMarkNotificationRead}=require('../../build/features/notifications.js');
const logger={info(){},warn(){},error(){}};
test('notification pagination and read state against local PostgreSQL', {skip:process.env.RELIABILITY_SQL_TESTS!=='1'},async t=>{
 const schema='notification_qa_'+randomUUID().replaceAll('-','');
 const pool=new Pool(reliabilityTestConnection({max:2,options:'-c search_path='+schema+',public'}));
 try {
  await pool.query('CREATE SCHEMA '+schema);
  await pool.query(`CREATE TABLE notifications(id uuid PRIMARY KEY, user_id uuid,type text,title text,body text,data jsonb,action_url text,is_read boolean DEFAULT false,created_at timestamptz,expires_at timestamptz,read_at timestamptz)`);
  // Capture the RPC's database calls, execute each once, then feed their real rows
  // back through the production response mapper. No independent SQL reimplementation.
  async function rpc(fn,user,payload={}){
   const plan=[];const capture={sqlQuery:(sql,params=[])=>{plan.push({sql,params});return[];},sqlExec:(sql,params=[])=>{plan.push({sql,params});}};
   fn({userId:user},logger,capture,JSON.stringify(payload));
   const results=[];for(const q of plan)results.push(await pool.query(q.sql,q.params));
   let index=0;const replay=(sql,params=[])=>{assert.equal(sql,plan[index].sql);assert.deepEqual(params,plan[index].params);return results[index++].rows;};
   return JSON.parse(fn({userId:user},logger,{sqlQuery:replay,sqlExec:replay},JSON.stringify(payload)));
  }
  const user=randomUUID(),other=randomUUID();
  const ids=Array.from({length:7},()=>randomUUID());
  for(let i=0;i<ids.length;i++)await pool.query(`INSERT INTO notifications VALUES($1,$2,'system','Test','Body',$3,NULL,false,$4,NULL,NULL)`,[ids[i],user,{topic:'tenses'},i<5?'2026-09-08T09:00:00.123456Z':'2026-09-07T09:00:00.123455Z']);
  const foreign=randomUUID(),expired=randomUUID();
  await pool.query("INSERT INTO notifications(id,user_id,type,title,is_read,created_at) VALUES($1,$2,'system','Other',false,now())",[foreign,other]);
  await pool.query("INSERT INTO notifications(id,user_id,type,title,is_read,created_at,expires_at) VALUES($1,$2,'system','Expired',false,now(),now()-interval '1 second')",[expired,user]);
  await t.test('stable cursor handles timestamp ties and a newer insertion without gaps or duplicates',async()=>{
   const first=await rpc(rpcGetNotifications,user,{limit:2});assert.equal(first.notifications.length,2);assert.equal(first.unreadCount,7);assert.equal(first.notifications[0].createdAt,'2026-09-08T09:00:00.123456Z');assert.deepEqual(first.notifications[0].data,{topic:'tenses'});
   const newcomer=randomUUID();await pool.query("INSERT INTO notifications(id,user_id,type,title,is_read,created_at) VALUES($1,$2,'system','New',false,now()+interval '1 day')",[newcomer,user]);
   const seen=first.notifications.map(n=>n.id);let cursor=first.nextCursor;
   while(cursor){const next=await rpc(rpcGetNotifications,user,{limit:2,cursor});seen.push(...next.notifications.map(n=>n.id));cursor=next.nextCursor;}
   assert.equal(new Set(seen).size,7);assert.deepEqual([...seen].sort(),[...ids].sort());
  });
  await t.test('unread selection scans the whole inbox and read acknowledgement returns its total',async()=>{
   const initial=await rpc(rpcGetNotifications,user,{limit:1});assert.equal(initial.unreadCount,8);
   const read=await rpc(rpcMarkNotificationRead,user,{notificationId:ids[0]});assert.equal(read.unreadCount,7);
   const again=await rpc(rpcMarkNotificationRead,user,{notificationId:ids[0]});assert.equal(again.unreadCount,7);
   let cursor=null,seen=[];do{const next=await rpc(rpcGetNotifications,user,{limit:2,unreadOnly:true,...(cursor?{cursor}:{})});seen.push(...next.notifications);cursor=next.nextCursor;}while(cursor);
   assert.equal(seen.length,7);assert.equal(seen.some(n=>n.isRead||n.id===expired||n.id===foreign),false);
  });
  await t.test('another user notification cannot be marked read; mark-all is scoped and idempotent',async()=>{
   await rpc(rpcMarkNotificationRead,user,{notificationId:foreign});assert.equal((await pool.query('SELECT is_read FROM notifications WHERE id=$1',[foreign])).rows[0].is_read,false);
   assert.equal((await rpc(rpcMarkNotificationRead,user,{all:true})).unreadCount,0);
   assert.equal((await rpc(rpcMarkNotificationRead,user,{all:true})).unreadCount,0);
   assert.equal((await rpc(rpcGetNotifications,other)).unreadCount,1);
  });
  await t.test('malformed cursors fail clearly and unauthenticated calls never reach the database',async()=>{
   for(const cursor of ['invalid',JSON.stringify({id:ids[0],createdAt:'not a date'}),JSON.stringify({id:'bad-id',createdAt:'2026-09-08T09:00:00.000000Z'})])await assert.rejects(rpc(rpcGetNotifications,user,{cursor}),/Invalid notification cursor/);
   assert.throws(()=>rpcGetNotifications({},logger,{sqlQuery(){assert.fail('unauthorized database access');}},'{}'),/Authentication required/);
  });
  await t.test('existing system season notifications return typed events and direct Finals links',async()=>{
   const recipient=randomUUID(),seasonId=randomUUID();
   for(const type of ['season_start','season_result','season_reward','season_championship_invitation','unrecognized_event']){
    await pool.query("INSERT INTO notifications(id,user_id,type,title,body,data,action_url,created_at) VALUES($1,$2,'system','Old title','Old body',$3,$4,now())",
     [randomUUID(),recipient,{type,seasonId,titleKey:'championship.promotionNotificationTitle'},'/season/'+seasonId]);
   }
   const result=await rpc(rpcGetNotifications,recipient);
   assert.equal(result.unreadCount,5);
   for(const item of result.notifications){
    assert.equal(item.type,item.data.type==='unrecognized_event'?'system':item.data.type);
    assert.equal(item.actionUrl,'/season/'+seasonId+(item.type==='season_championship_invitation'?'?tab=championship':''));
    assert.equal(item.data.titleKey,'championship.promotionNotificationTitle');
   }
  });
 } finally {await pool.query('DROP SCHEMA IF EXISTS '+schema+' CASCADE');await pool.end();}
});
