import { requireAdminCapability } from './admin';
import { publicReport, reportJson, reportPage, reportRequest, reportUuid, REPORT_SELECT } from './reports';

export function rpcAdminListReportReasons(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  requireAdminCapability(ctx, nk, logger, 'reports.view');
  return JSON.stringify({ reasons: nk.sqlQuery(`SELECT kind,code,label_en AS "labelEn",label_uz AS "labelUz",
    enabled,sort_order AS "sortOrder",version FROM moderation_report_reasons ORDER BY kind,sort_order,code`) });
}

export function rpcAdminSaveReportReason(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var admin = requireAdminCapability(ctx, nk, logger, 'reports.configure');
  var request = reportRequest(ctx, payload);
  if (['question', 'player', 'community_post', 'community_comment'].indexOf(request.kind) < 0) throw new Error('Invalid report kind');
  if (typeof request.code !== 'string' || !/^[a-z][a-z0-9_]{0,39}$/.test(request.code)) throw new Error('Invalid reason code');
  if (typeof request.labelEn !== 'string' || !request.labelEn.trim() || request.labelEn.length > 100
    || typeof request.labelUz !== 'string' || !request.labelUz.trim() || request.labelUz.length > 100) throw new Error('Invalid reason label');
  if (typeof request.enabled !== 'boolean' || !Number.isSafeInteger(request.sortOrder) || request.sortOrder < 0 || request.sortOrder > 1000
    || !Number.isSafeInteger(request.version) || request.version < 0) throw new Error('Invalid reason settings');
  var rows: any = nk.sqlQuery(`WITH previous AS MATERIALIZED (
      SELECT * FROM moderation_report_reasons WHERE kind=$1 AND code=$2
    ), changed AS (
      INSERT INTO moderation_report_reasons(kind,code,label_en,label_uz,enabled,sort_order)
      SELECT $1,$2,$3,$4,$5,$6 WHERE $7=0 OR EXISTS(SELECT 1 FROM previous WHERE version=$7)
      ON CONFLICT(kind,code) DO UPDATE SET label_en=$3,label_uz=$4,enabled=$5,sort_order=$6,
        version=moderation_report_reasons.version+1 WHERE moderation_report_reasons.version=$7
      RETURNING *
    ), audit AS (
      INSERT INTO admin_audit_log(admin_id,admin_telegram_id,action_type,target_type,target_id,old_value,new_value)
      SELECT $8,$9,'report_reason_save','report_reason',c.kind||':'||c.code,
        (SELECT to_jsonb(p) FROM previous p),to_jsonb(c) FROM changed c RETURNING id
    ) SELECT code FROM changed`, [request.kind, request.code, request.labelEn.trim(), request.labelUz.trim(),
    request.enabled, request.sortOrder, request.version, ctx.userId, admin.telegramId]);
  if (!rows.length) throw new Error('Reason changed; refresh before saving');
  return JSON.stringify({ success: true });
}

export function rpcAdminListReports(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  requireAdminCapability(ctx, nk, logger, 'reports.view');
  return JSON.stringify(reportPage(nk, null, reportRequest(ctx, payload)));
}

function readAdminReport(nk: nkruntime.Nakama, id: string, adminId: string, telegramId: number): any {
  var rows: any = nk.sqlQuery(`WITH audit AS (
    INSERT INTO admin_audit_log(admin_id,admin_telegram_id,action_type,target_type,target_id)
    SELECT $2,$3,'report_message_view','report',id::text FROM moderation_reports WHERE id=$1 AND context ? 'message'
    RETURNING id
  ) SELECT ` + REPORT_SELECT + `, internal_note, version, reporter_id::text, target_user_id::text,
    reviewed_by::text FROM moderation_reports WHERE id=$1`, [id, adminId, telegramId]);
  if (!rows.length) throw new Error('Report unavailable');
  var row = rows[0];
  return { ...publicReport(row), context: reportJson(row.context), internalNote: row.internal_note,
    version: row.version, reporterId: row.reporter_id, targetUserId: row.target_user_id, reviewedBy: row.reviewed_by };
}

export function rpcAdminGetReport(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var admin = requireAdminCapability(ctx, nk, logger, 'reports.view');
  var request = reportRequest(ctx, payload);
  if (!reportUuid(request.id)) throw new Error('Invalid report ID');
  return JSON.stringify(readAdminReport(nk, request.id, ctx.userId!, admin.telegramId));
}

export function rpcAdminReviewReport(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var admin = requireAdminCapability(ctx, nk, logger, 'reports.review');
  var request = reportRequest(ctx, payload);
  if (!reportUuid(request.id) || !Number.isSafeInteger(request.version) || request.version < 1) throw new Error('Invalid report version');
  var status = request.status;
  var outcome = request.outcome;
  var allowed: {[status: string]: string[]} = { pending: [''], reviewing: [''], resolved: ['corrected', 'action_taken'], dismissed: ['no_violation', 'insufficient_evidence', 'duplicate'] };
  if (!Object.prototype.hasOwnProperty.call(allowed, status) || allowed[status].indexOf(outcome) < 0) throw new Error('Invalid report outcome');
  if (typeof request.internalNote !== 'string' || request.internalNote.length > 2000) throw new Error('Invalid internal note');
  // Lock the observed version and commit its audit in the same statement as the decision.
  var rows: any = nk.sqlQuery(`WITH previous AS MATERIALIZED (
      SELECT * FROM moderation_reports WHERE id=$1 AND version=$2 FOR UPDATE
    ), changed AS (
      UPDATE moderation_reports r SET status=$3, outcome=$4, internal_note=$5, reviewed_by=$6,
        version=r.version+1, updated_at=clock_timestamp()
      FROM previous p WHERE r.id=p.id AND r.version=p.version RETURNING r.*
    ), audit AS (
      INSERT INTO admin_audit_log(admin_id,admin_telegram_id,action_type,target_type,target_id,old_value,new_value)
      SELECT $6,$7,'report_review','report',c.id::text,
        jsonb_build_object('status',p.status,'outcome',p.outcome,'internalNote',p.internal_note,'version',p.version),
        jsonb_build_object('status',c.status,'outcome',c.outcome,'internalNote',c.internal_note,'version',c.version)
      FROM changed c JOIN previous p ON p.id=c.id RETURNING id
    ) SELECT id FROM changed`, [request.id, request.version, status, outcome, request.internalNote.trim(), ctx.userId, admin.telegramId]);
  if (!rows.length) throw new Error('Report changed; refresh before saving');
  return JSON.stringify(readAdminReport(nk, request.id, ctx.userId!, admin.telegramId));
}
