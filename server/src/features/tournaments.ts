import { attachTournamentInvitationCapacity, getTournamentInvitations, isInvitationTournament, registerInvitationTournament } from './tournament-invitations';
import { requireLegacyTournamentOperations } from './tournament-operations';
import { tournamentCompetitionFields, loadTournamentRatings, resolveTournamentEligibility, getTournamentQualification, validateTournamentCompetitionSettings, requireTournamentCompetitionAdmissions } from '../main/tournament-qualification';
import { expectedContentRevision } from '../main/content-revision';
import { withAdminMutationAudit } from '../main/admin-mutation-audit';
import { sanitizeTournamentRewards } from '../main/tournament-rewards';
import { RuntimeLeaseLock, tryAcquireRuntimeLock, releaseRuntimeLock } from '../main/runtime-locks';
import {
  advanceDoubleElimination,
  autoReportTournamentResult,
  checkRoundCompletionAndAdvance,
  runTournamentMaintenanceCycle,
} from '../main/tournament-advance';
import {
  getCategoriesFromDb,
  getCategoryTypeByKey,
  getQuestionCountCaps,
  getQuestionsPerMatchForCategory,
  getRankTierForMmr,
  isValidCategoryFromDb,
} from '../main/config';
import { normalizeCategory } from '../main/constants';
import {
  fillTournamentWithBots,
  getTournamentBotDisplayName,
  getTournamentBotPolicy,
  replaceParticipantInPendingOrReadyMatchWithBot,
  sanitizeTournamentBotPolicyOverride,
} from '../main/tournament-bots';
import { parseRpcPayload } from './notifications';
import { enqueueTournamentCreatedCampaign } from './notification-campaigns';
import { buildBestOfByRound, getBestOfForMatch, getAdminInfoForFeatures, logAdminActionFeatures, parseJsonb, requireAdminForFeatures, requireSuperAdminForFeatures, syncTournamentStatuses } from './helpers';

// TOURNAMENTS RPCs
// ============================================================================

function toPgUuidArrayLiteral(values: string[]): string {
  // UUIDs are safe to embed as literals when quoted; still passed as a parameter.
  // Example: {"uuid1","uuid2"}
  var quoted: string[] = [];
  for (var i = 0; i < values.length; i++) {
    var v = String(values[i] || '').trim();
    if (!v) continue;
    quoted.push('"' + v.replace(/"/g, '') + '"');
  }
  return '{' + quoted.join(',') + '}';
}

function validateTournamentMmrRange(minMmr: any, maxMmr: any): { min: number; max: number } {
  if (!Number.isInteger(minMmr) || !Number.isInteger(maxMmr)
      || minMmr < 0 || maxMmr > 10000 || minMmr > maxMmr) {
    throw new Error('minMmr and maxMmr must be whole numbers between 0 and 10000, with minMmr no greater than maxMmr');
  }
  return { min: minMmr, max: maxMmr };
}

function parseQuestionPoolIds(value: any): string[] | null {
  if (value === null || value === undefined) return null;

  var out: string[] = [];
  if (Array.isArray(value)) {
    for (var i = 0; i < value.length; i++) {
      if (typeof value[i] === 'string' && value[i].trim().length > 0) {
        out.push(value[i].trim());
      }
    }
  } else if (typeof value === 'string') {
    // Accept comma/newline separated or JSON array string.
    var trimmed = value.trim();
    if (!trimmed) return null;
    if (trimmed[0] === '[') {
      try {
        var parsed = JSON.parse(trimmed);
        return parseQuestionPoolIds(parsed);
      } catch {
        // fall through to split
      }
    }
    var parts = trimmed.split(/[\n,]+/);
    for (var p = 0; p < parts.length; p++) {
      var part = parts[p].trim();
      if (part) out.push(part);
    }
  } else {
    return null;
  }

  // A bank can contain any number of questions. Matches reserve only what they use.
  var seen: {[key: string]: boolean} = {};
  var unique: string[] = [];
  for (var u = 0; u < out.length; u++) {
    var id = out[u];
    if (seen[id]) continue;
    seen[id] = true;
    unique.push(id);
  }

  return unique.length > 0 ? unique : null;
}

function parsePgBoolean(value: any): boolean {
  return value === true || value === 't' || value === 'true' || value === 1 || value === '1';
}

function getTournamentBrowseOrderSql(): string {
  return `CASE
      WHEN t.status = 'registration' THEN 0
      WHEN t.status = 'in_progress' THEN 1
      WHEN t.status = 'upcoming' THEN 2
      WHEN t.status = 'paused' THEN 3
      WHEN t.status = 'completed' THEN 4
      WHEN t.status = 'cancelled' THEN 5
      ELSE 6
    END ASC,
    CASE
      WHEN t.status IN ('registration', 'in_progress', 'upcoming', 'paused') THEN t.tournament_start
      ELSE NULL
    END ASC NULLS LAST,
    t.tournament_start DESC NULLS LAST,
    t.id ASC`;
}

function formatRankTierName(nk: nkruntime.Nakama, logger: nkruntime.Logger, mmr: number): string {
  try {
    var tier = getRankTierForMmr(nk, logger, mmr);
    if (tier && tier.name) return tier.name;
    if (tier && tier.tierKey) {
      var key = String(tier.tierKey);
      return key.charAt(0).toUpperCase() + key.slice(1);
    }
  } catch (error) {
    logger.warn('Failed to resolve rank tier for MMR ' + mmr + ': ' + error);
  }
  return 'MMR';
}

function formatTournamentMmrRangeError(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger,
  userMmr: number,
  minMmr: number,
  maxMmr: number
): string {
  var userTier = formatRankTierName(nk, logger, userMmr);
  if (userMmr < minMmr) {
    var requiredTier = formatRankTierName(nk, logger, minMmr);
    return userTier + ' (' + userMmr + ') is too low for this tournament - need ' + requiredTier + ' (' + minMmr + '+).';
  }
  var maxTier = formatRankTierName(nk, logger, maxMmr);
  return userTier + ' (' + userMmr + ') is above this tournament range - max ' + maxTier + ' (' + maxMmr + ').';
}

export function getQuestionCountCapForCategory(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger,
  categoryKey: string | null | undefined
): number {
  var caps = getQuestionCountCaps(nk, logger);
  var maxAcrossTypes = Math.max(caps.normalMax, caps.vocabularyMax);
  if (!categoryKey) {
    return maxAcrossTypes;
  }
  var normalizedCategory = normalizeCategory(String(categoryKey));
  if (!normalizedCategory) {
    return maxAcrossTypes;
  }
  var categories = getCategoriesFromDb(nk, logger, false, true);
  var selectedCategory = categories[normalizedCategory];
  if (!selectedCategory) {
    return maxAcrossTypes;
  }

  var hasChildren = false;
  var childCap = 0;
  for (var key in categories) {
    if (!Object.prototype.hasOwnProperty.call(categories, key)) continue;
    var child = categories[key];
    if (!child || child.parentId !== selectedCategory.id) continue;
    hasChildren = true;
    var childType = getCategoryTypeByKey(nk, logger, child.categoryKey || key);
    var cap = childType === 'vocabulary' ? caps.vocabularyMax : caps.normalMax;
    if (cap > childCap) childCap = cap;
  }

  if (hasChildren) {
    return childCap > 0 ? childCap : maxAcrossTypes;
  }
  var selectedType = getCategoryTypeByKey(nk, logger, normalizedCategory);
  return selectedType === 'vocabulary' ? caps.vocabularyMax : caps.normalMax;
}

function getQuestionCountDefaultForCategory(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger,
  categoryKey: string | null | undefined
): number {
  var fallbackDefault = getQuestionsPerMatchForCategory(nk, logger, '');
  if (!categoryKey) {
    return fallbackDefault;
  }
  var normalizedCategory = normalizeCategory(String(categoryKey));
  if (!normalizedCategory) {
    return fallbackDefault;
  }

  var categories = getCategoriesFromDb(nk, logger, false, true);
  var selectedCategory = categories[normalizedCategory];
  if (!selectedCategory) {
    return fallbackDefault;
  }

  var hasChildren = false;
  var childDefault = 0;
  for (var key in categories) {
    if (!Object.prototype.hasOwnProperty.call(categories, key)) continue;
    var child = categories[key];
    if (!child || child.parentId !== selectedCategory.id) continue;
    hasChildren = true;
    var childResolvedDefault = getQuestionsPerMatchForCategory(nk, logger, child.categoryKey || key);
    if (childResolvedDefault > childDefault) childDefault = childResolvedDefault;
  }

  if (hasChildren && childDefault > 0) {
    return childDefault;
  }
  return getQuestionsPerMatchForCategory(nk, logger, normalizedCategory);
}

function getExpectedBestOfForPersistedMatch(
  bestOfConfig: any,
  seedingMode: string,
  bracketTypeValue: any,
  roundNumberValue: any
): number {
  var bracketType = String(bracketTypeValue || 'winners');
  var roundNumber = parseInt(roundNumberValue) || 1;
  var isOpeningRound = seedingMode === 'random_opening_round' && bracketType === 'winners' && roundNumber === 1;
  return getBestOfForMatch(bestOfConfig, bracketType, roundNumber, isOpeningRound);
}

function resyncTournamentMatchBestOf(
  nk: nkruntime.Nakama,
  tournamentId: string,
  seedingMode: string,
  bestOfConfig: any,
  dryRun?: boolean
): { scanned: number; updated: number; skipped: number; wouldUpdate: number } {
  var rowsResult = nk.sqlQuery(
    `SELECT id, bracket_type, round_number, status, best_of
     FROM tournament_matches
     WHERE tournament_id = $1
     ORDER BY round_number ASC, match_number ASC`,
    [tournamentId]
  );
  var rows = Array.isArray(rowsResult) ? rowsResult : [];
  var scanned = rows.length;
  var updated = 0;
  var skipped = 0;
  var wouldUpdate = 0;

  for (var i = 0; i < rows.length; i++) {
    var row = rows[i];
    var status = String(row.status || 'pending');
    if (status !== 'pending' && status !== 'ready') {
      skipped++;
      continue;
    }

    var targetBestOf = getExpectedBestOfForPersistedMatch(
      bestOfConfig,
      seedingMode,
      row.bracket_type,
      row.round_number
    );
    var currentBestOf = parseInt(row.best_of) || 1;
    if (currentBestOf === targetBestOf) {
      skipped++;
      continue;
    }

    wouldUpdate++;
    if (dryRun) {
      skipped++;
      continue;
    }

    var updateResult = nk.sqlQuery(
      `WITH ops_event_lock AS MATERIALIZED (SELECT id FROM tournaments WHERE id=(SELECT tournament_id FROM tournament_matches WHERE id=$2) FOR UPDATE)
      UPDATE tournament_matches
       SET best_of = $1
       WHERE tournament_matches.tournament_id IN(SELECT id FROM ops_event_lock) AND id = $2
         AND status IN ('pending', 'ready')
       RETURNING id`,
      [targetBestOf, row.id]
    );
    var updateRows = Array.isArray(updateResult) ? updateResult : [];
    if (updateRows.length > 0) {
      updated++;
    } else {
      skipped++;
    }
  }

  return {
    scanned: scanned,
    updated: updated,
    skipped: skipped,
    wouldUpdate: wouldUpdate,
  };
}

export function rpcGetTournaments(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  try {
    // Status sync is handled by the cron job every 20s — read-only RPCs
    // skip the expensive progression pass to stay fast at scale.
    var request = JSON.parse(payload || '{}');
    var status = request.status;
    var category = request.category;
    var search = typeof request.search === 'string' ? request.search.trim() : '';
    var limit = Math.max(1, Math.min(Math.floor(Number(request.limit)) || 20, 100));
    var offset = Math.max(0, Math.floor(Number(request.offset)) || 0);

    var query = `SELECT t.id, t.name, t.description, t.format, t.bracket_size,
                        t.category, t.bank_policy, t.min_mmr, t.max_mmr, t.question_count,
                        t.rating_source,t.rating_topic,t.eligibility_mode,t.qualification_rules,t.qualification_version,t.match_rating_mode,t.placement_reward_policy,t.overtime_enabled,
                        t.registration_start, t.registration_end, t.tournament_start,
                        t.status, t.current_round, t.rewards, t.allow_spectators, t.progression_eligible,
                        t.seeding_mode, t.best_of_by_round, t.grand_final_reset,
                        COALESCE(t.frozen_bot_policy,t.bot_policy) AS bot_policy,
                        t.registered_count,
                        (SELECT archived_at FROM tournament_operations o WHERE o.tournament_id=t.id) archived_at,
                        EXISTS(SELECT 1 FROM tournament_operations o WHERE o.tournament_id=t.id AND o.enabled) operations_enabled,
                        (t.status = 'registration' AND NOW() BETWEEN t.registration_start AND t.registration_end
                          AND (t.eligibility_mode NOT IN ('top_n','selected') OR NOW()<=(t.qualification_rules->>'checkInDeadline')::timestamptz)) AS registration_available,
                        (SELECT COUNT(*) FROM tournament_participants tp WHERE tp.tournament_id = t.id AND tp.status IN ('registered', 'checked_in', 'active', 'eliminated', 'winner')) as participant_count,
                        (t.status IN ('upcoming', 'registration', 'cancelled')
                         AND NOT EXISTS (SELECT 1 FROM tournament_operations o WHERE o.tournament_id=t.id)
                         AND NOT EXISTS (SELECT 1 FROM match_history h WHERE h.tournament_id = t.id)
                         AND NOT EXISTS (SELECT 1 FROM tournament_reward_claims c WHERE c.tournament_id = t.id)
                         AND NOT EXISTS (SELECT 1 FROM tournament_matches m WHERE m.tournament_id = t.id
                           AND (m.status IN ('in_progress', 'completed', 'forfeit') OR m.started_at IS NOT NULL
                                OR m.nakama_match_id IS NOT NULL OR m.series_game_count > 0))
                         AND NOT EXISTS (SELECT 1 FROM tournament_participants p WHERE p.tournament_id = t.id
                           AND (p.matches_played > 0 OR p.matches_won > 0))) AS can_delete`;
    var params: any[] = [];

    if (ctx.userId) {
      query += `, tpu.id as user_participant_id,
                 (SELECT COUNT(*)::int FROM tournament_waitlist q
                  WHERE q.tournament_id = tw.tournament_id AND q.status = 'waiting' AND q.position <= tw.position AND (t.eligibility_mode NOT IN('selected','mixed') OR
                    EXISTS(SELECT 1 FROM tournament_invitations qi WHERE qi.tournament_id=t.id AND qi.user_id=q.user_id AND qi.status='waitlisted') =
                    EXISTS(SELECT 1 FROM tournament_invitations wi WHERE wi.tournament_id=t.id AND wi.user_id=tw.user_id AND wi.status='waitlisted'))) AS waitlist_position`;
    }

    query += ` FROM tournaments t`;

    if (ctx.userId) {
      params.push(ctx.userId);
      query += ` LEFT JOIN tournament_participants tpu
                 ON tpu.tournament_id = t.id AND tpu.user_id = $` + params.length + ` AND (t.eligibility_mode NOT IN ('selected','mixed') OR tpu.status NOT IN ('forfeited','disqualified'))
                 LEFT JOIN tournament_waitlist tw
                 ON tw.tournament_id = t.id AND tw.user_id = $` + params.length + ` AND tw.status = 'waiting'`;
    }

    query += ` WHERE 1=1`;
    if (request.includeArchived === true || request.archivedOnly === true) {
      requireAdminForFeatures(ctx, nk, logger);
      if (request.archivedOnly === true) query += ` AND EXISTS(SELECT 1 FROM tournament_operations o WHERE o.tournament_id=t.id AND o.archived_at IS NOT NULL)`;
    } else {
      query += ` AND NOT EXISTS(SELECT 1 FROM tournament_operations o WHERE o.tournament_id=t.id AND o.archived_at IS NOT NULL)`;
    }

    if (status) {
      params.push(status);
      query += ` AND t.status = $` + params.length;
    }
    if (category) {
      params.push(category);
      query += ` AND t.category = $` + params.length;
    }
    if (search) {
      params.push('%' + search.toLowerCase() + '%');
      query += ` AND (LOWER(t.name) LIKE $` + params.length + ` OR LOWER(COALESCE(t.description, '')) LIKE $` + params.length + `)`;
    }

    query += ` ORDER BY ` + getTournamentBrowseOrderSql() + ` LIMIT $` + (params.length + 1) + ` OFFSET $` + (params.length + 2);
    params.push(limit + 1, offset);

    var result = nk.sqlQuery(query, params);
    var rows = Array.isArray(result) ? result : [];

    var ratings = {global:null as any,topics:{} as any};
    var qualifications: {[id:string]:any} = {};
    if (ctx.userId) {
      try { ratings=loadTournamentRatings(nk,ctx.userId); }
      catch (error) { logger.warn('Tournament rating unavailable: '+error); }
      var qualificationIds=rows.filter(function(row:any){return row.eligibility_mode==='top_n';}).map(function(row:any){return row.id;});
      if (qualificationIds.length) {
        var qualificationRows=nk.sqlQuery(`SELECT q.*,q.checked_in_at AS "checkedInAt",q.distinct_opponents AS "distinctOpponents"
          FROM tournament_qualifiers q JOIN tournaments t ON t.id=q.tournament_id AND t.qualification_version=q.version
          WHERE q.user_id=$1 AND q.tournament_id=ANY($2::uuid[])`,[ctx.userId,toPgUuidArrayLiteral(qualificationIds)]);
        if(Array.isArray(qualificationRows)) qualificationRows.forEach(function(row:any){qualifications[row.tournament_id]=row;});
      }
    }

    attachTournamentInvitationCapacity(nk,rows);
    var invitations=ctx.userId?getTournamentInvitations(nk,rows.filter(isInvitationTournament).map(function(row:any){return row.id;}),ctx.userId):{};
    var hasMore = rows.length > limit;
    var tournaments = rows.slice(0, limit).map(function(row: any) {
      var eligibility=resolveTournamentEligibility(row,ratings,qualifications[row.id],invitations[row.id]);
      var minMmr = parseInt(row.min_mmr);
      var maxMmr = parseInt(row.max_mmr);
      var isEligible = ctx.userId ? eligibility.eligible : null;
      return {
        id: row.id,
        name: row.name,
        description: row.description,
        format: row.format,
        bracketSize: parseInt(row.bracket_size),
        category: row.category,
        minMmr: minMmr,
        maxMmr: maxMmr,
        questionCount: parseInt(row.question_count),
        registrationStart: row.registration_start,
        registrationEnd: row.registration_end,
        registrationAvailable: row.registration_available === true,
        tournamentStart: row.tournament_start,
        status: row.status,
        currentRound: parseInt(row.current_round) || 0,
        rewards: sanitizeTournamentRewards(parseJsonb(row.rewards, {})),
        allowSpectators: row.allow_spectators,
        ...tournamentCompetitionFields(row),
        progressionEligible: row.progression_eligible === true,
        seedingMode: row.seeding_mode || 'mmr',
        bestOfByRound: parseJsonb(row.best_of_by_round, {}),
        grandFinalReset: row.grand_final_reset === true,
        botPolicy: getTournamentBotPolicy(nk, logger, row.id, row.bot_policy),
        registeredCount: parseInt(row.registered_count) || 0,
        participantCount: parseInt(row.participant_count),
        isRegistered: !!row.user_participant_id,
        waitlistPosition: row.waitlist_position === null || row.waitlist_position === undefined ? null : Number(row.waitlist_position),
        eligibilityMmr: ctx.userId && eligibility.mmr !== null ? eligibility.mmr : undefined,
        eligibilityReason: eligibility.reason,
        qualification: eligibility.qualification,
        invitation: invitations[row.id] || null,
        eligibilityMmrBasis: ctx.userId ? eligibility.basis : undefined,
        isEligible: ctx.userId ? isEligible : undefined,
        canDelete: row.can_delete === true,
        archivedAt: row.archived_at || null,
        operationsEnabled: row.operations_enabled === true,
      };
    });

    return JSON.stringify({
      tournaments: tournaments,
      hasMore: hasMore,
      limit: limit,
      offset: offset,
    });
  } catch (error) {
    logger.error('Error getting tournaments: ' + error);
    throw error;
  }
}

export function rpcGetTournamentDetails(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  try {
    // Status sync is handled by the cron job every 20s — read-only RPCs
    // skip the expensive progression pass to stay fast at scale.
    var request = JSON.parse(payload || '{}');
    if (!request.tournamentId) {
      throw new Error('tournamentId is required');
    }

    var includePoolIds = false;
    if (ctx.userId) {
      try {
        requireAdminForFeatures(ctx, nk, logger);
        includePoolIds = true;
      } catch {
        includePoolIds = false;
      }
    }

    // Get tournament
    var tourResult = nk.sqlQuery(
      `SELECT *, (status = 'registration' AND NOW() BETWEEN registration_start AND registration_end AND (eligibility_mode NOT IN('selected','top_n') OR NOW()<=(qualification_rules->>'checkInDeadline')::timestamptz)) AS registration_available,
         EXISTS(SELECT 1 FROM tournament_operations o WHERE o.tournament_id=tournaments.id AND o.enabled) operations_enabled,
         (SELECT policy::text FROM tournament_operations o WHERE o.tournament_id=tournaments.id AND o.enabled) active_operations_policy,
         (SELECT archived_at FROM tournament_operations o WHERE o.tournament_id=tournaments.id) archived_at
       FROM tournaments WHERE id = $1`,
      [request.tournamentId]
    );
    var tourRows = Array.isArray(tourResult) ? tourResult : [];

    if (tourRows.length === 0) {
      throw new Error('Tournament not found');
    }

    var tour = tourRows[0];
    attachTournamentInvitationCapacity(nk,[tour]);

    // Get participants
    var partResult = nk.sqlQuery(
      `SELECT tp.id, tp.user_id, tp.seed_number, tp.mmr_at_registration, tp.status,
              tp.final_placement, tp.matches_played, tp.matches_won, tp.total_score,
              tp.is_bot, tp.bot_profile_id, tp.bot_influenced, bp.bot_key as bot_key,
              COALESCE(
                bp.display_name,
                NULLIF(TRIM(CONCAT(s.value->>'firstName', ' ', s.value->>'lastName')), ''),
                s.value->>'username',
                u.display_name,
                u.username,
                'Player'
              ) as display_name
       FROM tournament_participants tp
       LEFT JOIN tournament_bot_profiles bp ON bp.id = tp.bot_profile_id
       LEFT JOIN users u ON u.id = tp.user_id
       LEFT JOIN storage s ON s.user_id = tp.user_id AND s.collection = 'player_data' AND s.key = 'telegram'
       WHERE tp.tournament_id = $1
       ORDER BY tp.seed_number`,
      [request.tournamentId]
    );
    var partRows = Array.isArray(partResult) ? partResult : [];

    var participants = partRows.map(function(row: any) {
      var isBot = parsePgBoolean(row.is_bot);
      var displayName = isBot
        ? getTournamentBotDisplayName(row.bot_key, row.id, row.display_name)
        : (row.display_name || 'Player');
      return {
        id: row.id,
        userId: row.user_id || null,
        displayName: displayName,
        seedNumber: parseInt(row.seed_number) || 0,
        mmrAtRegistration: parseInt(row.mmr_at_registration),
        status: row.status,
        isBot: isBot,
        botProfileId: row.bot_profile_id || null,
        botInfluenced: parsePgBoolean(row.bot_influenced),
        finalPlacement: row.final_placement ? parseInt(row.final_placement) : null,
        matchesPlayed: parseInt(row.matches_played),
        matchesWon: parseInt(row.matches_won),
        totalScore: parseInt(row.total_score),
      };
    });

    // Get matches (bracket)
    var matchResult = nk.sqlQuery(
      `SELECT tm.id, tm.round_number, tm.match_number, tm.bracket_type,
              tm.player1_participant_id, tm.player2_participant_id, tm.winner_participant_id,
              p1.user_id as player1_user_id, p2.user_id as player2_user_id, pw.user_id as winner_user_id,
              p1.is_bot as player1_is_bot, p2.is_bot as player2_is_bot, pw.is_bot as winner_is_bot,
              tm.player1_score, tm.player2_score, tm.status, tm.scheduled_time,
              tm.started_at, tm.completed_at, tm.spectator_count, tm.nakama_match_id,
              tm.best_of, tm.series_wins_player1, tm.series_wins_player2, tm.series_game_count,
              tournament_match_admission(tm.id,$2::uuid)::text AS operations_admission
       FROM tournament_matches tm
       LEFT JOIN tournament_participants p1 ON p1.id = tm.player1_participant_id
       LEFT JOIN tournament_participants p2 ON p2.id = tm.player2_participant_id
       LEFT JOIN tournament_participants pw ON pw.id = tm.winner_participant_id
       WHERE tm.tournament_id = $1
       ORDER BY tm.round_number, tm.match_number`,
      [request.tournamentId, ctx.userId || null]
    );
    var matchRows = Array.isArray(matchResult) ? matchResult : [];

    var matches = matchRows.map(function(row: any) {
      var rawNakamaMatchId = row.nakama_match_id ? String(row.nakama_match_id) : null;
      var isStartingPlaceholder = !!rawNakamaMatchId && rawNakamaMatchId.indexOf('__starting__:') === 0;
      var isLiveMatch = row.status === 'in_progress' && !isStartingPlaceholder && !!rawNakamaMatchId;
      return {
        admission: parseJsonb(row.operations_admission, null),
        id: row.id,
        roundNumber: parseInt(row.round_number),
        matchNumber: parseInt(row.match_number),
        bracketType: row.bracket_type,
        player1Id: row.player1_participant_id,
        player2Id: row.player2_participant_id,
        winnerId: row.winner_participant_id,
        player1UserId: row.player1_user_id || null,
        player2UserId: row.player2_user_id || null,
        winnerUserId: row.winner_user_id || null,
        player1IsBot: parsePgBoolean(row.player1_is_bot),
        player2IsBot: parsePgBoolean(row.player2_is_bot),
        winnerIsBot: parsePgBoolean(row.winner_is_bot),
        player1Score: row.player1_score !== null && row.player1_score !== undefined
          ? parseInt(row.player1_score)
          : null,
        player2Score: row.player2_score !== null && row.player2_score !== undefined
          ? parseInt(row.player2_score)
          : null,
        status: row.status,
        scheduledTime: row.scheduled_time,
        startedAt: row.started_at,
        completedAt: row.completed_at,
        spectatorCount: isLiveMatch ? (parseInt(row.spectator_count) || 0) : 0,
        nakamaMatchId: isLiveMatch ? rawNakamaMatchId : null,
        bestOf: row.best_of ? parseInt(row.best_of) : 1,
        seriesWinsPlayer1: row.series_wins_player1 ? parseInt(row.series_wins_player1) : 0,
        seriesWinsPlayer2: row.series_wins_player2 ? parseInt(row.series_wins_player2) : 0,
        seriesGameCount: row.series_game_count ? parseInt(row.series_game_count) : 0,
      };
    });

    // Check if current user is registered
    var isRegistered = false;
    var userParticipant = null;
    var waitlistPosition: number | null = null;
    if (ctx.userId) {
      var regCheck = nk.sqlQuery(
        `SELECT id, status FROM tournament_participants WHERE tournament_id = $1 AND user_id = $2`,
        [request.tournamentId, ctx.userId]
      );
      var regRows = Array.isArray(regCheck) ? regCheck : [];
      if (regRows.length > 0 && (!isInvitationTournament(tour) || ['forfeited','disqualified'].indexOf(regRows[0].status)<0)) {
        isRegistered = true;
        userParticipant = { id: regRows[0].id, status: regRows[0].status };
      } else {
        // Check waitlist position
        var wlCheck = nk.sqlQuery(
          `SELECT (SELECT COUNT(*)::int FROM tournament_waitlist q
             WHERE q.tournament_id = w.tournament_id AND q.status = 'waiting' AND q.position <= w.position AND ($3::boolean=false OR
              EXISTS(SELECT 1 FROM tournament_invitations qi WHERE qi.tournament_id=w.tournament_id AND qi.user_id=q.user_id AND qi.status='waitlisted') =
              EXISTS(SELECT 1 FROM tournament_invitations wi WHERE wi.tournament_id=w.tournament_id AND wi.user_id=w.user_id AND wi.status='waitlisted')))
 AS position
           FROM tournament_waitlist w
           WHERE tournament_id = $1 AND user_id = $2 AND status = 'waiting'`,
          [request.tournamentId, ctx.userId,isInvitationTournament(tour)]
        );
        var wlRows = Array.isArray(wlCheck) ? wlCheck : [];
        if (wlRows.length > 0) {
          waitlistPosition = parseInt(wlRows[0].position);
        }
      }
    }

    var eligibilityRatings = {global:null as any,topics:{} as any};
    if(ctx.userId) { try {eligibilityRatings=loadTournamentRatings(nk,ctx.userId);} catch(error){logger.warn('Tournament rating unavailable: '+error);} }
    var qualification=ctx.userId?getTournamentQualification(nk,tour,ctx.userId):undefined;
    if(qualification && qualification.status==='reserve' && qualification.checkedInAt) waitlistPosition=Math.max(1,Number(qualification.rank)-Number(parseJsonb<any>(tour.qualification_rules,{}).topN));
    var invitation=ctx.userId && isInvitationTournament(tour)?getTournamentInvitations(nk,[tour.id],ctx.userId)[tour.id]:null;
    var eligibility=resolveTournamentEligibility(tour,eligibilityRatings,qualification,invitation);
    var qualificationSnapshot:any=null;
    if(tour.eligibility_mode==='top_n') {
      var snapshots=nk.sqlQuery(`SELECT scheduled_at AS "scheduledAt",captured_at AS "capturedAt",candidate_count AS "candidateCount",
        finalized_at AS "finalizedAt",rules,EXTRACT(EPOCH FROM(captured_at-scheduled_at))*1000 AS "timingSkewMs"
        FROM tournament_qualification_snapshots WHERE tournament_id=$1 AND version=$2`,[tour.id,Number(tour.qualification_version || 1)]);
      if(Array.isArray(snapshots) && snapshots.length) qualificationSnapshot=snapshots[0];
    }

    return JSON.stringify({
      tournament: {
        id: tour.id,
        name: tour.name,
        description: tour.description,
        format: tour.format,
        bracketSize: parseInt(tour.bracket_size),
        category: tour.category,
        minMmr: parseInt(tour.min_mmr),
        maxMmr: parseInt(tour.max_mmr),
        questionCount: parseInt(tour.question_count),
        timePerQuestionMs: tour.time_per_question_ms ? parseInt(tour.time_per_question_ms) : null,
        registrationStart: tour.registration_start,
        registrationEnd: tour.registration_end,
        registrationAvailable: tour.registration_available === true,
        tournamentStart: tour.tournament_start,
        status: tour.status,
        currentRound: parseInt(tour.current_round) || 0,
        totalRounds: tour.total_rounds ? parseInt(tour.total_rounds) : null,
        winnerId: tour.winner_id || null,
        completedAt: tour.completed_at || null,
        rewards: sanitizeTournamentRewards(parseJsonb(tour.rewards, {})),
        allowSpectators: tour.allow_spectators,
        progressionEligible: tour.progression_eligible === true,
        seedingMode: tour.seeding_mode || 'mmr',
        bestOfByRound: parseJsonb(tour.best_of_by_round, {}),
        grandFinalReset: tour.grand_final_reset === true,
        botPolicy: getTournamentBotPolicy(nk, logger, tour.id, tour.frozen_bot_policy || tour.bot_policy),
        revision: Number(tour.revision || 1),
        contentFrozenAt: tour.content_frozen_at || null,
        operationsEnabled: tour.operations_enabled === true,
        operationsPolicy: parseJsonb(tour.active_operations_policy, null),
        archivedAt: tour.archived_at || null,
        botPolicyOverride: sanitizeTournamentBotPolicyOverride(tour.bot_policy),
        registeredCount: tour.registered_count === null || tour.registered_count === undefined
          ? participants.length : Number(tour.registered_count),
        participantCount: tour.registered_count === null || tour.registered_count === undefined
          ? participants.length : Number(tour.registered_count),
        historicalParticipantCount: participants.length,
        ...tournamentCompetitionFields(tour),
        eligibilityMmr: ctx.userId && eligibility.mmr !== null ? eligibility.mmr : undefined,
        eligibilityMmrBasis: eligibility.basis, isEligible:ctx.userId?eligibility.eligible:undefined,
        eligibilityReason:eligibility.reason, invitation:invitation || null, qualification:qualification, qualificationSnapshot:qualificationSnapshot,
        questionPoolIds: includePoolIds ? (parseQuestionPoolIds(tour.question_pool_ids) || []) : undefined,
      },
      participants: participants,
      matches: matches,
      isRegistered: isRegistered,
      userParticipant: userParticipant,
      waitlistPosition: waitlistPosition,
    });
  } catch (error) {
    logger.error('Error getting tournament details: ' + error);
    throw error;
  }
}

export function rpcRegisterForTournament(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  if (!ctx.userId) {
    throw new Error('Authentication required');
  }

  try {
    var request = JSON.parse(payload || '{}');
    if (!request.tournamentId) {
      throw new Error('tournamentId is required');
    }
    // Keep this event current without waiting for unrelated brackets to start.
    syncTournamentStatuses(nk, logger, request.tournamentId);

    // Get tournament and check eligibility
    var tourResult = nk.sqlQuery(
      `SELECT id, status, min_mmr, max_mmr, bracket_size,
              category,rating_source,rating_topic,eligibility_mode,qualification_rules,qualification_version,
              registration_start, registration_end,
              (SELECT COUNT(*) FROM tournament_participants WHERE tournament_id = t.id) as current_count
       FROM tournaments t
       WHERE id = $1`,
      [request.tournamentId]
    );
    var tourRows = Array.isArray(tourResult) ? tourResult : [];

    if (tourRows.length === 0) {
      throw new Error('Tournament not found');
    }

    var tour = tourRows[0];

    if (tour.status !== 'registration') {
      throw new Error('Tournament is not accepting registrations');
    }

    var now = new Date();
    if (now < new Date(tour.registration_start) || now > new Date(tour.registration_end)) {
      throw new Error('Registration is not open');
    }

    if(isInvitationTournament(tour)) {
      requireTournamentCompetitionAdmissions(nk,logger);
      return JSON.stringify({...registerInvitationTournament(nk,tour,ctx.userId),tournamentId:tour.id});
    }
    if(tour.eligibility_mode==='top_n') {
      var qualified=nk.sqlQuery('SELECT register_qualified_tournament_player($1,$2)::text AS data',[request.tournamentId,ctx.userId]);
      var qualifiedRows=Array.isArray(qualified)?qualified:[];
      if(!qualifiedRows.length) throw new Error('Qualification check-in failed');
      return JSON.stringify({...parseJsonb(qualifiedRows[0].data,{}),tournamentId:request.tournamentId});
    }
    var ratings;
    try {ratings=loadTournamentRatings(nk,ctx.userId);} catch(error){throw new Error('Player rating is unavailable; please retry registration');}
    var eligibility=resolveTournamentEligibility(tour,ratings);
    if(!eligibility.eligible) {
      if(eligibility.mmr===null) throw new Error('Player rating is unavailable; please retry registration');
      throw new Error(formatTournamentMmrRangeError(nk,logger,eligibility.mmr,Number(tour.min_mmr),Number(tour.max_mmr)));
    }
    // Open events can admit unrated players; zero is a seeding value only.
    var userMmr=eligibility.mmr===null?0:eligibility.mmr;

    // Register with capacity guard (single-statement lock + insert)
    var regResult = nk.sqlQuery(
      `WITH locked AS MATERIALIZED (
         SELECT id, status, min_mmr, max_mmr, bracket_size, registration_start, registration_end, registered_count,eligibility_mode,rating_source,rating_topic
         FROM tournaments
         WHERE id = $1::uuid
         FOR UPDATE
       ),
       inserted AS (
         INSERT INTO tournament_participants (tournament_id, user_id, mmr_at_registration)
         SELECT $1::uuid, $2, $3
         FROM locked
         WHERE locked.status = 'registration'
           AND NOW() BETWEEN locked.registration_start AND locked.registration_end
           AND locked.registered_count < locked.bracket_size
           AND (locked.eligibility_mode='open' OR (locked.eligibility_mode='mmr_range' AND $3 BETWEEN locked.min_mmr AND locked.max_mmr))
           AND locked.rating_source=$4 AND locked.rating_topic IS NOT DISTINCT FROM $5::text
           AND competition_account_eligible($2::uuid)
           AND NOT EXISTS (
             SELECT 1 FROM tournament_participants WHERE tournament_id = $1::uuid AND user_id = $2
           )
         ON CONFLICT (tournament_id, user_id) DO NOTHING
         RETURNING id
       ),
       updated AS (
         UPDATE tournaments
         SET registered_count = registered_count + 1
         WHERE id = $1::uuid AND EXISTS (SELECT 1 FROM inserted)
         RETURNING registered_count
       )
       SELECT
         (SELECT id FROM inserted) as inserted_id,
         (SELECT status FROM locked) as status,
         (SELECT registration_start FROM locked) as registration_start,
         (SELECT registration_end FROM locked) as registration_end,
         (SELECT registered_count FROM locked) as registered_count,
         (SELECT bracket_size FROM locked) as bracket_size,
         (SELECT min_mmr FROM locked) as min_mmr,
         (SELECT max_mmr FROM locked) as max_mmr`,
      [request.tournamentId, ctx.userId, userMmr,tour.rating_source || 'global',tour.rating_topic || null]
    );
    var regRows = Array.isArray(regResult) ? regResult : [];
    if (regRows.length === 0) {
      throw new Error('Tournament not found');
    }

    var regRow = regRows[0] as any;
    if (!regRow.inserted_id) {
      var alreadyResult = nk.sqlQuery(
        `SELECT 1 FROM tournament_participants WHERE tournament_id = $1 AND user_id = $2`,
        [request.tournamentId, ctx.userId]
      );
      var alreadyRows = Array.isArray(alreadyResult) ? alreadyResult : [];
      if (alreadyRows.length > 0) {
        throw new Error('Already registered for this tournament');
      }

      // Check if user is already on the waitlist
      var waitlistCheck = nk.sqlQuery(
        `SELECT (SELECT COUNT(*)::int FROM tournament_waitlist q
             WHERE q.tournament_id = w.tournament_id AND q.status = 'waiting' AND q.position <= w.position) AS position
           FROM tournament_waitlist w
         WHERE tournament_id = $1 AND user_id = $2 AND status = 'waiting'`,
        [request.tournamentId, ctx.userId]
      );
      var wlCheckRows = Array.isArray(waitlistCheck) ? waitlistCheck : [];
      if (wlCheckRows.length > 0) {
        return JSON.stringify({
          success: true,
          waitlisted: true,
          position: parseInt(wlCheckRows[0].position),
          tournamentId: request.tournamentId,
        });
      }

      var nowCheck = new Date();
      if (regRow.status && regRow.status !== 'registration') {
        throw new Error('Tournament is not accepting registrations');
      }
      if (regRow.registration_start && regRow.registration_end) {
        if (nowCheck < new Date(regRow.registration_start) || nowCheck > new Date(regRow.registration_end)) {
          throw new Error('Registration is not open');
        }
      }
      if (regRow.registered_count !== undefined && regRow.bracket_size !== undefined) {
        var registeredCount = parseInt(regRow.registered_count);
        var bracketSize = parseInt(regRow.bracket_size);
        if (!Number.isNaN(registeredCount) && !Number.isNaN(bracketSize) && registeredCount >= bracketSize) {
          // Tournament is full — automatically join waitlist if eligible
          var waitlistResult = nk.sqlQuery(
            `SELECT * FROM join_tournament_waitlist($1::uuid, $2::uuid, $3::integer)`,
            [request.tournamentId, ctx.userId, userMmr]
          );
          var waitlistRows = Array.isArray(waitlistResult) ? waitlistResult : [];
          if (waitlistRows.length > 0) {
            if (waitlistRows[0].participant_id) {
              return JSON.stringify({ success: true, participantId: waitlistRows[0].participant_id, tournamentId: request.tournamentId });
            }
            return JSON.stringify({
              success: true,
              waitlisted: true,
              position: parseInt(waitlistRows[0].position),
              tournamentId: request.tournamentId,
            });
          }
          throw new Error('Tournament is full and waitlist is at capacity');
        }
      }
      if (regRow.min_mmr !== undefined && regRow.max_mmr !== undefined) {
        var minMmrRow = parseInt(regRow.min_mmr);
        var maxMmrRow = parseInt(regRow.max_mmr);
        if (userMmr < minMmrRow || userMmr > maxMmrRow) {
          throw new Error(formatTournamentMmrRangeError(nk, logger, userMmr, minMmrRow, maxMmrRow));
        }
      }
      throw new Error('Failed to register for this tournament');
    }

    return JSON.stringify({
      success: true,
      participantId: regRow.inserted_id,
      tournamentId: request.tournamentId,
    });
  } catch (error) {
    logger.error('Error registering for tournament: ' + error);
    throw error;
  }
}

export function rpcWithdrawFromTournament(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  if (!ctx.userId) {
    throw new Error('Authentication required');
  }

  try {
    var request = JSON.parse(payload || '{}');
    if (!request.tournamentId) {
      throw new Error('tournamentId is required');
    }
    // Ensure this event reflects its schedule before enforcing withdraw rules.
    syncTournamentStatuses(nk, logger, request.tournamentId);

    // Check tournament status
    var tourResult = nk.sqlQuery(
      `SELECT status,eligibility_mode FROM tournaments WHERE id = $1`,
      [request.tournamentId]
    );
    var tourRows = Array.isArray(tourResult) ? tourResult : [];

    if (tourRows.length === 0) {
      throw new Error('Tournament not found');
    }

    if (tourRows[0].status !== 'registration' && tourRows[0].status !== 'upcoming') {
      throw new Error('Cannot withdraw after tournament has started');
    }

    if(isInvitationTournament(tourRows[0])) {
      nk.sqlQuery('SELECT withdraw_tournament_invitation_entry($1,$2)',[request.tournamentId,ctx.userId]);
      return JSON.stringify({success:true,tournamentId:request.tournamentId});
    }
    if(tourRows[0].eligibility_mode==='top_n') {
      nk.sqlQuery('SELECT decline_tournament_qualification($1,$2)',[request.tournamentId,ctx.userId]);
      return JSON.stringify({success:true,tournamentId:request.tournamentId});
    }
    // Atomic CTE: delete participant + recalculate count in one statement.
    // Recalculation (not decrement) ensures the waitlist auto-promote trigger
    // is correctly reflected in registered_count when it fires mid-DELETE.
    var deleteResult = nk.sqlQuery(
      `WITH deleted AS (
         DELETE FROM tournament_participants
         WHERE tournament_id = $1::uuid AND user_id = $2
         RETURNING id
       )
       UPDATE tournaments
       SET registered_count = (
         SELECT COUNT(*)::int FROM tournament_participants
         WHERE tournament_id = $1::uuid
       )
       WHERE id = $1::uuid
         AND EXISTS (SELECT 1 FROM deleted)
       RETURNING (SELECT COUNT(*) FROM deleted) as deleted_count`,
      [request.tournamentId, ctx.userId]
    );
    var deleteRows = Array.isArray(deleteResult) ? deleteResult : [];
    var didDelete = deleteRows.length > 0 && parseInt(deleteRows[0].deleted_count) > 0;

    return JSON.stringify({
      success: true,
      tournamentId: request.tournamentId,
    });
  } catch (error) {
    logger.error('Error withdrawing from tournament: ' + error);
    throw error;
  }
}

export function rpcWithdrawFromWaitlist(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  if (!ctx.userId) {
    throw new Error('Authentication required');
  }

  try {
    var request = JSON.parse(payload || '{}');
    if (!request.tournamentId) {
      throw new Error('tournamentId is required');
    }

    var eventRows=nk.sqlQuery('SELECT eligibility_mode FROM tournaments WHERE id=$1',[request.tournamentId]);
    if(Array.isArray(eventRows) && eventRows.length && isInvitationTournament(eventRows[0])) {
      nk.sqlQuery('SELECT withdraw_tournament_invitation_entry($1,$2)',[request.tournamentId,ctx.userId]);
      return JSON.stringify({success:true,withdrawn:true,tournamentId:request.tournamentId});
    }
    var deleteResult = nk.sqlQuery(
      `UPDATE tournament_waitlist
       SET status = 'withdrawn'
       WHERE tournament_id = $1::uuid AND user_id = $2 AND status = 'waiting'
       RETURNING id`,
      [request.tournamentId, ctx.userId]
    );
    var withdrawnRows = Array.isArray(deleteResult) ? deleteResult : [];
    return JSON.stringify({
      success: true,
      withdrawn: withdrawnRows.length > 0,
      tournamentId: request.tournamentId,
    });
  } catch (error) {
    logger.error('Error withdrawing from waitlist: ' + error);
    throw error;
  }
}

export function rpcGetMyTournaments(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  if (!ctx.userId) {
    throw new Error('Authentication required');
  }

  try {
    // Status sync is handled by the cron job every 20s — read-only RPCs
    // skip the expensive progression pass to stay fast at scale.
    var request = JSON.parse(payload || '{}');
    var limit = Math.max(1, Math.min(Number.isFinite(Number(request.limit)) ? Math.floor(Number(request.limit)) : 20, 100));
    var offset = Math.max(0, Number.isFinite(Number(request.offset)) ? Math.floor(Number(request.offset)) : 0);
    var filter = request.filter || 'all';
    if (filter !== 'all' && filter !== 'active' && filter !== 'results') {
      throw new Error('Invalid personal tournament filter');
    }
    var filterSql = filter === 'results'
      ? ` AND tp.id IS NOT NULL AND (t.status IN ('completed', 'cancelled') OR tp.final_placement IS NOT NULL OR tp.status IN ('eliminated', 'forfeited', 'disqualified', 'winner'))`
      : filter === 'active'
        ? ` AND t.status NOT IN ('completed', 'cancelled') AND (tp.status IN ('registered', 'checked_in', 'active') OR tw.id IS NOT NULL OR tq.checked_in_at IS NOT NULL)`
        : '';
    var result = nk.sqlQuery(
      `SELECT t.id, t.name, t.description, t.format, t.bracket_size,
              t.category, t.bank_policy, t.min_mmr, t.max_mmr, t.question_count,
                        t.rating_source,t.rating_topic,t.eligibility_mode,t.qualification_rules,t.qualification_version,t.match_rating_mode,t.placement_reward_policy,t.overtime_enabled,
              t.registration_start, t.registration_end, t.tournament_start,
              t.status, t.current_round, t.rewards, t.allow_spectators, t.progression_eligible,
              t.seeding_mode, t.best_of_by_round, t.grand_final_reset,
              COALESCE(t.frozen_bot_policy,t.bot_policy) AS bot_policy,
              t.registered_count,
              (t.status = 'registration' AND NOW() BETWEEN t.registration_start AND t.registration_end
                          AND (t.eligibility_mode NOT IN ('top_n','selected') OR NOW()<=(t.qualification_rules->>'checkInDeadline')::timestamptz)) AS registration_available,
              (SELECT COUNT(*) FROM tournament_participants tp2 WHERE tp2.tournament_id = t.id AND tp2.status IN ('registered', 'checked_in', 'active', 'eliminated', 'winner')) as participant_count,
              COALESCE(tp.status, CASE WHEN tw.id IS NOT NULL THEN 'waiting' END) as participant_status, tp.final_placement,
              (SELECT COUNT(*)::int FROM tournament_waitlist q
               WHERE q.tournament_id = tw.tournament_id AND q.status = 'waiting' AND q.position <= tw.position AND (t.eligibility_mode NOT IN('selected','mixed') OR
                    EXISTS(SELECT 1 FROM tournament_invitations qi WHERE qi.tournament_id=t.id AND qi.user_id=q.user_id AND qi.status='waitlisted') =
                    EXISTS(SELECT 1 FROM tournament_invitations wi WHERE wi.tournament_id=t.id AND wi.user_id=tw.user_id AND wi.status='waitlisted'))) AS waitlist_position,
              tp.id AS user_participant_id,
              CASE WHEN t.status='cancelled' AND ti.status IN('invited','accepted','waitlisted','checked_in') THEN 'revoked'
                WHEN t.status NOT IN('upcoming','registration') AND ti.status IN('invited','accepted','waitlisted') THEN 'expired'
                WHEN ti.status='invited' AND now()>(t.qualification_rules->>'acceptBy')::timestamptz
                  OR ti.status IN('accepted','waitlisted') AND now()>(t.qualification_rules->>'checkInDeadline')::timestamptz THEN 'expired'
                ELSE ti.status END AS invitation_status,ti.accepted_at AS invitation_accepted_at,ti.checked_in_at AS invitation_checked_in_at,tq.rank AS qualification_rank,tq.rating AS qualification_rating,tq.status AS qualification_status,tq.checked_in_at AS qualification_checked_in
       FROM tournaments t
       LEFT JOIN tournament_participants tp ON tp.tournament_id = t.id AND tp.user_id = $1 AND (t.eligibility_mode NOT IN ('selected','mixed') OR tp.status NOT IN ('forfeited','disqualified'))
       LEFT JOIN tournament_waitlist tw ON tw.tournament_id = t.id AND tw.user_id = $1 AND tw.status = 'waiting' AND tp.id IS NULL
       LEFT JOIN tournament_invitations ti ON ti.tournament_id=t.id AND ti.user_id=$1 AND ti.status IN ('invited','accepted','checked_in','waitlisted')
       LEFT JOIN tournament_qualifiers tq ON tq.tournament_id=t.id AND tq.version=t.qualification_version AND tq.user_id=$1 AND tq.checked_in_at IS NOT NULL AND tq.status IN ('qualified','reserve','promoted')
       WHERE (tp.id IS NOT NULL OR tw.id IS NOT NULL OR tq.checked_in_at IS NOT NULL OR ti.user_id IS NOT NULL)${filterSql}
       ORDER BY t.tournament_start DESC, t.id DESC
       LIMIT $2 OFFSET $3`,
      [ctx.userId, limit + 1, offset]
    );
    var rows = Array.isArray(result) ? result : [];
    attachTournamentInvitationCapacity(nk,rows);
    var hasMore = rows.length > limit;

    var tournaments = rows.slice(0, limit).map(function(row: any) {
      return {
        id: row.id,
        name: row.name,
        description: row.description,
        format: row.format,
        bracketSize: parseInt(row.bracket_size),
        category: row.category,
        minMmr: parseInt(row.min_mmr),
        maxMmr: parseInt(row.max_mmr),
        questionCount: parseInt(row.question_count),
        registrationStart: row.registration_start,
        registrationEnd: row.registration_end,
        registrationAvailable: row.registration_available === true,
        tournamentStart: row.tournament_start,
        status: row.status,
        currentRound: parseInt(row.current_round) || 0,
        rewards: sanitizeTournamentRewards(parseJsonb(row.rewards, {})),
        allowSpectators: row.allow_spectators,
        ...tournamentCompetitionFields(row),
        invitation:row.invitation_status?{status:row.invitation_status,acceptedAt:row.invitation_accepted_at,checkedInAt:row.invitation_checked_in_at}:null,
        qualification:row.qualification_rank?{rank:Number(row.qualification_rank),rating:Number(row.qualification_rating),status:row.qualification_status,checkedInAt:row.qualification_checked_in}:undefined,
        progressionEligible: row.progression_eligible === true,
        seedingMode: row.seeding_mode || 'mmr',
        bestOfByRound: parseJsonb(row.best_of_by_round, {}),
        grandFinalReset: row.grand_final_reset === true,
        botPolicy: getTournamentBotPolicy(nk, logger, row.id, row.bot_policy),
        registeredCount: parseInt(row.registered_count) || 0,
        participantCount: parseInt(row.participant_count) || 0,
        participantStatus: row.participant_status,
        finalPlacement: row.final_placement ? parseInt(row.final_placement) : null,
        isRegistered: !!row.user_participant_id,
        waitlistPosition: row.waitlist_position === null || row.waitlist_position === undefined ? null : Number(row.waitlist_position),
      };
    });

    return JSON.stringify({
      tournaments: tournaments,
      hasMore: hasMore,
      nextOffset: hasMore ? offset + tournaments.length : null,
    });
  } catch (error) {
    logger.error('Error getting my tournaments: ' + error);
    throw error;
  }
}

export function rpcAdminCreateTournament(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  try {
    requireAdminForFeatures(ctx, nk, logger);
    requireTournamentCompetitionAdmissions(nk,logger);
    var request = JSON.parse(payload || '{}');
    nk = withAdminMutationAudit(nk, ctx.userId || '', getAdminInfoForFeatures(ctx, nk, logger).telegramId, 'create_tournament', request);

    if (!request.name || !request.bracketSize || !request.registrationStart ||
        !request.registrationEnd || !request.tournamentStart) {
      throw new Error('name, bracketSize, registrationStart, registrationEnd, and tournamentStart are required');
    }

    var validSizes = [8, 16, 32, 64, 128];
    if (validSizes.indexOf(request.bracketSize) === -1) {
      throw new Error('bracketSize must be one of: ' + validSizes.join(', '));
    }

    var mmrRange = validateTournamentMmrRange(
      request.minMmr === undefined ? 0 : request.minMmr,
      request.maxMmr === undefined ? 10000 : request.maxMmr
    );

    var seedingMode = request.seedingMode || request.seeding_mode || 'mmr';
    var validSeedingModes = ['mmr', 'random_opening_round', 'manual'];
    if (validSeedingModes.indexOf(seedingMode) === -1) {
      throw new Error('seedingMode must be one of: ' + validSeedingModes.join(', '));
    }

    if (request.timePerQuestionMs !== undefined) {
      if (typeof request.timePerQuestionMs !== 'number' || request.timePerQuestionMs < 5000 || request.timePerQuestionMs > 200000) {
        throw new Error('timePerQuestionMs must be between 5000 and 200000');
      }
    }

    var totalRounds = Math.ceil(Math.log2(request.bracketSize));
    var bestOfByRound = buildBestOfByRound(
      request.bracketSize,
      request.format || 'single_elimination',
      seedingMode,
      request.bestOfByRound
    );
    var grandFinalReset = request.grandFinalReset === true;

    var rewards = sanitizeTournamentRewards(request.rewards || {
      '1st': { competition_points: 100 },
      '2nd': { competition_points: 50 },
      '3rd': { competition_points: 25 },
      'top8': { competition_points: 10 },
      'participant': {},
    });

    var resolvedCategory: string | null = null;
    if (request.category !== undefined && request.category !== null && String(request.category).trim().length > 0) {
      var normalizedCategory = normalizeCategory(String(request.category));
      if (!normalizedCategory || !isValidCategoryFromDb(nk, logger, normalizedCategory, true)) {
        throw new Error('Invalid category');
      }
      resolvedCategory = normalizedCategory;
    }
    var questionCountCap = getQuestionCountCapForCategory(nk, logger, resolvedCategory);
    var questionCountValue = getQuestionCountDefaultForCategory(nk, logger, resolvedCategory);
    if (request.questionCount !== undefined) {
      if (typeof request.questionCount !== 'number' || request.questionCount < 1 || request.questionCount > 1000) {
        throw new Error('questionCount must be between 1 and 1000');
      }
      questionCountValue = Math.floor(request.questionCount);
      if (questionCountValue > questionCountCap) {
        throw new Error('questionCount exceeds allowed max for selected category (' + questionCountCap + ')');
      }
    } else {
      questionCountValue = Math.max(1, Math.min(questionCountValue, questionCountCap));
    }

    var questionPoolIds = parseQuestionPoolIds(request.questionPoolIds || request.question_pool_ids);
    var questionPoolLiteral = questionPoolIds ? toPgUuidArrayLiteral(questionPoolIds) : null;
    var botPolicyOverride = sanitizeTournamentBotPolicyOverride(
      request.botPolicy !== undefined ? request.botPolicy : request.bot_policy
    );

    if (request.progressionEligible !== undefined && typeof request.progressionEligible !== 'boolean') {
      throw new Error('progressionEligible must be a boolean');
    }
    if (request.progressionEligible === true && !(Date.parse(request.registrationStart) > Date.now())) {
      throw new Error('Progression eligibility must be chosen before registration opens');
    }

    var competition=validateTournamentCompetitionSettings(nk,logger,request);
    var result = nk.sqlQuery(
      `INSERT INTO tournaments (name, description, format, bracket_size, category,
                                min_mmr, max_mmr, question_count, time_per_question_ms,
                                registration_start, registration_end, tournament_start,
                                total_rounds, rewards, allow_spectators, question_pool_ids, created_by,
                                seeding_mode, best_of_by_round, grand_final_reset, bot_policy, progression_eligible,
                                rating_source,rating_topic,eligibility_mode,qualification_rules,match_rating_mode,overtime_enabled,placement_reward_policy,operations_policy,bank_policy)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16::uuid[], $17, $18, $19, $20, $21, $22,$23,$24,$25,$26::jsonb,$27,$28,'progression',$29::jsonb,$30)
       RETURNING id, name, registration_start, registration_end, tournament_start`,
      [
        request.name,
        request.description || '',
        request.format || 'single_elimination',
        request.bracketSize,
        resolvedCategory,
        mmrRange.min,
        mmrRange.max,
        questionCountValue,
        request.timePerQuestionMs || 15000,
        request.registrationStart,
        request.registrationEnd,
        request.tournamentStart,
        totalRounds,
        JSON.stringify(rewards),
        request.allowSpectators !== false,
        questionPoolLiteral,
        ctx.userId,
        seedingMode,
        JSON.stringify(bestOfByRound),
        grandFinalReset,
        JSON.stringify(botPolicyOverride),
        request.progressionEligible === true,
        competition.ratingSource,competition.ratingTopic,competition.eligibilityMode,JSON.stringify(competition.qualificationRules),competition.matchRatingMode,competition.overtimeEnabled,
        request.operationsPolicy ? JSON.stringify(request.operationsPolicy) : null, request.bankPolicy || 'private',
      ]
    );
    var rows = Array.isArray(result) ? result : [];

    if (rows.length > 0 && competition.eligibilityMode!=='selected') {
      enqueueTournamentCreatedCampaign(nk, logger, {
        id: String(rows[0].id),
        name: String(rows[0].name || request.name || 'Tournament'),
        eligibilityMode:competition.eligibilityMode,publicSlots:competition.eligibilityMode==='mixed'?request.bracketSize-competition.qualificationRules.reservedSlots:undefined,
        registrationStart: rows[0].registration_start ? String(rows[0].registration_start) : undefined,
        registrationEnd: rows[0].registration_end ? String(rows[0].registration_end) : undefined,
        tournamentStart: rows[0].tournament_start ? String(rows[0].tournament_start) : undefined,
      });
    }

    return JSON.stringify({
      success: true,
      tournamentId: rows.length > 0 ? rows[0].id : null,
    });
  } catch (error) {
    logger.error('Error creating tournament: ' + error);
    throw error;
  }
}

export function rpcAdminUpdateTournament(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  var mutationLock: RuntimeLeaseLock | null = null;
  try {
    requireAdminForFeatures(ctx, nk, logger);
    var request = JSON.parse(payload || '{}');
    nk = withAdminMutationAudit(nk, ctx.userId || '', getAdminInfoForFeatures(ctx, nk, logger).telegramId, 'update_tournament', request);

    if (!request.tournamentId) {
      throw new Error('tournamentId is required');
    }

    mutationLock = tryAcquireRuntimeLock(nk, logger, 'tournament_mutation:' + request.tournamentId, 60000);
    if (!mutationLock) throw new Error('Tournament is being updated. Please retry shortly.');

    // The event lease coordinates edits with manual and scheduled starts.
    var checkResult = nk.sqlQuery(
      `SELECT status, bracket_size, format, seeding_mode, category, progression_eligible, registration_start, min_mmr, max_mmr,
              registration_end,tournament_start,rating_source,rating_topic,eligibility_mode,qualification_rules,qualification_version,match_rating_mode,placement_reward_policy,overtime_enabled
       FROM tournaments
       WHERE id = $1`,
      [request.tournamentId]
    );
    var checkRows = Array.isArray(checkResult) ? checkResult : [];

    if (checkRows.length === 0) {
      throw new Error('Tournament not found');
    }

    if (checkRows[0].status === 'paused') {
      var safePausedFields = ['tournamentId', 'name', 'description', 'allowSpectators', 'operationId', 'reason', 'expectedRevision'];
      if (Object.keys(request).some(function(key) { return safePausedFields.indexOf(key) === -1; })) {
        throw new Error('Tournament rules are fixed after it starts');
      }
    } else if (checkRows[0].status !== 'upcoming' && checkRows[0].status !== 'registration') {
      throw new Error('Tournament rules are fixed after it starts');
    }

    if (request.status !== undefined) {
      throw new Error('Use the tournament lifecycle actions to change status');
    }

    if (request.minMmr !== undefined || request.maxMmr !== undefined) {
      var updatedMmrRange = validateTournamentMmrRange(
        request.minMmr === undefined ? Number(checkRows[0].min_mmr) : request.minMmr,
        request.maxMmr === undefined ? Number(checkRows[0].max_mmr) : request.maxMmr
      );
      if (request.minMmr !== undefined) request.minMmr = updatedMmrRange.min;
      if (request.maxMmr !== undefined) request.maxMmr = updatedMmrRange.max;
    }

    if (request.timePerQuestionMs !== undefined) {
      if (typeof request.timePerQuestionMs !== 'number' || request.timePerQuestionMs < 5000 || request.timePerQuestionMs > 200000) {
        throw new Error('timePerQuestionMs must be between 5000 and 200000');
      }
    }

    if (request.progressionEligible !== undefined) {
      if (typeof request.progressionEligible !== 'boolean') throw new Error('progressionEligible must be a boolean');
      if (request.progressionEligible !== (checkRows[0].progression_eligible === true)
        && (checkRows[0].status !== 'upcoming' || !(Date.parse(String(checkRows[0].registration_start)) > Date.now()))) {
        throw new Error('Progression eligibility is fixed before registration opens');
      }
    }

    var updates: string[] = [];
    var params: any[] = [];
    var paramIndex = 1;
    var bestOfByRound: any = undefined;
    var bestOfResyncStats = {
      scanned: 0,
      updated: 0,
      skipped: 0,
      wouldUpdate: 0,
    };

    var competitionKeys=['ratingSource','ratingTopic','eligibilityMode','qualificationRules','matchRatingMode','overtimeEnabled'];
    if(competitionKeys.some(function(key){return request[key]!==undefined;})) {
      var competition=validateTournamentCompetitionSettings(nk,logger,request,checkRows[0]);
      var competitionColumns=['rating_source','rating_topic','eligibility_mode','qualification_rules','match_rating_mode','overtime_enabled'];
      for(var cp=0;cp<competitionKeys.length;cp++) {
        updates.push(competitionColumns[cp]+' = $'+paramIndex++);
        var competitionValue=competition[competitionKeys[cp]];
        params.push(competitionKeys[cp]==='qualificationRules'?JSON.stringify(competitionValue):competitionValue);
      }
    }
    var fieldMap: {[key: string]: string} = {
      bankPolicy: 'bank_policy',
      name: 'name',
      description: 'description',
      format: 'format',
      minMmr: 'min_mmr',
      maxMmr: 'max_mmr',
      questionCount: 'question_count',
      timePerQuestionMs: 'time_per_question_ms',
      registrationStart: 'registration_start',
      registrationEnd: 'registration_end',
      tournamentStart: 'tournament_start',
      allowSpectators: 'allow_spectators',
      progressionEligible: 'progression_eligible',
      status: 'status',
    };

    // Category update (validate + allow NULL for mixed)
    var existingCategoryValue = checkRows[0].category ? normalizeCategory(String(checkRows[0].category)) : null;
    var newCategoryValue: string | null = existingCategoryValue;
    if (request.category !== undefined) {
      newCategoryValue = null;
      if (request.category !== null && String(request.category).trim().length > 0) {
        var normalizedCategory = normalizeCategory(String(request.category));
        if (!normalizedCategory || !isValidCategoryFromDb(nk, logger, normalizedCategory, true)) {
          throw new Error('Invalid category');
        }
        newCategoryValue = normalizedCategory;
      }
      updates.push('category = $' + paramIndex);
      params.push(newCategoryValue);
      paramIndex++;
    }

    if (request.questionCount !== undefined) {
      if (typeof request.questionCount !== 'number' || request.questionCount < 1 || request.questionCount > 1000) {
        throw new Error('questionCount must be between 1 and 1000');
      }
      var questionCountCap = getQuestionCountCapForCategory(nk, logger, newCategoryValue);
      var requestedQuestionCount = Math.floor(request.questionCount);
      if (requestedQuestionCount > questionCountCap) {
        throw new Error('questionCount exceeds allowed max for selected category (' + questionCountCap + ')');
      }
      request.questionCount = requestedQuestionCount;
    }

    // Question pool update (optional UUID[])
    if (request.questionPoolIds !== undefined || request.question_pool_ids !== undefined) {
      var poolIds = parseQuestionPoolIds(request.questionPoolIds || request.question_pool_ids);
      var poolLiteral = poolIds ? toPgUuidArrayLiteral(poolIds) : null;
      updates.push('question_pool_ids = $' + paramIndex + '::uuid[]');
      params.push(poolLiteral);
      paramIndex++;
    }

    if (request.botPolicy !== undefined || request.bot_policy !== undefined) {
      var botPolicyRaw = request.botPolicy !== undefined ? request.botPolicy : request.bot_policy;
      var botPolicyOverride = sanitizeTournamentBotPolicyOverride(botPolicyRaw);
      updates.push('bot_policy = $' + paramIndex);
      params.push(JSON.stringify(botPolicyOverride));
      paramIndex++;
    }

    // Seeding mode update (pre-start only)
    if (request.seedingMode || request.seeding_mode) {
      var newSeedingMode = request.seedingMode || request.seeding_mode;
      var validSeedingModes = ['mmr', 'random_opening_round', 'manual'];
      if (validSeedingModes.indexOf(newSeedingMode) === -1) {
        throw new Error('seedingMode must be one of: ' + validSeedingModes.join(', '));
      }
      updates.push('seeding_mode = $' + paramIndex);
      params.push(newSeedingMode);
      paramIndex++;
    }

    // Grand final reset toggle
    if (typeof request.grandFinalReset === 'boolean') {
      updates.push('grand_final_reset = $' + paramIndex);
      params.push(request.grandFinalReset);
      paramIndex++;
    }

    // Best-of by round config (per-round)
    if (request.bestOfByRound !== undefined) {
      var currentFormat = request.format || checkRows[0].format || 'single_elimination';
      var currentSeeding = request.seedingMode || request.seeding_mode || checkRows[0].seeding_mode || 'mmr';
      var bracketSize = parseInt(checkRows[0].bracket_size) || 8;
      bestOfByRound = buildBestOfByRound(bracketSize, currentFormat, currentSeeding, request.bestOfByRound);
      updates.push('best_of_by_round = $' + paramIndex);
      params.push(JSON.stringify(bestOfByRound));
      paramIndex++;
    }

    for (var key in fieldMap) {
      if (request[key] !== undefined) {
        updates.push(fieldMap[key] + ' = $' + paramIndex);
        params.push(request[key]);
        paramIndex++;
      }
    }

    if (request.rewards) {
      updates.push('rewards = $' + paramIndex);
      params.push(JSON.stringify(sanitizeTournamentRewards(request.rewards)));
      paramIndex++;
    }

    if (request.operationsPolicy !== undefined) {
      updates.push('operations_policy = $' + paramIndex++ + '::jsonb');
      params.push(JSON.stringify(request.operationsPolicy));
    }
    if (updates.length === 0) {
      throw new Error('No fields to update');
    }

    updates.push('updated_at = NOW()');
    params.push(request.tournamentId);
    params.push(expectedContentRevision(request.expectedRevision));

    var updateResult = nk.sqlQuery(
      `UPDATE tournaments
       SET ` + updates.join(', ') + `
       WHERE id = $` + paramIndex + ` AND revision = $` + (paramIndex + 1) + `
         AND status IN ('upcoming', 'registration', 'paused')
         AND (status = 'paused' OR NOT EXISTS (SELECT 1 FROM tournament_matches tm WHERE tm.tournament_id = tournaments.id))
       RETURNING id`,
      params
    );
    var updatedRows = Array.isArray(updateResult) ? updateResult : [];
    if (updatedRows.length === 0) {
      throw new Error('EDIT_CONFLICT: Tournament settings or status changed. Reload the latest event; your draft is retained.');
    }

    if (bestOfByRound !== undefined) {
      var updatedSeedingMode = request.seedingMode || request.seeding_mode || checkRows[0].seeding_mode || 'mmr';
      bestOfResyncStats = resyncTournamentMatchBestOf(
        nk,
        request.tournamentId,
        updatedSeedingMode,
        bestOfByRound,
        false
      );
    }

    return JSON.stringify({
      success: true,
      tournamentId: request.tournamentId,
      bestOfResync: bestOfResyncStats,
    });
  } catch (error) {
    logger.error('Error updating tournament: ' + error);
    throw error;
  } finally {
    releaseRuntimeLock(nk, logger, mutationLock);
  }
}

export function generateTournamentBracket(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger,
  tournamentId: string,
  bracketSize: number,
  format: string,
  seedingMode?: string,
  bestOfByRound?: any
): void {
  var resolvedSeedingMode = seedingMode || 'mmr';
  var resolvedBestOfByRound = bestOfByRound;

  if (!resolvedSeedingMode || !resolvedBestOfByRound) {
    var configResult = nk.sqlQuery(
      `SELECT seeding_mode, best_of_by_round
       FROM tournaments
       WHERE id = $1`,
      [tournamentId]
    );
    var configRows = Array.isArray(configResult) ? configResult : [];
    if (configRows.length > 0) {
      resolvedSeedingMode = resolvedSeedingMode || configRows[0].seeding_mode || 'mmr';
      resolvedBestOfByRound = resolvedBestOfByRound || parseJsonb(configRows[0].best_of_by_round, null);
    }
  }

  if (resolvedSeedingMode !== 'mmr' && resolvedSeedingMode !== 'random_opening_round' && resolvedSeedingMode !== 'manual') {
    resolvedSeedingMode = 'mmr';
  }

  var bestOfConfig = buildBestOfByRound(bracketSize, format, resolvedSeedingMode, resolvedBestOfByRound);

  // Get participants
  var partResult = nk.sqlQuery(
    `SELECT id, user_id, mmr_at_registration, seed_number
     FROM tournament_participants
     WHERE tournament_id = $1 AND status IN ('registered', 'checked_in')`,
    [tournamentId]
  );
  var participants = Array.isArray(partResult) ? partResult : [];

  if (participants.length < 2) {
    throw new Error('Need at least 2 participants to start tournament');
  }

  // Assign seeds based on seeding mode (MMR, random opening, or manual override)
  var seededParticipants: any[] = [];
  var unseededParticipants: any[] = [];
  var usedSeeds: {[key: number]: boolean} = {};

  for (var i = 0; i < participants.length; i++) {
    var seedNum = participants[i].seed_number === null || participants[i].seed_number === undefined
      ? 0 : Number(participants[i].seed_number);
    if (seedNum !== 0) {
      if (!Number.isInteger(seedNum) || seedNum < 1 || seedNum > bracketSize || usedSeeds[seedNum]) {
        throw new Error('Invalid or duplicate tournament seed ' + seedNum);
      }
      usedSeeds[seedNum] = true;
      seededParticipants.push({ ...participants[i], seed_number: seedNum, expected_seed_number: seedNum });
    } else {
      unseededParticipants.push({ ...participants[i], expected_seed_number: null });
    }
  }

  // Helper to shuffle array
  function shuffle(arr: any[]): any[] {
    var copy = arr.slice();
    for (var s = copy.length - 1; s > 0; s--) {
      var j = Math.floor(Math.random() * (s + 1));
      var tmp = copy[s];
      copy[s] = copy[j];
      copy[j] = tmp;
    }
    return copy;
  }

  // Determine ordering for unseeded participants
  var orderedUnseeded = unseededParticipants;
  if (resolvedSeedingMode === 'random_opening_round') {
    orderedUnseeded = shuffle(unseededParticipants);
  } else if (resolvedSeedingMode === 'mmr') {
    orderedUnseeded = unseededParticipants.sort(function(a: any, b: any) {
      return (parseInt(b.mmr_at_registration) || 0) - (parseInt(a.mmr_at_registration) || 0);
    });
  } else {
    // manual mode: keep MMR order for any missing seeds to stay deterministic
    orderedUnseeded = unseededParticipants.sort(function(a: any, b: any) {
      return (parseInt(b.mmr_at_registration) || 0) - (parseInt(a.mmr_at_registration) || 0);
    });
  }

  // Assign remaining seeds in order
  var nextSeed = 1;
  for (var u = 0; u < orderedUnseeded.length; u++) {
    while (usedSeeds[nextSeed]) {
      nextSeed++;
    }
    orderedUnseeded[u].seed_number = nextSeed;
    usedSeeds[nextSeed] = true;
  }

  // Keep seed identity separate from array position. Sparse manual seeds must
  // leave their corresponding bracket slots empty.
  var allSeeded = seededParticipants.concat(orderedUnseeded);
  var participantBySeed: {[key: number]: any} = {};
  for (var placed = 0; placed < allSeeded.length; placed++) {
    participantBySeed[allSeeded[placed].seed_number] = allSeeded[placed];
  }
  allSeeded.sort(function(a: any, b: any) {
    return (parseInt(a.seed_number) || 0) - (parseInt(b.seed_number) || 0);
  });

  var matchPlan: any[] = [];

  // Create first round matches with proper tournament seeding
  // Standard bracket seeding: (1 vs bracketSize), (bracketSize/2+1 vs bracketSize/2), etc.
  // This ensures top seeds meet later in tournament
  var totalRounds = Math.ceil(Math.log2(bracketSize));
  var round1Matches = bracketSize / 2;

  // Generate seeding order for proper bracket placement.
  // Uses the recursive "perfect bracket" algorithm so that seed 1
  // and seed 2 always land in opposite halves and can only meet in
  // the final.  Examples:
  //   size  4  → [1,4, 2,3]
  //   size  8  → [1,8, 4,5, 2,7, 3,6]
  //   size 16  → [1,16, 8,9, 4,13, 5,12, 2,15, 7,10, 3,14, 6,11]
  function getSeededPairings(size: number): number[][] {
    // Recursively build the seed placement order
    function seedOrder(n: number): number[] {
      if (n <= 2) return [1, 2];
      var prev = seedOrder(n / 2);
      var result: number[] = [];
      for (var i = 0; i < prev.length; i++) {
        result.push(prev[i]);
        result.push(n + 1 - prev[i]);
      }
      return result;
    }

    var order = seedOrder(size);
    var pairs: number[][] = [];
    for (var i = 0; i < order.length; i += 2) {
      pairs.push([order[i], order[i + 1]]);
    }
    return pairs;
  }

  var seededPairs = getSeededPairings(bracketSize);

  for (var matchNum = 1; matchNum <= round1Matches; matchNum++) {
    var pair = seededPairs[matchNum - 1] || [matchNum * 2 - 1, matchNum * 2];
    var player1 = participantBySeed[pair[0]] || null;
    var player2 = participantBySeed[pair[1]] || null;

    var status = 'pending';
    var winnerParticipantId = null;
    if (!player1 && !player2) {
      status = 'bye';
    } else if (!player1 || !player2) {
      status = 'bye';
      // Auto-advance the player who has a bye
      var advancingPlayer = player1 || player2;
      winnerParticipantId = advancingPlayer ? advancingPlayer.id : null;
      if (advancingPlayer) {
        logger.info('Player ' + advancingPlayer.id + ' gets a bye in round 1 match ' + matchNum);
      }
    } else {
      status = 'ready';
    }

    // Calculate completed_at in JS to avoid PostgreSQL parameter type inference issues
    var completedAt = status === 'bye' ? new Date().toISOString() : null;
    var isOpeningRound = resolvedSeedingMode === 'random_opening_round';
    var bestOf = getBestOfForMatch(bestOfConfig, 'winners', 1, isOpeningRound);
    matchPlan.push({
      round_number: 1, match_number: matchNum, bracket_type: 'winners',
      player1_participant_id: player1?.id || null, player2_participant_id: player2?.id || null,
      status: status, winner_participant_id: winnerParticipantId, completed_at: completedAt, best_of: bestOf,
    });
  }

  // Create placeholder matches for subsequent rounds (winners bracket)
  var matchesInPreviousRound = round1Matches;
  for (var round = 2; round <= totalRounds; round++) {
    // Derive each round from the previous round's actual match count so
    // non-power-of-two brackets do not create unreachable placeholder matches.
    var matchesInRound = Math.max(1, Math.ceil(matchesInPreviousRound / 2));
    for (var m = 1; m <= matchesInRound; m++) {
      var roundBestOf = getBestOfForMatch(bestOfConfig, 'winners', round, false);
      matchPlan.push({ round_number: round, match_number: m, bracket_type: 'winners', status: 'pending', best_of: roundBestOf });
    }
    matchesInPreviousRound = matchesInRound;
  }

  if (format === 'double_elimination') {
    var totalLosersRounds = Math.max(0, (totalRounds - 1) * 2);
    var getLosersRoundMatchCount = function(size: number, roundNumber: number): number {
      if (roundNumber <= 0) return 0;
      if (roundNumber % 2 === 1) {
        return Math.floor(size / Math.pow(2, (roundNumber + 3) / 2));
      }
      return Math.floor(size / Math.pow(2, (roundNumber / 2) + 1));
    };

    for (var lRound = 1; lRound <= totalLosersRounds; lRound++) {
      var losersMatches = getLosersRoundMatchCount(bracketSize, lRound);
      for (var lm = 1; lm <= losersMatches; lm++) {
        var losersBestOf = getBestOfForMatch(bestOfConfig, 'losers', lRound, false);
        matchPlan.push({ round_number: lRound, match_number: lm, bracket_type: 'losers', status: 'pending', best_of: losersBestOf });
      }
    }

    // Grand final placeholder
    var grandFinalBestOf = getBestOfForMatch(bestOfConfig, 'grand_final', 1, false);
    matchPlan.push({ round_number: totalRounds + totalLosersRounds + 1, match_number: 1, bracket_type: 'grand_final', status: 'pending', best_of: grandFinalBestOf });
  }

  // One PostgreSQL statement owns the transaction and its rollback. Nakama
  // must never issue BEGIN/COMMIT as separate calls on its shared SQL pool.
  nk.sqlQuery(
    'SELECT initialize_tournament_bracket($1::uuid, $2::jsonb, $3::jsonb, $4::jsonb) AS initialized',
    [tournamentId, JSON.stringify(allSeeded.map(function(p: any) {
      return { id: p.id, seed_number: p.seed_number, expected_seed_number: p.expected_seed_number };
    })), JSON.stringify(matchPlan), JSON.stringify(getTournamentBotPolicy(nk, logger, tournamentId))]
  );

  logger.info('Generated bracket for tournament ' + tournamentId + ' with ' + participants.length + ' participants');
}

export function rpcAdminStartTournament(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  var mutationLock: RuntimeLeaseLock | null = null;
  try {
    requireSuperAdminForFeatures(ctx, nk, logger);
    var request = JSON.parse(payload || '{}');
    nk = withAdminMutationAudit(nk, ctx.userId || '', getAdminInfoForFeatures(ctx, nk, logger).telegramId, 'start_tournament', request);

    if (!request.tournamentId) {
      throw new Error('tournamentId is required');
    }

    // Prevent stale status from blocking this start without running every event.
    syncTournamentStatuses(nk, logger, request.tournamentId);

    mutationLock = tryAcquireRuntimeLock(nk, logger, 'tournament_mutation:' + request.tournamentId, 60000);
    if (!mutationLock) throw new Error('Tournament is being updated. Please retry shortly.');

    var tourResult = nk.sqlQuery(
      `SELECT status, bracket_size, format, seeding_mode, best_of_by_round, bot_policy
       FROM tournaments
       WHERE id = $1`,
      [request.tournamentId]
    );
    var tourRows = Array.isArray(tourResult) ? tourResult : [];

    if (tourRows.length === 0) {
      throw new Error('Tournament not found');
    }

    // After syncTournamentStatuses, the tournament may have been auto-started
    // (tournament_start <= NOW()).  Treat this as success — the tournament is
    // already in_progress with a bracket generated.  Avoid rejecting the admin
    // action when the outcome they wanted has already been achieved.
    if (tourRows[0].status === 'in_progress') {
      return JSON.stringify({
        success: true,
        alreadyStarted: true,
        tournamentId: request.tournamentId,
      });
    }

    // Registration can close before the scheduled start, returning the event to
    // upcoming. A super admin may explicitly start either pre-start status.
    if (tourRows[0].status !== 'registration' && tourRows[0].status !== 'upcoming') {
      throw new Error('Tournament must be in registration or upcoming status to start (current status: ' + tourRows[0].status + ')');
    }

    var bracketSize = parseInt(tourRows[0].bracket_size) || 0;
    var tournamentBotPolicy = getTournamentBotPolicy(nk, logger, request.tournamentId, tourRows[0].bot_policy);
    fillTournamentWithBots(
      nk,
      logger,
      request.tournamentId,
      bracketSize,
      tournamentBotPolicy
    );

    // Pre-check participant count with detailed breakdown.
    // Bracket generation consumes both admitted pre-start states.
    var participantCountResult = nk.sqlQuery(
      `SELECT
         COUNT(*) FILTER (WHERE status IN ('registered', 'checked_in')) as registered_count,
         COUNT(*) as total_count
       FROM tournament_participants
       WHERE tournament_id = $1`,
      [request.tournamentId]
    );
    var countRows = Array.isArray(participantCountResult) ? participantCountResult : [];
    var registeredCount = countRows.length > 0 ? parseInt(countRows[0].registered_count) || 0 : 0;
    var totalCount = countRows.length > 0 ? parseInt(countRows[0].total_count) || 0 : 0;

    if (tournamentBotPolicy.enabled && tournamentBotPolicy.fillOnStart && registeredCount < bracketSize) {
      throw new Error(
        'Tournament bot fill is enabled but bracket is underfilled. ' +
        'Expected ' + bracketSize + ' registered participants, found ' + registeredCount + '.'
      );
    }

    if (registeredCount < 2) {
      var errorMsg = 'Need at least 2 admitted participants to start tournament. ';
      errorMsg += 'Found: ' + registeredCount + ' registered';
      if (totalCount !== registeredCount) {
        errorMsg += ' (' + totalCount + ' total participants with various statuses)';
      }
      throw new Error(errorMsg);
    }

    var matchesResult = nk.sqlQuery(
      `SELECT 1 FROM tournament_matches WHERE tournament_id = $1 LIMIT 1`,
      [request.tournamentId]
    );
    var matchesRows = Array.isArray(matchesResult) ? matchesResult : [];

    if (matchesRows.length > 0) {
      throw new Error('This pre-start tournament already has bracket rows. Inspect and recover its incomplete start before retrying.');
    }

    // Commit the complete bracket and start status in one database operation.
    if (matchesRows.length === 0) {
      try {
        generateTournamentBracket(
          nk, logger,
          request.tournamentId,
          bracketSize,
          tourRows[0].format,
          tourRows[0].seeding_mode || 'mmr',
          parseJsonb(tourRows[0].best_of_by_round, null)
        );
      } catch (bracketError) {
        logger.error('Failed to generate bracket: ' + bracketError);
        throw new Error('Failed to generate tournament bracket: ' + (bracketError instanceof Error ? bracketError.message : String(bracketError)));
      }

      // Verify bracket was actually created
      var verifyBracket = nk.sqlQuery(
        `SELECT COUNT(*) as match_count FROM tournament_matches WHERE tournament_id = $1`,
        [request.tournamentId]
      );
      var verifyRows = Array.isArray(verifyBracket) ? verifyBracket : [];
      var matchCount = verifyRows.length > 0 ? parseInt(verifyRows[0].match_count) : 0;
      if (matchCount === 0) {
        throw new Error('Bracket generation produced no matches - tournament cannot start');
      }
    }

    runTournamentMaintenanceCycle(nk, logger, request.tournamentId);
    nk.sqlExec(
      `UPDATE tournaments SET last_progression_at = NOW() WHERE id = $1`,
      [request.tournamentId]
    );

    return JSON.stringify({
      success: true,
      tournamentId: request.tournamentId,
      participantCount: registeredCount,
    });
  } catch (error) {
    logger.error('Error starting tournament: ' + error);
    throw error;
  } finally {
    releaseRuntimeLock(nk, logger, mutationLock);
  }
}

export function rpcAdminCancelTournament(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  try {
    requireSuperAdminForFeatures(ctx, nk, logger);
    var request = JSON.parse(payload || '{}');
    nk = withAdminMutationAudit(nk, ctx.userId || '', getAdminInfoForFeatures(ctx, nk, logger).telegramId, 'cancel_tournament', request);

    if (!request.tournamentId) {
      throw new Error('tournamentId is required');
    }
    requireLegacyTournamentOperations(nk,request.tournamentId);

    var cancelled = nk.sqlQuery(`SELECT * FROM cancel_tournament($1::uuid)`, [request.tournamentId]);
    var cancelledRows = Array.isArray(cancelled) ? cancelled : [];
    if (!cancelledRows.length) throw new Error('Tournament not found or already completed');
    // The database transition fences results and starts first. Runtime shutdown
    // is best effort; heartbeat ownership checks also stop unreachable runtimes.
    for (var ci = 0; ci < cancelledRows.length; ci++) {
      var runtimeId = cancelledRows[ci].runtime_id;
      if (runtimeId && String(runtimeId).indexOf('__starting__:') !== 0) {
        try { nk.matchSignal(String(runtimeId), 'cancel_tournament'); }
        catch (signalError) { logger.warn('Tournament cancellation signal will be recovered by runtime ownership checks: ' + signalError); }
      }
    }

    return JSON.stringify({
      success: true,
      tournamentId: request.tournamentId,
    });
  } catch (error) {
    logger.error('Error cancelling tournament: ' + error);
    throw error;
  }
}

export function rpcAdminDeleteTournament(
  ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string
): string {
  // Old consoles cannot bypass the reviewed deletion contract.
  requireSuperAdminForFeatures(ctx, nk, logger);
  throw new Error('Review the current removal impact from the tournament management actions before deleting.');
}

export function rpcAdminPauseTournament(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  try {
    requireSuperAdminForFeatures(ctx, nk, logger);
    var request = JSON.parse(payload || '{}');
    nk = withAdminMutationAudit(nk, ctx.userId || '', getAdminInfoForFeatures(ctx, nk, logger).telegramId, 'pause_tournament', request);

    if (!request.tournamentId) {
      throw new Error('tournamentId is required');
    }
    requireLegacyTournamentOperations(nk,request.tournamentId);

    // Check current status
    var tourResult = nk.sqlQuery(
      `SELECT status FROM tournaments WHERE id = $1`,
      [request.tournamentId]
    );
    var tourRows = Array.isArray(tourResult) ? tourResult : [];

    if (tourRows.length === 0) {
      throw new Error('Tournament not found');
    }

    if (tourRows[0].status !== 'in_progress') {
      throw new Error('Only tournaments that are in progress can be paused');
    }

    // Existing runtimes may finish during a pause; readiness and match-start
    // guards stop new games until resume. Preserve the conditional transition.
    var pauseResult = nk.sqlQuery(
      `UPDATE tournaments
       SET status = 'paused', paused_at = NOW(), updated_at = NOW()
       WHERE id = $1
         AND status = 'in_progress'
       RETURNING id`,
      [request.tournamentId]
    );
    var pauseRows = Array.isArray(pauseResult) ? pauseResult : [];
    if (pauseRows.length === 0) {
      throw new Error('Only tournaments that are in progress can be paused');
    }

    var adminInfo = getAdminInfoForFeatures(ctx, nk, logger);
    logAdminActionFeatures(
      nk, logger, adminInfo.adminId, adminInfo.telegramId,
      'pause_tournament', 'tournament', request.tournamentId,
      { status: 'in_progress' }, { status: 'paused' }, null
    );

    logger.info('Tournament paused: ' + request.tournamentId);

    return JSON.stringify({
      success: true,
      tournamentId: request.tournamentId,
    });
  } catch (error) {
    logger.error('Error pausing tournament: ' + error);
    throw error;
  }
}

export function rpcAdminResumeTournament(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  try {
    requireSuperAdminForFeatures(ctx, nk, logger);
    var request = JSON.parse(payload || '{}');
    nk = withAdminMutationAudit(nk, ctx.userId || '', getAdminInfoForFeatures(ctx, nk, logger).telegramId, 'resume_tournament', request);

    if (!request.tournamentId) {
      throw new Error('tournamentId is required');
    }
    requireLegacyTournamentOperations(nk,request.tournamentId);

    // Check current status
    var tourResult = nk.sqlQuery(
      `SELECT status FROM tournaments WHERE id = $1`,
      [request.tournamentId]
    );
    var tourRows = Array.isArray(tourResult) ? tourResult : [];

    if (tourRows.length === 0) {
      throw new Error('Tournament not found');
    }

    if (tourRows[0].status !== 'paused') {
      throw new Error('Only paused tournaments can be resumed');
    }

    var resumeResult = nk.sqlQuery(
      `SELECT id FROM resume_tournament($1::uuid)`,
      [request.tournamentId]
    );
    var resumeRows = Array.isArray(resumeResult) ? resumeResult : [];
    if (resumeRows.length === 0) {
      throw new Error('Only paused tournaments can be resumed');
    }

    var adminInfo = getAdminInfoForFeatures(ctx, nk, logger);
    logAdminActionFeatures(
      nk, logger, adminInfo.adminId, adminInfo.telegramId,
      'resume_tournament', 'tournament', request.tournamentId,
      { status: 'paused' }, { status: 'in_progress' }, null
    );

    logger.info('Tournament resumed: ' + request.tournamentId);

    // Persisted results from existing games can have completed a round or final
    // during pause. Reconcile now instead of waiting for the scheduled sweep.
    runTournamentMaintenanceCycle(nk, logger, request.tournamentId);

    return JSON.stringify({
      success: true,
      tournamentId: request.tournamentId,
    });
  } catch (error) {
    logger.error('Error resuming tournament: ' + error);
    throw error;
  }
}

export function rpcAdminDisqualifyParticipant(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  try {
    requireSuperAdminForFeatures(ctx, nk, logger);
    var request = JSON.parse(payload || '{}');
    nk = withAdminMutationAudit(nk, ctx.userId || '', getAdminInfoForFeatures(ctx, nk, logger).telegramId, 'disqualify_participant', request);

    if (!request.tournamentId) {
      throw new Error('tournamentId is required');
    }
    requireLegacyTournamentOperations(nk,request.tournamentId);
    if (!request.participantId) {
      throw new Error('participantId is required');
    }

    var reason = request.reason || 'Disqualified by admin';

    // Get participant and tournament info
    var participantResult = nk.sqlQuery(
      `SELECT tp.id, tp.user_id, tp.status, tp.is_bot, bp.bot_key,
              COALESCE(
                bp.display_name,
                NULLIF(TRIM(CONCAT(s.value->>'firstName', ' ', s.value->>'lastName')), ''),
                s.value->>'username',
                u.display_name,
                u.username,
                'Player'
              ) as display_name,
              t.status as tournament_status, t.format, t.qualification_rules
       FROM tournament_participants tp
       JOIN tournaments t ON t.id = tp.tournament_id
       LEFT JOIN tournament_bot_profiles bp ON bp.id = tp.bot_profile_id
       LEFT JOIN users u ON u.id = tp.user_id
       LEFT JOIN storage s ON s.user_id = tp.user_id AND s.collection = 'player_data' AND s.key = 'telegram'
       WHERE tp.id = $1 AND tp.tournament_id = $2`,
      [request.participantId, request.tournamentId]
    );
    var participantRows = Array.isArray(participantResult) ? participantResult : [];

    if (participantRows.length === 0) {
      throw new Error('Participant not found in this tournament');
    }

    var participant = participantRows[0];
    var participantDisplayName = parsePgBoolean(participant.is_bot)
      ? getTournamentBotDisplayName(participant.bot_key, participant.id, participant.display_name)
      : (participant.display_name || 'Player');

    var beforeStart = (participant.tournament_status === 'upcoming' || participant.tournament_status === 'registration')
      && parseJsonb(participant.qualification_rules, { source: '' }).source === 'season_final';
    if ((!beforeStart && participant.status === 'disqualified') || participant.status === 'eliminated') {
      throw new Error('Participant is already ' + participant.status);
    }

    if (!beforeStart && participant.tournament_status !== 'in_progress' && participant.tournament_status !== 'paused') {
      throw new Error('Tournament must be in progress or paused to disqualify participants');
    }

    if (beforeStart) {
      var excluded = nk.sqlQuery('SELECT season_online_disqualify_before_start($1,$2,$3) AS excluded', [request.tournamentId, request.participantId, reason]);
      if (!Array.isArray(excluded) || !excluded.length || !parsePgBoolean(excluded[0].excluded)) throw new Error('Tournament changed; refresh before disqualifying this entrant');
    } else nk.sqlExec(
      `UPDATE tournament_participants SET
       status = 'disqualified',
       eliminated_at = NOW()
       WHERE id = $1`,
      [request.participantId]
    );

    var replacementResult = beforeStart ? { wasInProgress: false, matchId: null, replaced: false } : replaceParticipantInPendingOrReadyMatchWithBot(
      nk,
      logger,
      request.tournamentId,
      request.participantId
    );

    if (replacementResult.wasInProgress && replacementResult.matchId) {
      var inProgressMatchResult = nk.sqlQuery(
        `SELECT player1_participant_id, player2_participant_id
         FROM tournament_matches
         WHERE id = $1`,
        [replacementResult.matchId]
      );
      var inProgressRows = Array.isArray(inProgressMatchResult) ? inProgressMatchResult : [];
      if (inProgressRows.length > 0) {
        var inProgressMatch = inProgressRows[0];
        var opponentParticipantId = inProgressMatch.player1_participant_id === request.participantId
          ? inProgressMatch.player2_participant_id
          : inProgressMatch.player1_participant_id;
        if (opponentParticipantId) {
          var opponentResult = nk.sqlQuery(
            `SELECT user_id FROM tournament_participants WHERE id = $1`,
            [opponentParticipantId]
          );
          var opponentRows = Array.isArray(opponentResult) ? opponentResult : [];
          var opponentUserId = opponentRows.length > 0 ? opponentRows[0].user_id : null;
          var opponentSlot: 1 | 2 = opponentParticipantId === inProgressMatch.player1_participant_id ? 1 : 2;
          autoReportTournamentResult(nk, logger, replacementResult.matchId, opponentUserId, 0, 0, false, true, false, undefined, opponentSlot);
        }
      }
    } else if (replacementResult.replaced) {
      runTournamentMaintenanceCycle(nk, logger, request.tournamentId);
    }

    var adminInfo = getAdminInfoForFeatures(ctx, nk, logger);
    logAdminActionFeatures(
      nk, logger, adminInfo.adminId, adminInfo.telegramId,
      'disqualify_participant', 'tournament_participant', request.participantId,
      { status: participant.status, displayName: participantDisplayName },
      { status: 'disqualified', reason: reason },
      { tournamentId: request.tournamentId }
    );

    logger.info('Participant disqualified: ' + request.participantId + ' from tournament ' + request.tournamentId);

    return JSON.stringify({
      success: true,
      participantId: request.participantId,
      tournamentId: request.tournamentId,
    });
  } catch (error) {
    logger.error('Error disqualifying participant: ' + error);
    throw error;
  }
}

export function rpcAdminForfeitParticipant(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  try {
    requireSuperAdminForFeatures(ctx, nk, logger);
    var request = JSON.parse(payload || '{}');
    nk = withAdminMutationAudit(nk, ctx.userId || '', getAdminInfoForFeatures(ctx, nk, logger).telegramId, 'forfeit_participant', request);

    if (!request.tournamentId) {
      throw new Error('tournamentId is required');
    }
    requireLegacyTournamentOperations(nk,request.tournamentId);
    if (!request.participantId) {
      throw new Error('participantId is required');
    }

    var reason = request.reason || 'Forfeited by admin';

    // Get participant and tournament info
    var participantResult = nk.sqlQuery(
      `SELECT tp.id, tp.user_id, tp.status, tp.is_bot, bp.bot_key,
              COALESCE(
                bp.display_name,
                NULLIF(TRIM(CONCAT(s.value->>'firstName', ' ', s.value->>'lastName')), ''),
                s.value->>'username',
                u.display_name,
                u.username,
                'Player'
              ) as display_name,
              t.status as tournament_status, t.format
       FROM tournament_participants tp
       JOIN tournaments t ON t.id = tp.tournament_id
       LEFT JOIN tournament_bot_profiles bp ON bp.id = tp.bot_profile_id
       LEFT JOIN users u ON u.id = tp.user_id
       LEFT JOIN storage s ON s.user_id = tp.user_id AND s.collection = 'player_data' AND s.key = 'telegram'
       WHERE tp.id = $1 AND tp.tournament_id = $2`,
      [request.participantId, request.tournamentId]
    );
    var participantRows = Array.isArray(participantResult) ? participantResult : [];

    if (participantRows.length === 0) {
      throw new Error('Participant not found in this tournament');
    }

    var participant = participantRows[0];
    var participantDisplayName = parsePgBoolean(participant.is_bot)
      ? getTournamentBotDisplayName(participant.bot_key, participant.id, participant.display_name)
      : (participant.display_name || 'Player');

    if (participant.status === 'forfeited' || participant.status === 'eliminated' || participant.status === 'disqualified') {
      throw new Error('Participant is already ' + participant.status);
    }

    if (participant.tournament_status !== 'in_progress' && participant.tournament_status !== 'paused') {
      throw new Error('Tournament must be in progress or paused to forfeit participants');
    }

    // Update participant status
    nk.sqlExec(
      `UPDATE tournament_participants SET
       status = 'forfeited',
       eliminated_at = NOW()
       WHERE id = $1`,
      [request.participantId]
    );

    var replacementResult = replaceParticipantInPendingOrReadyMatchWithBot(
      nk,
      logger,
      request.tournamentId,
      request.participantId
    );

    if (replacementResult.wasInProgress && replacementResult.matchId) {
      var inProgressMatchResult = nk.sqlQuery(
        `SELECT player1_participant_id, player2_participant_id
         FROM tournament_matches
         WHERE id = $1`,
        [replacementResult.matchId]
      );
      var inProgressRows = Array.isArray(inProgressMatchResult) ? inProgressMatchResult : [];
      if (inProgressRows.length > 0) {
        var inProgressMatch = inProgressRows[0];
        var opponentParticipantId = inProgressMatch.player1_participant_id === request.participantId
          ? inProgressMatch.player2_participant_id
          : inProgressMatch.player1_participant_id;
        if (opponentParticipantId) {
          var opponentResult = nk.sqlQuery(
            `SELECT user_id FROM tournament_participants WHERE id = $1`,
            [opponentParticipantId]
          );
          var opponentRows = Array.isArray(opponentResult) ? opponentResult : [];
          var opponentUserId = opponentRows.length > 0 ? opponentRows[0].user_id : null;
          var opponentSlot: 1 | 2 = opponentParticipantId === inProgressMatch.player1_participant_id ? 1 : 2;
          autoReportTournamentResult(nk, logger, replacementResult.matchId, opponentUserId, 0, 0, false, true, false, undefined, opponentSlot);
        }
      }
    } else if (replacementResult.replaced) {
      runTournamentMaintenanceCycle(nk, logger, request.tournamentId);
    }

    var adminInfo = getAdminInfoForFeatures(ctx, nk, logger);
    logAdminActionFeatures(
      nk, logger, adminInfo.adminId, adminInfo.telegramId,
      'forfeit_participant', 'tournament_participant', request.participantId,
      { status: participant.status, displayName: participantDisplayName },
      { status: 'forfeited', reason: reason },
      { tournamentId: request.tournamentId }
    );

    logger.info('Participant forfeited: ' + request.participantId + ' from tournament ' + request.tournamentId);

    return JSON.stringify({
      success: true,
      participantId: request.participantId,
      tournamentId: request.tournamentId,
    });
  } catch (error) {
    logger.error('Error forfeiting participant: ' + error);
    throw error;
  }
}

export function rpcAdminUpdateParticipantSeed(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  try {
    requireSuperAdminForFeatures(ctx, nk, logger);
    var request = JSON.parse(payload || '{}');
    nk = withAdminMutationAudit(nk, ctx.userId || '', getAdminInfoForFeatures(ctx, nk, logger).telegramId, 'update_participant_seed', request);

    if (!request.tournamentId) {
      throw new Error('tournamentId is required');
    }
    if (!request.participantId) {
      throw new Error('participantId is required');
    }
    if (!Number.isInteger(request.newSeed) || request.newSeed < 1) {
      throw new Error('newSeed must be a positive whole number');
    }

    // Check tournament status
    var tourResult = nk.sqlQuery(
      `SELECT status, bracket_size FROM tournaments WHERE id = $1`,
      [request.tournamentId]
    );
    var tourRows = Array.isArray(tourResult) ? tourResult : [];

    if (tourRows.length === 0) {
      throw new Error('Tournament not found');
    }

    if (tourRows[0].status !== 'upcoming' && tourRows[0].status !== 'registration') {
      throw new Error('Seeds can only be changed before the tournament starts');
    }

    var bracketSize = parseInt(tourRows[0].bracket_size);
    if (request.newSeed > bracketSize) {
      throw new Error('Seed number cannot exceed bracket size (' + bracketSize + ')');
    }

    // Get current participant info
    var participantResult = nk.sqlQuery(
      `SELECT tp.id, tp.seed_number, tp.is_bot, bp.bot_key,
              COALESCE(
                bp.display_name,
                NULLIF(TRIM(CONCAT(s.value->>'firstName', ' ', s.value->>'lastName')), ''),
                s.value->>'username',
                u.display_name,
                u.username,
                'Player'
              ) as display_name
       FROM tournament_participants tp
       LEFT JOIN tournament_bot_profiles bp ON bp.id = tp.bot_profile_id
       LEFT JOIN users u ON u.id = tp.user_id
       LEFT JOIN storage s ON s.user_id = tp.user_id AND s.collection = 'player_data' AND s.key = 'telegram'
       WHERE tp.id = $1 AND tp.tournament_id = $2`,
      [request.participantId, request.tournamentId]
    );
    var participantRows = Array.isArray(participantResult) ? participantResult : [];

    if (participantRows.length === 0) {
      throw new Error('Participant not found in this tournament');
    }

    var oldSeed = participantRows[0].seed_number;
    var displayName = parsePgBoolean(participantRows[0].is_bot)
      ? getTournamentBotDisplayName(participantRows[0].bot_key, participantRows[0].id, participantRows[0].display_name)
      : participantRows[0].display_name;

    // The database function locks the event and rechecks status, bracket and
    // seed ownership in the same transaction used for the update.
    var updateResult = nk.sqlQuery(
      `SELECT old_seed, new_seed FROM assign_tournament_seed($1::uuid, $2::uuid, $3::integer)`,
      [request.tournamentId, request.participantId, request.newSeed]
    );
    var updatedRows = Array.isArray(updateResult) ? updateResult : [];
    if (updatedRows.length === 0) throw new Error('Participant not found in this tournament');
    oldSeed = updatedRows[0].old_seed;

    var adminInfo = getAdminInfoForFeatures(ctx, nk, logger);
    logAdminActionFeatures(
      nk, logger, adminInfo.adminId, adminInfo.telegramId,
      'update_participant_seed', 'tournament_participant', request.participantId,
      { seedNumber: oldSeed, displayName: displayName },
      { seedNumber: request.newSeed },
      { tournamentId: request.tournamentId }
    );

    logger.info('Participant seed updated: ' + request.participantId + ' from ' + oldSeed + ' to ' + request.newSeed);

    return JSON.stringify({
      success: true,
      participantId: request.participantId,
      oldSeed: oldSeed,
      newSeed: request.newSeed,
    });
  } catch (error) {
    logger.error('Error updating participant seed: ' + error);
    throw error;
  }
}

export function rpcAdminShuffleTournamentSeeds(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  var mutationLock: RuntimeLeaseLock | null = null;
  try {
    requireSuperAdminForFeatures(ctx, nk, logger);
    var request = parseRpcPayload(payload || '{}');
    nk = withAdminMutationAudit(nk, ctx.userId || '', getAdminInfoForFeatures(ctx, nk, logger).telegramId, 'shuffle_tournament_seeds', request);

    if (!request.tournamentId) {
      throw new Error('tournamentId is required');
    }

    mutationLock = tryAcquireRuntimeLock(nk, logger, 'tournament_mutation:' + request.tournamentId, 60000);
    if (!mutationLock) throw new Error('Tournament is being updated. Please retry shortly.');

    var tourResult = nk.sqlQuery(
      `SELECT status, seeding_mode
       FROM tournaments
       WHERE id = $1`,
      [request.tournamentId]
    );
    var tourRows = Array.isArray(tourResult) ? tourResult : [];
    if (tourRows.length === 0) {
      throw new Error('Tournament not found');
    }

    var tour = tourRows[0];
    if (tour.status !== 'upcoming' && tour.status !== 'registration') {
      throw new Error('Seeds can only be shuffled before the tournament starts');
    }

    var seedingMode = tour.seeding_mode || 'mmr';
    if (seedingMode !== 'random_opening_round') {
      throw new Error('Shuffle is only allowed for random opening round seeding');
    }

    var matchesResult = nk.sqlQuery(
      `SELECT COUNT(*) as match_count FROM tournament_matches WHERE tournament_id = $1`,
      [request.tournamentId]
    );
    var matchRows = Array.isArray(matchesResult) ? matchesResult : [];
    var matchCount = matchRows.length > 0 ? parseInt(matchRows[0].match_count) || 0 : 0;
    if (matchCount > 0) {
      throw new Error('Cannot shuffle seeds after bracket has been generated');
    }

    var partResult = nk.sqlQuery(
      `SELECT id FROM tournament_participants
       WHERE tournament_id = $1 AND status IN ('registered', 'checked_in')`,
      [request.tournamentId]
    );
    var participants = Array.isArray(partResult) ? partResult : [];
    if (participants.length < 2) {
      throw new Error('Need at least 2 admitted participants to shuffle seeds');
    }

    // Shuffle participants
    for (var i = participants.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var tmp = participants[i];
      participants[i] = participants[j];
      participants[j] = tmp;
    }

    var shuffledResult = nk.sqlQuery(
      `SELECT shuffled_count FROM shuffle_tournament_seeds($1::uuid, $2::jsonb)`,
      [request.tournamentId, JSON.stringify(participants.map(function(p: any, index: number) {
        return { id: p.id, seed_number: index + 1 };
      }))]
    );
    var shuffledRows = Array.isArray(shuffledResult) ? shuffledResult : [];
    if (shuffledRows.length === 0 || Number(shuffledRows[0].shuffled_count) !== participants.length) {
      throw new Error('Tournament entrants changed; retry shuffle');
    }

    var adminInfo = getAdminInfoForFeatures(ctx, nk, logger);
    logAdminActionFeatures(
      nk, logger, adminInfo.adminId, adminInfo.telegramId,
      'shuffle_tournament_seeds', 'tournament', request.tournamentId,
      { seedingMode: seedingMode },
      { shuffledCount: participants.length },
      { tournamentId: request.tournamentId }
    );

    return JSON.stringify({
      success: true,
      tournamentId: request.tournamentId,
      shuffledCount: participants.length,
    });
  } catch (error) {
    logger.error('Error shuffling tournament seeds: ' + error);
    throw error;
  } finally {
    releaseRuntimeLock(nk, logger, mutationLock);
  }
}

export function rpcAdminRepairTournamentBestOf(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  var mutationLock: RuntimeLeaseLock | null = null;
  try {
    requireSuperAdminForFeatures(ctx, nk, logger);
    var request = parseRpcPayload(payload || '{}');
    nk = withAdminMutationAudit(nk, ctx.userId || '', getAdminInfoForFeatures(ctx, nk, logger).telegramId, 'repair_tournament_best_of', request);

    if (!request.tournamentId) {
      throw new Error('tournamentId is required');
    }

    var dryRun = request.dryRun === true;

    mutationLock = tryAcquireRuntimeLock(nk, logger, 'tournament_mutation:' + request.tournamentId, 60000);
    if (!mutationLock) throw new Error('Tournament is being updated. Please retry shortly.');

    var tournamentResult = nk.sqlQuery(
      `SELECT id, status, bracket_size, format, seeding_mode, best_of_by_round
       FROM tournaments
       WHERE id = $1`,
      [request.tournamentId]
    );
    var tournamentRows = Array.isArray(tournamentResult) ? tournamentResult : [];
    if (tournamentRows.length === 0) {
      throw new Error('Tournament not found');
    }

    var tournament = tournamentRows[0];
    var bracketSize = parseInt(tournament.bracket_size) || 8;
    var format = tournament.format || 'single_elimination';
    var seedingMode = tournament.seeding_mode || 'mmr';
    var bestOfByRound = buildBestOfByRound(
      bracketSize,
      format,
      seedingMode,
      parseJsonb(tournament.best_of_by_round, null)
    );

    var bestOfResync = resyncTournamentMatchBestOf(
      nk,
      request.tournamentId,
      seedingMode,
      bestOfByRound,
      dryRun
    );

    if (!dryRun) {
      nk.sqlExec(
        `UPDATE tournaments
         SET best_of_by_round = $1, updated_at = NOW()
         WHERE id = $2`,
        [JSON.stringify(bestOfByRound), request.tournamentId]
      );
    }

    var adminInfo = getAdminInfoForFeatures(ctx, nk, logger);
    logAdminActionFeatures(
      nk, logger, adminInfo.adminId, adminInfo.telegramId,
      'repair_tournament_best_of', 'tournament', request.tournamentId,
      {
        dryRun: dryRun,
        status: tournament.status || null,
      },
      bestOfResync,
      null
    );

    return JSON.stringify({
      success: true,
      tournamentId: request.tournamentId,
      dryRun: dryRun,
      bestOfResync: bestOfResync,
    });
  } catch (error) {
    logger.error('Error repairing tournament best-of: ' + error);
    throw error;
  } finally {
    releaseRuntimeLock(nk, logger, mutationLock);
  }
}

export { rpcAdminGetTournamentProgressSnapshot, rpcAdminRecoverTournamentProgress } from './tournament-diagnostics';

export function rpcAdminTournamentQualification(ctx:nkruntime.Context,logger:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
  requireAdminForFeatures(ctx,nk,logger);
  var request=JSON.parse(payload || '{}');
  if(!request.tournamentId) throw new Error('tournamentId required');
  if(request.action && request.action!=='view') {
    requireSuperAdminForFeatures(ctx,nk,logger);
    nk=withAdminMutationAudit(nk,ctx.userId || '',getAdminInfoForFeatures(ctx,nk,logger).telegramId,'tournament_qualification',request);
    if(request.action==='snapshot') {
      requireTournamentCompetitionAdmissions(nk,logger);
      nk.sqlQuery('SELECT snapshot_tournament_qualification($1)',[request.tournamentId]);
    }
    else if(request.action==='finalize') nk.sqlQuery('SELECT finalize_tournament_qualification($1)',[request.tournamentId]);
    else if(request.action==='retry_notifications') {
      nk.sqlExec('UPDATE tournament_qualification_outbox SET attempts=0 WHERE tournament_id=$1 AND delivered_at IS NULL',[request.tournamentId]);
      nk.sqlQuery('SELECT deliver_tournament_qualification_notifications(100,$1)',[request.tournamentId]);
    } else throw new Error('Unknown qualification action');
  }
  var snapshots=nk.sqlQuery('SELECT * FROM tournament_qualification_snapshots WHERE tournament_id=$1 ORDER BY version DESC',[request.tournamentId]);
  var rows=nk.sqlQuery(`SELECT q.user_id AS "userId",q.rank,q.rating,q.games,q.wins,q.distinct_opponents AS "distinctOpponents",q.status,q.checked_in_at AS "checkedInAt",
    coalesce(nullif(u.display_name,''),u.username) AS "displayName" FROM tournament_qualifiers q JOIN tournaments t ON t.id=q.tournament_id AND t.qualification_version=q.version
    LEFT JOIN users u ON u.id=q.user_id WHERE q.tournament_id=$1 ORDER BY q.rank LIMIT 1128`,[request.tournamentId]);
  var delivery=nk.sqlQuery(`SELECT count(*)::integer AS total,count(*) FILTER(WHERE delivered_at IS NOT NULL)::integer AS delivered,
    count(*) FILTER(WHERE delivered_at IS NULL)::integer AS pending,count(*) FILTER(WHERE error IS NOT NULL)::integer AS failed,
    count(*) FILTER(WHERE telegram_status='sent')::integer AS telegram_sent,
    count(*) FILTER(WHERE telegram_status='pending')::integer AS telegram_pending,
    count(*) FILTER(WHERE telegram_status='uncertain')::integer AS telegram_uncertain
    FROM tournament_qualification_outbox WHERE tournament_id=$1`,[request.tournamentId]);
  return JSON.stringify({snapshots:Array.isArray(snapshots)?snapshots:[],qualifiers:Array.isArray(rows)?rows:[],delivery:Array.isArray(delivery)&&delivery.length?delivery[0]:{}});
}
export function rpcAdminReplayTournamentTiebreak(ctx:nkruntime.Context,logger:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
  requireSuperAdminForFeatures(ctx,nk,logger);
  var request=JSON.parse(payload || '{}');
  if(!request.matchId) throw new Error('matchId required');
  var managed = nk.sqlQuery('SELECT 1 FROM tournament_operations o JOIN tournament_matches m ON m.tournament_id=o.tournament_id WHERE m.id=$1 AND o.enabled',[request.matchId]);
  if (Array.isArray(managed) && managed.length) throw new Error('Use tournament operations to review and schedule this replay');
  nk=withAdminMutationAudit(nk,ctx.userId || '',getAdminInfoForFeatures(ctx,nk,logger).telegramId,'replay_tournament_tiebreak',request);
  nk.sqlQuery('SELECT replay_tournament_tiebreak($1)',[request.matchId]);
  return JSON.stringify({success:true});
}
