import { persistProgressionArchive } from './progression/sources';
import { buildCompletedMatchArchive } from './match-review';

function normalizeMatchHistoryRecord(item: any): any | null {
  if (!item || typeof item !== 'object') {
    return null;
  }

  if (typeof item.matchId !== 'string' || item.matchId.length === 0) {
    return null;
  }

  var normalizeNumber = function(value: any): number {
    if (typeof value === 'number' && isFinite(value)) {
      return value;
    }
    if (typeof value === 'string' && value.length > 0) {
      var trimmed = value.trim();
      var parsed = Number(trimmed);
      if (isFinite(parsed)) {
        return parsed;
      }
      var parsedDate = Date.parse(trimmed);
      if (isFinite(parsedDate)) {
        return parsedDate;
      }
    }
    return 0;
  };

  var normalizeTimestamp = function(value: any): number {
    var parsed = Math.floor(normalizeNumber(value));
    if (parsed <= 0) {
      return 0;
    }
    // Legacy records may store UNIX seconds; normalize to milliseconds.
    if (parsed < 100000000000) {
      return parsed * 1000;
    }
    return parsed;
  };

  var normalizeResult = function(value: any): 'win' | 'loss' | 'draw' {
    if (typeof value === 'string') {
      var normalized = value.toLowerCase();
      if (normalized === 'win' || normalized === 'loss' || normalized === 'draw') {
        return normalized as 'win' | 'loss' | 'draw';
      }
    }
    return 'draw';
  };

  var opponentId = typeof item.opponentId === 'string' ? item.opponentId : '';
  var timestamp = normalizeTimestamp(item.timestamp);
  var isBotMatch = item.isBotMatch === true
    || opponentId === 'bot'
    || opponentId.indexOf('bot_') === 0;

  return {
    matchId: item.matchId,
    category: typeof item.category === 'string' ? item.category : 'Unknown',
    opponentId: opponentId,
    opponentName: typeof item.opponentName === 'string' ? item.opponentName : 'Opponent',
    playerScore: normalizeNumber(item.playerScore),
    opponentScore: normalizeNumber(item.opponentScore),
    result: normalizeResult(item.result),
    mmrChange: normalizeNumber(item.mmrChange),
    newMmr: normalizeNumber(item.newMmr),
    correctAnswers: normalizeNumber(item.correctAnswers),
    totalQuestions: normalizeNumber(item.totalQuestions),
    timestamp: timestamp,
    isFriendChallenge: item.isFriendChallenge === true,
    isBotMatch: isBotMatch,
  };
}

export function normalizeMatchHistoryRecords(matches: any): any[] {
  if (!Array.isArray(matches)) {
    return [];
  }

  var normalized: any[] = [];
  var seenMatchIds: { [key: string]: boolean } = {};
  for (var i = 0; i < matches.length; i++) {
    var record = normalizeMatchHistoryRecord(matches[i]);
    if (!record) {
      continue;
    }
    if (seenMatchIds[record.matchId]) {
      continue;
    }
    seenMatchIds[record.matchId] = true;
    normalized.push(record);
  }

  normalized.sort(function(a: any, b: any) {
    return b.timestamp - a.timestamp;
  });

  return normalized;
}

export function filterCurrentRankedHistory(nk: nkruntime.Nakama, matches: any[]): any[] {
  if (typeof nk.sqlQuery !== 'function') return matches;
  var cutoffRows: any = nk.sqlQuery(`SELECT COALESCE(
    (SELECT history_cutoff_ms FROM ranked_reset_control WHERE singleton),9223372036854775807) AS history_cutoff_ms`);
  var cutoff = cutoffRows.length ? Number(cutoffRows[0].history_cutoff_ms) || 0 : 0;
  return matches.filter(function(match) {
    return match.isBotMatch || match.isFriendChallenge || match.timestamp >= cutoff;
  });
}


// One statement writes every participant or none. A delayed retry may upgrade a
// legacy summary, but it can never overwrite an acknowledged question snapshot.
const WRITE_ARCHIVE_SQL = `INSERT INTO player_match_archive
  (user_id, match_id, completed_at_ms, category, mode, result, summary, review)
  SELECT "userId", "matchId", "completedAt", category, mode, result, summary, review
  FROM jsonb_to_recordset($1::jsonb) AS record(
    "userId" uuid, "matchId" text, "completedAt" bigint, category text,
    mode text, result text, summary jsonb, review jsonb)
  ON CONFLICT (user_id, match_id) DO UPDATE SET
    completed_at_ms = EXCLUDED.completed_at_ms, category = EXCLUDED.category,
    mode = EXCLUDED.mode, result = EXCLUDED.result, summary = EXCLUDED.summary, review = EXCLUDED.review
  WHERE player_match_archive.review IS NULL OR player_match_archive.review->>'progressionProvisional'='true'`;

export function persistCompletedMatchArchive(state: any, nk: nkruntime.Nakama, logger: nkruntime.Logger, tick: number): void {
  if (state.archiveSaved || state.phase !== 'ended' || !state.lastMatchEnd || state.lastMatchEnd.ratingPending || state.lastMatchEnd.resultRevision === 0) return;
  if (state.archiveNextRetryTick && tick < state.archiveNextRetryTick) return;
  if (!state.archivePayload) {
    var records = buildCompletedMatchArchive(state, state.progressionCompletedAtMs || state.completedAtMs || Date.now());
    if (!records.length && !state.progressionContext) { state.archiveSaved = true; return; }
    state.archivePayload = JSON.stringify(records);
  }
  try {
    if (!persistProgressionArchive(state, JSON.parse(state.archivePayload), nk, logger)) {
      nk.sqlExec(WRITE_ARCHIVE_SQL, [state.archivePayload]);
    }
    state.archiveSaved = true;
    state.archivePayload = null;
  } catch (error) {
    state.archiveAttempts = (state.archiveAttempts || 0) + 1;
    state.archiveNextRetryTick = tick + (state.tickRate || 10);
    if (state.archiveAttempts === 1 || state.archiveAttempts % 5 === 0) {
      logger.warn('Match archive save pending for ' + state.matchId + ': ' + error);
    }
  }
}

function importLegacyHistory(nk: nkruntime.Nakama, userId: string): void {
  var imported: any = nk.sqlQuery('SELECT user_id FROM player_match_archive_imports WHERE user_id = $1', [userId]);
  if (imported.length) return;
  var stored = nk.storageRead([{ collection: 'player_data', key: 'match_history', userId: userId }]);
  var records = normalizeMatchHistoryRecords(stored[0]?.value?.matches).map(function(summary: any) {
    var mode = summary.isBotMatch ? 'bot' : summary.isFriendChallenge ? 'challenge' : 'ranked';
    summary.mode = mode;
    summary.reviewAvailable = false;
    return { userId: userId, matchId: summary.matchId, completedAt: summary.timestamp,
      category: summary.category, mode: mode, result: summary.result, summary: summary };
  });
  // Import and marker commit together, including users with no legacy matches.
  nk.sqlExec(`WITH imported AS (
    INSERT INTO player_match_archive(user_id, match_id, completed_at_ms, category, mode, result, summary)
    SELECT "userId", "matchId", "completedAt", category, mode, result, summary
    FROM jsonb_to_recordset($2::jsonb) AS record("userId" uuid, "matchId" text,
      "completedAt" bigint, category text, mode text, result text, summary jsonb)
    ON CONFLICT (user_id, match_id) DO NOTHING
  ) INSERT INTO player_match_archive_imports(user_id) VALUES ($1) ON CONFLICT DO NOTHING`,
  [userId, JSON.stringify(records)]);
}

function authenticatedArchiveUser(ctx: nkruntime.Context, request: any): string {
  if (!ctx.userId) throw new Error('Authentication required');
  if (request.userId && request.userId !== ctx.userId) throw new Error('Forbidden');
  return ctx.userId;
}

function readJson(value: any, fallback: any): any {
  return typeof value === 'string' ? JSON.parse(value) : value ?? fallback;
}

export function rpcGetMatchArchive(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var request = JSON.parse(payload || '{}');
  var userId = authenticatedArchiveUser(ctx, request);
  var limit = Number.isFinite(request.limit) ? Math.max(1, Math.min(50, Math.floor(request.limit))) : 20;
  var mode = typeof request.mode === 'string' ? request.mode : '';
  var result = typeof request.result === 'string' ? request.result : '';
  var category = typeof request.category === 'string' ? request.category : '';
  if (mode && ['ranked', 'practice', 'challenge', 'tournament', 'bot'].indexOf(mode) < 0) throw new Error('Invalid match mode');
  if (result && ['win', 'loss', 'draw', 'completed', 'cancelled'].indexOf(result) < 0) throw new Error('Invalid match result');
  if (category.length > 128) throw new Error('Invalid match category');
  var cursor: any = null;
  if (request.cursor != null) {
    try {
      if (typeof request.cursor !== 'string' || request.cursor.length > 1500) throw new Error();
      cursor = JSON.parse(request.cursor);
      if (!cursor || !Number.isSafeInteger(cursor.timestamp) || cursor.timestamp < 0
        || typeof cursor.matchId !== 'string' || !cursor.matchId || cursor.matchId.length > 256
        || cursor.mode !== mode || cursor.result !== result || cursor.category !== category) throw new Error();
    } catch (_) { throw new Error('Invalid match cursor'); }
  }
  importLegacyHistory(nk, userId);
  var activeRanked = ` AND (mode <> 'ranked' OR (completed_at_ms >=
    (SELECT history_cutoff_ms FROM ranked_reset_control WHERE singleton)
    AND summary->>'reason' IS DISTINCT FROM 'ranked_reset'))`;
  var filter = `user_id = $1 AND ($2 = '' OR mode = $2) AND ($3 = '' OR result = $3) AND ($4 = '' OR category = $4)` + activeRanked;
  var params: any[] = [userId, mode, result, category];
  var totalRows: any = nk.sqlQuery('SELECT COUNT(*)::int AS total FROM player_match_archive WHERE ' + filter, params);
  var total = totalRows.length ? Number(totalRows[0].total) : 0;
  // Keep archived/deleted topics selectable, even outside the current page/filter.
  var categoryRows: any = nk.sqlQuery(`SELECT history.category, c.name FROM
    (SELECT DISTINCT category FROM player_match_archive WHERE user_id = $1` + activeRanked + `) history
    LEFT JOIN categories c ON c.category_key = history.category ORDER BY history.category`, [userId]);
  if (cursor) {
    params.push(cursor.timestamp, cursor.matchId);
    filter += ' AND (completed_at_ms, match_id) < ($5::bigint, $6::text)';
  }
  params.push(limit + 1);
  var rows: any = nk.sqlQuery(`SELECT summary::text AS summary, completed_at_ms, match_id,
    (review IS NOT NULL) AS review_available FROM player_match_archive WHERE ` + filter
    + ' ORDER BY completed_at_ms DESC, match_id DESC LIMIT $' + params.length, params);
  var hasMore = rows.length > limit;
  rows = rows.slice(0, limit);
  var last = rows[rows.length - 1];
  return JSON.stringify({ matches: rows.map(function(row: any) {
    var summary = readJson(row.summary, {});
    summary.reviewAvailable = row.review_available === true;
    return summary;
  }), total: total, categories: categoryRows.map(function(row: any) { return row.category; }),
  categoryNames: categoryRows.filter(function(row: any) { return !!row.name; })
    .map(function(row: any) { return { key: row.category, name: row.name }; }),
  nextCursor: hasMore && last ? JSON.stringify({ timestamp: Number(last.completed_at_ms),
    matchId: last.match_id, mode: mode, result: result, category: category }) : null });
}

export function rpcGetMatchReview(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var request = JSON.parse(payload || '{}');
  var userId = authenticatedArchiveUser(ctx, request);
  if (typeof request.matchId !== 'string' || !request.matchId || request.matchId.length > 256) throw new Error('Invalid match ID');
  var offset = request.offset == null ? 0 : request.offset;
  if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('Invalid review offset');
  if (request.incorrectOnly != null && typeof request.incorrectOnly !== 'boolean') throw new Error('Invalid review filter');
  var limit = Number.isFinite(request.limit) ? Math.max(1, Math.min(50, Math.floor(request.limit))) : 30;
  importLegacyHistory(nk, userId);
  var rows: any = nk.sqlQuery(`SELECT summary::text AS summary, (review IS NOT NULL) AS review_available,
    (review - 'questions')::text AS metadata, jsonb_array_length(review->'questions') AS revealed_total,
    (SELECT COUNT(*)::int FROM jsonb_array_elements(review->'questions')
      WHERE NOT $5 OR value->>'myCorrect' IS DISTINCT FROM 'true') AS total,
    (SELECT jsonb_agg(value ORDER BY ordinality) FROM (
      SELECT value,ordinality FROM jsonb_array_elements(review->'questions') WITH ORDINALITY
      WHERE NOT $5 OR value->>'myCorrect' IS DISTINCT FROM 'true'
      ORDER BY ordinality LIMIT $4 OFFSET $3
    ) filtered)::text AS questions
    FROM player_match_archive WHERE user_id = $1 AND match_id = $2
    AND (mode <> 'ranked' OR (completed_at_ms >=
      (SELECT history_cutoff_ms FROM ranked_reset_control WHERE singleton)
      AND summary->>'reason' IS DISTINCT FROM 'ranked_reset'))`,
    [userId, request.matchId, offset, limit, request.incorrectOnly === true]);
  if (!rows.length) throw new Error('Match review unavailable');
  var row = rows[0];
  var questions = readJson(row.questions, []);
  var total = Number(row.total) || 0;
  return JSON.stringify({ matchId: request.matchId, summary: readJson(row.summary, {}),
    reviewAvailable: row.review_available === true, metadata: readJson(row.metadata, null), questions: questions,
    total: total, revealedTotal: Number(row.revealed_total) || 0,
    nextOffset: offset + questions.length < total ? offset + questions.length : null });
}
