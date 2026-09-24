const test = require('node:test');
const assert = require('node:assert/strict');
const admin = require('../../build/main/admin.js');
const { rpcAdminQuestionWorkspace, rpcAdminQuestionImports } = require('../../build/main/question-workspace.js');

const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const logger = { info() {}, warn() {}, error() {}, debug() {} };
const ctx = { userId: 'actor' };

test('draft, import and revision lists continue past 100 with stable cursors', t => {
  t.mock.method(admin, 'requireAdminCapability', () => ({ telegramId: 1 }));
  const drafts = Array.from({ length: 101 }, (_, i) => ({ id: id(i + 1), updated_at: new Date(Date.UTC(2026, 8, 23, 0, 0, 101 - i)).toISOString() }));
  const imports = Array.from({ length: 101 }, (_, i) => ({ id: id(i + 201), created_at: new Date(Date.UTC(2026, 8, 23, 0, 0, 101 - i)).toISOString() }));
  const revisions = Array.from({ length: 105 }, (_, i) => ({ revision: 105 - i, created_at: '2026-09-23T00:00:00Z', content: '{}' }));
  const nk = { sqlQuery(sql, args) {
    if (sql.includes('admin_question_drafts d')) {
      const available = drafts.filter(row => !args[1] || row.updated_at < args[1] ||
        row.updated_at === args[1] && row.id < args[2]);
      return available.slice(0, args[3]).map(row => ({ data: JSON.stringify(row) }));
    }
    if (sql.includes('admin_question_imports j')) {
      const available = imports.filter(row => !args[1] || row.created_at < args[1] ||
        row.created_at === args[1] && row.id < args[2]);
      return available.slice(0, args[3]).map(row => ({ data: JSON.stringify(row) }));
    }
    if (sql.includes('FROM question_revisions')) return revisions.filter(row => !args[1] || row.revision < args[1]).slice(0, args[2]);
    throw new Error('Unexpected SQL: ' + sql);
  } };
  const page = (rpc, action, cursor = null) => JSON.parse(rpc(ctx, logger, nk,
    JSON.stringify({ action, cursor, questionId: id(999), limit: 50 }))).data;
  for (const [rpc, action, expected] of [
    [rpcAdminQuestionWorkspace, 'listPage', 101],
    [rpcAdminQuestionImports, 'listPage', 101],
    [rpcAdminQuestionWorkspace, 'historyPage', 105],
  ]) {
    const found = [];
    let cursor = null;
    do {
      const result = page(rpc, action, cursor);
      found.push(...result.items);
      cursor = result.nextCursor;
    } while (cursor);
    assert.equal(found.length, expected);
    assert.equal(new Set(found.map(row => row.id || row.revision)).size, expected);
  }
});
