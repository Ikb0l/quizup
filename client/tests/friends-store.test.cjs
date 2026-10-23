const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const ts=require('typescript');
const zustand=require('zustand');
const compiled=ts.transpileModule(fs.readFileSync(require.resolve('../src/stores/friendsStore.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
function fixture(){
 const exports={};let owner='A';let resolveOld;
 const nk={getSession:()=>({user_id:owner}),rpc:()=> owner==='A'?new Promise(resolve=>{resolveOld=resolve}):Promise.resolve({friends:[{userId:'B-friend',username:'B friend',online:false}]})};
 vm.runInNewContext(compiled,{exports,setTimeout,clearTimeout,setInterval,clearInterval,console:{error(){}},require(id){
  if(id==='zustand')return zustand;
  if(id.includes('/nakama'))return{default:nk};
  if(id.includes('/notifications'))return{notifyIfAllowed(){}};
  if(id.endsWith('Store')){const name=id.split('/').at(-1);return{['use'+name[0].toUpperCase()+name.slice(1)]:{getState:()=>({})}};}
  throw new Error(id);
 }});
 return {store:exports.useFriendsStore,switchOwner:()=>{owner='B'},resolveOld:data=>resolveOld(data)};
}
test('cleanup clears private lists and ignores a previous account response after the next account loads',async()=>{
 const {store,switchOwner,resolveOld}=fixture();
 store.setState({incomingRequests:[{userId:'A-private'}],blockedUsers:[{id:'A-blocked'}],searchResults:[{id:'A-search'}]});
 const pending=store.getState().fetchFriends();store.getState().cleanup();switchOwner();
 await store.getState().fetchFriends();resolveOld({friends:[{userId:'A-friend'}]});await pending;
 assert.equal(store.getState().friends[0].id,'B-friend');
 for(const key of ['incomingRequests','blockedUsers','searchResults'])assert.equal(store.getState()[key].length,0);
});
function challengeFixture(){
 const exports={}, pending=[];let callbacks={};const joined=[];
 const game={phase:'idle',matchId:null,queueAllInCategory:true,queueSubcategories:[],matchCategory:null,
  joinDirectMatch:async id=>joined.push(id)};
 const nk={getSession:()=>({user_id:'owner'}),setSocialEventCallbacks:value=>{callbacks=value},
  followUsers:async()=>{},rpc:()=>new Promise(resolve=>pending.push(resolve)),
  declineChallenge:()=>new Promise(resolve=>pending.push(resolve))};
 vm.runInNewContext(compiled,{exports,setTimeout,clearTimeout,setInterval,clearInterval,console:{error(){}},require(id){
  if(id==='zustand')return zustand;
  if(id.includes('/nakama'))return{default:nk};
  if(id.includes('/notifications'))return{notifyIfAllowed(){}};
  if(id.endsWith('Store')){const name=id.split('/').at(-1);return{['use'+name[0].toUpperCase()+name.slice(1)]:
   name==='gameStore'?{getState:()=>game,setState(){}}:{getState:()=>({})}};}
  throw new Error(id);
 }});
 return {store:exports.useFriendsStore,pending,joined,get callbacks(){return callbacks}};
}
test('old challenge events cannot clear or join across a newer outgoing invitation',async()=>{
 const context=challengeFixture();const {store,pending,joined}=context;
 store.getState().subscribeToPresence();
 const callbacks=context.callbacks;
 const first=store.getState().challengeFriend('friend-A');
 callbacks.onChallengeAccepted({challengeId:'A',matchId:'match-A'});
 pending.shift()({challengeId:'A',expiresAt:Date.now()+60000});await first;
 assert.deepEqual(joined,['match-A']);
 const second=store.getState().challengeFriend('friend-B');
 pending.shift()({challengeId:'B',expiresAt:Date.now()+60000});await second;
 callbacks.onChallengeDeclined({challengeId:'A'});
 callbacks.onChallengeAccepted({challengeId:'A',matchId:'obsolete'});
 assert.equal(store.getState().outgoingChallengeId,'B');
 assert.deepEqual(joined,['match-A']);
 callbacks.onChallengeAccepted({challengeId:'B',matchId:'match-B'});
 assert.deepEqual(joined,['match-A','match-B']);
 store.getState().cleanup();
});
test('a late decline of one incoming invitation leaves its replacement visible',async()=>{
 const {store,pending}=challengeFixture();
 store.setState({pendingChallenge:{challengeId:'A',expiresAt:Date.now()+60000}});
 const declining=store.getState().declineChallenge();
 store.setState({pendingChallenge:{challengeId:'B',expiresAt:Date.now()+60000}});
 pending.shift()();await declining;
 assert.equal(store.getState().pendingChallenge.challengeId,'B');
 store.getState().cleanup();
});
test('a friend removed after a list request cannot reappear from that stale response',async()=>{
 const {store,pending}=challengeFixture();
 store.setState({friends:[{id:'removed',username:'Removed',online:false,mmr:1000}]});
 const loading=store.getState().fetchFriends();
 const removing=store.getState().removeFriend('removed');
 pending[1]({success:true});await removing;
 pending[0]({friends:[{userId:'removed',username:'Removed',online:false,mmr:1000}]});await loading;
 assert.deepEqual(store.getState().friends,[]);
 assert.equal(store.getState().isLoading,false);
});

test('search pagination reaches later users and preserves distinct results',async()=>{
 const exports={}, calls=[];
 const nk={getSession:()=>({user_id:'owner'}),rpc:async(id,args)=>{
  calls.push({id,args});
  return args.cursor?{users:[{userId:'first',username:'first'},{userId:'later',username:'later'}],nextCursor:null}
   :{users:[{userId:'first',username:'first'}],nextCursor:'10'};
 }};
 vm.runInNewContext(compiled,{exports,setTimeout,clearTimeout,setInterval,clearInterval,console:{error(){}},require(id){
  if(id==='zustand')return zustand;
  if(id.includes('/nakama'))return{default:nk};
  if(id.includes('/notifications'))return{notifyIfAllowed(){}};
  if(id.endsWith('Store')){const name=id.split('/').at(-1);return{['use'+name[0].toUpperCase()+name.slice(1)]:{getState:()=>({})}};}
  throw new Error(id);
 }});
 const store=exports.useFriendsStore;
 await store.getState().searchUsers('fi');
 await store.getState().loadMoreSearchUsers();
 assert.deepEqual(Array.from(store.getState().searchResults,item=>item.id),['first','later']);
 assert.equal(store.getState().searchNextCursor,null);
 assert.equal(calls[1].args.cursor,'10');
});

test('friend activity keeps distinct legacy events, coalesces requests and exposes retry state',async()=>{
 const exports={},pending=[];
 vm.runInNewContext(compiled,{exports,setTimeout,clearTimeout,setInterval,clearInterval,console:{error(){}},require(id){
  if(id==='zustand')return zustand;
  if(id.includes('/nakama'))return{default:{getSession:()=>({user_id:'owner'}),rpc:()=>new Promise((resolve,reject)=>pending.push({resolve,reject}))}};
  if(id.includes('/notifications'))return{notifyIfAllowed(){}};
  if(id.endsWith('Store')){const name=id.split('/').at(-1);return{['use'+name[0].toUpperCase()+name.slice(1)]:{getState:()=>({})}};}
  throw new Error(id);
 }});
 const store=exports.useFriendsStore;
 const first=store.getState().fetchActivityFeed();await store.getState().fetchActivityFeed();assert.equal(pending.length,1);
 const event={userId:'friend',type:'match_win',timestamp:100,data:{category:'science'}};
 pending.shift().resolve({activities:[event,event,{...event,timestamp:200},{...event,type:'perfect_game'}]});await first;
 assert.equal(store.getState().activityFeed.length,3);assert.equal(store.getState().activityFeed[0].metadata.category,'science');
 const failed=store.getState().fetchActivityFeed();pending.shift().reject(new Error('offline'));await failed;
 assert.equal(store.getState().activityError,true);assert.equal(store.getState().activityFeed.length,3);
 const retry=store.getState().fetchActivityFeed();pending.shift().resolve({activities:[]});await retry;assert.equal(store.getState().activityError,false);
 const old=store.getState().fetchActivityFeed();store.getState().cleanup();pending.shift().resolve({activities:[event]});await old;
 assert.equal(store.getState().activityFeed.length,0);assert.equal(store.getState().activityLoading,false);
});

for (const kind of ['requests', 'blocked']) test(`${kind} polls cannot restore rows after a successful mutation`, async () => {
 const {store,pending}=challengeFixture();
 const isRequests=kind==='requests';
 store.setState(isRequests?{outgoingRequests:[{userId:'peer'}]}:{blockedUsers:[{id:'peer'}]});
 const loading=isRequests?store.getState().fetchRequests():store.getState().fetchBlockedUsers();
 const changing=isRequests?store.getState().rejectRequest('peer'):store.getState().unblockUser('peer');
 pending[1]({success:true});await changing;
 pending[0](isRequests?{incoming:[],outgoing:[{userId:'peer'}]}:{blockedUsers:[{userId:'peer'}]});await loading;
 assert.equal(store.getState()[isRequests?'outgoingRequests':'blockedUsers'].length,0);
 assert.equal(store.getState().isLoading,false);
});
for (const kind of ['requests', 'blocked']) test(`${kind} polls keep the newest response when requests finish out of order`, async () => {
 const {store,pending}=challengeFixture(),isRequests=kind==='requests';
 const load=()=>isRequests?store.getState().fetchRequests():store.getState().fetchBlockedUsers();
 const one=load(),two=load();
 pending[1](isRequests?{incoming:[],outgoing:[]}:{blockedUsers:[]});await two;
 pending[0](isRequests?{incoming:[],outgoing:[{userId:'old'}]}:{blockedUsers:[{userId:'old'}]});await one;
 assert.equal(store.getState()[isRequests?'outgoingRequests':'blockedUsers'].length,0);
});
test('a stale cancel reconciles the newly accepted friendship without removing it',async()=>{
 const {store,pending}=challengeFixture();store.setState({outgoingRequests:[{userId:'peer'}]});
 const changing=store.getState().rejectRequest('peer');pending[0]({success:true,alreadyFriends:true});await changing;
 assert.equal(store.getState().outgoingRequests.length,0);assert.equal(pending.length,2);
 pending[1]({friends:[{userId:'peer',username:'Peer'}]});await new Promise(resolve=>setImmediate(resolve));
 assert.equal(store.getState().friends[0].id,'peer');
});
test('blocked list keeps customized avatar data',async()=>{
 const {store,pending}=challengeFixture();const loading=store.getState().fetchBlockedUsers();
 pending[0]({blockedUsers:[{userId:'peer',username:'Peer',avatarUrl:'custom-avatar',blockedAt:1}]});await loading;
 assert.equal(store.getState().blockedUsers[0].avatarUrl,'custom-avatar');
});
