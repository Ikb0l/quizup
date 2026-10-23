const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const vm=require('node:vm');const ts=require('typescript');
const exportsObject={};vm.runInNewContext(ts.transpileModule(fs.readFileSync(require.resolve('../src/components/activity/notificationDestination.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:exportsObject,URL});
const resolve=n=>JSON.parse(JSON.stringify(exportsObject.notificationDestination(n)));
const id='45ea13cb-4cb4-48d5-8a6b-4de0d0da38b4';
test('current payload and legacy internal tournament URLs open the event',()=>{
 assert.deepEqual(resolve({type:'system',data:{tournamentId:id}}),{kind:'tournament',id});
 for(const path of ['/tournament/','/tournaments/','#/tournaments/'])assert.deepEqual(resolve({type:'system',actionUrl:path+id}),{kind:'tournament',id});
});
test('topic, people, profile, season and ranking events lead to existing screens',()=>{
 for(const [notification,target] of [[{type:'category_new',data:{categoryKey:'tenses'}},{kind:'topic',id:'tenses'}],[{type:'friend_request'},{kind:'people',tab:'requests'}],[{type:'friend_accepted',data:{fromUserId:id}},{kind:'player',id}],[{type:'season_start'},{kind:'season'}],[{type:'rank_up'},{kind:'rankings'}],[{type:'match_result'},{kind:'match'}]])assert.deepEqual(resolve(notification),target);
});
test('untrusted URLs and malformed ids never become executable navigation',()=>{
 for(const actionUrl of ['javascript:alert(1)','https://elsewhere.test/tournament/'+id,'/tournaments/bad-id'])assert.equal(resolve({type:'system',actionUrl}),null);
 assert.equal(resolve({type:'system',data:{tournamentId:'not-an-id'}}),null);
});

test('announcement links preserve exact IDs and reject malformed or external destinations',()=>{
 assert.deepEqual(resolve({type:'announcement',data:{announcementId:id}}),{kind:'announcement',id});
 assert.deepEqual(resolve({type:'system',actionUrl:'/announcements/'+id}),{kind:'announcement',id});
 assert.deepEqual(resolve({type:'system',actionUrl:'#/announcements'}),{kind:'announcement'});
 for(const actionUrl of ['/announcements/invalid','/announcements/'+id+'/extra','//elsewhere.test/announcements','https://elsewhere.test/announcements/'+id])assert.equal(resolve({type:'system',actionUrl}),null);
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

test('specific match results, messages, and legacy deep links resolve validated destinations',()=>{
 for(const [actionUrl,target] of [
  ['/profile/matches/'+id+'.node',{kind:'match',id:id+'.node'}],
  ['/profile/matches/'+id+'.123',{kind:'match',id:id+'.123'}],
  ['/messages/'+id,{kind:'message',id}],
  ['/activity/posts/'+id+'?comment='+id,{kind:'community',id,commentId:id}],
  ['/progression/receipts/'+id,{kind:'progression',id}],
  ['/topics/tenses',{kind:'topic',id:'tenses'}],
  ['/people?tab=requests',{kind:'people',tab:'requests'}],
  ['/profile?tab=history',{kind:'match'}],
 ]) assert.deepEqual(resolve({type:'match_result',actionUrl}),target);
 assert.deepEqual(resolve({type:'match_result',data:{matchId:id+'.123'}}),{kind:'match',id:id+'.123'});
 assert.deepEqual(resolve({type:'direct_message',data:{peerId:id}}),{kind:'message',id});
 for(const actionUrl of ['//evil.test/people','/#/people','/people/extra','/messages/'+id+'/extra','/topics/%ZZ']) assert.equal(resolve({type:'system',actionUrl}),null);
});
test('live invitations open only before expiry; expired invitations lead to the sender',()=>{
 const data={challengeId:id,fromUserId:id,fromUsername:'Friend',expiresAt:Date.now()+60000};
 assert.equal(resolve({type:'friend_challenge',data}).kind,'liveChallenge');
 assert.deepEqual(resolve({type:'friend_challenge',data:{...data,expiresAt:1}}),{kind:'player',id});
});

test('saved challenge archive identities survive encoded match links',()=>{
 const matchId='saved-challenge:'+id;
 assert.deepEqual(resolve({type:'match_result',data:{matchId}}),{kind:'match',id:matchId});
 assert.deepEqual(resolve({type:'system',actionUrl:'/profile/matches/'+encodeURIComponent(matchId)}),{kind:'match',id:matchId});
});

test('season receipts and result links retain their exact historical season',()=>{
 assert.deepEqual(resolve({type:'season_reward',data:{seasonId:id}}),{kind:'season',id});
 assert.deepEqual(resolve({type:'system',actionUrl:'/season/'+id}),{kind:'season',id});
 assert.deepEqual(resolve({type:'season_results',actionUrl:'#/season/'+id}),{kind:'season',id});
 for(const actionUrl of ['/season/bad-id','/season/'+id+'/extra','https://elsewhere.test/season/'+id])assert.equal(resolve({type:'system',actionUrl}),null);
});

test('championship invitations open the exact archived season Finals section', () => {
 assert.deepEqual(resolve({type:'season_championship_invitation',data:{seasonId:id},actionUrl:'/season/'+id}),{kind:'season',id,tab:'championship'});
 assert.deepEqual(resolve({type:'system',actionUrl:'/season/'+id+'?tab=championship'}),{kind:'season',id,tab:'championship'});
});

 test('championship reminders open the final from payloads and stored links', () => {
 assert.deepEqual(resolve({type:'season_championship_reminder',data:{seasonId:id}}),{kind:'season',id,tab:'championship'});
 assert.deepEqual(resolve({type:'system',actionUrl:'/season/'+id+'?tab=championship'}),{kind:'season',id,tab:'championship'});
 assert.deepEqual(resolve({type:'season_championship_reminder',data:{seasonId:'invalid'}}),{kind:'season'});
});

test('operations notices preserve the schedule destination in inbox and realtime payloads',()=>{
 assert.deepEqual(resolve({type:'admin_message',data:{tournamentId:id,operationsKind:'checkin'}}),{kind:'tournament',id,tab:'schedule'});
 assert.deepEqual(resolve({type:'admin_message',data:{tournamentId:id},actionUrl:'/tournament/'+id+'?tab=schedule'}),{kind:'tournament',id,tab:'schedule'});
 assert.deepEqual(resolve({type:'admin_message',actionUrl:'/tournament/'+id+'?tab=schedule'}),{kind:'tournament',id,tab:'schedule'});
});
