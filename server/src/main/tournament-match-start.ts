import { tournamentRuntimeMayExist } from './tournament-runtime';
import { getCategoriesFromDb, getDefaultCategoryKey, isValidCategoryFromDb } from './config';
import { normalizeCategory } from './constants';
import { releaseRuntimeLock, tryAcquireRuntimeLock, RuntimeLeaseLock } from './runtime-locks';
import {
  getTournamentBotDisplayName,
  getTournamentBotPolicy,
  reconcileTournamentMatchBots,
} from './tournament-bots';

export const START_QUEUED = 'Tournament match start queued. Please retry shortly.';

export interface TournamentRuntimeStartResult {
  matchId: string;
  tournamentMatchId: string;
  startedAt: string | null;
  alreadyInProgress: boolean;
}

export interface TournamentRuntimeStartOptions {
  actorUserId?: string | null;
  requireParticipantUser?: boolean;
  allowPausedExisting?: boolean;
}

// Actual Nakama match creation takes < 1 s.  30 s covers transient
// network jitter without blocking legitimate retry attempts for long.
export var MATCH_START_INITIALIZATION_GRACE_MS = 30 * 1000;

function parsePgBoolean(value: any): boolean {
  return value === true || value === 't' || value === 'true' || value === 1 || value === '1';
}

function isInactiveTournamentParticipantStatus(status: any): boolean {
  var normalized = String(status || '').trim().toLowerCase();
  return normalized === 'forfeited' || normalized === 'eliminated' || normalized === 'disqualified';
}

function getParentCategoryKeyForChild(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger,
  childCategoryKey: string
): string | null {
  var categories = getCategoriesFromDb(nk, logger, false, true);
  var child = categories[childCategoryKey];
  if (!child || !child.parentId) return null;

  var parentIdStr = String(child.parentId);
  for (var key in categories) {
    var candidate = categories[key];
    if (candidate && candidate.id && String(candidate.id) === parentIdStr) {
      return candidate.categoryKey || key;
    }
  }
  return null;
}

function getChildCategoryKeysForParent(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger,
  parentCategoryKey: string
): string[] {
  var categories = getCategoriesFromDb(nk, logger, false, true);
  var parent = categories[parentCategoryKey];
  if (!parent || !parent.id) return [];

  var parentIdStr = String(parent.id);
  var children: string[] = [];
  for (var key in categories) {
    var candidate = categories[key];
    if (candidate && candidate.parentId && String(candidate.parentId) === parentIdStr) {
      var childKey = normalizeCategory(String(candidate.categoryKey || key || ''));
      if (childKey) children.push(childKey);
    }
  }
  return children;
}

function pickRandomEligibleCategoryForTournament(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger,
  questionsNeeded: number,
  allowedCategories?: string[] | null
): string {
  var allowed: string[] | null = null;
  if (Array.isArray(allowedCategories) && allowedCategories.length > 0) {
    var seen: {[key: string]: boolean} = {};
    var filtered: string[] = [];
    for (var a = 0; a < allowedCategories.length; a++) {
      var normalized = normalizeCategory(String(allowedCategories[a] || ''));
      if (!normalized || seen[normalized]) continue;
      seen[normalized] = true;
      filtered.push(normalized);
    }
    if (filtered.length > 0) {
      allowed = filtered;
    }
  }

  function pickByMinCount(minCount: number, allowedList: string[] | null): string {
    try {
      if (allowedList && allowedList.length > 0) {
        var allowedResult = nk.sqlQuery(
          `SELECT category
           FROM questions
           WHERE is_active = true
             AND category = ANY($1::text[])
           GROUP BY category
           HAVING COUNT(*)::int >= $2
           ORDER BY RANDOM()
           LIMIT 1`,
          [allowedList, minCount]
        );
        var allowedRows = Array.isArray(allowedResult) ? allowedResult : [];
        if (allowedRows.length > 0 && allowedRows[0].category) {
          return String(allowedRows[0].category);
        }
        return '';
      }

      var result = nk.sqlQuery(
        `SELECT c.category_key
         FROM categories c
         JOIN (
           SELECT category, COUNT(*)::int as cnt
           FROM questions
           WHERE is_active = true
           GROUP BY category
         ) q ON q.category = c.category_key
         WHERE c.is_active = true
           AND q.cnt >= $1
         ORDER BY RANDOM()
         LIMIT 1`,
        [minCount]
      );
      var rows = Array.isArray(result) ? result : [];
      if (rows.length > 0 && rows[0].category_key) {
        return String(rows[0].category_key);
      }
    } catch (error) {
      logger.warn('Failed to pick random eligible category for tournament: ' + error);
    }
    return '';
  }

  var chosen = pickByMinCount(questionsNeeded, allowed);
  if (!chosen) {
    chosen = pickByMinCount(1, allowed);
  }
  if (chosen) {
    return chosen;
  }
  if (allowed && allowed.length > 0) {
    return allowed[Math.floor(Math.random() * allowed.length)];
  }

  var fallback = getDefaultCategoryKey(nk, logger);
  if (fallback) return fallback;
  throw new Error('No valid categories available for tournament match');
}

function getTournamentMatchForStart(
  nk: nkruntime.Nakama,
  tournamentMatchId: string
): any {
  var matchResult = nk.sqlQuery(
    `SELECT tm.id, tm.tournament_id, tm.round_number, tm.status, tm.nakama_match_id,
            tm.ready_player1, tm.ready_player2,
            tm.started_at, tm.last_activity_at, tm.series_game_count,
            CASE
              WHEN tm.last_activity_at IS NOT NULL THEN EXTRACT(EPOCH FROM (NOW() - tm.last_activity_at))::int
              ELSE NULL
            END as match_idle_seconds,
            tm.player1_participant_id, tm.player2_participant_id,
            tm.category as match_category,
            p1.user_id as player1_id, p2.user_id as player2_id,
            p1.status as player1_status, p2.status as player2_status,
            p1.is_bot as player1_is_bot, p2.is_bot as player2_is_bot,
            bp1.bot_key as player1_bot_key, bp2.bot_key as player2_bot_key,
            bp1.display_name as player1_bot_name, bp2.display_name as player2_bot_name,
            t.category as tournament_category,
            t.question_count,t.overtime_enabled,tm.tiebreak_excluded_question_ids,
            EXISTS(SELECT 1 FROM tournament_operations o WHERE o.tournament_id=t.id AND o.enabled) operations_enabled,
            tournament_match_admission(tm.id)->>'state' operations_state,
            t.status as tournament_status, t.allow_spectators,
            COALESCE(t.frozen_bot_policy,t.bot_policy) AS bot_policy, t.content_frozen_at
     FROM tournament_matches tm
     JOIN tournaments t ON t.id = tm.tournament_id
     LEFT JOIN tournament_participants p1 ON p1.id = tm.player1_participant_id
     LEFT JOIN tournament_participants p2 ON p2.id = tm.player2_participant_id
     LEFT JOIN tournament_bot_profiles bp1 ON bp1.id = p1.bot_profile_id
     LEFT JOIN tournament_bot_profiles bp2 ON bp2.id = p2.bot_profile_id
     WHERE tm.id = $1`,
    [tournamentMatchId]
  );
  var matchRows = Array.isArray(matchResult) ? matchResult : [];
  if (matchRows.length === 0) {
    throw new Error('Tournament match not found');
  }
  return matchRows[0];
}

function returnExistingMatch(
  tournamentMatchId: string,
  nakamaMatchId: string,
  startedAt: string | null | undefined
): TournamentRuntimeStartResult {
  return {
    matchId: nakamaMatchId,
    tournamentMatchId: tournamentMatchId,
    startedAt: startedAt || null,
    alreadyInProgress: true,
  };
}

export function startTournamentRuntimeMatch(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger,
  tournamentMatchId: string,
  options?: TournamentRuntimeStartOptions
): TournamentRuntimeStartResult {
  var opts = options || {};
  var tournamentMatch = getTournamentMatchForStart(nk, tournamentMatchId);
  var actorUserId = opts.actorUserId ? String(opts.actorUserId) : '';

  if (opts.requireParticipantUser) {
    if (!actorUserId || (actorUserId !== tournamentMatch.player1_id && actorUserId !== tournamentMatch.player2_id)) {
      throw new Error('You are not a participant in this match');
    }
  }

  if (tournamentMatch.tournament_status === 'paused') {
    if (tournamentMatch.status === 'in_progress' && tournamentMatch.nakama_match_id) {
      var pausedMatchId = String(tournamentMatch.nakama_match_id);
      if (pausedMatchId.indexOf('__starting__:') !== 0 && tournamentRuntimeMayExist(nk, logger, pausedMatchId)) {
        return returnExistingMatch(tournamentMatchId, pausedMatchId, tournamentMatch.started_at);
      }
    }
    if (!opts.allowPausedExisting) {
      throw new Error('Tournament is paused');
    }
  }

  if (tournamentMatch.tournament_status !== 'in_progress') {
    throw new Error('Tournament is not in progress');
  }

  if (tournamentMatch.status === 'completed') {
    throw new Error('Match has already been completed');
  }
  if (tournamentMatch.status === 'bye') {
    throw new Error('Match is a bye and has already been advanced');
  }

  if (tournamentMatch.status === 'pending' || tournamentMatch.status === 'ready') {
    var reconciliation = reconcileTournamentMatchBots(nk, logger, tournamentMatchId);
    if (reconciliation.replacedCount > 0) {
      tournamentMatch = getTournamentMatchForStart(nk, tournamentMatchId);
    }
  }

  if (opts.requireParticipantUser) {
    if (!actorUserId || (actorUserId !== tournamentMatch.player1_id && actorUserId !== tournamentMatch.player2_id)) {
      throw new Error('You are no longer a participant in this match');
    }
  }

  var player1IsBot = parsePgBoolean(tournamentMatch.player1_is_bot);
  var player2IsBot = parsePgBoolean(tournamentMatch.player2_is_bot);
  var isBotMatch = player1IsBot || player2IsBot;

  if (!tournamentMatch.player1_participant_id || !tournamentMatch.player2_participant_id) {
    throw new Error('Match is not ready yet');
  }

  if (
    isInactiveTournamentParticipantStatus(tournamentMatch.player1_status) ||
    isInactiveTournamentParticipantStatus(tournamentMatch.player2_status)
  ) {
    throw new Error('Match has an inactive tournament participant and will be resolved automatically');
  }

  if (tournamentMatch.status === 'in_progress' && tournamentMatch.nakama_match_id) {
    var topLevelMatchId = String(tournamentMatch.nakama_match_id);
    if (topLevelMatchId.indexOf('__starting__:') !== 0) {
      if (tournamentRuntimeMayExist(nk, logger, topLevelMatchId)) {
        return returnExistingMatch(tournamentMatchId, topLevelMatchId, tournamentMatch.started_at);
      }
      if (parsePgBoolean(tournamentMatch.operations_enabled)) {
        nk.sqlQuery('SELECT tournament_operations_runtime_lost($1::uuid,$2)', [tournamentMatchId,topLevelMatchId]);
        throw new Error('Game interrupted. The organizer must review the attempt and schedule recovery.');
      }
      nk.sqlExec(
        `WITH ops_event_lock AS MATERIALIZED (SELECT id FROM tournaments WHERE id=(SELECT tournament_id FROM tournament_matches WHERE id=$1) FOR UPDATE)
      UPDATE tournament_matches tm
         SET status = 'ready', nakama_match_id = NULL, started_at = NULL,
             ready_at = NOW(), ready_player1 = false, ready_player2 = false,
             spectator_count = 0, last_activity_at = NOW()
         WHERE tm.tournament_id IN(SELECT id FROM ops_event_lock) AND id = $1 AND status = 'in_progress' AND nakama_match_id = $2
           AND EXISTS (SELECT 1 FROM tournaments t WHERE t.id = tm.tournament_id AND t.status = 'in_progress')`,
        [tournamentMatchId, topLevelMatchId]
      );
      tournamentMatch = getTournamentMatchForStart(nk, tournamentMatchId);
    }
  }

  // A concurrent start writes a temporary ID before Nakama creates the game.
  // Recheck that claim under the match lease so a retry sees either the real
  // runtime, a queued start or the normal stale-claim recovery path.
  var pendingStart = tournamentMatch.status === 'in_progress' &&
    tournamentMatch.operations_state === 'in_progress' &&
    String(tournamentMatch.nakama_match_id || '').indexOf('__starting__:') === 0;
  if (parsePgBoolean(tournamentMatch.operations_enabled) && tournamentMatch.operations_state !== 'ready' && !pendingStart) {
    throw new Error('Tournament match unavailable: ' + tournamentMatch.operations_state);
  }
  if (tournamentMatch.status !== 'ready' && tournamentMatch.status !== 'in_progress') {
    throw new Error('Match is not ready to start');
  }

  if (tournamentMatch.status === 'ready' && !isBotMatch) {
    var readyPlayer1 = parsePgBoolean(tournamentMatch.ready_player1);
    var readyPlayer2 = parsePgBoolean(tournamentMatch.ready_player2);
    if (!(readyPlayer1 && readyPlayer2)) {
      throw new Error('Both players must be ready before starting the match');
    }
  }

  // Persist the human's Play click before competing for either lease. The
  // existing both-ready worker can then finish the same attempt after a retry.
  if (isBotMatch && actorUserId && tournamentMatch.status === 'ready' &&
      !(parsePgBoolean(tournamentMatch.ready_player1) && parsePgBoolean(tournamentMatch.ready_player2))) {
    var queued = nk.sqlExec(`WITH ops_event_lock AS MATERIALIZED (
        SELECT id FROM tournaments WHERE id=$2 AND status='in_progress' FOR UPDATE
      ) UPDATE tournament_matches m SET ready_player1=true, ready_player2=true,
        ready_at=coalesce(m.ready_at,now()), ready_revision=ready_revision+CASE WHEN ready_player1 AND ready_player2 THEN 0 ELSE 1 END
      WHERE m.tournament_id IN (SELECT id FROM ops_event_lock) AND m.id=$1 AND m.status='ready'
        AND m.series_game_count=$3 AND m.player1_participant_id=$4 AND m.player2_participant_id=$5
        AND tournament_match_admission(m.id,$6::uuid)->>'state' IN ('ready','legacy')
        AND EXISTS (SELECT 1 FROM tournament_participants p JOIN tournament_participants q ON q.id=$5
          WHERE p.id=$4 AND p.status NOT IN ('forfeited','eliminated','disqualified')
          AND q.status NOT IN ('forfeited','eliminated','disqualified')
          AND ((p.user_id=$6 AND NOT coalesce(p.is_bot,false) AND q.is_bot) OR (q.user_id=$6 AND NOT coalesce(q.is_bot,false) AND p.is_bot)))`,
      [tournamentMatchId,tournamentMatch.tournament_id,Number(tournamentMatch.series_game_count)||0,
       tournamentMatch.player1_participant_id,tournamentMatch.player2_participant_id,actorUserId]);
    if (!queued.rowsAffected) throw new Error('Match changed. Refresh the tournament and try again.');
  }
  var startBeganAt = Date.now();
  var lockKey = 'tournament_match_start:' + tournamentMatchId;
  var lock = tryAcquireRuntimeLock(nk, logger, lockKey, 60000);
  if (!lock) throw new Error(START_QUEUED);
  var slot: RuntimeLeaseLock | null = null;
  try {
    // Validation before the lock can become stale while another request claims
    // a no-show or replaces a participant. Re-read the full context under the
    // same lock before creating a runtime for these exact assignments.
    var lockedMatch = getTournamentMatchForStart(nk, tournamentMatchId);
    if (opts.requireParticipantUser &&
        (!actorUserId || (actorUserId !== lockedMatch.player1_id && actorUserId !== lockedMatch.player2_id))) {
      throw new Error('You are no longer a participant in this match');
    }
    if (lockedMatch.tournament_status !== 'in_progress') {
      if (lockedMatch.tournament_status === 'paused' && lockedMatch.status === 'in_progress' &&
          lockedMatch.nakama_match_id && String(lockedMatch.nakama_match_id).indexOf('__starting__:') !== 0) {
        return returnExistingMatch(tournamentMatchId, String(lockedMatch.nakama_match_id), lockedMatch.started_at);
      }
      throw new Error('Tournament is not in progress');
    }
    if (isInactiveTournamentParticipantStatus(lockedMatch.player1_status) ||
        isInactiveTournamentParticipantStatus(lockedMatch.player2_status)) {
      throw new Error('Match has an inactive tournament participant and will be resolved automatically');
    }
    if (lockedMatch.player1_participant_id !== tournamentMatch.player1_participant_id ||
        lockedMatch.player2_participant_id !== tournamentMatch.player2_participant_id) {
      throw new Error('Match participants changed. Please retry.');
    }
    tournamentMatch = lockedMatch;
    player1IsBot = parsePgBoolean(tournamentMatch.player1_is_bot);
    player2IsBot = parsePgBoolean(tournamentMatch.player2_is_bot);
    isBotMatch = player1IsBot || player2IsBot;

    if (lockedMatch.status === 'in_progress' && lockedMatch.nakama_match_id) {
      var inProgressMatchId = String(lockedMatch.nakama_match_id);
      if (inProgressMatchId.indexOf('__starting__:') !== 0) {
        return returnExistingMatch(tournamentMatchId, inProgressMatchId, lockedMatch.started_at);
      }
    }

    var existingNakamaMatchId = lockedMatch.nakama_match_id ? String(lockedMatch.nakama_match_id) : null;
    var isInitializing = !!existingNakamaMatchId && existingNakamaMatchId.indexOf('__starting__:') === 0;
    if (isInitializing) {
      var startedAtMs = lockedMatch.started_at ? new Date(lockedMatch.started_at).getTime() : NaN;
      var isStale = Number.isFinite(startedAtMs) && Date.now() - startedAtMs > MATCH_START_INITIALIZATION_GRACE_MS;
      if (isStale) {
        if (parsePgBoolean(tournamentMatch.operations_enabled)) {
          nk.sqlQuery('SELECT tournament_operations_runtime_lost($1::uuid,$2)',[tournamentMatchId,existingNakamaMatchId]);
          throw new Error('Interrupted game initialization needs organizer recovery.');
        }
        nk.sqlExec(
          `WITH ops_event_lock AS MATERIALIZED (SELECT id FROM tournaments WHERE id=(SELECT tournament_id FROM tournament_matches WHERE id=$1) FOR UPDATE)
      UPDATE tournament_matches
           SET status = 'ready',
               nakama_match_id = NULL,
               started_at = NULL,
               ready_at = NOW(),
               spectator_count = 0,
               last_activity_at = NOW()
           WHERE tournament_matches.tournament_id IN(SELECT id FROM ops_event_lock) AND id = $1 AND nakama_match_id = $2`,
          [tournamentMatchId, existingNakamaMatchId]
        );
        var staleRefetch = nk.sqlQuery(
          `SELECT status, nakama_match_id, ready_player1, ready_player2
           FROM tournament_matches WHERE id = $1`,
          [tournamentMatchId]
        );
        var staleRows = Array.isArray(staleRefetch) ? staleRefetch : [];
        if (staleRows.length === 0) {
          throw new Error('Tournament match not found');
        }
        lockedMatch = staleRows[0];
        existingNakamaMatchId = lockedMatch.nakama_match_id ? String(lockedMatch.nakama_match_id) : null;
        isInitializing = !!existingNakamaMatchId && existingNakamaMatchId.indexOf('__starting__:') === 0;
      }
    }
    if (isInitializing) {
      throw new Error(START_QUEUED);
    }
    if (lockedMatch.status !== 'ready' && lockedMatch.status !== 'in_progress') {
      throw new Error('Match is not ready to start');
    }

    if (lockedMatch.status === 'ready' && !isBotMatch) {
      var ready1 = parsePgBoolean(lockedMatch.ready_player1);
      var ready2 = parsePgBoolean(lockedMatch.ready_player2);
      if (!(ready1 && ready2)) {
        throw new Error('Both players must be ready before starting the match');
      }
    }

    if (parsePgBoolean(lockedMatch.operations_enabled) && lockedMatch.operations_state !== 'ready') {
      throw new Error('Tournament match unavailable: ' + lockedMatch.operations_state);
    }
    // Two pairs can prepare concurrently. Both-ready rows persist for the maintenance worker.
    for (var i = 0; i < 2 && !slot; i++) {
      slot = tryAcquireRuntimeLock(nk, logger, 'tournament_start_slot:' + i, 60000);
    }
    if (!slot) throw new Error(START_QUEUED);
    var questionsNeeded = tournamentMatch.question_count ? parseInt(tournamentMatch.question_count, 10) : 0;
    if (!Number.isFinite(questionsNeeded) || questionsNeeded <= 0) {
      questionsNeeded = 10;
    }

    var overtimeEnabled=parsePgBoolean(tournamentMatch.overtime_enabled);
    if (overtimeEnabled && !isBotMatch) questionsNeeded += 15;
    var resolvedCategory = '';
    var tournamentCategory = '';
    var tournamentCategoryRaw = tournamentMatch.tournament_category;
    if (typeof tournamentCategoryRaw === 'string' && tournamentCategoryRaw.trim().length > 0) {
      tournamentCategory = normalizeCategory(tournamentCategoryRaw);
    }
    var existingMatchCategoryRaw = tournamentMatch.match_category;
    var matchCategory = '';
    if (typeof existingMatchCategoryRaw === 'string' && existingMatchCategoryRaw.trim().length > 0) {
      matchCategory = normalizeCategory(existingMatchCategoryRaw);
    }

    var frozenContent = !!tournamentMatch.content_frozen_at;
    if (frozenContent) {
      var frozenRows = parsePgBoolean(tournamentMatch.operations_enabled)
        ? nk.sqlQuery(`SELECT category FROM tournament_start_candidates($3::uuid, NULL, $4::uuid[])
            WHERE tournament_id=$1 GROUP BY category HAVING count(DISTINCT selection_key) >= $2 ORDER BY category`, [tournamentMatch.tournament_id,questionsNeeded,tournamentMatchId,parseJsonLikeTournament(tournamentMatch.tiebreak_excluded_question_ids)])
        : nk.sqlQuery('SELECT category FROM event_frozen_bank($1) GROUP BY category HAVING count(*) >= $2 ORDER BY category', [tournamentMatch.tournament_id, questionsNeeded]);
      var frozenCategories = (Array.isArray(frozenRows) ? frozenRows : []).map(function(row: any) { return String(row.category); });
      if (!frozenCategories.length) {
        if (parsePgBoolean(tournamentMatch.operations_enabled)) nk.sqlQuery('SELECT tournament_operations_content_issue($1::uuid,$2,NULL)',
          [tournamentMatchId,'Not enough unseen frozen questions remain for both players. Review content and this series before play can resume.']);
        throw new Error('Fresh frozen tournament content is unavailable; the organizer must review this match.');
      }
      resolvedCategory = frozenCategories.indexOf(matchCategory) >= 0 ? matchCategory : frozenCategories[Math.floor(Math.random() * frozenCategories.length)];
      var persisted = nk.sqlQuery(`WITH event_lock AS MATERIALIZED (SELECT id FROM tournaments WHERE id=$3 FOR UPDATE)
        UPDATE tournament_matches SET category=$1 WHERE id=$2 AND tournament_id IN(SELECT id FROM event_lock) RETURNING category`, [resolvedCategory,tournamentMatchId,tournamentMatch.tournament_id]);
      if (Array.isArray(persisted) && persisted.length) resolvedCategory=String(persisted[0].category);
    }
    var allowedChildCategories: string[] | null = null;
    var shouldPersistMatchCategory = false;
    if (!frozenContent && tournamentCategory) {
      var childCategories = getChildCategoryKeysForParent(nk, logger, tournamentCategory);
      if (childCategories.length > 0) {
        allowedChildCategories = childCategories;
        var childSet: {[key: string]: boolean} = {};
        for (var cc = 0; cc < childCategories.length; cc++) {
          childSet[childCategories[cc]] = true;
        }
        if (matchCategory && childSet[matchCategory] && isValidCategoryFromDb(nk, logger, matchCategory, true)) {
          resolvedCategory = matchCategory;
        } else {
          shouldPersistMatchCategory = true;
        }
      } else {
        resolvedCategory = tournamentCategory;
      }
    } else if (!frozenContent && matchCategory && isValidCategoryFromDb(nk, logger, matchCategory, true)) {
      resolvedCategory = matchCategory;
    } else {
      shouldPersistMatchCategory = true;
    }

    if (!resolvedCategory) {
      var chosen = pickRandomEligibleCategoryForTournament(
        nk,
        logger,
        questionsNeeded,
        allowedChildCategories || undefined
      );
      chosen = normalizeCategory(chosen);

      if (shouldPersistMatchCategory) {
        try {
          var updateSql = `WITH ops_event_lock AS MATERIALIZED (SELECT id FROM tournaments WHERE id=(SELECT tournament_id FROM tournament_matches WHERE id=$2) FOR UPDATE)
        UPDATE tournament_matches SET category = $1 WHERE tournament_matches.tournament_id IN(SELECT id FROM ops_event_lock) AND id = $2`;
          var updateParams: any[] = [chosen, tournamentMatchId];
          if (matchCategory) {
            updateSql += ` AND (category IS NULL OR category = $3)`;
            updateParams.push(matchCategory);
          } else {
            updateSql += ` AND category IS NULL`;
          }
          nk.sqlExec(updateSql, updateParams);
        } catch (updateErr) {
          logger.warn('Failed to persist tournament match category: ' + updateErr);
        }
      }

      try {
        var catVerify = nk.sqlQuery(`SELECT category FROM tournament_matches WHERE id = $1`, [tournamentMatchId]);
        var catRows = Array.isArray(catVerify) ? catVerify : [];
        if (catRows.length > 0 && typeof catRows[0].category === 'string' && catRows[0].category.trim().length > 0) {
          resolvedCategory = normalizeCategory(catRows[0].category);
        } else {
          resolvedCategory = chosen;
        }
      } catch (verifyErr) {
        logger.warn('Failed to verify tournament match category: ' + verifyErr);
        resolvedCategory = chosen;
      }
    }

    if (!frozenContent && (!resolvedCategory || !isValidCategoryFromDb(nk, logger, resolvedCategory, true))) {
      var fallbackCategory = getDefaultCategoryKey(nk, logger);
      if (!fallbackCategory) {
        throw new Error('No valid categories available for tournament match');
      }
      resolvedCategory = fallbackCategory;
    }

    var parentCategory = getParentCategoryKeyForChild(nk, logger, resolvedCategory);
    var startToken =
      '__starting__:' +
      tournamentMatchId +
      ':' +
      Date.now().toString(36) +
      ':' +
      Math.floor(Math.random() * 1000000).toString(36);

    var claimResult = nk.sqlExec(
      `WITH ops_event_lock AS MATERIALIZED (SELECT id FROM tournaments WHERE id=(SELECT tournament_id FROM tournament_matches WHERE id=$2) FOR UPDATE)
      UPDATE tournament_matches SET
       status = 'in_progress',
       nakama_match_id = $1,
       started_at = NOW(),
       spectator_count = 0,
       last_activity_at = NOW()
       WHERE tournament_matches.tournament_id IN(SELECT id FROM ops_event_lock) AND id = $2
         AND nakama_match_id IS NULL
         AND status IN ('ready', 'in_progress')
         AND player1_participant_id = $3::uuid
         AND player2_participant_id = $4::uuid
         AND ($5::boolean OR (ready_player1 = true AND ready_player2 = true))
         AND EXISTS (
           SELECT 1 FROM tournaments t
           WHERE t.id = tournament_matches.tournament_id AND t.status = 'in_progress'
         )
         AND EXISTS (
           SELECT 1 FROM tournament_participants p1, tournament_participants p2
           WHERE p1.id = tournament_matches.player1_participant_id
             AND p2.id = tournament_matches.player2_participant_id
             AND p1.status NOT IN ('forfeited', 'disqualified', 'eliminated')
             AND p2.status NOT IN ('forfeited', 'disqualified', 'eliminated')
         )`,
      [startToken, tournamentMatchId, tournamentMatch.player1_participant_id,
        tournamentMatch.player2_participant_id, isBotMatch]
    );

    var claimed = false;
    if (claimResult && typeof claimResult === 'object' && 'rowsAffected' in claimResult) {
      claimed = (claimResult as { rowsAffected: number }).rowsAffected > 0;
    } else {
      var verifyResult = nk.sqlQuery(
        `SELECT nakama_match_id FROM tournament_matches WHERE id = $1`,
        [tournamentMatchId]
      );
      var verifyRows = Array.isArray(verifyResult) ? verifyResult : [];
      claimed = verifyRows.length > 0 && verifyRows[0].nakama_match_id === startToken;
    }

    if (!claimed) {
      var existingResult = nk.sqlQuery(
        `SELECT status, nakama_match_id, started_at FROM tournament_matches WHERE id = $1`,
        [tournamentMatchId]
      );
      var existingRows = Array.isArray(existingResult) ? existingResult : [];
      var existingMatchId = existingRows.length > 0 ? existingRows[0].nakama_match_id : null;
      if (!existingMatchId) {
        throw new Error('Failed to claim tournament match start. Please retry.');
      }
      if (String(existingMatchId).indexOf('__starting__:') === 0) {
        throw new Error(START_QUEUED);
      }
      logger.info('Tournament match already started (race): ' + tournamentMatchId + ' -> ' + existingMatchId);
      return returnExistingMatch(
        tournamentMatchId,
        String(existingMatchId),
        existingRows.length > 0 ? existingRows[0].started_at : null
      );
    }

    var tournamentBotPolicy = getTournamentBotPolicy(
      nk,
      logger,
      tournamentMatch.tournament_id,
      tournamentMatch.bot_policy
    );
    var botDisplayName = 'Tournament Player';
    if (player1IsBot) {
      botDisplayName = getTournamentBotDisplayName(
        tournamentMatch.player1_bot_key,
        tournamentMatch.player1_participant_id,
        tournamentMatch.player1_bot_name
      );
    } else if (player2IsBot) {
      botDisplayName = getTournamentBotDisplayName(
        tournamentMatch.player2_bot_key,
        tournamentMatch.player2_participant_id,
        tournamentMatch.player2_bot_name
      );
    }

    var nakamaMatchId: string;
    try {
      nakamaMatchId = nk.matchCreate('quiz_match', {
        category: resolvedCategory,
        parentCategory: parentCategory || '',
        bot: isBotMatch ? 'true' : 'false',
        isTournament: 'true',
        overtimeEnabled:overtimeEnabled?'true':'false',
        tournamentExcludedQuestionIds:JSON.stringify(parseJsonLikeTournament(tournamentMatch.tiebreak_excluded_question_ids)),
        allowSpectators: tournamentMatch.allow_spectators ? 'true' : 'false',
        tournamentId: tournamentMatch.tournament_id,
        tournamentMatchId: tournamentMatchId,
        tournamentStartToken: startToken,
        tournamentGameOrdinal: String((Number(tournamentMatch.series_game_count) || 0) + 1),
        tournamentRound: String(parseInt(tournamentMatch.round_number, 10) || 1),
        tournamentPlayer1UserId: tournamentMatch.player1_id || '',
        tournamentPlayer2UserId: tournamentMatch.player2_id || '',
        tournamentPlayer1IsBot: player1IsBot ? 'true' : 'false',
        tournamentPlayer2IsBot: player2IsBot ? 'true' : 'false',
        tournamentBotMmr: String(tournamentBotPolicy.botMmr),
        botDisplayName: botDisplayName,
        botDifficultyProfile: JSON.stringify(tournamentBotPolicy.difficulty),
        player1: tournamentMatch.player1_id || '',
        player2: tournamentMatch.player2_id || '',
      });
    } catch (createError) {
      if (parsePgBoolean(tournamentMatch.operations_enabled)) {
        nk.sqlQuery('SELECT tournament_operations_content_issue($1::uuid,$2,$3)', [tournamentMatchId,'Game initialization failed. Review content and runtime availability before recovering this attempt.',startToken]);
        throw createError;
      }
      nk.sqlExec(
        `WITH ops_event_lock AS MATERIALIZED (SELECT id FROM tournaments WHERE id=(SELECT tournament_id FROM tournament_matches WHERE id=$1) FOR UPDATE)
      UPDATE tournament_matches
         SET status = 'ready',
             nakama_match_id = NULL,
             started_at = NULL,
             ready_at = NOW(),
             spectator_count = 0,
             last_activity_at = NOW()
         WHERE tournament_matches.tournament_id IN(SELECT id FROM ops_event_lock) AND id = $1 AND nakama_match_id = $2`,
        [tournamentMatchId, startToken]
      );
      throw createError;
    }

    // matchInit has already atomically replaced startToken with its runtime ID.
    // A lost RPC response is recovered by reading that ID on the next request.
    logger.info('Tournament match started: ' + tournamentMatchId + ' -> ' + nakamaMatchId +
      ' tournament=' + tournamentMatch.tournament_id + ' start_ms=' + (Date.now() - startBeganAt));
    return {
      matchId: nakamaMatchId,
      tournamentMatchId: tournamentMatchId,
      startedAt: new Date().toISOString(),
      alreadyInProgress: false,
    };
  } finally {
    releaseRuntimeLock(nk, logger, slot);
    releaseRuntimeLock(nk, logger, lock);
  }
}

function parseJsonLikeTournament(value:any):string[] {
  if(typeof value==='string') {try {value=JSON.parse(value);}catch(_){return [];}}
  if(Array.isArray(value) && value.length && typeof value[0]==='number') {try{value=JSON.parse(value.map(function(n:number){return String.fromCharCode(n);}).join(''));}catch(_){return [];}}
  return Array.isArray(value)?value.filter(function(id:any){return typeof id==='string';}):[];
}
