const test = require('node:test');
const assert = require('node:assert/strict');
const { matchJoin } = require('../../build/main/match-handlers.js');
const { acceptMatchCompletion } = require('../../build/main/match-completion.js');
const { endMatch } = require('../../build/main/match-helpers.js');

const logger = { info() {}, warn() {}, error() {}, debug() {} };

test('a started tournament retains selected questions without saving the unused pool', () => {
  const ids = [
    '11111111-1111-4111-8111-111111111111',
    '22222222-2222-4222-8222-222222222222',
  ];
  const pool = Array.from({ length: 80 }, (_, index) => ({
    id: `question-${index}`,
    questionText: `Question ${index}`,
    options: ['First', 'Second'],
    correctIndex: 0,
    difficulty: 'medium',
    passageText: 'Long tournament reading passage. '.repeat(32),
  }));
  const state = {
    matchId: 'tournament-runtime',
    category: 'grammar',
    phase: 'waiting',
    players: {},
    expectedPlayers: ids,
    isTournament: true,
    tournamentMatchId: 'tournament-match',
    questionPoolQuestions: pool,
    questionsPerMatch: 5,
    countdownSeconds: 1,
    tickRate: 10,
  };
  const statements = [];
  const nk = {
    usersGetId: requested => requested.map(userId => ({ userId, username: userId })),
    storageRead: () => [],
    storageWrite() {},
    sqlQuery: () => [],
    sqlExec(sql, params) {
      statements.push({ sql, params });
      return { rowsAffected: 1 };
    },
  };
  const dispatcher = { broadcastMessage() {} };
  const presences = ids.map((userId, index) => ({ userId, username: userId, sessionId: `session-${index}` }));

  matchJoin({}, logger, nk, dispatcher, 1, state, presences);
  assert.equal(state.phase, 'countdown');
  assert.equal(state.questions.length, 5);
  assert.equal(state.questionPoolQuestions, null);
  assert.ok(state.questions.every(question => pool.some(original => original.id === question.id)));

  acceptMatchCompletion(state, 2, nk, null, 'completed');
  const write = statements.find(statement => statement.sql.includes('INSERT INTO accepted_match_results'));
  assert.ok(write);
  const saved = JSON.parse(write.params[1]).state;
  assert.equal(saved.questions.length, 5);
  assert.equal(saved.questionPoolQuestions, null);
});

test('a tournament that times out before players join saves no question preload', () => {
  const state = {
    matchId: 'waiting-runtime', category: 'grammar', phase: 'waiting', tickRate: 10,
    players: {}, questions: [], questionPoolQuestions: [{ id: 'preloaded', passageText: 'Large passage' }],
    isTournament: true, tournamentMatchId: 'waiting-tournament-match',
  };
  const statements = [];
  const nk = {
    sqlQuery: () => [],
    sqlExec(sql, params) {
      statements.push({ sql, params });
      return { rowsAffected: 1 };
    },
  };
  const dispatcher = { broadcastMessage() {} };

  endMatch(state, 10, dispatcher, nk, logger, null, 'waiting_timeout');
  const write = statements.find(statement => statement.sql.includes('INSERT INTO accepted_match_results'));
  assert.ok(write);
  assert.equal(JSON.parse(write.params[1]).state.questionPoolQuestions, null);
  assert.equal(state.questionPoolQuestions, null);
});
