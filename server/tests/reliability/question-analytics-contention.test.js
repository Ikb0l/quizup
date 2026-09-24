const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const { updateQuestionAnalytics } = require('../../build/main/match-helpers.js');

test('concurrent question analytics preserve counts without content-revision locks',
  { skip: process.env.CAPACITY_SQL_TESTS !== '1' }, async t => {
    const url = process.env.CAPACITY_TEST_DATABASE_URL;
    assert.ok(url, 'An explicit marked disposable database is required');
    const pool = new Pool({ connectionString: url, max: 12, statement_timeout: 10000 });
    assert.equal((await pool.query("SELECT 1 FROM local_capacity_guard WHERE stack_id='beneficial-knowledge-capacity-2026-09-23'")).rowCount, 1);
    const category = 'analytics_load_' + randomUUID().slice(0, 8);
    const questions = [], receipts = [];
    await pool.query("INSERT INTO categories(category_key,name) VALUES($1,'Analytics concurrency fixture')", [category]);
    for (let i = 0; i < 3; i++) questions.push((await pool.query(`INSERT INTO questions(category,difficulty,question_text,options,correct_index)
      VALUES($1,'easy',$2,'["A","B"]',0) RETURNING id`, [category, 'Concurrency ' + i])).rows[0].id);
    t.after(async () => { try {
      await pool.query('DELETE FROM question_analytics_receipts WHERE match_id=ANY($1::text[])', [receipts]);
      await pool.query('DELETE FROM question_revisions WHERE question_id=ANY($1::uuid[])', [questions]);
      await pool.query('DELETE FROM questions WHERE id=ANY($1::uuid[])', [questions]);
      await pool.query('DELETE FROM question_bank_revisions WHERE category=$1', [category]);
      await pool.query('DELETE FROM categories WHERE category_key=$1', [category]);
    } finally { await pool.end(); }
    });
    const revision = (await pool.query('SELECT revision FROM question_bank_revisions WHERE category=$1', [category])).rows[0].revision;
    const statement = (matchId, ids) => {
      let call;
      const answers = ids.map((_, index) => ({ questionIndex: index, timeMs: 1000, correct: true }));
      updateQuestionAnalytics({ sqlExec(text, values) { call = { text, values }; } }, {}, {
        matchId, questionsAsked: ids.length, questions: ids.map(id => ({ id })),
        players: { a: { answers }, b: { answers } }, timePerQuestionMs: 5000
      });
      return call;
    };
    const firstId = 'analytics_' + randomUUID(); receipts.push(firstId);
    const blocker = await pool.connect();
    try {
      await blocker.query('BEGIN');
      await blocker.query('SELECT category FROM question_bank_revisions WHERE category=$1 FOR UPDATE', [category]);
      const writer = await pool.connect();
      try {
        await writer.query("SET statement_timeout='700ms'");
        await writer.query(statement(firstId, questions));
      } finally { await writer.query("SET statement_timeout='10000ms'"); writer.release(); }
    } finally { await blocker.query('ROLLBACK'); blocker.release(); }
    const writes = Array.from({ length: 40 }, (_, index) => {
      const id = 'analytics_' + randomUUID(); receipts.push(id);
      return statement(id, index % 2 ? questions.slice().reverse() : questions);
    });
    await Promise.all(writes.map(call => pool.query(call)));
    // Retries must preserve exactly-once counter updates.
    await Promise.all(writes.map(call => pool.query(call)));
    const rows = (await pool.query('SELECT times_shown,times_correct,average_answer_time_ms,revision FROM questions WHERE id=ANY($1::uuid[])', [questions])).rows;
    assert.equal(rows.length, 3);
    for (const row of rows) { assert.equal(row.times_shown, 82); assert.equal(row.times_correct, 82); assert.equal(row.average_answer_time_ms, 1000); assert.equal(row.revision, 1); }
    assert.equal((await pool.query('SELECT revision FROM question_bank_revisions WHERE category=$1', [category])).rows[0].revision, revision);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM question_revisions WHERE question_id=ANY($1::uuid[])', [questions])).rows[0].n, 3);
    await pool.query('UPDATE questions SET question_text=$1 WHERE id=$2', ['Editorial change', questions[0]]);
    assert.equal((await pool.query('SELECT revision FROM questions WHERE id=$1', [questions[0]])).rows[0].revision, 2);
    assert.equal(Number((await pool.query('SELECT revision FROM question_bank_revisions WHERE category=$1', [category])).rows[0].revision), Number(revision) + 1);
  });
