import { SeasonContext, SeasonMatchPublic, SeasonMatchResult } from '../shared/seasons';
import { normalizeFeedbackSnapshot } from '../shared/match-feedback';
import { GAME_CONFIG } from './constants';
import { resolveMatchMode } from './rating-policy';
import { OVERTIME_MAX_EXTRA_QUESTIONS } from './match-overtime';
import { admitSeasonMatch } from './seasons/matches';
import { progressionRequest } from './progression/rpc';

function rows(value: any): any[] { return Array.isArray(value) ? value : []; }
function json(value: any): any { return typeof value === 'string' ? JSON.parse(value) : value; }

/** Bound admitted gameplay using its already frozen timers; do not shorten it. */
export function seasonMatchDurationMs(state: any): number {
  var count = Number(state.questionsPerMatch);
  if (!Number.isSafeInteger(count) || count < 1 || count > 1000) throw new Error('SEASON_INVALID_MATCH_DURATION');
  if (state.overtime && state.overtime.enabled) count += OVERTIME_MAX_EXTRA_QUESTIONS;
  var feedback = normalizeFeedbackSnapshot(state.matchPacing && state.matchPacing.feedback);
  var reveal = Math.max(Number(state.revealDelayMs) || 0, 1300, feedback.headlineHoldMs + 900);
  var perQuestion = Math.max(0, Number(state.roundIntroMs) || 0)
    + Math.max(0, Number(state.questionReadMs) || 0)
    + (Number(state.timePerQuestionMs) || GAME_CONFIG.TIME_PER_QUESTION_MS)
    + reveal + 10000 + 2000; // Essential-media readiness and bounded tick allowance.
  var duration = Math.ceil(Math.max(0, Number(state.countdownSeconds) || 0) * 1000
    + count * perQuestion + 2 * GAME_CONFIG.DISCONNECT_GRACE_MS + 30000);
  if (!Number.isSafeInteger(duration) || duration < 0) throw new Error('SEASON_INVALID_MATCH_DURATION');
  return Math.max(60000, duration);
}

export function readSeasonMatchPublic(nk: nkruntime.Nakama, context: SeasonContext): SeasonMatchPublic {
  var found = rows(nk.sqlQuery(`SELECT s.season_number,r.rules::text AS rules
    FROM seasons s JOIN season_rule_revisions r ON r.season_id=s.id AND r.revision=$2
    WHERE s.id=$1 AND r.rules_hash=$3`, [context.seasonId, context.rulesRevision, context.rulesHash]));
  if (found.length !== 1) throw new Error('SEASON_MATCH_RULES_UNAVAILABLE');
  var rules = json(found[0].rules);
  return { seasonId: context.seasonId, admissionId: context.admissionId,
    name: rules.name, seasonNumber: Number(found[0].season_number), rated: context.rated,
    exclusionReason: context.exclusionReason, rulesRevision: context.rulesRevision,
    rulesHash: context.rulesHash, completionDeadlineMs: context.completionDeadlineMs,
    scoringMagnitude: rules.scoring.magnitude, qualificationGames: rules.qualification.games,
    qualificationOpponents: rules.qualification.opponents, minimumQuestions: rules.qualification.minimumQuestions,
    answerCompletionBps: rules.qualification.answerCompletionBps };
}

export function prepareSeasonMatchAdmission(state: any, nk: nkruntime.Nakama): void {
  if (state.seasonAdmissionChecked) return;
  var mode = resolveMatchMode(state);
  if (mode !== 'ranked' || !state.ratingPolicy || (!state.ratingPolicy.global && !state.ratingPolicy.topic)) {
    state.seasonAdmissionChecked = true; state.seasonContext = null; state.seasonPublic = null; return;
  }
  var users = Object.keys(state.players || {}).filter(function(id) { return !state.players[id].isBot; }).sort();
  if (users.length !== 2) throw new Error('SEASON_ADMISSION_REQUIRES_HUMAN_PAIR');
  var topics = rows(nk.sqlQuery('SELECT id FROM categories WHERE category_key=$1', [state.category]));
  if (topics.length !== 1) throw new Error('SEASON_TOPIC_UNAVAILABLE');
  var admission = admitSeasonMatch(nk, { matchId: state.matchId, userIds: [users[0], users[1]],
    topicId: topics[0].id, categoryKey: state.category, ratingPolicy: state.ratingPolicy,
    mode: mode, maxDurationMs: seasonMatchDurationMs(state) });
  // Store context before reading presentation, so a later failure can cancel
  // the actual durable reservation rather than leave an unexplained admission.
  state.seasonContext = admission.context;
  state.seasonPublic = admission.context ? readSeasonMatchPublic(nk, admission.context) : null;
  state.seasonExclusionReason = admission.exclusionReason;
  state.seasonAdmissionChecked = true;
}

/** Shared socket results contain no player's private contribution. */
export function pendingSeasonMatchResult(state: any): SeasonMatchResult | null {
  var info: SeasonMatchPublic | null = state.seasonPublic || null;
  if (!info) return null;
  return { seasonId: info.seasonId, admissionId: info.admissionId, matchId: state.matchId,
    name: info.name, seasonNumber: info.seasonNumber, status: info.rated ? 'pending' : 'ineligible',
    rated: info.rated, exclusionReason: info.exclusionReason, oldRating: null, newRating: null,
    delta: null, qualificationCredit: null, qualifyingGames: null, distinctOpponents: null,
    qualified: null, receiptId: null };
}

export function rpcGetSeasonMatchResultV2(ctx: nkruntime.Context, logger: nkruntime.Logger,
  nk: nkruntime.Nakama, payload: string): string {
  var request = progressionRequest(ctx, nk, logger, payload, ['matchId'], 'progression_receipt');
  if (typeof request.matchId !== 'string' || !request.matchId || request.matchId.length > 200) {
    throw new Error('INVALID_SEASON_MATCH_ID');
  }
  var found = rows(nk.sqlQuery(`SELECT a.id,a.season_id,a.context::text AS context,a.status AS admission_status,
      a.terminal_reason,s.season_number,r.rules::text AS rules,
      src.id AS source_id,src.status AS source_status,src.last_error,src.facts::text AS facts,
      l.before_rating,l.after_rating,l.delta,l.qualified_credit,l.rated AS ledger_rated,
      e.qualifying_games,e.distinct_opponents,e.eligibility,e.qualified_at
    FROM season_match_admissions a JOIN seasons s ON s.id=a.season_id
    JOIN season_rule_revisions r ON r.season_id=a.season_id AND r.revision=(a.context->>'rulesRevision')::integer
    LEFT JOIN season_result_sources src ON src.admission_id=a.id
    LEFT JOIN LATERAL (SELECT * FROM season_rating_ledger ledger
      WHERE ledger.source_id=src.id AND ledger.user_id=$2::uuid
      ORDER BY ledger.projection_revision DESC,ledger.id DESC LIMIT 1) l ON true
    LEFT JOIN season_entries e ON e.season_id=a.season_id AND e.user_id=$2::uuid
    WHERE a.match_id=$1 AND $2::uuid IN(a.user_low,a.user_high)`, [request.matchId, ctx.userId]));
  if (!found.length) {
    var ordinary = rows(nk.sqlQuery(`SELECT 1 FROM accepted_match_results
      WHERE match_id=$1 AND input->'state'->'players' ? $2`, [request.matchId, ctx.userId]));
    if (!ordinary.length) throw new Error('SEASON_MATCH_UNAVAILABLE');
    return JSON.stringify({ season: null });
  }
  var row = found[0], context: SeasonContext = json(row.context), rules = json(row.rules);
  var status: SeasonMatchResult['status'] = row.source_status === 'review' || row.admission_status === 'review'
    ? 'review' : row.source_status === 'applied' ? 'applied'
    : row.source_status === 'ineligible' || ['excluded', 'cancelled'].indexOf(row.admission_status) >= 0
      ? 'ineligible' : 'pending';
  var committed = status === 'applied' && row.before_rating !== null && row.before_rating !== undefined;
  var result: SeasonMatchResult = { seasonId: context.seasonId, admissionId: context.admissionId,
    matchId: request.matchId, name: rules.name, seasonNumber: Number(row.season_number), status: status,
    rated: committed ? row.ledger_rated === true : context.rated && status === 'pending',
    exclusionReason: status === 'review' ? 'result_under_review' : context.exclusionReason || row.terminal_reason || null,
    oldRating: committed ? Number(row.before_rating) : null, newRating: committed ? Number(row.after_rating) : null,
    delta: committed ? Number(row.delta) : null, qualificationCredit: committed ? row.qualified_credit === true : null,
    qualifyingGames: committed ? Number(row.qualifying_games) : null,
    distinctOpponents: committed ? Number(row.distinct_opponents) : null,
    qualified: committed ? row.eligibility === 'eligible' && row.qualified_at !== null : null,
    receiptId: committed ? String(row.source_id) : null };
  return JSON.stringify({ season: result });
}
