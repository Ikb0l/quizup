const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const admin = require('../../build/main/admin.js');
const helpers = require('../../build/main/match-helpers.js');
const { rpcAdminQuestionWorkspace: rpc } = require('../../build/main/question-workspace.js');
const logger = { info() {}, warn() {}, error() {}, debug() {} };
test('topic deletion requires super admin access for both preview and commit', t => {
  t.mock.method(admin, 'requireAdminCapability', () => ({ telegramId: 42 }));
  t.mock.method(admin, 'requireSuperAdmin', () => { throw new Error('Super admin access required'); });
  for (const action of ['previewTopicDeletion', 'deleteTopicQuestions']) {
    assert.throws(() => rpc({ userId: randomUUID() }, logger, { sqlQuery() { assert.fail('Unauthorized SQL'); } }, JSON.stringify({ action })), /Super admin/);
  }
});
test('topic deletion validates scope and uses atomic audited receipts for retry and cache refresh', t => {
  const actor = randomUUID(), operationId = randomUUID();
  t.mock.method(admin, 'requireAdminCapability', () => ({ telegramId: 42 }));
  t.mock.method(admin, 'requireSuperAdmin', () => ({ telegramId: 42 }));
  const refresh = t.mock.method(helpers, 'refreshQuestionCache', () => {});
  const params = [], result = { deletedCount: 2501, topics: [{ category: 'science' }] };
  const nk = { uuidv4: randomUUID, sqlQuery(sql, values) {
    assert.match(sql, /execute_admin_mutation/); params.push(values);
    return [{ result: JSON.stringify({ rows: [{ data: JSON.stringify(result) }], rowsAffected: 1 }) }];
  } };
  const request = { action: 'deleteTopicQuestions', category: 'science', includeSubtopics: false,
    revision: 'a'.repeat(32), confirmation: 'Science', operationId };
  for (const invalid of [{ category: '' }, { includeSubtopics: 'false' }, { operationId: undefined }, { revision: null }]) {
    assert.throws(() => rpc({ userId: actor }, logger, nk, JSON.stringify({ ...request, ...invalid })));
  }
  assert.equal(params.length, 0);
  for (let retry = 0; retry < 2; retry++) assert.deepEqual(JSON.parse(rpc({ userId: actor }, logger, nk, JSON.stringify(request))).data, result);
  assert.deepEqual(params[0], params[1]);
  assert.match(params[0][5], /SELECT delete_topic_questions/);
  assert.equal(refresh.mock.calls.length, 2);
});
