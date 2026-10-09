const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
function load(name, dependencies = {}) {
  const exports = {};
  const code = ts.transpileModule(fs.readFileSync(require.resolve('../src/lib/gameplay/' + name + '.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(code, { exports, require: id => { if (dependencies[id]) return dependencies[id]; throw new Error(id); } });
  return exports;
}
const rules = load('streakMilestones', { './matchFeedback': require('./helpers/match-feedback.cjs') });
const { streakProgress, roundMoment, closeScoreGap, resultHighlight } = load('matchMoments', { './streakMilestones': rules });
const question = (total = 15, number = 5) => ({ totalQuestions: total, questionNumber: number, scores: { me: 100, other: 220 } });
const reveal = (streak = 5, number = 5) => ({ questionNumber: number, playerResults: {
  me: { correct: true, streak, totalScore: 265, scoreGained: 165 }, other: { correct: false, streak: 0, totalScore: 220, scoreGained: 0 },
} });

test('milestones scale to the actual format, including short games and longer practice', () => {
  for (const [length, expected] of [[1, []], [2, [2]], [3, [3]], [5, [3,5]], [7, [3,5,7]], [15, [3,5,7,9,10,11,13,15]], [30, [3,5,7,9,10,11,13,15,20,25,30]]]) {
    assert.deepEqual(Array.from(rules.streakMilestones(length)), expected);
  }
  for (const length of [NaN, Infinity, -1, 0, 3.5]) assert.equal(rules.streakMilestones(length).length, 0);
  for (let length = 2; length <= 100; length++) {
    const milestones = rules.streakMilestones(length);
    assert.equal(milestones.at(-1), length);
    assert.ok(milestones.every((n, i) => n >= 2 && n <= length && (!i || n > milestones[i-1])));
    assert.equal(rules.streakTier(length, length), 5);
  }
});
test('next target is reachable after misses and never assumes overtime will happen', () => {
  assert.equal(rules.nextStreakMilestone(4, 1, 15), 5);
  assert.equal(rules.nextStreakMilestone(5, 1, 15), null);
  assert.equal(rules.nextStreakMilestone(7, 0, 7), null);
  assert.equal(rules.isStreakMilestone(10, 7), false);
  assert.equal(rules.streakTier(3, 15), 1);
  assert.equal(rules.streakTier(7, 15), 3);
  assert.equal(rules.streakTier(10, 15), 4);
});
test('confirmed progress survives the next question, clears on a miss, a gap or a new overtime block', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(streakProgress(question(), reveal(), 'me'))), { streak: 5, target: 7, tier: 2 });
  assert.equal(streakProgress(question(15,6), reveal(), 'me').target, 7);
  assert.equal(streakProgress(question(15,7), reveal(), 'me'), null);
  const miss = reveal(); miss.playerResults.me.correct = false;
  assert.equal(streakProgress(question(), miss, 'me'), null);
  const ot = { ...question(18,16), stage: 'overtime', overtimeBlock: 1, blockLength: 3, blockQuestionNumber: 1 };
  assert.equal(rules.streakLength(ot), 3);
  assert.equal(streakProgress(ot, { ...reveal(7,15), overtimeBlock: 0 }, 'me'), null);
  assert.equal(streakProgress({ ...ot, questionNumber: 17, blockQuestionNumber: 2 }, { ...reveal(1,16), overtimeBlock: 1 }, 'me').target, 3);
  assert.equal(streakProgress({ ...ot, questionNumber: 18, blockQuestionNumber: 3 }, { ...reveal(1,18), overtimeBlock: 1 }, 'me').target, null);
});
test('one central moment prioritizes the milestone over lead changes and never replays snapshots', () => {
  assert.equal(roundMoment(question(), reveal(), 'me', 'other', []).kind, 'streak');
  assert.equal(roundMoment(question(), reveal(1), 'me', 'other', []).kind, 'comeback');
  assert.equal(roundMoment({ ...question(), scores: { me: 210, other: 220 } }, reveal(1), 'me', 'other', []).kind, 'lead');
  for (const args of [[question(), { ...reveal(), authoritativeSnapshot:true }, false], [question(), reveal(), true], [question(15,6), reveal(), false]]) {
    assert.equal(roundMoment(args[0], args[1], 'me', 'other', [], args[2]), null);
  }
  const wrong = reveal(); wrong.playerResults.me.correct = false;
  assert.equal(roundMoment(question(), wrong, 'me', 'other', []), null);
  assert.equal(closeScoreGap(question(), reveal(), 'me', 'other'),45);
  assert.equal(closeScoreGap(question(5), reveal(), 'me', 'other'),null);
});
test('perfect and final-question headlines require a completed result and complete server stats', () => {
  const result = { winnerId: 'me', isDraw:false, finalScores:{ me:265,other:220 }, playerStats:{ me:{correctAnswers:4,totalAnswers:5,averageTime:1000} } };
  assert.equal(resultHighlight(result, question(5), reveal(), 'me', 'other'), 'clutch');
  assert.equal(resultHighlight({ ...result, playerStats:{me:{correctAnswers:5,totalAnswers:5}} }, question(5), reveal(), 'me', 'other'), 'perfect');
  for (const patch of [{ ratingPending:true }, { outcome:'cancelled_void' }, { reason:'surrender' }, { reason:'no_show' }]) {
    assert.equal(resultHighlight({ ...result,...patch }, question(5), reveal(), 'me', 'other'), null);
  }
  assert.equal(resultHighlight(result, question(15), reveal(), 'me', 'other'), null);
  assert.equal(resultHighlight(result, null, null, 'me','other'), null);
});
