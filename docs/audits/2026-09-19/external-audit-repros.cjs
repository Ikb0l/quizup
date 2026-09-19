// Functional probes for the supplied audit. These assertions reproduce defects;
// passing this script does not mean the defects are fixed. No live services used.
// Run after npm run build:server, from any directory: node <this-file>.
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const ROOT = path.resolve(__dirname, '../../../server');
const helpers = require(ROOT + '/build/main/match-helpers.js');
const mmr = require(ROOT + '/build/main/mmr.js');
const progression = require(ROOT + '/build/main/progression/sources.js');
const logger = { info() {}, warn() {}, error() {}, debug() {} };
const copy = value => JSON.parse(JSON.stringify(value));
class NK {
  constructor() { this.data = new Map(); this.sql = []; }
  key(r) { return [r.collection, r.userId, r.key].join(':'); }
  value(userId, key) { return this.data.get(this.key({ collection: 'player_data', userId, key })); }
  storageRead(requests) {
    return requests.flatMap(r => this.data.has(this.key(r))
      ? [{ ...r, value: copy(this.data.get(this.key(r))), version: 'fixture-version' }] : []);
  }
  storageWrite(writes) {
    for (const w of writes) this.data.set(this.key(w), copy(w.value));
    return [];
  }
  sqlQuery(sql, params = []) { this.sql.push({ sql, params }); return []; }
  sqlExec(sql, params = []) { this.sql.push({ sql, params }); return { rowsAffected: 1 }; }
  leaderboardRecordWrite() {}
  accountGetId(id) { return { user: { userId: id, displayName: id, username: id } }; }
}
function player(id, correct) {
  return { oderId: id, username: id, score: correct.filter(Boolean).length * 100,
    mmr: 1000, rd: 350, volatility: 0.06, globalMmr: 1000, globalRd: 350,
    globalVolatility: 0.06, streak: 0, connected: true, answeredCurrent: true,
    answers: correct.map((correct, i) => ({ questionIndex: i, answerIndex: correct ? 0 : 1, timeMs: 1000, correct })) };
}
function state(id, answers = [true]) {
  return { phase: 'reveal', category: 'science', matchId: id, tickRate: 10,
    questionStartTick: 0, matchStartTick: 0, timePerQuestionMs: 15000,
    currentQuestionIndex: Math.max(0, answers.length - 1), questionsAsked: answers.length,
    revealedQuestionCount: answers.length,
    questions: answers.map((_, i) => ({ id: 'q' + i, questionText: 'Q?', options: ['a', 'b'], correctIndex: 0, explanation: '' })),
    players: { user: player('user', answers), other: player('other', answers.map(() => false)) } };
}
const dispatcher = { broadcastMessage() {}, matchLabelUpdate() {} };
const results = {};

{
  const nk = new NK(), s = state('no-questions', []);
  s.phase = 'waiting';
  helpers.endMatch(s, 10, dispatcher, nk, logger, null, 'insufficient_questions');
  const rating = nk.value('user', 'global_mmr');
  assert.equal(rating.gamesPlayed, 1);
  assert.equal(rating.draws, 1);
  assert.equal(nk.value('user', 'match_history').matches[0].totalQuestions, 0);
  results.EXT_F031 = { reason: s.lastMatchEnd.reason, questionsAsked: 0,
    gamesPlayed: rating.gamesPlayed, draws: rating.draws, rating: rating.mmr };
}
{
  const nk = new NK(), s = state('lost-peak', [true, true, true, true, true, true, false]);
  helpers.endMatch(s, 150, dispatcher, nk, logger);
  assert.equal(nk.value('user', 'stats').longestStreak, 0);
  results.EXT_F033 = { correctBeforeLastWrongAnswer: 6,
    savedLongestStreak: nk.value('user', 'stats').longestStreak };
}
{
  const nk = new NK(), s = state('countdown-forfeit', []);
  s.phase = 'countdown';
  s.questions = state('planned-round', Array(7).fill(false)).questions;
  helpers.endMatch(s, 5, dispatcher, nk, logger, 'other', 'surrender');
  assert.equal(nk.value('other', 'stats').perfectGames, 1);
  results.EXT_F034 = { winner: 'other', questionsAsked: 0,
    savedPerfectGames: nk.value('other', 'stats').perfectGames };
}
{
  const nk = new NK();
  const match = { matchId: 'same-match', category: 'science', opponentId: 'other',
    opponentName: 'other', playerScore: 0, opponentScore: 0, result: 'draw',
    mmrChange: 0, newMmr: 1000, correctAnswers: 0, totalQuestions: 1, timestamp: 1 };
  mmr.saveMatchHistory(nk, logger, 'user', match);
  mmr.saveMatchHistory(nk, logger, 'user', match);
  const matches = nk.value('user', 'match_history').matches;
  assert.equal(matches.filter(m => m.matchId === 'same-match').length, 2);
  results.EXT_F035 = { callsWithSameMatchId: 2, savedEntries: matches.length };
}
{
  const nk = new NK();
  nk.sqlQuery = () => { throw new Error('Injected temporary config read failure'); };
  const context = progression.freezeProgressionContext(nk, logger);
  assert.equal(context, null);
  let recoveryQueries = 0;
  nk.sqlQuery = () => { recoveryQueries++; return []; };
  const s = state('missing-progression');
  s.progressionContext = context;
  progression.prepareProgressionCompletion(s, { winnerId: 'user', reason: 'completed' }, nk, logger);
  const captured = progression.persistProgressionArchive(s, [], nk, logger);
  assert.equal(captured, false);
  assert.equal(s.progressionSources, undefined);
  assert.equal(recoveryQueries, 0);
  results.EXT_F078 = { contextAfterReadFailure: context, capturedAfterRecovery: captured,
    retryQueries: recoveryQueries, hasSources: !!s.progressionSources };
}
{
  // Restrict the fixture to functional admin handlers; authentication is not evaluated.
  const admin = require(ROOT + '/build/main/admin.js');
  const oldCapability = admin.requireAdminCapability, oldLog = admin.logAdminAction;
  admin.requireAdminCapability = () => ({ telegramId: 'fixture-admin' });
  admin.logAdminAction = () => {};
  try {
    const { rpcAdminSetFeaturedItems } = require(ROOT + '/build/main/home-page.js');
    let stored = [{ itemType: 'category', itemId: 'c1' }, { itemType: 'tournament', itemId: 't1' }];
    const nk = new NK();
    nk.sqlExec = sql => {
      if (sql === 'DELETE FROM featured_items') { stored = []; return { rowsAffected: 2 }; }
      if (sql.includes('INSERT INTO featured_items')) throw new Error('Injected insertion failure');
      return { rowsAffected: 0 };
    };
    assert.throws(() => rpcAdminSetFeaturedItems({ userId: 'admin' }, logger, nk,
      JSON.stringify({ itemType: 'category', itemIds: ['c2'] })), /Injected insertion failure/);
    assert.equal(stored.length, 0);
    results.EXT_F059 = { previousItems: 2, firstInsertFailed: true, remainingItems: stored.length };

    const { rpcAdminUpdateRankTier } = require(ROOT + '/build/main/rank-tiers.js');
    let overlapQueries = 0, activated = false;
    nk.sqlQuery = sql => {
      if (sql.includes('SELECT * FROM rank_tiers')) return [{ id: 'old-tier', min_mmr: 500, max_mmr: 1000, is_active: false }];
      if (sql.includes('SELECT name FROM rank_tiers')) { overlapQueries++; return [{ name: 'Overlapping active tier' }]; }
      return [];
    };
    nk.sqlExec = (sql, params) => { if (sql.startsWith('UPDATE rank_tiers')) activated = params[0] === true; return { rowsAffected: 1 }; };
    const response = JSON.parse(rpcAdminUpdateRankTier({ userId: 'admin' }, logger, nk,
      JSON.stringify({ tierId: 'old-tier', updates: { isActive: true } })));
    assert.equal(response.success, true); assert.equal(activated, true); assert.equal(overlapQueries, 0);
    results.EXT_F056 = { activated, overlapQueries, success: response.success };
  } finally {
    admin.requireAdminCapability = oldCapability; admin.logAdminAction = oldLog;
  }
}
{
  const { matchInit, matchJoin } = require(ROOT + '/build/main/match-handlers.js');
  const nk = new NK();
  let restrictedQueries = 0, generalSelections = 0;
  nk.sqlQuery = sql => {
    if (sql.includes('SELECT question_count, time_per_question_ms, question_pool_ids')) {
      return [{ question_count: 7, time_per_question_ms: 15000, question_pool_ids: ['restricted-q'] }];
    }
    if (sql.includes('AND id IN (')) { restrictedQueries++; return []; }
    return [];
  };
  const runtime = matchInit({ matchId: 'restricted-pool' }, logger, nk,
    { isTournament: 'true', tournamentId: 't', category: 'science' });
  assert.equal(runtime.state.questionPoolQuestions, null);
  runtime.state.players = state('players', []).players;
  runtime.state.countdownSeconds = 3;
  const oldSelect = helpers.selectQuestions;
  helpers.selectQuestions = () => {
    generalSelections++;
    return [{ id: 'outside-pool', questionText: 'General question', options: ['a', 'b'], correctIndex: 0 }];
  };
  try { matchJoin({}, logger, nk, dispatcher, 1, runtime.state, []); }
  finally { helpers.selectQuestions = oldSelect; }
  assert.equal(restrictedQueries, 1); assert.equal(generalSelections, 1);
  assert.equal(runtime.state.questions[0].id, 'outside-pool');
  results.EXT_F023 = { restrictedQueries, validRestrictedRows: 0, generalSelections,
    selectedQuestion: runtime.state.questions[0].id, phase: runtime.state.phase };
}
{
  // Inspect bundled seed inputs only. Never execute the database seeding script.
  function category(q) {
    if (q.question_type === 'true_false_not_given') {
      return q.metadata?.variant === 'yes_no_not_given' ? 'ielts_ynng' : 'ielts_tfng';
    }
    return { mcq: 'ielts_mcq', heading_match: 'ielts_headings' }[q.question_type] || null;
  }
  let questions = 0, misclassified = 0, mixedFiles = 0;
  const files = fs.readdirSync(ROOT + '/seeds').filter(name => name.startsWith('ielts-') && name.endsWith('.json'));
  for (const file of files) {
    const rows = JSON.parse(fs.readFileSync(ROOT + '/seeds/' + file, 'utf8'));
    if (!Array.isArray(rows) || !rows.length) continue;
    questions += rows.length;
    const incompatible = rows.filter(q => category(q) !== category(rows[0])).length;
    misclassified += incompatible;
    if (incompatible) mixedFiles++;
  }
  assert.equal(questions, 1119); assert.equal(misclassified, 186);
  results.EXT_F050 = { files: files.length, questions, mixedFiles, misclassifiedIfImporterRuns: misclassified };
}
console.log(JSON.stringify({ evidence: 'Isolated functional probes and read-only seed inspection; no live runtime or database',
  checkedGroups: Object.keys(results).length, results }, null, 2));
