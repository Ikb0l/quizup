const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { Pool } = require('pg');
const { reliabilityTestConnection } = require('./helpers/test-database.cjs');
const { persistCompletedMatchArchive, rpcGetMatchArchive, rpcGetMatchReview } = require('../../build/main/match-history.js');
const logger = { info() {}, error() {}, warn() {}, debug() {} };

test('participant archive persistence and history against PostgreSQL', { skip: process.env.RELIABILITY_SQL_TESTS !== '1' }, async t => {
  const schema = 'match_archive_qa_' + randomUUID().replaceAll('-', '');
  const pool = new Pool(reliabilityTestConnection({ max: 3, options: '-c search_path=' + schema + ',public' }));
  const me = randomUUID(), rival = randomUUID(), outsider = randomUUID();
  const legacy = [{ matchId: 'old-summary', timestamp: '1700000000', category: 'old-topic', result: 'WIN', playerScore: '123', opponentId: rival, opponentName: 'Old Rival' }];
  // Execute the production synchronous RPC query sequence using real async pg rows.
  // Each replay reuses previous results; mutations are executed exactly once per call.
  async function rpc(fn, user, payload = {}) {
    const results = [];
    for (;;) {
      let index = 0, pending;
      const execute = (sql, params = []) => {
        const current = index++;
        if (results[current]) {
          assert.equal(sql, results[current].sql);
          assert.deepEqual(params, results[current].params);
          return results[current].rows;
        }
        pending = { sql, params };
        throw pending;
      };
      try {
        return JSON.parse(fn({ userId: user }, logger, { sqlQuery: execute, sqlExec: execute,
          storageRead: () => [{ value: { matches: user === me ? legacy : [] } }],
        }, JSON.stringify(payload)));
      } catch (error) {
        if (error !== pending || !pending) throw error;
        const { rows } = await pool.query(pending.sql, pending.params);
        results.push({ ...pending, rows });
      }
    }
  }
  function capture(state) {
    let query;
    persistCompletedMatchArchive(state, { sqlExec(sql, params) { query = { sql, params }; } }, logger, 100);
    assert.ok(query);
    return query;
  }
  function match(id = 'actual.runtime') {
    return { matchId: id, category: 'tenses', phase: 'ended', questionsAsked: 2, revealedQuestionCount: 1,
      questions: [0, 1, 2].map(i => ({ id: randomUUID(), questionText: 'Original ' + i, options: ['A', 'B'], correctIndex: 1, explanation: 'Original explanation', passageText: 'Original passage' })),
      players: {
        [me]: { oderId: me, username: 'Me', score: 100, mmr: 1000, answers: [{ questionIndex: 0, answerIndex: 1, correct: true, timeMs: 1000 }] },
        [rival]: { oderId: rival, username: 'Rival', score: 0, mmr: 1000, answers: [{ questionIndex: 0, answerIndex: 0, correct: false, timeMs: 2000 }] },
      }, lastMatchEnd: { winnerId: me, reason: 'surrender', mmrChanges: {} } };
  }
  try {
    await pool.query('CREATE SCHEMA ' + schema);
    await pool.query('CREATE TABLE users(id uuid PRIMARY KEY); CREATE TABLE storage(user_id uuid, collection text, key text, read int)');
    await pool.query("CREATE TABLE ranked_reset_control(singleton boolean, history_cutoff_ms bigint); INSERT INTO ranked_reset_control VALUES(true, 0)");
    await pool.query("CREATE TABLE categories(category_key text PRIMARY KEY, name text); INSERT INTO categories VALUES ('tenses', 'English tenses')");
    await pool.query('INSERT INTO users VALUES($1),($2),($3)', [me, rival, outsider]);
    await pool.query("INSERT INTO storage VALUES($1,'player_data','match_history',2)", [me]);
    await pool.query(readFileSync(require.resolve('../../migrations/052_match_review_archive.sql'), 'utf8'));
    const state = match();
    const write = capture(state);
    await t.test('all participants save atomically and duplicate completion cannot replace the snapshot', async () => {
      await Promise.all([pool.query(write.sql, write.params), pool.query(write.sql, write.params)]);
      assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM player_match_archive')).rows[0].n, 2);
      const changed = JSON.parse(write.params[0]);
      changed[0].review.questions[0].options[1] = 'Edited';
      await pool.query(write.sql, [JSON.stringify(changed)]);
      const invalid = JSON.parse(write.params[0]);
      invalid.forEach(record => { record.matchId = 'rolled-back'; record.summary.matchId = 'rolled-back'; });
      invalid[1].userId = randomUUID();
      await assert.rejects(pool.query(write.sql, [JSON.stringify(invalid)]), /foreign key/);
      assert.equal((await pool.query("SELECT COUNT(*)::int AS n FROM player_match_archive WHERE match_id='rolled-back'")).rows[0].n, 0);
    });
    await t.test('saved review survives changed/deleted source questions with correct private perspectives', async () => {
      state.questions[0].questionText = 'Edited'; state.questions = [];
      const mine = await rpc(rpcGetMatchReview, me, { matchId: state.matchId, limit: 1 });
      const theirs = await rpc(rpcGetMatchReview, rival, { matchId: state.matchId });
      assert.equal(mine.questions.length, 1); assert.equal(mine.total, 1); assert.equal(mine.nextOffset, null);
      assert.equal(mine.questions[0].questionText, 'Original 0'); assert.equal(mine.questions[0].options[1], 'B');
      assert.equal(mine.questions[0].myAnswerIndex, 1); assert.equal(theirs.questions[0].myAnswerIndex, 0);
      assert.equal(mine.questions[0].explanation, 'Original explanation');
      assert.equal(mine.questions[0].passage, 'Original passage');
      assert.equal(mine.metadata.schemaVersion, 1);
      await assert.rejects(rpc(rpcGetMatchReview, outsider, { matchId: state.matchId }), /Match review unavailable/);
      await assert.rejects(rpc(rpcGetMatchReview, me, { matchId: state.matchId, userId: rival }), /Forbidden/);
      await assert.rejects(rpc(rpcGetMatchArchive, undefined, { userId: me }), /Authentication required/);
    });
    await t.test('legacy summaries import once, normalize timestamps and stay explicitly summary-only', async () => {
      const old = await rpc(rpcGetMatchReview, me, { matchId: 'old-summary' });
      assert.equal(old.reviewAvailable, false); assert.deepEqual(old.questions, []);
      assert.equal(old.summary.timestamp, 1700000000000); assert.equal(old.summary.playerScore, 123);
      legacy.push({ ...legacy[0], matchId: 'legacy-written-later' });
      const history = await rpc(rpcGetMatchArchive, me);
      assert.equal(history.matches.some(row => row.matchId === 'legacy-written-later'), false);
      assert.equal((await pool.query('SELECT read FROM storage WHERE user_id=$1', [me])).rows[0].read, 0);
      assert.equal(history.matches.find(row => row.matchId === 'actual.runtime').reviewAvailable, true);
    });
    await t.test('cursor paging and mode/result/topic filters cover the full archive despite concurrent insertions', async () => {
      const base = JSON.parse(write.params[0])[0];
      const records = Array.from({ length: 61 }, (_, i) => ({ ...base, matchId: 'page-' + String(i).padStart(3, '0'), completedAt: 1788854400000,
        mode: i % 2 ? 'ranked' : 'practice', result: i % 2 ? 'win' : 'completed', category: i % 3 ? 'tenses' : 'reading',
        summary: { ...base.summary, matchId: 'page-' + String(i).padStart(3, '0'), timestamp: 1788854400000 } }));
      await pool.query(write.sql, [JSON.stringify(records)]);
      const filter = { mode: 'practice', result: 'completed', category: 'tenses', limit: 3 };
      let page = await rpc(rpcGetMatchArchive, me, filter);
      const expected = records.filter(row => row.mode === filter.mode && row.category === filter.category).map(row => row.matchId).sort().reverse();
      assert.equal(page.total, expected.length);
      assert.deepEqual(page.categories, ['old-topic', 'reading', 'tenses']);
      assert.deepEqual(page.categoryNames, [{ key: 'tenses', name: 'English tenses' }]);
      const newer = { ...records[2], matchId: 'newly-completed', completedAt: 1788854500000, summary: { ...records[2].summary, matchId: 'newly-completed' } };
      await pool.query(write.sql, [JSON.stringify([newer])]);
      const seen = [...page.matches];
      await assert.rejects(rpc(rpcGetMatchArchive, me, { ...filter, mode: 'ranked', cursor: page.nextCursor }), /Invalid match cursor/);
      while (page.nextCursor) { page = await rpc(rpcGetMatchArchive, me, { ...filter, cursor: page.nextCursor }); seen.push(...page.matches); }
      assert.deepEqual(seen.map(row => row.matchId), expected);
      assert.equal(new Set(seen.map(row => row.matchId)).size, seen.length);
      for (const cursor of ['bad', JSON.stringify({ timestamp: -1, matchId: 'x' })]) await assert.rejects(rpc(rpcGetMatchArchive, me, { cursor }), /Invalid match cursor/);
      await assert.rejects(rpc(rpcGetMatchReview, me, { matchId: state.matchId, offset: -1 }), /Invalid review offset/);
    });
    await t.test('large reviews page through immutable revealed rounds only', async () => {
      const large = match('large.runtime');
      large.questions = Array.from({ length: 65 }, (_, i) => ({ ...large.questions[0], questionText: 'Question ' + i }));
      large.questionsAsked = 65; large.revealedQuestionCount = 64;
      const largeWrite = capture(large); await pool.query(largeWrite.sql, largeWrite.params);
      let offset = 0, seen = [];
      do {
        const page = await rpc(rpcGetMatchReview, me, { matchId: large.matchId, offset, limit: 25 });
        assert.equal(page.total, 64); seen.push(...page.questions); offset = page.nextOffset;
      } while (offset != null);
      assert.deepEqual(seen.map(row => row.questionNumber), Array.from({ length: 64 }, (_, i) => i + 1));
      const incorrect = await rpc(rpcGetMatchReview, me, { matchId: large.matchId, incorrectOnly: true, limit: 25 });
      assert.equal(incorrect.total, 63); assert.equal(incorrect.revealedTotal, 64);
      assert.deepEqual(incorrect.questions.map(row => row.questionNumber), Array.from({ length: 25 }, (_, i) => i + 2));
      const remaining = await rpc(rpcGetMatchReview, me, { matchId: large.matchId, incorrectOnly: true, offset: 25, limit: 50 });
      assert.equal(remaining.questions[0].questionNumber, 27); assert.equal(remaining.questions.at(-1).questionNumber, 64); assert.equal(remaining.nextOffset, null);
    });
  } finally {
    await pool.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
    await pool.end();
  }
});
