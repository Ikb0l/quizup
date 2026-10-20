const test=require('node:test'),assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {buildFairPlayFacts,detectFairPlay,FAIR_PLAY_THRESHOLDS}=require('../../build/main/fair-play.js');
const now=Date.now(),DAY=86400000,a=randomUUID(),b=randomUUID();
function fact(i,patch={}) {return {userId:a,matchId:'match-'+i,completedAt:new Date(now-i*1000).toISOString(),opponentId:b,
 opponentUsername:'opponent',opponentDisplayName:'Opponent',opponentCreatedAt:new Date(now-4*DAY).toISOString(),opponentAgeDays:4,
 outcome:'win',reason:'completed',category:'science',ratingScope:'global',actualGain:30,globalGain:30,topicGain:30,
 globalBefore:100,globalAfter:130,topicBefore:100,topicAfter:130,receiptAppliedAt:new Date(now).toISOString(),...patch};}
function fixture() {return {input:{state:{matchId:'source',questionsAsked:2,completedAtMs:now-1000,category:'science',players:{[a]:{},[b]:{}}}},
 result:{mode:'ranked',reason:'forfeit',winnerId:a},accounts:[{id:a,username:'A',create_time:new Date(now-40*DAY).toISOString(),metadata:{}},{id:b,username:'B',create_time:new Date(now-4*DAY).toISOString(),metadata:{}}],
 receipts:{[a]:{oldMmr:150,newMmr:150,change:0,globalOldMmr:9985,globalNewMmr:10000,globalChange:15,opponentId:b,category:'science',result:'win',appliedAt:now,updateFailed:false},
 [b]:{oldMmr:100,newMmr:100,change:0,globalOldMmr:100,globalNewMmr:100,globalChange:0,opponentId:a,category:'science',result:'loss',appliedAt:now,updateFailed:false}}};}
function normalize(f){return buildFairPlayFacts('source',f.input,f.result,f.accounts,f.receipts,now);}
test('thresholds are centralized and versioned',()=>assert.deepEqual(FAIR_PLAY_THRESHOLDS,{windowDays:7,forfeitWins:3,pairWinBps:8000,minimumWins:6,gainConcentrationBps:8000,maximumNewOpponents:3,newAccountDays:14}));
test('repeated ordinary wins and accuracy alone cannot flag',()=>{
 assert.equal(detectFairPlay(Array.from({length:5},(_,i)=>fact(i,{opponentAgeDays:40,accuracy:1})),now),null);
});
test('three positive forfeit wins combine with a one-sided pair',()=>{
 const e=detectFairPlay([1,2,3].map(i=>fact(i,{reason:'forfeit',opponentAgeDays:40})),now);
 assert.equal(e.signals.length,1);assert.equal(e.signals[0].count,3);assert.equal(e.signals[0].oneSidedGames,3);
 assert.deepEqual(e.sourceMatchIds,['match-1','match-2','match-3']);
});
test('forfeits without positive actual gains and mixed outcomes cannot flag',()=>{
 assert.equal(detectFairPlay([1,2,3].map(i=>fact(i,{reason:'forfeit',actualGain:0})),now),null);
 assert.equal(detectFairPlay([1,2,3].map(i=>fact(i,{reason:'forfeit'})).concat([fact(4,{outcome:'loss',actualGain:-30}),fact(5,{outcome:'draw',actualGain:0})]),now),null);
});
test('six concentrated gains in up to three new one-sided opponents qualify',()=>{
 const e=detectFairPlay(Array.from({length:6},(_,i)=>fact(i,{opponentId:'opponent-'+i%3})),now);
 assert.equal(e.signals[0].key,'new_opponent_gain_concentration');assert.equal(e.signals[0].concentrationBps,10000);
 assert.equal(e.matches.length,6);assert.equal(e.thresholds.minimumWins,6);
});
test('six dispersed wins, an old opponent, insufficient sample and low concentration cannot flag',()=>{
 assert.equal(detectFairPlay(Array.from({length:6},(_,i)=>fact(i,{opponentId:'opponent-'+i})),now),null);
 assert.equal(detectFairPlay(Array.from({length:6},(_,i)=>fact(i,{opponentAgeDays:15})),now),null);
 assert.equal(detectFairPlay(Array.from({length:5},(_,i)=>fact(i)),now),null);
 assert.equal(detectFairPlay(Array.from({length:6},(_,i)=>fact(i)).concat([fact(20,{opponentId:'old',opponentAgeDays:40,actualGain:100})]),now),null);
});
test('new account context alone does not flag mixed pair outcomes',()=>{
 assert.equal(detectFairPlay(Array.from({length:6},(_,i)=>fact(i)).concat(Array.from({length:3},(_,i)=>fact(10+i,{outcome:'loss',actualGain:-30}))),now),null);
});
test('old matches and truncated denominators do not generate flags',()=>{
 assert.equal(detectFairPlay([1,2,3].map(i=>fact(i,{reason:'forfeit',completedAt:new Date(now-8*DAY).toISOString()})),now),null);
 assert.equal(detectFairPlay([1,2,3].map(i=>fact(i,{reason:'forfeit'})),now,true),null);
});
test('counterevidence refresh returns an explainable empty signal set for an existing case',()=>{
 const facts=[1,2,3].map(i=>fact(i,{reason:'forfeit'})).concat([fact(4,{outcome:'loss',actualGain:-30}),fact(5,{outcome:'draw',actualGain:0})]);
 const refreshed=detectFairPlay(facts,now,false,true);
 assert.equal(refreshed.signals.length,0);assert.equal(refreshed.matches.length,5);
 assert.match(refreshed.reasonSummary,/no longer meets thresholds/);assert.equal(detectFairPlay(facts,now),null);
});
test('paired receipts preserve actual clamped gains instead of stale payload rating',()=>{
 const f=fixture();f.result.mmrChanges={[a]:{globalChange:30}};f.input.state.players[a].globalMmr=100;
 const n=normalize(f);assert.equal(n.state,'done');assert.equal(n.facts[0].actualGain,15);assert.equal(n.facts[0].globalBefore,9985);
 assert.equal(n.facts[1].actualGain,0);assert.equal(n.facts[0].opponentAgeDays<14,true);
});
test('a missing paired receipt remains pending instead of a fabricated zero',()=>{
 const f=fixture();delete f.receipts[b];assert.deepEqual(normalize(f),{state:'pending_receipts',facts:[],reason:'paired_receipts_unavailable'});
});
test('nonordinary, unplayed, cancelled, bot and explicit QA/test accounts are excluded',()=>{
 for(const patch of [{isTournament:true},{practiceMode:true},{isChallenge:true},{isRematch:true},{botMatch:true},{questionsAsked:0}]){
  const f=fixture();Object.assign(f.input.state,patch);assert.equal(normalize(f).state,'excluded');
 }
 const cancelled=fixture();cancelled.result.reason='no_show';assert.equal(normalize(cancelled).state,'excluded');
 for(const flag of ['isBot','is_bot','isTestAccount','is_test_account','isQA']){
  const f=fixture();f.accounts[1].metadata[flag]=' TRUE ';assert.equal(normalize(f).state,'excluded');
 }
});
test('invalid receipt arithmetic, opponent and asymmetric outcome are rejected',()=>{
 for(const patch of [{globalChange:30},{opponentId:a},{result:'draw'},{updateFailed:true}]){
  const f=fixture();Object.assign(f.receipts[a],patch);assert.throws(()=>normalize(f));
 }
});
test('topic-only receipts select topic actual delta',()=>{
 const f=fixture(),policy={version:1,mode:'topic',category:'science',categoryPolicyVersion:'science:1:topic',seasonId:'legacy-v1',formulaVersion:'fixed-30-v1',global:false,topic:true,forfeitMultiplier:1};
 f.input.state.ratingPolicy=policy;
 for(const id of [a,b]){f.receipts[id].ratingPolicy={...policy};f.receipts[id].globalChange=0;f.receipts[id].globalNewMmr=f.receipts[id].globalOldMmr;}
 f.receipts[a].change=30;f.receipts[a].newMmr=180;
 const n=normalize(f);assert.equal(n.facts[0].ratingScope,'topic');assert.equal(n.facts[0].actualGain,30);
});
