const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const vm=require('node:vm');const ts=require('typescript');
const source=fs.readFileSync(require('node:path').join(__dirname,'../src/components/tournament/invitationAction.ts'),'utf8');const exportsValue={};vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:exportsValue});
const {reconcileInvitationAction}=exportsValue;
test('lost accept/check-in responses refresh authoritative status and suppress a false failure after the deadline',async()=>{
 for(const [action,status] of [['accept','accepted'],['check_in','checked_in'],['check_in','waitlisted'],['decline','declined']]){
  let latest,reads=0;const result=await reconcileInvitationAction({action,request:async()=>{throw Error('Response timeout');},refresh:async()=>{reads++;latest=status;},isCurrent:()=>true,readStatus:()=>latest});assert.equal(reads,1);assert.equal(result.error,null);
 }
});
test('account or event changes prevent stale refresh and state updates',async()=>{
 let owner='old',resolve,refreshes=0;const request=new Promise(done=>{resolve=done;});
 const running=reconcileInvitationAction({action:'accept',request:()=>request,refresh:async()=>{refreshes++;},isCurrent:()=>owner==='old',readStatus:()=>undefined});owner='new';resolve();assert.equal(await running,undefined);assert.equal(refreshes,0);
});
test('owner changes during refresh discard its completion; real admission failures remain visible',async()=>{
 let current=true;const discarded=await reconcileInvitationAction({action:'check_in',request:async()=>{},refresh:async()=>{current=false;},isCurrent:()=>current,readStatus:()=> 'checked_in'});assert.equal(discarded,undefined);
 const failure=Error('Invitation expired');const rejected=await reconcileInvitationAction({action:'accept',request:async()=>{throw failure;},refresh:async()=>{},isCurrent:()=>true,readStatus:()=> 'expired'});assert.equal(rejected.error,failure);
});
