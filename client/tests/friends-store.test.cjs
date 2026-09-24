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
