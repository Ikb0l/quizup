const test=require('node:test');const assert=require('node:assert/strict');
const {acceptMatchCompletion}=require('../../build/main/match-completion.js');
const {seasonMatchTiming,prepareSeasonMatchAdmission,pendingSeasonMatchResult,rpcGetSeasonMatchResultV2}=require('../../build/main/season-match-integration.js');
const {startQuestion}=require('../../build/main/match-helpers.js');
const owner='11111111-1111-4111-8111-111111111111',peer='22222222-2222-4222-8222-222222222222';
const logger={info(){},debug(){},warn(){},error(){}};
function state(){return {matchId:'season_runtime',category:'reading',questionsPerMatch:3,questionsAsked:3,revealedQuestionCount:3,
 questions:Array.from({length:3},()=>({id:'q',questionText:'Question',options:['A','B'],correctIndex:0})),
 players:{[owner]:{score:3,answers:[{questionIndex:0,answerIndex:0}]},[peer]:{score:1,answers:[]}},
 seasonContext:{seasonId:'season',admissionId:'admission',rulesHash:'hash',rulesRevision:1,rated:true},
 seasonPublic:{seasonId:'season',admissionId:'admission',name:{en:'Season',uz:'Mavsum'},seasonNumber:1,rated:true}};}
test('season acceptance retries exact atomic input after ambiguous commit',()=>{
 const s=state(),calls=[];let fail=true;const nk={sqlExec(sql,args){calls.push({sql,args:structuredClone(args)});if(fail)throw Error('connection lost after commit');}};
 assert.throws(()=>acceptMatchCompletion(s,10,nk,owner,'completed'),/connection lost/);
 const clock=s.completedAtMs;s.completionPending=true;s.ending=true;s.retryTick=999;s.players[owner].score=999;
 fail=false;acceptMatchCompletion(s,99,nk,owner,'completed');
 assert.deepEqual(calls[0],calls[1]);assert.match(calls[0].sql,/accept_season_match_completion/);
 assert.equal(JSON.parse(calls[1].args[2]).completedAtMs,clock);assert.equal(s.completionAccepted,true);
 acceptMatchCompletion(s,100,nk,owner,'completed');assert.equal(calls.length,2);
});
test('legacy snapshots preserve ordinary acceptance without inferring a season',()=>{
 const s=state();delete s.seasonContext;const calls=[];
 acceptMatchCompletion(s,10,{sqlExec(sql,args){calls.push({sql,args});}},owner,'completed');
 assert.match(calls[0].sql,/INSERT INTO accepted_match_results/);assert.equal(calls[0].args.length,2);
});
test('season duration includes frozen pacing and overtime without mutating gameplay',()=>{
 const s={questionsPerMatch:3,roundIntroMs:1000,questionReadMs:2000,timePerQuestionMs:12000,revealDelayMs:1800,countdownSeconds:3};
 const before=structuredClone(s),base=seasonMatchTiming(s);assert.deepEqual(s,before);
 assert.deepEqual(base,{questions:3,overtime:false,countdown:3,intro:1000,read:2000,answer:12000,reveal:1800,headline:2000});
 assert.equal(seasonMatchTiming({...s,overtime:{enabled:true}}).overtime,true);
 assert.throws(()=>seasonMatchTiming({...s,questionsPerMatch:1001}),/INVALID_MATCH_DURATION/);
});
test('excluded modes do not read season admission or affect ordinary gameplay',()=>{
 for(const patch of [{isPractice:true},{isTournament:true},{isBotMatch:true},{isChallenge:true}]){
  const s={...state(),...patch,ratingPolicy:{global:false,topic:false}};
  prepareSeasonMatchAdmission(s,{sqlQuery(){throw Error('Unexpected seasonal admission');}});
  assert.equal(s.seasonContext,null);assert.equal(s.seasonAdmissionChecked,true);
 }
});
test('season content exclusion preserves ordinary ranked gameplay and records the explicit absence',()=>{
 const s={...state(),ratingPolicy:{global:true,topic:false}},before=structuredClone(s.players);
 const nk={sqlQuery(sql){
  if(sql.includes('FROM categories'))return [{id:'fixture-topic'}];
  if(sql.includes('season_admit'))return [{result:JSON.stringify({context:null,exclusionReason:'content_unready'})}];
  throw Error('Unexpected presentation read without an admission');
 }};
 prepareSeasonMatchAdmission(s,nk);
 assert.equal(s.seasonAdmissionChecked,true);assert.equal(s.seasonContext,null);assert.equal(s.seasonPublic,null);
 assert.equal(s.seasonExclusionReason,'content_unready');assert.equal(s.ratingPolicy.global,true);
 assert.equal(s.ending,undefined);assert.deepEqual(s.players,before);
 prepareSeasonMatchAdmission(s,{sqlQuery(){throw Error('Explicit absence must not be readmitted');}});
});
test('first question is held until its durable season start succeeds',()=>{
 const s={...state(),questionsAsked:0,currentQuestionIndex:0,tickRate:10};const broadcasts=[];
 startQuestion(s,10,{broadcastMessage(...args){broadcasts.push(args);}},logger,{
  sqlQuery(sql,args){if(sql.includes('ranked_account_eligibility'))return args[0].map(user_id=>({user_id,eligible:true}));return[];},
  sqlExec(){throw Error('database unavailable');}
 });
 assert.equal(s.phase,'season_start');assert.equal(s.questionsAsked,0);assert.equal(broadcasts.length,0);assert.equal(s.questionShownAtMs,undefined);
});
test('shared socket result excludes private contribution and receipt',()=>{
 const result=pendingSeasonMatchResult(state());assert.equal(result.status,'pending');
 for(const key of ['oldRating','newRating','delta','qualificationCredit','qualifyingGames','receiptId'])assert.equal(result[key],null);
});
test('private result reports committed ledger eligibility and rejects nonparticipant lookup',()=>{
 const s=state(),base={id:'admission',context:JSON.stringify(s.seasonContext),rules:JSON.stringify({name:s.seasonPublic.name}),season_number:1,
  source_status:'applied',admission_status:'applied',before_rating:1000,after_rating:1000,delta:0,qualified_credit:false,ledger_rated:false,
  qualifying_games:0,distinct_opponents:0,eligibility:'eligible',qualified_at:null,source_id:'receipt'};
 let member=true;const nk={storageRead(){return [];},storageWrite(){return [];},sqlQuery(sql,args){
  if(sql.includes('SELECT id FROM users'))return [{id:owner}];
  if(sql.includes('FROM season_match_admissions')){assert.ok(sql.includes('$2::uuid IN(a.user_low,a.user_high)'));assert.equal(args[1],owner);return member?[base]:[];}
  return [];
 }};
 const result=JSON.parse(rpcGetSeasonMatchResultV2({userId:owner},logger,nk,JSON.stringify({matchId:s.matchId}))).season;
 assert.equal(result.status,'applied');assert.equal(result.rated,false);assert.equal(result.delta,0);
 member=false;assert.throws(()=>rpcGetSeasonMatchResultV2({userId:owner},logger,nk,JSON.stringify({matchId:s.matchId})),/SEASON_MATCH_UNAVAILABLE/);
});
