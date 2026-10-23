const test = require('node:test');
const assert = require('node:assert/strict');
const { rpcGetMatchHistory, rpcGetDetailedProfile } = require('../../build/main/rpc-core.js');
const logger = { error() {}, warn() {}, info() {}, debug() {} };

test('explicit profile/history user IDs cannot bypass authentication', () => {
  for (const rpc of [rpcGetMatchHistory, rpcGetDetailedProfile]) {
    assert.throws(() => rpc({}, logger, {
      storageRead() { assert.fail('read private history before authentication'); },
      accountGetId() { assert.fail('read private profile before authentication'); },
    }, JSON.stringify({ userId: '6e9b9b96-2ff5-44d9-8094-9fb56254617a' })), /Authentication required/);
  }
});

test('canonical blocks deny private history and details while native friendship cleanup is pending',()=>{
 for(const rpc of [rpcGetMatchHistory,rpcGetDetailedProfile])for(const direction of ['viewer','owner']){
  let blockChecked=false;
  const nk={sqlQuery(sql,args){assert.match(sql,/blocked_users/);assert.deepEqual(args,['viewer','owner']);blockChecked=true;return[{direction}]},
   friendsList(){return{friends:[{state:0,user:{id:'owner'}}]}},
   storageRead(){assert.fail('read private data through a canonical block')},accountGetId(){assert.fail('read private account through a canonical block')}};
  assert.throws(()=>rpc({userId:'viewer'},logger,nk,JSON.stringify({userId:'owner'})),/Forbidden/);assert.equal(blockChecked,true);
 }
});
test('private history and profile access fail closed when the canonical block lookup fails',()=>{
 for(const rpc of [rpcGetMatchHistory,rpcGetDetailedProfile])assert.throws(()=>rpc({userId:'viewer'},logger,{
  sqlQuery(){throw Error('Database unavailable')},friendsList(){return{friends:[{user:{id:'owner'}}]}},
  storageRead(){assert.fail('private read on failed permission lookup')},accountGetId(){assert.fail('private account read on failed permission lookup')}
 },JSON.stringify({userId:'owner'})),/Database unavailable/);
});

test('a committed block denies private reads even when the native friend deletion fails',()=>{
 const {rpcBlockUser}=require('../../build/features/block.js');let blocked=false,cleanupFailed=false;
 const nk={sqlQuery(sql){
  if(sql.includes('record_user_block')){blocked=true;return[{}]}
  if(sql.includes('FROM blocked_relationship_cleanup'))return[{user_id:'owner',blocked_user_id:'viewer'}];
  if(sql.includes('FROM blocked_users'))return blocked?[{blocked:1}]:[];
  assert.fail('Unexpected query: '+sql);
 },sqlExec(){},friendsDelete(){cleanupFailed=true;throw Error('Native projection unavailable')},
 friendsList(){return{friends:[{state:0,user:{id:'owner'}}]}},
 storageRead(){assert.fail('read blocked private history')},accountGetId(){assert.fail('read blocked private profile')}};
 assert.equal(JSON.parse(rpcBlockUser({userId:'owner'},logger,nk,JSON.stringify({userId:'viewer'}))).success,true);
 assert.equal(cleanupFailed,true);
 for(const rpc of [rpcGetMatchHistory,rpcGetDetailedProfile])assert.throws(()=>rpc({userId:'viewer'},logger,nk,JSON.stringify({userId:'owner'})),/Forbidden/);
});
