const test = require('node:test');
const assert = require('node:assert/strict');
const review = require('../../build/main/match-review.js');
const logger = { error() {}, warn() {}, info() {}, debug() {} };
const user = '736a3d78-099a-486c-bb74-7b2f95b4e7d3';
const rival = '13f02125-e0ba-4150-8a01-8a35b6d877a9';
function fixture(extra = {}) {
  return { matchId: 'runtime.nakama', phase: 'ended', category: 'tenses', questionsAsked: 2,
    revealedQuestionCount: 1, matchPacing: { preset: 'classic' },
    questions: [0, 1, 2].map(i => ({ id: 'q' + i, questionText: 'Original ' + i,
      options: ['Wrong', 'Right'], correctIndex: 1, explanation: 'Because', passageText: 'Passage' })),
    players: {
      [user]: { oderId: user, username: 'Player', mmr: 1000, score: 120, answers: [{ questionIndex: 0, answerIndex: 1, correct: true, timeMs: 1000 }] },
      [rival]: { oderId: rival, username: 'Rival', mmr: 1000, score: 0, answers: [{ questionIndex: 0, answerIndex: 0, correct: false, timeMs: 2000 }] },
    },
    lastMatchEnd: { winnerId: user, reason: 'surrender', mmrChanges: { [user]: { change: 6, newMmr: 1006 } } }, ...extra };
}

test('completed archive freezes both participant views and excludes the unrevealed surrender round', () => {
  assert.equal(typeof review.buildCompletedMatchArchive, 'function', 'completed match snapshots must be supported');
  const state = fixture();
  const records = review.buildCompletedMatchArchive(state, 1788854400000);
  assert.equal(records.length, 2);
  assert.equal(records[0].summary.result, 'win');
  assert.equal(records[1].summary.result, 'loss');
  assert.equal(records[0].summary.timestamp, records[1].summary.timestamp);
  assert.equal(records[0].summary.mmrChange, 6);
  assert.equal(records[0].review.questions.length, 1);
  assert.equal(records[1].review.questions[0].myAnswerIndex, 0);
  assert.equal(records[1].review.questions[0].opponentAnswerIndex, 1);
  state.questions[0].options[1] = 'Edited';
  state.questions[0].explanation = 'Edited';
  state.questions = [];
  assert.equal(records[0].review.questions[0].options[1], 'Right');
  assert.equal(records[0].review.questions[0].explanation, 'Because');
  assert.equal(review.buildCompletedMatchArchive(fixture({ phase: 'question' }), 1).length, 0);
});

test('failed archive writes retry one frozen payload without replaying match settlement', () => {
  const { persistCompletedMatchArchive } = require('../../build/main/match-history.js');
  assert.equal(typeof persistCompletedMatchArchive, 'function', 'archive writes need a retry boundary');
  const state = fixture();
  const writes = [];
  let fail = true;
  const nk = { sqlExec(sql, params) { writes.push({ sql, params }); if (fail) throw new Error('temporary database error'); } };
  persistCompletedMatchArchive(state, nk, logger, 100);
  assert.equal(writes.length, 1);
  const outcome = state.lastMatchEnd;
  state.questions[0].questionText = 'Changed after failure';
  persistCompletedMatchArchive(state, nk, logger, 101);
  assert.equal(writes.length, 1, 'retry must be paced');
  fail = false;
  persistCompletedMatchArchive(state, nk, logger, 110);
  assert.deepEqual(writes[1], writes[0]);
  assert.equal(state.lastMatchEnd, outcome);
  persistCompletedMatchArchive(state, nk, logger, 130);
  assert.equal(writes.length, 2, 'acknowledged archive must not be rewritten');
});

test('practice and bot archives include only humans and label their actual mode', () => {
  const practice = fixture({ practiceMode: true });
  delete practice.players[rival];
  practice.lastMatchEnd.reason = 'completed';
  const saved = review.buildCompletedMatchArchive(practice, 100);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].summary.result, 'completed');
  assert.equal(saved[0].summary.mode, 'practice');
  assert.equal(saved[0].summary.opponentId, '');
  const bot = fixture({ botMatch: true, isTournament: true });
  bot.players[rival].isBot = true;
  const tournament = review.buildCompletedMatchArchive(bot, 100);
  assert.equal(tournament.length, 1);
  assert.equal(tournament[0].summary.mode, 'tournament');
  assert.equal(tournament[0].summary.isBotMatch, true);
  assert.equal(review.buildCompletedMatchArchive(fixture({ questionsAsked: 0 }), 100).length, 0);
});

test('every live cancellation reason remains cancelled in both participants archived history', () => {
  for (const reason of ['terminated','tournament_cancelled','configuration_unavailable','cancelled','media_unavailable']) {
    const records=review.buildCompletedMatchArchive(fixture({lastMatchEnd:{winnerId:null,reason}}),100);
    assert.deepEqual(records.map(row=>row.result),['cancelled','cancelled'],reason);
    assert.ok(records.every(row=>row.summary.reason===reason));
  }
});
