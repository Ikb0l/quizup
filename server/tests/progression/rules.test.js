const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');
const {INITIAL_PROGRESSION_CATALOGUE: catalogue,validateProgressionCatalogue}=require('../../build/main/progression/catalogue.js');
const {progressionLevel,previewProgressionAward}=require('../../build/main/progression/rules.js');
const service=require('../../build/main/progression/service.js');
function facts(options={}){return{userId:'owner',winnerId:'owner',mode:'ranked',reason:'completed',plannedQuestions:7,opponentAnswered:7,questions:Array.from({length:7},(_,i)=>({itemId:String(i),topicId:'topic',accepted:true,correct:i<5})),...options};}
test('catalogue has thirty tiers, complete rewards and identical checked SQL seed',()=>{
 assert.equal(catalogue.achievements.length,30);assert.equal(new Set(catalogue.achievements.map(x=>x.id)).size,30);const defs=new Set(catalogue.rewards.map(r=>r.id));
 for(const milestone of catalogue.milestones)for(const id of milestone.rewardIds)assert.ok(defs.has(id));for(const a of catalogue.achievements)for(const id of a.rewardIds)assert.ok(defs.has(id));
 assert.ok(catalogue.milestones.find(m=>m.scope==='overall'&&m.level===100).rewardIds.includes('centennial'));
 const sql=fs.readFileSync(path.join(__dirname,'../../migrations/060_progression_catalogue_identity.sql'),'utf8');const seed=JSON.parse(sql.split('$catalogue$')[1]);assert.deepEqual(seed,catalogue);
});
test('curve boundaries and maximum lifetime accumulation preserve safe integers',()=>{
 for(const thresholds of [catalogue.overallThresholds,catalogue.topicThresholds])for(let i=0;i<thresholds.length;i++){assert.equal(progressionLevel(thresholds[i],thresholds).level,i+1);if(i>0)assert.equal(progressionLevel(thresholds[i]-1,thresholds).level,i);}
 const maximum=progressionLevel(9007199254740991,catalogue.overallThresholds);assert.equal(maximum.level,100);assert.equal(maximum.nextLevelXp,null);assert.equal(maximum.xpRemaining,0);assert.throws(()=>progressionLevel(9007199254740992,catalogue.overallThresholds),/INVALID_XP/);
});
test('reference earning examples and daily cap agree with published launch rules',()=>{
 assert.equal(previewProgressionAward(facts()).delta,112);assert.equal(previewProgressionAward(facts({winnerId:'opponent'})).delta,107);assert.equal(previewProgressionAward(facts({mode:'practice'})).delta,86);
 assert.equal(previewProgressionAward(facts({dailyEarned:2997})).delta,3);assert.equal(previewProgressionAward(facts({mode:'practice',secondaryEarned:999,dailyBonusGranted:true})).topicDelta,1);
 assert.equal(previewProgressionAward(facts({questions:facts().questions.map(q=>({...q,fresh:false}))})).delta,0);
});
test('publication validators reject executable rules, threshold demotion and reward substitution',()=>{
 const clone=()=>JSON.parse(JSON.stringify(catalogue));assert.equal(validateProgressionCatalogue(clone()).rewards.length,21);
 const rates=clone();rates.rules.customCode='award(1)';assert.throws(()=>validateProgressionCatalogue(rates),/INVALID_RULES/);
 const thresholds=clone();thresholds.overallThresholds[1]=200;assert.throws(()=>validateProgressionCatalogue(thresholds),/INVALID_THRESHOLDS/);
 const assets=clone();assets.rewards.find(r=>r.kind==='cover').asset='https://untrusted.example/cover.svg';assert.throws(()=>validateProgressionCatalogue(assets),/UNSUPPORTED_REWARD_CHANGE/);
 const names=clone();names.achievements[0].name.uz='';assert.throws(()=>validateProgressionCatalogue(names),/INVALID_TRANSLATION/);
});
test('Nakama JSONB and timestamp boundaries request UTF-8-safe SQL text',()=>{
 const cfg={epochId:'progression-v1',rulesVersion:'xp-v1',catalogueVersion:'identity-v1',uiEnabled:true,captureEnabled:true,startsAt:'2026-09-01T00:00:00Z',cohortPercent:100};
 const nk={sqlQuery(sql){if(sql.includes('to_regprocedure'))return[{ready:true}];if(sql.includes('get_season_identity')){assert.match(sql,/::text AS result/);return[{result:JSON.stringify({rewards:[],selections:{},preferences:null})}];}if(sql.includes('to_regclass'))return[{present:true}];if(sql.includes('progression_get_config')){assert.match(sql,/::text AS result/);return[{result:JSON.stringify(cfg)}];}if(sql.includes('FROM progression_releases')){assert.match(sql,/catalogue::text AS catalogue/);return[{catalogue:JSON.stringify(catalogue),hash:'testhash'}];}if(sql.includes('FROM (SELECT 1) one')){assert.match(sql,/counters::text AS counters/);assert.match(sql,/preferences::text AS preferences/);return[{xp:112,revision:1,counters:'{"completed_sessions":1}',selections:'{"titleId":null,"frameId":null,"coverId":null,"showcaseIds":[]}',preferences:JSON.stringify({showPublicProgression:true,topicProgressVisibility:'friends',achievementCollectionVisibility:'friends',celebrationsEnabled:true,achievementNotifications:true}),cohort_eligible:true}];}if(sql.includes('FROM progression_achievements')){assert.match(sql,/to_char\(earned_at AT TIME ZONE 'UTC'/);return[{achievement_id:'first_completion_1',earned_at:'2026-09-14T12:30:00.000Z'}];}throw Error(sql);}};
 assert.equal(service.getProgressionCatalogue(nk).rewards[0].name.uz,'Qiziquvchan ong');assert.equal(service.getProgressionAchievements(nk,'user')[0].earnedAt,'2026-09-14T12:30:00.000Z');assert.equal(service.getProgressionSnapshot(nk,'user').overall.level,2);
});
test('missing progression schema returns disabled while genuine database errors propagate',()=>{
 assert.equal(service.getProgressionConfig({sqlQuery(){return[{present:false}];}}),null);assert.throws(()=>service.getProgressionConfig({sqlQuery(){throw Error('connection unavailable');}}),/connection unavailable/);
});
