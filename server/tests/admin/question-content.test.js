const test = require('node:test');
const assert = require('node:assert/strict');
const admin = require('../../build/main/admin.js');
const config = require('../../build/main/config.js');
const { refreshQuestionCache } = require('../../build/main/match-helpers.js');
const { parseQuestionCorrectIndex, validateQuestionOptions } = require('../../build/main/question-content.js');
const logger = { info() {}, warn() {}, error() {}, debug() {} };
const ctx = { userId: 'editor', env: { ADMIN_TELEGRAM_IDS: '42' } };
const passage = 'A. The observatory opened in 1997.\n\nB. Visitors arrive by bus.';
const question = { category: 'reading', difficulty: 'easy', questionType: 'mcq',
  questionText: 'When did the observatory open?', options: ['1997', '2007'], correctIndex: 0,
  explanation: 'Paragraph A gives the opening year.', passageText: passage };

function fixture() {
  config.invalidateCategoriesCache();
  let row = { id: 'q1', category: 'reading', difficulty: 'easy', question_type: 'mcq',
    question_text: question.questionText, options: question.options, correct_index: 0,
    explanation: question.explanation, passage_text: passage };
  const writes = [];
  const nk = {
    uuidv4: () => 'q1',
    storageRead: reads => reads[0].collection === 'player_data' ? [{ value: { telegramId: 42 } }] : [],
    storageWrite() {}, storageDelete() {}, storageList: () => ({ objects: [] }),
    sqlQuery(sql) {
      if (sql.includes('FROM categories')) return [{ id: 'category1', category_key: 'reading', name: 'Reading', is_active: true }];
      if (sql.includes('COUNT(*) as count FROM questions')) return [{ count: 1 }];
      if (sql.includes('FROM questions')) return [row];
      return [];
    },
    sqlExec(sql, params) {
      writes.push({ sql, params });
      if (sql.includes('INSERT INTO questions')) {
        const columns = sql.match(/INSERT INTO questions \(([^)]+)\)/)[1].split(',').map(value => value.trim());
        row = Object.fromEntries(columns.map((key, i) => [key, key === 'options' ? JSON.parse(params[i]) : params[i]]));
      } else if (sql.startsWith('UPDATE questions SET')) {
        for (const match of sql.matchAll(/(\w+) = \$(\d+)/g)) {
          if (match[1] !== 'id') row[match[1]] = params[Number(match[2]) - 1];
        }
      }
      return { rowsAffected: 1 };
    },
  };
  return { nk, writes, row: () => row };
}
const call = (name, f, payload) => JSON.parse(admin[name](ctx, logger, f.nk, JSON.stringify(payload)));

test('question creation, detail, listing, export, and import preserve the full reading passage', () => {
  const f = fixture();
  call('rpcAdminCreateQuestion', f, { question });
  assert.equal(f.row().passage_text, passage);
  assert.equal(call('rpcAdminGetQuestion', f, { questionId: 'q1' }).question.passageText, passage);
  assert.equal(call('rpcAdminListQuestions', f, {}).items[0].passageText, passage);
  const exported = call('rpcAdminExportQuestions', f, {}).questions;
  assert.equal(exported[0].passageText, passage);
  const imported = call('rpcAdminBulkImportQuestions', f, { category: 'reading', questions: exported, allowedQuestionTypes: ['mcq'] });
  assert.equal(imported.imported, 1);
  assert.equal(f.row().passage_text, passage);
});

test('partial edits preserve passages; editors can replace or deliberately clear them', () => {
  const f = fixture();
  call('rpcAdminUpdateQuestion', f, { questionId: 'q1', updates: { explanation: 'Updated explanation' } });
  assert.equal(f.row().passage_text, passage);
  call('rpcAdminUpdateQuestion', f, { questionId: 'q1', updates: { passage_text: 'Replacement\npassage' } });
  assert.equal(f.row().passage_text, 'Replacement\npassage');
  call('rpcAdminUpdateQuestion', f, { questionId: 'q1', updates: { passageText: '' } });
  assert.equal(f.row().passage_text, '');
});

test('content writes reject whitespace prompts and visually duplicate answers', () => {
  for (const invalid of [{ ...question, questionText: ' \n ' }, { ...question, options: ['Same answer', ' Same  answer '] }]) {
    const f = fixture();
    assert.throws(() => call('rpcAdminCreateQuestion', f, { question: invalid }), /required|distinct/);
    assert.equal(f.writes.some(write => write.sql.includes('INSERT INTO questions')), false);
  }
  assert.doesNotThrow(() => validateQuestionOptions(['Polish', 'polish']));
});

test('answer indices cannot be silently truncated during import or update', () => {
  for (const value of ['1.5', '1answer', 1.5, '', null, true]) {
    assert.ok(Number.isNaN(parseQuestionCorrectIndex(value)));
    const f = fixture();
    assert.throws(() => call('rpcAdminUpdateQuestion', f, { questionId: 'q1', updates: { correctIndex: value } }), /correct index/);
    const result = call('rpcAdminBulkImportQuestions', f, { category: 'reading', questions: [{ ...question, correctIndex: value }], allowedQuestionTypes: ['mcq'] });
    assert.equal(result.imported, 0);
    assert.equal(result.errors.length, 1);
  }
  assert.equal(parseQuestionCorrectIndex('1'), 1);
});

test('cache excludes invalid legacy answers while preserving valid case-sensitive content', () => {
  const f = fixture();
  f.nk.sqlQuery = () => [
    { ...f.row(), id: 'duplicate', options: ['Same', ' Same '] },
    { ...f.row(), id: 'blank', question_text: ' ' },
    { ...f.row(), id: 'fraction', correct_index: '0.5' },
    { ...f.row(), id: 'valid', options: ['Polish', 'polish'] },
  ];
  refreshQuestionCache('reading', f.nk, logger);
  assert.deepEqual(config.getQuestionCache().reading.questions.map(q => q.id), ['valid']);
  assert.equal(config.getQuestionCache().reading.questions[0].passageText, passage);
});
