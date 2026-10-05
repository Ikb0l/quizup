const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const vm=require('node:vm');const ts=require('typescript');
const exportsObject={};vm.runInNewContext(ts.transpileModule(fs.readFileSync(require.resolve('../src/components/activity/notificationDestination.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:exportsObject});
const resolve=n=>JSON.parse(JSON.stringify(exportsObject.notificationDestination(n)));
const id='45ea13cb-4cb4-48d5-8a6b-4de0d0da38b4';
test('current payload and legacy internal tournament URLs open the event',()=>{
 assert.deepEqual(resolve({type:'system',data:{tournamentId:id}}),{kind:'tournament',id});
 for(const path of ['/tournament/','/tournaments/','#/tournaments/'])assert.deepEqual(resolve({type:'system',actionUrl:path+id}),{kind:'tournament',id});
});
test('topic, people, profile, season and ranking events lead to existing screens',()=>{
 for(const [notification,target] of [[{type:'category_new',data:{categoryKey:'tenses'}},{kind:'topic',id:'tenses'}],[{type:'friend_request'},{kind:'people'}],[{type:'friend_accepted',data:{fromUserId:id}},{kind:'player',id}],[{type:'season_start'},{kind:'season'}],[{type:'rank_up'},{kind:'rankings'}],[{type:'match_result'},{kind:'profile'}]])assert.deepEqual(resolve(notification),target);
});
test('untrusted URLs and malformed ids never become executable navigation',()=>{
 for(const actionUrl of ['javascript:alert(1)','https://elsewhere.test/tournament/'+id,'/tournaments/bad-id'])assert.equal(resolve({type:'system',actionUrl}),null);
 assert.equal(resolve({type:'system',data:{tournamentId:'not-an-id'}}),null);
});

test('community events route only validated post IDs and optional comment anchors',()=>{
 const commentId='11111111-1111-4111-8111-111111111111';
 assert.deepEqual(resolve({type:'community',data:{postId:id,commentId}}),{kind:'community',id,commentId});
 assert.deepEqual(resolve({type:'community_reply',data:{postId:id,commentId:'bad'}}),{kind:'community',id});
 assert.equal(resolve({type:'community',data:{postId:'javascript:alert(1)'}}),null);
});
test('saved challenge notifications resolve the exact challenge and reject untrusted URLs',()=>{
 assert.deepEqual(resolve({type:'saved_challenge_invitation',data:{challengeId:id}}),{kind:'challenge',id});
 assert.deepEqual(resolve({type:'saved_challenge_completed',data:{challengeId:id}}),{kind:'challenge',id});
 assert.deepEqual(resolve({type:'system',actionUrl:'/challenges/'+id}),{kind:'challenge',id});
 assert.equal(resolve({type:'saved_challenge_invitation',data:{challengeId:'bad'}}),null);
 assert.equal(resolve({type:'system',actionUrl:'https://elsewhere.test/challenges/'+id}),null);
});
