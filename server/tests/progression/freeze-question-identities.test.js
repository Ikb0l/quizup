const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { freezeProgressionQuestions } = require('../../build/main/progression/sources.js');

const logger = { info() {}, warn() {}, error() {}, debug() {} };
const questionIds = [
  '11111111-1111-4111-8111-111111111111',
  '22222222-2222-4222-8222-222222222222',
];
const topicId = '33333333-3333-4333-8333-333333333333';
const items = questionIds.map((id, index) => ({ id, item_id: `stable-item-${index}`, topic_id: topicId, name: 'Grammar' }));

function state() {
  return {
    matchId: 'progression-identity-test', category: 'grammar', players: {},
    progressionContext: { epochId: 'test' },
    questions: questionIds.map((id, index) => ({ id, questionText: `Question ${index}`,
      options: ['A', 'B'], correctIndex: 0 })),
  };
}

function database(settledRows) {
  const statements = [];
  const nk = {
    sha256Hash: value => crypto.createHash('sha256').update(value).digest('hex'),
    sqlQuery(sql, params) {
      statements.push({ sql, params });
      if (sql.includes('JOIN progression_item_aliases a')) return settledRows;
      if (sql.includes('UPDATE questions q SET progression_item_id')) return items;
      throw new Error(`Unexpected query: ${sql}`);
    },
  };
  return { nk, statements };
}

test('settled question identities are read without repeated row writes', () => {
  const f = database(items);
  const match = state();
  freezeProgressionQuestions(match, f.nk, logger);
  assert.equal(f.statements.length, 1);
  assert.match(f.statements[0].sql, /a\.content_hash=i\.hash/);
  assert.deepEqual(match.progressionQuestionFacts.map(fact => fact.itemId), items.map(item => item.item_id));
});

test('missing or changed aliases keep the atomic assignment path', () => {
  for (const settledRows of [[], items.slice(0, 1)]) {
    const f = database(settledRows);
    const match = state();
    freezeProgressionQuestions(match, f.nk, logger);
    assert.equal(f.statements.length, 2);
    assert.match(f.statements[1].sql, /UPDATE questions q SET progression_item_id=COALESCE/);
    assert.match(f.statements[1].sql, /ON CONFLICT\(question_id\) DO UPDATE/);
    assert.deepEqual(match.progressionQuestionFacts.map(fact => fact.itemId), items.map(item => item.item_id));
  }
});

test('overtime appends only new question facts while retaining original indices and hashes', () => {
  const match = state();
  const regulation = match.questions.splice(1);
  const statements = [];
  const nk = {
    sha256Hash: value => crypto.createHash('sha256').update(value).digest('hex'),
    sqlQuery(sql, params) {
      const input = JSON.parse(params[0]); statements.push(input);
      return input.map(value => items.find(item => item.id === value.questionId));
    },
  };
  freezeProgressionQuestions(match, nk, logger);
  const frozen = match.progressionQuestionFacts[0];
  match.questions.push(...regulation);
  freezeProgressionQuestions(match, nk, logger);
  assert.equal(statements.length, 2);
  assert.deepEqual(statements[1].map(item => item.questionId), [questionIds[1]]);
  assert.equal(match.progressionQuestionFacts[0], frozen);
  assert.deepEqual(match.progressionQuestionFacts.map(fact => fact.index), [0, 1]);
  freezeProgressionQuestions(match, nk, logger);
  assert.equal(statements.length, 2);
});

test('failed overtime identity resolution retains regulation facts and retries the same suffix', () => {
  const match = state();
  const extra = match.questions.splice(1);
  freezeProgressionQuestions(match, database(items.slice(0, 1)).nk, logger);
  const frozen = match.progressionQuestionFacts[0];
  match.questions.push(...extra);
  freezeProgressionQuestions(match, { sqlQuery() { throw new Error('temporary outage'); }, sha256Hash: value => value }, logger);
  assert.equal(match.progressionQuestionFacts.length, 1);
  assert.equal(match.progressionQuestionFacts[0], frozen);
  freezeProgressionQuestions(match, database(items.slice(1)).nk, logger);
  assert.equal(match.progressionQuestionFacts.length, 2);
  assert.equal(match.progressionQuestionFacts[0], frozen);
});
