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
