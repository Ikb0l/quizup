const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { readFileSync, existsSync } = require('node:fs');
const { Pool } = require('pg');
const reports = existsSync(__dirname + '/../../build/main/reports.js') ? require('../../build/main/reports.js') : {};
const admin = existsSync(__dirname + '/../../build/main/admin-reports.js') ? require('../../build/main/admin-reports.js') : {};
const logger = { info() {}, error() {}, warn() {}, debug() {} };

test('moderation reports against PostgreSQL', { skip: process.env.RELIABILITY_SQL_TESTS !== '1' }, async t => {
  assert.equal(typeof reports.rpcSubmitReport, 'function', 'report submission RPC must exist');
  const [container] = JSON.parse(execFileSync('docker', ['inspect', 'beneficial-knowledge-wsl-postgres'], { encoding: 'utf8' }));
  const env = Object.fromEntries(container.Config.Env.map(v => [v.slice(0, v.indexOf('=')), v.slice(v.indexOf('=') + 1)]));
  const schema = 'reports_qa_' + randomUUID().replaceAll('-', '');
  const pool = new Pool({ host: '127.0.0.1', port: 5433, database: env.POSTGRES_DB, user: env.POSTGRES_USER, password: env.POSTGRES_PASSWORD, max: 5, options: '-c search_path=' + schema + ',public -c timezone=Pacific/Honolulu' });
  const me = randomUUID(), rival = randomUUID(), outsider = randomUUID();
  const questionId = randomUUID();
  const question = { questionNumber: 1, questionId, questionText: 'Original question', options: ['Original A', 'Original B'], correctIndex: 1, myAnswerIndex: 0, myCorrect: false, explanation: 'Original explanation' };
  async function rpc(fn, user, payload = {}, role = '') {
    const results = [];
    for (;;) {
      let index = 0, pending;
      const execute = (sql, params = []) => {
        if (sql.includes('SELECT admin_level FROM admin_users')) return role ? [{ admin_level: role }] : [];
        if (sql.includes('SELECT id FROM user_bans')) return [];
        const current = index++;
        if (results[current]) {
          assert.equal(sql, results[current].sql); assert.deepEqual(params, results[current].params);
          return results[current].rows;
        }
        pending = { sql, params }; throw pending;
      };
      try {
        return JSON.parse(fn({ userId: user, env: {} }, logger, { sqlQuery: execute, sqlExec: execute,
          storageRead: () => role ? [{ value: { telegramId: 123 } }] : [],
        }, JSON.stringify(payload)));
      } catch (error) {
        if (error !== pending || !pending) throw error;
        const { rows } = await pool.query(pending.sql, pending.params);
        results.push({ ...pending, rows });
      }
    }
  }
  let receipt;
  const submission = { kind: 'question', matchId: 'saved.match', questionNumber: 1, questionId, reasonCode: 'wrong_answer', note: 'Please check B', requestId: randomUUID() };
  try {
    await pool.query('CREATE SCHEMA ' + schema);
    await pool.query('CREATE TABLE users(id uuid PRIMARY KEY, username text, display_name text); CREATE TABLE storage(user_id uuid, collection text, key text, read int)');
    await pool.query("INSERT INTO users VALUES($1,'me','Me'),($2,'rival','Rival'),($3,'outsider','Outsider')", [me, rival, outsider]);
    await pool.query(readFileSync(require.resolve('../../migrations/052_match_review_archive.sql'), 'utf8'));
    await pool.query(readFileSync(require.resolve('../../migrations/053_moderation_reports.sql'), 'utf8'));
    const receiptMigration = readFileSync(require.resolve('../../migrations/067_notifications_social_reliability.sql'), 'utf8');
    await pool.query(receiptMigration.slice(receiptMigration.indexOf('CREATE OR REPLACE FUNCTION submit_report_receipt'), receiptMigration.indexOf('ALTER TABLE notification_campaigns')));
    await pool.query('CREATE TABLE admin_audit_log(id uuid DEFAULT gen_random_uuid(), admin_id uuid NOT NULL, admin_telegram_id bigint, action_type varchar(50), target_type varchar(50), target_id varchar(255), old_value jsonb, new_value jsonb, metadata jsonb, created_at timestamptz DEFAULT NOW())');
    await pool.query(`INSERT INTO player_match_archive VALUES($1,'saved.match',1000,'tenses','ranked','loss',$2,$3)`, [me,
      JSON.stringify({ matchId: 'saved.match', opponentId: rival, opponentName: 'Original Rival', category: 'tenses', timestamp: 1000 }), JSON.stringify({ schemaVersion: 1, questions: [question] })]);
    await t.test('only the participant can report a revealed original question; submitted text is ignored', async () => {
      receipt = await rpc(reports.rpcSubmitReport, me, { ...submission, questionText: 'Forged question', correctIndex: 0 });
      assert.equal(receipt.duplicate, false); assert.equal(receipt.report.status, 'pending');
      const saved = (await pool.query('SELECT * FROM moderation_reports WHERE id=$1', [receipt.report.id])).rows[0];
      assert.deepEqual(saved.context.question, question); assert.equal(saved.note, submission.note);
      assert.equal(saved.context.match.opponentName, 'Original Rival');
      await assert.rejects(rpc(reports.rpcSubmitReport, outsider, submission), /Report context unavailable/);
      await assert.rejects(rpc(reports.rpcSubmitReport, me, { ...submission, questionNumber: 2, requestId: randomUUID() }), /Report context unavailable/);
      await assert.rejects(rpc(reports.rpcSubmitReport, me, { ...submission, questionId: randomUUID(), requestId: randomUUID() }), /Report context unavailable/);
      await assert.rejects(rpc(reports.rpcSubmitReport, undefined, submission), /Authentication required/);
    });
    await t.test('retries and concurrent duplicates return one receipt; the owner list excludes private review fields', async () => {
      const attempts = await Promise.all(Array.from({ length: 4 }, () => rpc(reports.rpcSubmitReport, me, { ...submission, requestId: randomUUID() })));
      assert.ok(attempts.every(result => result.duplicate && result.report.id === receipt.report.id));
      const playerSubmission = { kind: 'player', targetUserId: rival, matchId: 'saved.match', reasonCode: 'cheating', note: 'Observed in this match', requestId: randomUUID() };
      const concurrent = await Promise.all(Array.from({ length: 4 }, () => rpc(reports.rpcSubmitReport, me, playerSubmission)));
      assert.equal(new Set(concurrent.map(result => result.report.id)).size, 1);
      assert.equal(concurrent.filter(result => !result.duplicate).length, 1);
      await pool.query("UPDATE moderation_reports SET internal_note='PRIVATE MODERATOR NOTE', reviewed_by=$1", [outsider]);
      const mine = await rpc(reports.rpcGetMyReports, me, { limit: 1 });
      assert.equal(mine.total, 2); assert.equal(mine.reports.length, 1); assert.ok(mine.nextCursor);
      assert.match(mine.reports[0].createdAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
      const next = await rpc(reports.rpcGetMyReports, me, { limit: 1, cursor: mine.nextCursor });
      assert.equal(next.reports.length, 1); assert.equal(next.nextCursor, null);
      assert.notEqual(mine.reports[0].id, next.reports[0].id);
      assert.equal(JSON.stringify(mine).includes('PRIVATE'), false);
      assert.equal('context' in mine.reports[0], false); assert.equal('reviewedBy' in mine.reports[0], false);
      assert.equal((await rpc(reports.rpcGetMyReports, outsider)).total, 0);
      await assert.rejects(rpc(reports.rpcGetMyReports, outsider, { userId: me }), /Forbidden/);
      await assert.rejects(rpc(reports.rpcGetMyReports, me, { status: 'resolved', cursor: mine.nextCursor }), /Invalid report cursor/);
      await assert.rejects(rpc(reports.rpcSubmitReport, me, { ...playerSubmission, targetUserId: me }), /Invalid report target/);
      await assert.rejects(rpc(reports.rpcSubmitReport, me, { ...playerSubmission, targetUserId: outsider, requestId: randomUUID() }), /Report context unavailable/);
      await assert.rejects(rpc(reports.rpcSubmitReport, me, { ...playerSubmission, matchId: '', targetUserId: randomUUID(), requestId: randomUUID() }), /Report target unavailable/);
      await assert.rejects(rpc(reports.rpcSubmitReport, me, { ...playerSubmission, note: 'x'.repeat(1001) }), /Invalid report note/);
    });
    await t.test('admin review uses capabilities, optimistic versioning and an atomic audit; players see only the outcome', async () => {
      await assert.rejects(rpc(admin.rpcAdminGetReport, me, { id: receipt.report.id }), /Telegram ID not found/);
      const detail = await rpc(admin.rpcAdminGetReport, outsider, { id: receipt.report.id }, 'admin');
      assert.deepEqual(detail.context.question, question); assert.equal(detail.internalNote, 'PRIVATE MODERATOR NOTE');
      const input = { id: detail.id, version: detail.version, status: 'resolved', outcome: 'corrected', internalNote: 'Checked original source' };
      const concurrent = await Promise.allSettled([rpc(admin.rpcAdminReviewReport, outsider, input, 'admin'), rpc(admin.rpcAdminReviewReport, outsider, { ...input, internalNote: 'A competing decision' }, 'admin')]);
      assert.equal(concurrent.filter(result => result.status === 'fulfilled').length, 1);
      assert.match(concurrent.find(result => result.status === 'rejected').reason.message, /Report changed/);
      const audit = (await pool.query("SELECT * FROM admin_audit_log WHERE action_type='report_review'")).rows;
      assert.equal(audit.length, 1); assert.equal(audit[0].old_value.status, 'pending'); assert.equal(audit[0].new_value.status, 'resolved');
      const mine = await rpc(reports.rpcGetMyReports, me, { status: 'resolved' });
      assert.equal(mine.total, 1); assert.equal(mine.reports[0].outcome, 'corrected');
      assert.equal(JSON.stringify(mine).includes('internal'), false);
      const retry = await rpc(reports.rpcSubmitReport, me, submission);
      assert.equal(retry.report.id, receipt.report.id); assert.equal(retry.report.status, 'resolved'); assert.equal(retry.duplicate, true);
      const latest = await rpc(admin.rpcAdminGetReport, outsider, { id: receipt.report.id }, 'admin');
      await assert.rejects(rpc(admin.rpcAdminReviewReport, outsider, { ...input, version: latest.version, status: 'pending', outcome: 'corrected' }, 'admin'), /Invalid report outcome/);
      await pool.query("ALTER TABLE admin_audit_log ADD CONSTRAINT reject_audit_for_test CHECK(action_type<>'report_review') NOT VALID");
      await assert.rejects(rpc(admin.rpcAdminReviewReport, outsider, { ...input, version: latest.version, internalNote: 'Must roll back' }, 'admin'), /reject_audit_for_test/);
      assert.equal((await rpc(admin.rpcAdminGetReport, outsider, { id: receipt.report.id }, 'admin')).version, latest.version);
      await pool.query('ALTER TABLE admin_audit_log DROP CONSTRAINT reject_audit_for_test');
    });
    await t.test('only super admins configure reasons; disabled reasons reject new reports and historical labels stay unchanged', async () => {
      const configured = await rpc(admin.rpcAdminListReportReasons, outsider, {}, 'admin');
      const original = configured.reasons.find(reason => reason.kind === 'question' && reason.code === 'wrong_answer');
      const change = { ...original, labelEn: 'Updated label', labelUz: 'Yangi nom', enabled: false };
      await assert.rejects(rpc(admin.rpcAdminSaveReportReason, outsider, change, 'admin'), /Missing required admin capability/);
      await rpc(admin.rpcAdminSaveReportReason, outsider, change, 'super_admin');
      await assert.rejects(rpc(admin.rpcAdminSaveReportReason, outsider, change, 'super_admin'), /Reason changed/);
      const available = await rpc(reports.rpcGetReportReasons, me, { kind: 'question' });
      assert.equal(available.reasons.some(reason => reason.code === 'wrong_answer'), false);
      await assert.rejects(rpc(reports.rpcSubmitReport, me, { ...submission, requestId: randomUUID() }), /Report reason unavailable/);
      const historical = await rpc(reports.rpcGetMyReports, me, { status: 'resolved' });
      assert.equal(historical.reports[0].reasonLabels.en, 'Wrong answer');
      await rpc(admin.rpcAdminSaveReportReason, outsider, { kind: 'question', code: 'missing_image', labelEn: 'Missing image', labelUz: 'Rasm yo‘q', enabled: true, sortOrder: 35, version: 0 }, 'super_admin');
      assert.ok((await rpc(reports.rpcGetReportReasons, me, { kind: 'question' })).reasons.some(reason => reason.code === 'missing_image'));
      assert.equal((await pool.query("SELECT COUNT(*)::int AS n FROM admin_audit_log WHERE action_type='report_reason_save'")).rows[0].n, 2);
    });
    await t.test('the daily allowance bounds simultaneous distinct reports; identities and context survive target removal', async () => {
      const targets = Array.from({ length: 15 }, () => randomUUID());
      for (const id of targets) await pool.query("INSERT INTO users VALUES($1,'qa_target','Preserved target')", [id]);
      const attempts = await Promise.allSettled(targets.map(targetUserId => rpc(reports.rpcSubmitReport, outsider,
        { kind: 'player', targetUserId, reasonCode: 'spam', requestId: randomUUID() })));
      assert.equal(attempts.filter(result => result.status === 'fulfilled').length, 10);
      assert.ok(attempts.filter(result => result.status === 'rejected').every(result => /Report limit reached/.test(result.reason.message)));
      const saved = attempts.find(result => result.status === 'fulfilled').value.report;
      const detail = await rpc(admin.rpcAdminGetReport, me, { id: saved.id }, 'admin');
      await pool.query('DELETE FROM users WHERE id=$1', [detail.targetUserId]);
      const after = await rpc(admin.rpcAdminGetReport, me, { id: saved.id }, 'admin');
      assert.equal(after.targetUserId, null); assert.equal(after.context.target.displayName, 'Preserved target');
      assert.equal(after.context.target.userId, detail.targetUserId);
      assert.equal((await rpc(reports.rpcGetMyReports, outsider)).total, 10);
      const queue = await rpc(admin.rpcAdminListReports, me, { status: 'pending', kind: 'player', limit: 4 }, 'admin');
      let cursor = queue.nextCursor, seen = queue.reports.map(row => row.id);
      while (cursor) {
        const page = await rpc(admin.rpcAdminListReports, me, { status: 'pending', kind: 'player', limit: 4, cursor }, 'admin');
        seen.push(...page.reports.map(row => row.id)); cursor = page.nextCursor;
      }
      assert.equal(seen.length, 11); assert.equal(new Set(seen).size, 11);
    });
    await t.test('a legacy match summary can contextualize a player report without exposing missing question answers', async () => {
      const summary = { matchId: 'legacy.match', category: 'tenses', timestamp: 1000, opponentId: rival, opponentName: 'Legacy rival' };
      await pool.query("INSERT INTO player_match_archive VALUES($1,'legacy.match',1000,'tenses','ranked','loss',$2,NULL)", [me, JSON.stringify(summary)]);
      const result = await rpc(reports.rpcSubmitReport, me, { kind: 'player', targetUserId: rival, matchId: 'legacy.match', reasonCode: 'spam', requestId: randomUUID() });
      const detail = await rpc(admin.rpcAdminGetReport, outsider, { id: result.report.id }, 'admin');
      assert.deepEqual(detail.context.match, summary); assert.equal(detail.context.question, undefined);
      await assert.rejects(rpc(reports.rpcSubmitReport, me, { ...submission, matchId: 'legacy.match', reasonCode: 'unclear', requestId: randomUUID() }), /Report context unavailable/);
    });
  } finally {
    await pool.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE'); await pool.end();
  }
});
