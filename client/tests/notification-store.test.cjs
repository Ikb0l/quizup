const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const ts=require('typescript');
const zustand=require('zustand');
const compiled=ts.transpileModule(fs.readFileSync(require.resolve('../src/stores/notificationStore.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return{promise,resolve,reject}};
const flush=async()=>{for(let i=0;i<10;i++)await Promise.resolve()};
function fixture(handler){
 const exports={},calls=[],domainCalls=[],timers=new Map();let timerId=0;
 const nakama={rpc:(...args)=>{calls.push(args);return handler(...args);},setSocialEventCallbacks(){},onConnectionStateChange(){return()=>{};}};
 vm.runInNewContext(compiled,{exports,console:{error(){},warn(){}},setTimeout:fn=>{timers.set(++timerId,fn);return timerId;},clearTimeout:id=>timers.delete(id),
  require(id){if(id==='zustand')return zustand;if(id==='../lib/i18n')return{default:{t:key=>'localized '+key}};if(id.includes('nakama'))return{default:nakama};if(id==='./tournamentStore')return{useTournamentStore:{getState:()=>Object.fromEntries(['fetchTournaments','fetchMyTournaments','fetchCurrentTournamentAction','fetchSpectatorMatches','initiateReadyCheck','handleOpponentReady'].map(name=>[name,()=>{domainCalls.push(name);return Promise.resolve();}]))}};if(id==='./savedChallengeStore')return{useSavedChallengeStore:{getState:()=>({fetchList:async()=>{domainCalls.push('fetchList')}})}};if(id==='./gameStore')return{useGameStore:{getState:()=>({phase:'idle'})}};throw new Error(id);}
 });
 return{store:exports.useNotificationStore,calls,domainCalls,runTimers:async()=>{const queued=[...timers.values()];timers.clear();queued.forEach(fn=>fn());await flush();}};
}
const item=(id,isRead=false)=>({id,type:'system',title:id,body:null,data:null,actionUrl:null,isRead,createdAt:'2026-09-08T09:00:00.000000Z'});
const page=(items,count=items.filter(x=>!x.isRead).length,cursor=null)=>({notifications:items,unreadCount:count,nextCursor:cursor});
test('logout/reset prevents an old fetch from restoring another account inbox',async()=>{
 const pending=deferred();const {store}=fixture(()=>pending.promise);const task=store.getState().fetchNotifications();store.getState().reset();pending.resolve(page([item('old')]));await task;assert.equal(store.getState().notifications.length,0);assert.equal(store.getState().unreadCount,0);
});
test('request alerts use localized copy and coalesce duplicate native delivery signals', async()=>{
 const {store,runTimers,calls}=fixture(async()=>page([item('invite')]));
 for(const id of ['one','two'])store.getState().handleIncomingNotification({
   id,type:'friend_request',content:{inbox:true,fromUserId:'peer',deliveryId:'invite'}
 });
 assert.equal(store.getState().toasts.length,1);
 assert.equal(store.getState().toasts[0].title,'localized notifications.friendRequest');
 await runTimers();
 assert.equal(calls[0][0],'get_notifications');
 assert.equal(store.getState().unreadCount,1);
});
test('latest unread filter wins if earlier fetch completes last',async()=>{
 const a=deferred(),b=deferred();const {store}=fixture((_,p)=>p.unreadOnly?b.promise:a.promise);const first=store.getState().fetchNotifications(false),second=store.getState().fetchNotifications(true);b.resolve(page([item('unread')]));await second;a.resolve(page([item('read',true)]));await first;assert.equal(store.getState().notifications[0].id,'unread');
});
test('read requests cannot double-decrement and use the authoritative total',async()=>{
 const pending=deferred();const {store,calls}=fixture(id=>id==='mark_notification_read'?pending.promise:Promise.resolve(page([item('one',true)],6)));store.setState({notifications:[item('one')],unreadCount:7});
 const first=store.getState().markAsRead('one'),second=store.getState().markAsRead('one');pending.resolve({success:true,unreadCount:6});await Promise.all([first,second]);assert.equal(calls.filter(([id])=>id==='mark_notification_read').length,1);assert.equal(store.getState().unreadCount,6);
});
test('pagination replaces the visible page and realtime bursts use one bounded request',async()=>{
 let all=Array.from({length:60},(_,i)=>item(String(100-i).padStart(3,'0')));
 const {store,calls}=fixture((_,p)=>{
  const eligible=p.cursor?all.filter(row=>row.id<p.cursor):all;
  const rows=eligible.slice(0,p.limit);
  return Promise.resolve(page(rows,all.length,eligible.length>p.limit?rows.at(-1).id:null));
 });
 await store.getState().fetchNotifications();
 assert.equal(store.getState().notifications.length,20);
 await store.getState().nextPage();
 assert.equal(store.getState().pageIndex,1);
 assert.equal(store.getState().notifications[0].id,'080');
 all=[...Array.from({length:60},(_,i)=>item(String(160-i).padStart(3,'0'))),...all];
 const before=calls.length;
 await store.getState().fetchNotifications(false,{background:true});
 assert.equal(calls.length,before+1);
 assert.equal(store.getState().notifications.length,20);
 assert.equal(store.getState().notifications[0].id,'080');
 await store.getState().previousPage();
 assert.equal(store.getState().notifications[0].id,'160');
 assert.equal(store.getState().notifications.length,20);
});
test('pagination failure retains the page and retries its cursor; repeated cursors end the list',async()=>{
 let fail=true;
 const {store}=fixture((_,p)=> !p.cursor?Promise.resolve(page([item('new')],2,'cursor'))
  :fail?Promise.reject(new Error('offline')):Promise.resolve(page([item('old'),item('old')],2,'cursor')));
 await store.getState().fetchNotifications();await store.getState().nextPage();
 assert.equal(store.getState().pageIndex,0);assert.equal(store.getState().notifications[0].id,'new');
 fail=false;await store.getState().retry();
 assert.equal(store.getState().pageIndex,1);assert.equal(store.getState().notifications.length,1);
 assert.equal(store.getState().nextCursor,null);
});
test('a burst is coalesced, toasts are capped and stale replay does not produce alerts',async()=>{
 const {store,calls,runTimers}=fixture(()=>Promise.resolve(page([],0)));
 for(let i=0;i<100;i++)store.getState().handleIncomingNotification({id:String(i),type:'category_new',content:{categoryKey:'topic-'+i,title:'Topic '+i}});
 assert.equal(store.getState().toasts.length,3);
 await runTimers();assert.equal(calls.length,1);
 store.getState().handleIncomingNotification({id:'old',createdAt:'2020-01-01T00:00:00Z',type:'category_new',content:{title:'Old topic'}});
 assert.equal(store.getState().toasts.length,0);
});
test('transport retries with the same delivery id do not repeat a toast',async()=>{
 const {store}=fixture(()=>Promise.resolve(page([],0)));
 for(let i=0;i<4;i++)store.getState().handleIncomingNotification({id:String(i),type:'category_new',content:{deliveryId:'same',categoryKey:'tenses',title:'Tenses'}});
 assert.equal(store.getState().toasts.length,1);
 store.getState().removeToast(store.getState().toasts[0].id);
 store.getState().handleIncomingNotification({id:'another',type:'category_new',content:{deliveryId:'same',categoryKey:'tenses',title:'Tenses'}});
 assert.equal(store.getState().toasts.length,0);
});
test('failed mark-read preserves unread state and retries the failed action',async()=>{
 let fail=true;const {store,calls}=fixture(id=>id==='mark_notification_read'?(fail?Promise.reject(new Error('offline')):Promise.resolve({success:true,unreadCount:0})):Promise.resolve(page([item('a',true)],0)));
 store.setState({notifications:[item('a')],unreadCount:1});assert.equal(await store.getState().markAsRead('a'),false);assert.equal(store.getState().notifications[0].isRead,false);assert.equal(store.getState().unreadCount,1);
 fail=false;await store.getState().retry();assert.equal(store.getState().notifications[0].isRead,true);assert.equal(calls.filter(([id])=>id==='mark_notification_read').length,2);
});
test('transport notification ids never become inbox ids or inflate badges on replay',async()=>{
 const {store,runTimers,calls}=fixture(()=>Promise.resolve(page([item('database-id',true)],0)));store.setState({notifications:[item('database-id',true)],unreadCount:0});
 const event={id:'transport-id',type:'system',content:{inbox:true,title:'Event'}};store.getState().handleIncomingNotification(event);store.getState().handleIncomingNotification(event);
 assert.equal(store.getState().unreadCount,0);assert.equal(store.getState().notifications.length,1);await runTimers();assert.equal(store.getState().notifications[0].id,'database-id');assert.equal(calls.length,1);
});
test('reset cancels queued realtime refreshes and ignores pending read results',async()=>{
 const pending=deferred();const {store,runTimers,calls}=fixture(()=>pending.promise);store.setState({notifications:[item('old')],unreadCount:1});
 const task=store.getState().markAsRead('old');store.getState().handleIncomingNotification({id:'event',type:'system',content:{inbox:true}});store.getState().reset();pending.resolve({success:true,unreadCount:9});await task;await runTimers();assert.equal(store.getState().unreadCount,0);assert.equal(store.getState().notifications.length,0);assert.equal(calls.length,1);
});
test('a fetch begun before a read write cannot resurrect unread state',async()=>{
 const stale=deferred();const {store}=fixture(id=>id==='get_notifications'?stale.promise:Promise.resolve({success:true,unreadCount:0}));store.setState({notifications:[item('a')],unreadCount:1});
 const fetch=store.getState().fetchNotifications();await store.getState().markAsRead('a');stale.resolve(page([item('a')],1));await fetch;assert.equal(store.getState().notifications[0].isRead,true);assert.equal(store.getState().unreadCount,0);
});
test('background unread refresh removes notifications read in another session',async()=>{
 const {store}=fixture(()=>Promise.resolve(page([],0)));store.setState({notifications:[item('a')],unreadOnly:true,unreadCount:1,nextCursor:'old'});await store.getState().fetchNotifications(true,{background:true});assert.equal(store.getState().notifications.length,0);assert.equal(store.getState().nextCursor,null);
});
test('switching filter during a read write refreshes the requested filter afterwards',async()=>{
 const pending=deferred();const {store,runTimers,calls}=fixture(id=>id==='mark_notification_read'?pending.promise:Promise.resolve(page([item('b')],1)));
 store.setState({notifications:[item('a'),item('b')],unreadCount:2});const task=store.getState().markAsRead('a');await store.getState().fetchNotifications(true);pending.resolve({success:true,unreadCount:1});await task;await runTimers();assert.equal(calls.at(-1)[1].unreadOnly,true);assert.equal(store.getState().notifications[0].id,'b');
});

test('replayed tournament events coalesce domain reads and cannot open stale ready checks',async()=>{
 const {store,calls,domainCalls,runTimers}=fixture(()=>Promise.resolve(page([],0)));
 for(let i=0;i<50;i++)store.getState().handleIncomingNotification({id:'old-'+i,type:'tournament_ready_check',createdAt:'2020-01-01T00:00:00Z',content:{tournamentId:'tournament',matchId:'match'}});
 assert.equal(store.getState().toasts.length,0);assert.deepEqual(domainCalls,[]);
 await runTimers();assert.equal(calls.length,1);
 assert.deepEqual(domainCalls,['fetchTournaments','fetchMyTournaments','fetchCurrentTournamentAction','fetchSpectatorMatches']);
});
