const { withVerifiedAdmin } = require('../helpers/verified-admin');
// Domain fixture SQL mocks are isolated from the separately tested atomic audit adapter.
require('node:test').mock.method(require('../../build/main/admin-mutation-audit.js'), 'withAdminMutationAudit', nk => nk);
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
      if (sql.includes('FROM questions') || sql.includes('FROM public_question_catalogue')) return [row];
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
  withVerifiedAdmin(nk, ctx.userId, 42);
  return { nk, writes, row: () => row };
}
const call = (name, f, payload) => JSON.parse(admin[name](ctx, logger, f.nk, JSON.stringify({ expectedRevision: 1, ...payload })));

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


test('admin detail, listing, export and partial edits preserve UTF-8 options from database bytes', () => {
  const f = fixture(), options = ['Oʻzbekiston 🇺🇿', '日本語'];
  f.row().options = Array.from(Buffer.from(JSON.stringify(options), 'utf8'));
  assert.deepEqual(call('rpcAdminGetQuestion', f, { questionId: 'q1' }).question.options, options);
  assert.deepEqual(call('rpcAdminListQuestions', f, {}).items[0].options, options);
  assert.deepEqual(call('rpcAdminExportQuestions', f, {}).questions[0].options, options);
  assert.doesNotThrow(() => call('rpcAdminUpdateQuestion', f, { questionId: 'q1', updates: { correctIndex: 1 } }));
});

const imageAsset = { id: '11111111-1111-4111-8111-111111111111', width: 800, height: 500 };
const imageQuestion = { ...imageAsset, alt: 'A stone arch above a river', essential: false };
function imageFixture() {
  const f = fixture(), query = f.nk.sqlQuery;
  f.nk.sqlQuery = (sql, params) => (sql.includes('FROM question_images') || sql.includes('UPDATE question_images')) && !sql.includes('FROM questions') ? [imageAsset] : query(sql, params);
  return f;
}
test('image metadata survives create, cache, detail, list, export and partial edits; removal is explicit', () => {
  const f = imageFixture();
  call('rpcAdminCreateQuestion', f, { question: { ...question, image: { ...imageQuestion, width: 9999 } } });
  assert.deepEqual(JSON.parse(f.row().image), imageQuestion, 'dimensions come from stored pixels');
  assert.deepEqual(call('rpcAdminGetQuestion', f, { questionId: 'q1' }).question.image, imageQuestion);
  assert.deepEqual(call('rpcAdminListQuestions', f, {}).items[0].image, imageQuestion);
  assert.deepEqual(call('rpcAdminExportQuestions', f, {}).questions[0].image, imageQuestion);
  refreshQuestionCache('reading', f.nk, logger);
  assert.deepEqual(config.getQuestionCache().reading.questions[0].image, imageQuestion);
  call('rpcAdminUpdateQuestion', f, { questionId: 'q1', updates: { explanation: 'New explanation' } });
  assert.deepEqual(JSON.parse(f.row().image), imageQuestion);
  call('rpcAdminUpdateQuestion', f, { questionId: 'q1', updates: { image: null } });
  assert.equal(f.row().image, null);
});
test('invalid image references and missing descriptions fail before question writes', () => {
  for (const image of [{ ...imageQuestion, id: 'https://example.com/image.jpg' }, { ...imageQuestion, alt: '' }, { ...imageQuestion, alt: 'a'.repeat(301) }]) {
    const f = imageFixture();
    assert.throws(() => call('rpcAdminCreateQuestion', f, { question: { ...question, image } }), /image|description/);
    assert.equal(f.writes.length, 0);
  }
});
