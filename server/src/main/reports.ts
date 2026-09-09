export function reportRequest(ctx: nkruntime.Context, payload: string): any {
  if (!ctx.userId) throw new Error('Authentication required');
  if (payload.length > 6000) throw new Error('Invalid report request');
  var request = JSON.parse(payload || '{}');
  if (!request || typeof request !== 'object' || Array.isArray(request)) throw new Error('Invalid report request');
  if (request.userId && request.userId !== ctx.userId) throw new Error('Forbidden');
  return request;
}

export function reportUuid(value: any): boolean {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

export function reportJson(value: any): any {
  return typeof value === 'string' ? JSON.parse(value) : value;
}

// Public responses are an explicit projection. Administrative notes/identities never leave the queue.
export function publicReport(row: any): any {
  var context = reportJson(row.context);
  return { id: row.id, kind: row.kind, reasonCode: row.reason_code, reasonLabels: reportJson(row.reason_labels),
    note: row.note, status: row.status, outcome: row.outcome,
    createdAt: row.created_at.slice(0, 23).replace(' ', 'T') + 'Z',
    updatedAt: row.updated_at.slice(0, 23).replace(' ', 'T') + 'Z',
    subject: row.kind === 'question' ? context.question.questionText : context.target.displayName,
    matchId: context.match ? context.match.matchId : null,
    ...(context.message ? { messageId: context.message.id } : {}),
    questionNumber: context.question ? context.question.questionNumber : null };
}

export var REPORT_SELECT = `id, kind, reason_code, reason_labels::text, note, context::text, status, outcome,
  to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS.US') || '+00' AS created_at,
  to_char(updated_at AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS.US') || '+00' AS updated_at`;

export function rpcGetReportReasons(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var request = reportRequest(ctx, payload);
  if (request.kind !== 'question' && request.kind !== 'player') throw new Error('Invalid report kind');
  var rows: any = nk.sqlQuery(`SELECT code, label_en AS "labelEn", label_uz AS "labelUz"
    FROM moderation_report_reasons WHERE kind=$1 AND enabled ORDER BY sort_order, code`, [request.kind]);
  return JSON.stringify({ reasons: rows });
}

export function reportPage(nk: nkruntime.Nakama, ownerId: string | null, request: any): any {
  var kind = request.kind || '';
  var status = request.status || '';
  if (['', 'question', 'player'].indexOf(kind) < 0 || ['', 'pending', 'reviewing', 'resolved', 'dismissed'].indexOf(status) < 0) throw new Error('Invalid report filter');
  var limit = Number.isFinite(request.limit) ? Math.max(1, Math.min(50, Math.floor(request.limit))) : 20;
  var filter = '($1::uuid IS NULL OR reporter_id=$1) AND ($2=\'\' OR kind=$2) AND ($3=\'\' OR status=$3)';
  var params: any[] = [ownerId, kind, status];
  var total: any = nk.sqlQuery('SELECT COUNT(*)::int AS total FROM moderation_reports WHERE ' + filter, params);
  if (request.cursor != null) {
    var cursor: any;
    try {
      if (typeof request.cursor !== 'string' || request.cursor.length > 1000) throw new Error();
      cursor = JSON.parse(request.cursor);
      if (!reportUuid(cursor.id) || typeof cursor.createdAt !== 'string'
        || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d{1,6})?\+00$/.test(cursor.createdAt)
        || cursor.kind !== kind || cursor.status !== status) throw new Error();
    } catch (_) { throw new Error('Invalid report cursor'); }
    params.push(cursor.createdAt, cursor.id);
    filter += ' AND (created_at,id)<($4::timestamptz,$5::uuid)';
  }
  params.push(limit + 1);
  var rows: any = nk.sqlQuery('SELECT ' + REPORT_SELECT + ' FROM moderation_reports WHERE ' + filter
    + ' ORDER BY created_at DESC,id DESC LIMIT $' + params.length, params);
  var hasMore = rows.length > limit;
  rows = rows.slice(0, limit);
  var last = rows[rows.length - 1];
  return { reports: rows.map(function(row: any) {
    var report = publicReport(row);
    if (!ownerId) report.reporterName = reportJson(row.context).reporter.displayName;
    return report;
  }), total: total[0].total, nextCursor: hasMore && last ? JSON.stringify({ createdAt: last.created_at, id: last.id, kind: kind, status: status }) : null };
}

export function rpcGetMyReports(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  return JSON.stringify(reportPage(nk, ctx.userId || '', reportRequest(ctx, payload)));
}

export function rpcSubmitReport(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var request = reportRequest(ctx, payload);
  if (request.kind !== 'question' && request.kind !== 'player') throw new Error('Invalid report kind');
  if (!reportUuid(request.requestId)) throw new Error('Invalid request ID');
  if (typeof request.reasonCode !== 'string' || !/^[a-z][a-z0-9_]{0,39}$/.test(request.reasonCode)) throw new Error('Invalid report reason');
  var note = request.note == null ? '' : request.note;
  if (typeof note !== 'string' || note.length > 1000) throw new Error('Invalid report note');
  note = note.trim();
  var matchId = request.matchId == null ? '' : request.matchId;
  if (typeof matchId !== 'string' || matchId.length > 256) throw new Error('Invalid match ID');
  var messageId = request.messageId || '';
  if (messageId && (request.kind !== 'player' || !reportUuid(messageId) || matchId)) throw new Error('Invalid message context');
  var targetKey: string;
  if (request.kind === 'question') {
    if (!matchId || !Number.isSafeInteger(request.questionNumber) || request.questionNumber < 1
      || typeof request.questionId !== 'string' || !request.questionId || request.questionId.length > 256) throw new Error('Invalid question context');
    targetKey = matchId + ':' + request.questionNumber;
  } else {
    if (!reportUuid(request.targetUserId) || request.targetUserId === ctx.userId) throw new Error('Invalid report target');
    targetKey = request.targetUserId + ':' + (messageId ? 'message:' + messageId : matchId);
  }
  var duplicateSql = `SELECT ` + REPORT_SELECT + `, request_id::text, target_key FROM moderation_reports
    WHERE reporter_id=$1 AND (request_id=$2::uuid OR (kind=$3 AND target_key=$4 AND status IN ('pending','reviewing')))
    ORDER BY (request_id=$2::uuid) DESC LIMIT 1`;
  var duplicateParams = [ctx.userId, request.requestId, request.kind, targetKey];
  var existing: any = nk.sqlQuery(duplicateSql, duplicateParams);
  if (existing.length) {
    if (existing[0].kind !== request.kind || existing[0].target_key !== targetKey) throw new Error('Request ID already used');
    if (request.kind === 'question' && reportJson(existing[0].context).question.questionId !== request.questionId) throw new Error('Report context unavailable');
    return JSON.stringify({ report: publicReport(existing[0]), duplicate: true });
  }
  var reasons: any = nk.sqlQuery(`SELECT label_en, label_uz FROM moderation_report_reasons
    WHERE kind=$1 AND code=$2 AND enabled`, [request.kind, request.reasonCode]);
  if (!reasons.length) throw new Error('Report reason unavailable');
  var context: any = { schemaVersion: 1 };
  if (messageId) {
    var messages: any = nk.sqlQuery(`SELECT direct_message_json(m,$3)::text AS message,
      (SELECT jsonb_agg(direct_message_json(neighbor,$3) ORDER BY neighbor.sequence)::text FROM direct_messages neighbor
        WHERE neighbor.conversation_id=m.conversation_id AND neighbor.sequence BETWEEN m.sequence-2 AND m.sequence+2
          AND direct_message_visible(neighbor,$3)) AS messages
      FROM direct_messages m JOIN direct_conversations c ON c.id=m.conversation_id
      WHERE m.id=$1 AND m.sender_id=$2 AND m.deleted_at IS NULL AND direct_message_visible(m,$3)
        AND (c.user_low=$3 OR c.user_high=$3)`, [messageId, request.targetUserId, ctx.userId]);
    if (!messages.length) throw new Error('Report context unavailable');
    context.message = reportJson(messages[0].message);
    context.messages = reportJson(messages[0].messages);
    context.target = context.message.sender;
  }
  if (matchId) {
    var archives: any = nk.sqlQuery(`SELECT summary::text, review::text FROM player_match_archive
      WHERE user_id=$1 AND match_id=$2 AND (review IS NOT NULL OR $3='player')`, [ctx.userId, matchId, request.kind]);
    if (!archives.length) throw new Error('Report context unavailable');
    context.match = reportJson(archives[0].summary);
    if (request.kind === 'question') {
      var questions = reportJson(archives[0].review).questions || [];
      context.question = questions.find(function(question: any) {
        return question.questionNumber === request.questionNumber && question.questionId === request.questionId;
      });
      if (!context.question) throw new Error('Report context unavailable');
    } else if (context.match.opponentId !== request.targetUserId || context.match.isBotMatch) {
      throw new Error('Report context unavailable');
    }
  }
  var identities: any = nk.sqlQuery(`SELECT id::text, username, COALESCE(NULLIF(display_name,''),username) AS name
    FROM users WHERE id=$1 OR id=$2::uuid`, [ctx.userId, request.kind === 'player' ? request.targetUserId : ctx.userId]);
  var reporter = identities.find(function(user: any) { return user.id === ctx.userId; });
  if (!reporter) throw new Error('Authentication required');
  context.reporter = { userId: reporter.id, username: reporter.username, displayName: reporter.name };
  if (request.kind === 'player') {
    var target = identities.find(function(user: any) { return user.id === request.targetUserId; });
    if (!target && !messageId) throw new Error('Report target unavailable');
    if (!messageId) context.target = { userId: target.id, username: target.username, displayName: target.name };
  }
  // Atomic daily allowance also bounds simultaneous new-target submissions across runtime nodes.
  var allowance: any = nk.sqlQuery(`INSERT INTO moderation_report_limits(user_id,day,attempts)
    VALUES($1,(NOW() AT TIME ZONE 'UTC')::date,1) ON CONFLICT(user_id,day) DO UPDATE
    SET attempts=moderation_report_limits.attempts+1 WHERE moderation_report_limits.attempts<10 RETURNING attempts`, [ctx.userId]);
  if (!allowance.length) throw new Error('Report limit reached');
  var saved: any = nk.sqlQuery(`INSERT INTO moderation_reports(reporter_id,request_id,kind,target_key,target_user_id,
    reason_code,reason_labels,note,context) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9::jsonb)
    ON CONFLICT DO NOTHING RETURNING ` + REPORT_SELECT,
  [ctx.userId, request.requestId, request.kind, targetKey, request.kind === 'player' && target ? request.targetUserId : null,
    request.reasonCode, JSON.stringify({ en: reasons[0].label_en, uz: reasons[0].label_uz }), note, JSON.stringify(context)]);
  if (saved.length) return JSON.stringify({ report: publicReport(saved[0]), duplicate: false });
  // A concurrent insert may have won after our first snapshot; read its committed receipt.
  existing = nk.sqlQuery(duplicateSql, duplicateParams);
  if (!existing.length) throw new Error('Report submission changed; retry');
  if (existing[0].kind !== request.kind || existing[0].target_key !== targetKey) throw new Error('Request ID already used');
  if (request.kind === 'question' && reportJson(existing[0].context).question.questionId !== request.questionId) throw new Error('Report context unavailable');
  return JSON.stringify({ report: publicReport(existing[0]), duplicate: true });
}
