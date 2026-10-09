const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const contract = require('./helpers/match-feedback.cjs');
function load(name, deps) {
 const exports = {}; const source = fs.readFileSync(require.resolve('../src/lib/gameplay/' + name + '.ts'), 'utf8');
 vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,require:id=>deps[id]});return exports;
}
const milestones = load('streakMilestones', { './matchFeedback': contract });
const { selectFeedbackEvent: event } = load('feedbackEvents', { './matchFeedback':contract, './streakMilestones':milestones });
const q = (number=5) => ({ questionNumber:number,totalQuestions:15,timeLimitMs:15000,scores:{me:100,other:180} });
const r = (number=5,streak=5,timeMs=1200) => ({ questionNumber:number,correctIndex:0,playerResults:{me:{correct:true,answerIndex:0,scoreGained:210,totalScore:310,streak,timeMs},other:{correct:false,answerIndex:1,scoreGained:0,totalScore:180,streak:0,timeMs:2000}} });
const row = (number,time,streak=1) => ({questionNumber:number,myCorrect:true,myAnswerIndex:0,myTimeMs:time,myStreak:streak,myScoreGained:150,opponentScoreGained:0});
test('one headline prioritizes a streak over lead and speed, and suppresses expired snapshots',()=>{
 const profile=contract.feedbackPreset();assert.equal(event(q(),r(),'me','other',[],profile).kind,'streak');
 assert.equal(event(q(),r(5,1),'me','other',[],profile).kind,'lead');
 assert.equal(event(q(),r(5,1),'me',undefined,[],profile).kind,'lightning');
 assert.equal(event(q(),{...r(),authoritativeSnapshot:true},'me','other',[],profile),null);
 assert.equal(event(q(),{...r(),playerResults:{...r().playerResults,me:{...r().playerResults.me,flagged:'too_fast'}}},'me','other',[],profile),null);
});
test('match bests require a prior baseline and honor the per-match cap and cooldown',()=>{
 const profile={...contract.feedbackPreset(),personalBests:true,leadChanges:false,speedLabels:false,streakCelebrations:false,headlineCooldown:0};
 assert.equal(event(q(1),r(1,1),'me',undefined,[],profile),null);
 assert.equal(event(q(2),r(2,1,1200),'me',undefined,[row(1,2400)],profile).kind,'fastest');
 assert.equal(event(q(3),r(3,1,1000),'me',undefined,[row(1,2400),row(2,1200)],profile),null);
 const capped={...profile,personalBestLimit:3,headlineCooldown:1};
 assert.equal(event(q(3),r(3,1,1000),'me',undefined,[row(1,2400),row(2,1200)],capped),null);
});
test('confirmed block metadata keeps cooldowns identical across overtime recovery',()=>{
 const profile={...contract.feedbackPreset(),personalBests:false,leadChanges:false,headlineCooldown:1};
 const question={...q(4),totalQuestions:6,regulationQuestions:3,blockLength:3,blockQuestionNumber:1,overtimeBlock:1};
 const history=[{...row(1,1200,1),blockLength:3},{...row(2,1200,2),blockLength:3},{...row(3,1200,3),blockLength:3}];
 assert.equal(event(question,r(4,1),'me',undefined,history,profile).kind,'lightning');
});
test('custom milestones adapt to the scoring block without altering the award',()=>{
 assert.deepEqual(Array.from(milestones.streakMilestones(1,[1,3,7])),[1]);
 assert.deepEqual(Array.from(milestones.streakMilestones(5,[2,4,7])),[2,4]);
 const profile={...contract.feedbackPreset(),milestones:[2,4,7]};
 assert.equal(event(q(4),r(4,4),'me',undefined,[],profile).kind,'streak');
 assert.equal(r(4,4).playerResults.me.scoreGained,210);
});
