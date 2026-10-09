const test=require('node:test');const assert=require('node:assert/strict');
const {createDefaultSeasonRules,validateSeasonRules,seasonSeedRating,seasonRatingAfter}=require('../../build/shared/seasons.js');
const {buildSeasonResultFacts}=require('../../build/main/seasons/matches.js');
function rules(){const r=createDefaultSeasonRules(1900000000000);r.topics=[{id:'00000000-0000-4000-8000-000000000001',key:'fixture',label:{en:'Fixture',uz:'Sinov'},revision:1}];return r;}
test('season rules reject unknown policy, unsupported rewards, impossible goals and non-monotone tiers',()=>{
 assert.deepEqual(validateSeasonRules(rules()),[]);
 for(const mutate of [r=>r.scoring.version='elo',r=>r.seed.carryBps=10001,r=>r.qualification.opponents=21,r=>r.coinReward=50,r=>r.topics.push(r.topics[0]),r=>r.ranks.push({...r.ranks[0],id:'second'}),r=>r.rewards=[{id:'boost',version:1,kind:'coins',name:{en:'X',uz:'X'},description:{en:'X',uz:'X'},asset:null}],r=>r.qualification.minimumQuestions=0]){const r=rules();mutate(r);assert.ok(validateSeasonRules(r).some(x=>x.severity==='blocking'));}
});
test('integer soft seed truncates toward zero and scoring clamps independently',()=>{
 const r=rules();r.seed={mode:'soft',base:1000,floor:0,ceiling:2000,carryBps:3333};
 assert.equal(seasonSeedRating(997,r.seed),1000);assert.equal(seasonSeedRating(1004,r.seed),1001);assert.equal(seasonSeedRating(10000,r.seed),2000);
 assert.equal(seasonRatingAfter(1995,'win',r),2000);assert.equal(seasonRatingAfter(3,'loss',r),0);assert.equal(seasonRatingAfter(1000,'draw',r),1000);
});
test('completion facts use actual stages, natural completion and first valid bounded answer',()=>{
 const state={matchId:'fixture',category:'fixture',completedAtMs:1900000000000,questionsAsked:0,revealedQuestionCount:0,questions:[{options:['A','B']}],
  seasonContext:{seasonId:'season',admissionId:'admission',rulesHash:'hash'},players:{a:{score:1,answers:[]},b:{score:0,answers:[]}}};
 const noShow=buildSeasonResultFacts(state,'a','no_show');assert.equal(noShow.playedQuestions,0);assert.equal(noShow.naturalCompletion,false);assert.equal(noShow.ordinaryReceiptRequired,false);
 state.questionsAsked=1;state.revealedQuestionCount=1;state.players.a.answers=[{questionIndex:0,answerIndex:99},{questionIndex:0,answerIndex:0},{questionIndex:0,answerIndex:1}];state.players.b.answers=[{questionIndex:0,answerIndex:1}];
 const draw=buildSeasonResultFacts(state,null,'tiebreak_required');assert.equal(draw.naturalCompletion,true);assert.equal(draw.ordinaryReceiptRequired,true);assert.deepEqual(draw.players.map(x=>x.validAnswers),[1,1]);
 state.seasonContext=null;assert.equal(buildSeasonResultFacts(state,null,'completed'),null);
});
test('installed rank emblems validate separately from equipable cosmetics and retain legacy references',()=>{
 const {SEASON_RANK_ASSETS}=require('../../build/shared/seasons.js');
 for(const asset of [...SEASON_RANK_ASSETS,'/assets/progression/coral_outline.svg']) {const r=rules();r.ranks[0].asset=asset;assert.deepEqual(validateSeasonRules(r),[]);}
 const custom=rules();custom.ranks[0].asset='/assets/ranks/unknown.webp';assert.ok(validateSeasonRules(custom).some(issue=>issue.path==='ranks.0.asset'));
 const reward=rules();reward.rewards=[{id:'emblem',version:1,kind:'frame',name:{en:'X',uz:'X'},description:{en:'X',uz:'X'},asset:SEASON_RANK_ASSETS[0]}];assert.ok(validateSeasonRules(reward).some(issue=>issue.path==='rewards.0.asset'));
});
