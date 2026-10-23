const test=require('node:test');
const assert=require('node:assert/strict');
const {rpcChallengeFriend,rpcRejectFriendRequest}=require('../../build/main/friends.js');
const {rpcGetBlockedUsers}=require('../../build/features/block.js');
const config=require('../../build/main/config.js');
const notifications=require('../../build/features/notifications.js');
const {TelegramBot}=require('../../build/telegram-bot.js');
const logger={info(){},warn(){},error(){}};

test('live challenge uses saved public name and explicit avatar removal in socket and inbox payloads',t=>{
 t.mock.method(config,'isValidCategoryFromDb',()=>true);
 t.mock.method(notifications,'shouldStoreNotification',()=>true);
 t.mock.method(notifications,'shouldSendRealtimeNotification',()=>true);
 t.mock.method(TelegramBot,'sendChallengeNotification',()=>{});
 const delivered=[],stored=[],reads=[];
 const nk={accountGetId:()=>({user:{userId:'owner',username:'handle',displayName:'Account name',avatarUrl:'old-account-avatar'}}),
  sqlQuery(sql){return sql.includes('INSERT INTO pending_challenges')?[{id:'challenge'}]:[]},
  sqlExec(sql,args){if(sql.includes('INSERT INTO notifications'))stored.push(JSON.parse(args[3]));},
  friendsList:()=>({friends:[{state:0,user:{id:'peer'}}]}),
  storageRead(requests){reads.push(...requests);return requests[0].key==='game_state'?[]:[
   {key:'telegram',value:{firstName:'Old Telegram',photoUrl:'old-provider-avatar'}},
   {key:'profile_overrides',value:{displayName:'Chosen public name',avatarUrl:''}}];},
  notificationsSend:rows=>delivered.push(...rows)};
 rpcChallengeFriend({userId:'owner',username:'handle'},logger,nk,JSON.stringify({userId:'peer',category:'topic'}));
 assert.ok(reads.some(row=>row.key==='profile_overrides'));assert.equal(delivered.length,1);assert.equal(stored.length,1);
 for(const payload of [delivered[0].content,stored[0]]){assert.equal(payload.fromDisplayName,'Chosen public name');assert.equal(payload.fromAvatarUrl,'');}
});
test('blocked list applies the shared custom and provider avatar policies',()=>{
 const base={blocked_user_id:'peer',username:'handle',display_name:'Account name',avatar_url:'old-account-avatar',blocked_at:'2026-10-23T00:00:00Z',telegram:JSON.stringify({firstName:'Old Telegram',photoUrl:'provider-avatar'})};
 const result=JSON.parse(rpcGetBlockedUsers({userId:'owner'},logger,{sqlQuery(sql){
  assert.match(sql,/profile_overrides/);return[
   {...base,overrides:JSON.stringify({displayName:'Chosen public name',avatarUrl:''})},
   {...base,blocked_user_id:'another',overrides:JSON.stringify({displayName:'Another',avatarUrl:'custom-avatar'})},
   {...base,blocked_user_id:'provider',overrides:JSON.stringify({avatarMode:'telegram',avatarUrl:'old-custom-avatar'})}];
 }},'{}')).blockedUsers;
 assert.deepEqual(result.map(row=>[row.displayName,row.avatarUrl]),[['Chosen public name',''],['Another','custom-avatar'],['Account name','provider-avatar']]);
});
test('request cancellation delegates atomically and never calls unconditional native friend removal',()=>{
 const result=JSON.parse(rpcRejectFriendRequest({userId:'owner'},logger,{
  sqlQuery(sql,args){assert.match(sql,/cancel_player_friend_request/);assert.deepEqual(args,['owner','peer']);return[{result:JSON.stringify({success:true,alreadyFriends:true})}]},
  friendsDelete(){assert.fail('must not delete accepted friendship')}
 },JSON.stringify({userId:'peer'})));
 assert.equal(result.alreadyFriends,true);
});
