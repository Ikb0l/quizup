import { buildLeaderboardId } from './constants';
import { drainTournamentProgression } from './tournament-progression-work';
import { captureTournamentProgression } from './progression/sources';
import { tournamentExperienceHelpers } from '../features/tournament-experience';
import { applyMmrBonusDelta } from './mmr';
import { refreshRuntimeLock, releaseRuntimeLock, tryAcquireRuntimeLockWithRetry, RuntimeLeaseLock } from './runtime-locks';
import { getTournamentBotDisplayName, getTournamentBotPolicy } from './tournament-bots';
import { startTournamentRuntimeMatch } from './tournament-match-start';

// ============================================================================
// TOURNAMENT AUTO-ADVANCEMENT FUNCTIONS
// ============================================================================

export var BEST_OF_ALLOWED_MAIN = [1, 3, 5];
var TOURNAMENT_LOCK_LEASE_MS = 120000;
var BOT_AUTO_RESOLVE_LOCK_REFRESH_EVERY = 8;

export function normalizeBestOfValueMain(value: any, fallbackValue: number): number {
  var num = Number(value);
  if (!Number.isFinite(num)) return fallbackValue;
  if (BEST_OF_ALLOWED_MAIN.indexOf(num) === -1) return fallbackValue;
  return num;
}

function toByteArrayMain(value: any): number[] | null {
  if (Array.isArray(value)) {
    return value;
  }
  if (!value || typeof value !== 'object') {
    return null;
  }

  var arrayLike = value as {[key: string]: any; length?: any};
  var lengthNum = Number(arrayLike.length);
  if (Number.isInteger(lengthNum) && lengthNum > 0 && lengthNum <= 1024 * 1024) {
    var out: number[] = [];
    for (var i = 0; i < lengthNum; i++) {
      if (!Object.prototype.hasOwnProperty.call(arrayLike, String(i))) {
        return null;
      }
      out.push(arrayLike[String(i)]);
    }
    return out;
  }

  var keys = Object.keys(arrayLike);
  if (keys.length === 0) {
    return null;
  }
  for (var k = 0; k < keys.length; k++) {
    if (!/^\d+$/.test(keys[k])) {
      return null;
    }
  }

  keys.sort(function(a: string, b: string) {
    return parseInt(a, 10) - parseInt(b, 10);
  });
  if (parseInt(keys[0], 10) !== 0) {
    return null;
  }

  var decoded: number[] = [];
  for (var idx = 0; idx < keys.length; idx++) {
    if (parseInt(keys[idx], 10) !== idx) {
      return null;
    }
    decoded.push(arrayLike[keys[idx]]);
  }
  return decoded;
}

function coerceFiniteNumberMain(value: any): number | null {
  var num = Number(value);
  if (Number.isFinite(num)) {
    return num;
  }
  if (value && typeof value === 'object') {
    try {
      var primitive = typeof value.valueOf === 'function' ? value.valueOf() : value;
      num = Number(primitive);
      if (Number.isFinite(num)) {
        return num;
      }
    } catch (_e) {
      // Ignore and continue fallback coercions.
    }
    try {
      var str = String(value);
      if (/^-?\d+(\.\d+)?$/.test(str)) {
        num = Number(str);
        if (Number.isFinite(num)) {
          return num;
        }
      }
    } catch (_e2) {
      // Ignore and return null below.
    }
  }
  return null;
}

function tryNormalizeSerializableMain(value: any): any {
  try {
    return JSON.parse(JSON.stringify(value));
  } catch (_e) {
    return null;
  }
}

function parseJsonFromByteArrayMain(value: any): any {
  var bytes = toByteArrayMain(value);
  if (!bytes || bytes.length === 0) {
    return null;
  }

  var text = '';
  for (var i = 0; i < bytes.length; i++) {
    var nextRaw = coerceFiniteNumberMain(bytes[i]);
    if (nextRaw === null || nextRaw < 0 || nextRaw > 255) {
      return null;
    }
    var next = nextRaw;
    text += String.fromCharCode(Math.floor(next));
  }

  try {
    return JSON.parse(text);
  } catch (_e) {
    return null;
  }
}

export function parseBestOfConfig(value: any): any {
  if (!value) return {};
  if (Array.isArray(value) || typeof value === 'object') {
    var fromBytes = parseJsonFromByteArrayMain(value);
    if (fromBytes !== null) {
      return fromBytes;
    }
    var normalized = tryNormalizeSerializableMain(value);
    if (normalized !== null && normalized !== undefined) {
      var fromNormalizedBytes = parseJsonFromByteArrayMain(normalized);
      if (fromNormalizedBytes !== null) {
        return fromNormalizedBytes;
      }
      if (typeof normalized === 'string') {
        try {
          return JSON.parse(normalized);
        } catch (_e2) {
          // Fall through to object/default handling.
        }
      }
      if (typeof normalized === 'object') {
        return normalized;
      }
    }
  }
  if (typeof value === 'object') return value;
  if (typeof value === 'string') {
    try {
      return JSON.parse(value);
    } catch (_e) {
      return {};
    }
  }
  return {};
}

export function getBestOfForMatchConfig(
  config: any,
  bracketType: string,
  roundNumber: number,
  isOpeningRound: boolean
): number {
  if (!config || typeof config !== 'object') {
    return 1;
  }
  if (isOpeningRound && config.opening !== undefined) {
    return normalizeBestOfValueMain(config.opening, 1);
  }
  if (bracketType === 'grand_final') {
    return normalizeBestOfValueMain(config.grand_final, 1);
  }
  var bracketConfig = config[bracketType];
  if (Array.isArray(bracketConfig)) {
    var idx = Math.max(0, roundNumber - 1);
    if (idx < bracketConfig.length) {
      return normalizeBestOfValueMain(bracketConfig[idx], 1);
    }
  } else if (bracketConfig && typeof bracketConfig === 'object') {
    var key = String(roundNumber);
    if (Object.prototype.hasOwnProperty.call(bracketConfig, key)) {
      return normalizeBestOfValueMain(bracketConfig[key], 1);
    }
  }
  if (config.default !== undefined) {
    return normalizeBestOfValueMain(config.default, 1);
  }
  return 1;
}

export function getBestOfForTournamentMatch(
  nk: nkruntime.Nakama,
  tournamentId: string,
  bracketType: string,
  roundNumber: number
): number {
  try {
    var configResult = nk.sqlQuery(
      `SELECT best_of_by_round, seeding_mode FROM tournaments WHERE id = $1`,
      [tournamentId]
    );
    var configRows = Array.isArray(configResult) ? configResult : [];
    if (configRows.length === 0) return 1;
    var config = parseBestOfConfig(configRows[0].best_of_by_round);
    var seedingMode = configRows[0].seeding_mode || 'mmr';
    var isOpeningRound = seedingMode === 'random_opening_round' && bracketType === 'winners' && roundNumber === 1;
    return getBestOfForMatchConfig(config, bracketType, roundNumber, isOpeningRound);
  } catch (_e) {
    return 1;
  }
}

function parsePgBoolean(value: any): boolean {
  return value === true || value === 't' || value === 'true' || value === 1 || value === '1';
}

function tryAcquireTournamentLock(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger,
  lockKey: string,
  leaseMs: number
): RuntimeLeaseLock | null {
  return tryAcquireRuntimeLockWithRetry(nk, logger, lockKey, leaseMs, 2, 250);
}

function refreshTournamentLock(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger,
  lock: RuntimeLeaseLock | null
): boolean {
  return refreshRuntimeLock(nk, logger, lock, TOURNAMENT_LOCK_LEASE_MS);
}

function claimTournamentRewardGrant(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger,
  tournamentId: string,
  userId: string,
  rewardKey: string,
  rewardType: string
): boolean {
  if (rewardType === 'mmr_bonus') {
    var oldEpoch: any = nk.sqlQuery(`SELECT 1 FROM ranked_reset_control c JOIN tournaments t ON t.id=$1
      WHERE c.singleton AND (c.active OR
        (extract(epoch FROM t.tournament_start)*1000)::bigint < c.history_cutoff_ms) LIMIT 1`, [tournamentId]);
    if (Array.isArray(oldEpoch) && oldEpoch.length) {
      logger.info('Tournament MMR bonus belongs to a closed ranked epoch: ' + tournamentId);
      return false;
    }
  }
  var result = nk.sqlQuery(
    `INSERT INTO tournament_reward_claims (tournament_id, user_id, reward_key, reward_type, grant_status)
     VALUES ($1, $2, $3, $4, 'pending')
     ON CONFLICT (tournament_id, user_id, reward_key, reward_type)
     DO UPDATE SET grant_status = tournament_reward_claims.grant_status
     WHERE tournament_reward_claims.grant_status = 'pending'
     RETURNING id`,
    [tournamentId, userId, rewardKey, rewardType]
  );
  return Array.isArray(result) && result.length > 0;
}

function awardTournamentSqlReward(
  nk: nkruntime.Nakama, tournamentId: string, userId: string,
  rewardKey: string, rewardType: string, amount: number, badgeKey: string
): void {
  nk.sqlQuery(`SELECT grant_tournament_sql_reward($1::uuid, $2::uuid, $3, $4, $5::integer, $6)`,
    [tournamentId, userId, rewardKey, rewardType, amount, badgeKey]);
}

export function autoReportTournamentResult(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger,
  tournamentMatchId: string,
  winnerId: string | null,
  player1Score: number,
  player2Score: number,
  strict?: boolean,
  forceSeriesComplete?: boolean,
  skipBotAutoResolve?: boolean,
  expectedGameOrdinal?: number,
  winnerSlot?: 1 | 2 | null,
  expectedRuntimeId?: string
): void {
  var isStrict = !!strict;
  try {
    if (!Number.isSafeInteger(player1Score) || player1Score < 0 || player1Score > 2147483647 ||
        !Number.isSafeInteger(player2Score) || player2Score < 0 || player2Score > 2147483647) {
      throw new Error('Scores must be nonnegative 32-bit integers');
    }
    var winnerIdRaw = typeof winnerId === 'string' ? winnerId.trim() : '';
    winnerId = winnerIdRaw ? winnerIdRaw : null;
    logger.info('Auto-reporting tournament match result: ' + tournamentMatchId + ', winner: ' + winnerId);

    // Get tournament match details
    var matchResult = nk.sqlQuery(
      `SELECT tm.id, tm.tournament_id, tm.round_number, tm.match_number,
              tm.player1_participant_id, tm.player2_participant_id,
              tm.bracket_type, tm.status,
              tm.best_of, tm.series_wins_player1, tm.series_wins_player2, tm.series_game_count,
              p1.user_id as player1_id, p2.user_id as player2_id,
              p1.is_bot as player1_is_bot, p2.is_bot as player2_is_bot,
              p1.status as player1_status, p2.status as player2_status,
              p1.seed_number as player1_seed, p2.seed_number as player2_seed,
              p1.losses_count as player1_losses, p2.losses_count as player2_losses,
              t.total_rounds, t.current_round, t.format, t.rewards, t.bracket_size, t.status as tournament_status,
              t.grand_final_reset, t.bot_policy
       FROM tournament_matches tm
       JOIN tournaments t ON t.id = tm.tournament_id
       LEFT JOIN tournament_participants p1 ON p1.id = tm.player1_participant_id
       LEFT JOIN tournament_participants p2 ON p2.id = tm.player2_participant_id
       WHERE tm.id = $1`,
      [tournamentMatchId]
    );
    var matchRows = Array.isArray(matchResult) ? matchResult : [];

    if (matchRows.length === 0) {
      logger.error('Tournament match not found for auto-report: ' + tournamentMatchId);
      if (isStrict) {
        throw new Error('Tournament match not found');
      }
      return;
    }

    var match = matchRows[0];

    if (expectedGameOrdinal !== undefined) {
      var persistedGameCount = Number(match.series_game_count) || 0;
      if (persistedGameCount >= expectedGameOrdinal) return;
      if (persistedGameCount + 1 !== expectedGameOrdinal) throw new Error('Earlier tournament game has not been reported');
    }

    // Pausing stops new games; a runtime already playing must still persist its
    // result. Advancement waits for the maintenance pass after admin resume.
    var completedWhilePaused = match.tournament_status === 'paused' && match.status === 'in_progress';
    if (match.tournament_status !== 'in_progress' && !completedWhilePaused) {
      logger.warn(
        'Skipping tournament auto-report because tournament is not in progress: ' +
        match.tournament_id + ' status=' + match.tournament_status
      );
      if (isStrict) {
        throw new Error('Tournament is not in progress');
      }
      return;
    }

    if (match.status === 'completed' || match.status === 'bye' || match.status === 'forfeit') {
      logger.warn('Tournament match already resolved: ' + tournamentMatchId);
      if (isStrict) {
        throw new Error('Tournament match already resolved');
      }
      return;
    }

    if (!match.player1_participant_id || !match.player2_participant_id) {
      logger.warn('Tournament match missing participant assignments: ' + tournamentMatchId);
      if (isStrict) {
        throw new Error('Tournament match is missing players');
      }
      return;
    }

    if (isStrict && match.status === 'pending') {
      throw new Error('Tournament match is not ready');
    }

    var isDoubleElimination = match.format === 'double_elimination';

    // Read series state early — needed for seed tiebreaker logging below.
    var bestOf = normalizeBestOfValueMain(match.best_of, 1);
    var seriesWinsP1 = Number(match.series_wins_player1) || 0;
    var seriesWinsP2 = Number(match.series_wins_player2) || 0;
    var seriesGameCount = Number(match.series_game_count) || 0;

    // Both departed players leave an empty branch. A zero-score administrative
    // settlement is distinct from a played draw and does not create a game.
    if (forceSeriesComplete && !winnerId && !winnerSlot && player1Score === 0 && player2Score === 0 &&
        ['forfeited','disqualified','eliminated'].indexOf(match.player1_status) >= 0 &&
        ['forfeited','disqualified','eliminated'].indexOf(match.player2_status) >= 0) {
      var empty = nk.sqlQuery(`SELECT resolve_empty_legacy_tournament_match($1,$2,$3,$4,$5) AS resolved`,
        [tournamentMatchId,match.player1_participant_id,match.player2_participant_id,seriesGameCount,'inactive_participants']);
      if (!Array.isArray(empty) || !empty.length || empty[0].resolved !== true) {
        if (isStrict) throw new Error('Tournament match was updated concurrently or requires operations review');
        return;
      }
      runTournamentMaintenanceCycle(nk, logger, match.tournament_id);
      return;
    }

    // Determine winner participant ID
    var winnerParticipantId: string | null = null;
    var loserParticipantId: string | null = null;

    var validWinnerIds: string[] = [];
    if (match.player1_id) validWinnerIds.push(match.player1_id);
    if (match.player2_id) validWinnerIds.push(match.player2_id);

    if (winnerId && validWinnerIds.indexOf(winnerId) === -1) {
      logger.warn('Invalid winnerId for tournament match ' + tournamentMatchId + ': ' + winnerId);
      if (isStrict) {
        throw new Error('winnerId must match either player1 or player2');
      }
      winnerId = null;
    }
    if (winnerSlot !== undefined && winnerSlot !== null && winnerSlot !== 1 && winnerSlot !== 2) {
      throw new Error('winnerSlot must be 1 or 2');
    }
    if (winnerSlot && winnerId && winnerId !== (winnerSlot === 1 ? match.player1_id : match.player2_id)) {
      throw new Error('winnerId and winnerSlot identify different players');
    }

    var player1Seed = Number(match.player1_seed);
    var player2Seed = Number(match.player2_seed);
    var player1IsBot = parsePgBoolean(match.player1_is_bot);
    var player2IsBot = parsePgBoolean(match.player2_is_bot);
    var botInvolvedMatch = player1IsBot || player2IsBot;
    if (!Number.isFinite(player1Seed)) player1Seed = Number.MAX_SAFE_INTEGER;
    if (!Number.isFinite(player2Seed)) player2Seed = Number.MAX_SAFE_INTEGER;
    var player1Losses = Number(match.player1_losses);
    var player2Losses = Number(match.player2_losses);
    if (!Number.isFinite(player1Losses)) player1Losses = 0;
    if (!Number.isFinite(player2Losses)) player2Losses = 0;

    if (winnerSlot === 1 || winnerSlot === 2) {
      winnerParticipantId = winnerSlot === 1 ? match.player1_participant_id : match.player2_participant_id;
      loserParticipantId = winnerSlot === 1 ? match.player2_participant_id : match.player1_participant_id;
    } else if (winnerId !== null && winnerId === match.player1_id) {
      winnerParticipantId = match.player1_participant_id;
      loserParticipantId = match.player2_participant_id;
    } else if (winnerId !== null && winnerId === match.player2_id) {
      winnerParticipantId = match.player2_participant_id;
      loserParticipantId = match.player1_participant_id;
    } else {
      // Draw - use score tiebreaker
      if (player1Score > player2Score) {
        winnerParticipantId = match.player1_participant_id;
        loserParticipantId = match.player2_participant_id;
        winnerId = match.player1_id;
      } else if (player2Score > player1Score) {
        winnerParticipantId = match.player2_participant_id;
        loserParticipantId = match.player1_participant_id;
        winnerId = match.player2_id;
      } else {
        // A draw cannot become an unpublished seed win. Accept the ordinal
        // exactly once and keep the bracket waiting for an explicit replay.
        var tied=nk.sqlQuery(`WITH event_state AS MATERIALIZED (
          SELECT t.id FROM tournaments t JOIN tournament_matches m ON m.tournament_id=t.id
          WHERE m.id=$1 AND t.status IN ('in_progress','paused') FOR UPDATE OF t
        ) UPDATE tournament_matches tm SET status='tiebreak_pending',winner_participant_id=NULL,
          player1_score=$2,player2_score=$3,series_game_count=series_game_count+1,
          tiebreak_runtime_ids=tiebreak_runtime_ids || CASE WHEN nakama_match_id IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(nakama_match_id) END,
          nakama_match_id=NULL,ready_player1=false,ready_player2=false,spectator_count=0,last_activity_at=NOW()
          WHERE tm.id=$1 AND tm.status IN ('ready','in_progress') AND tm.series_game_count=$4
            AND ($5::text IS NULL OR tm.nakama_match_id=$5)
            AND ($5::text IS NOT NULL OR tournament_match_admission(tm.id)->>'state' IN('legacy','ready'))
            AND EXISTS(SELECT 1 FROM event_state WHERE id=tm.tournament_id) RETURNING tm.id`,
          [tournamentMatchId,player1Score,player2Score,seriesGameCount,expectedRuntimeId || null]);
        if(isStrict && (!Array.isArray(tied) || !tied.length)) throw new Error('Tournament match was updated concurrently');
        logger.info('Tournament draw awaiting explicit tiebreak replay: '+tournamentMatchId);
        return;
      }
    }

    var selectedWinnerStatus = winnerParticipantId === match.player1_participant_id
      ? match.player1_status : match.player2_status;
    if (selectedWinnerStatus === 'disqualified' || selectedWinnerStatus === 'forfeited' || selectedWinnerStatus === 'eliminated') {
      logger.warn('Removed participant cannot win tournament match ' + tournamentMatchId);
      if (isStrict) throw new Error('Disqualified or forfeited participant cannot win');
      return;
    }

    // Series handling (best-of)
    var requiredWins = Math.ceil(bestOf / 2);
    // seriesGameCount already read above alongside seriesWinsP1/seriesWinsP2

    var player1ScoreValue = Number(player1Score) || 0;
    var player2ScoreValue = Number(player2Score) || 0;
    var expectedSeriesGameCount = seriesGameCount;

    seriesGameCount += 1;
    if (forceSeriesComplete) {
      if (winnerParticipantId === match.player1_participant_id) {
        seriesWinsP1 = requiredWins;
      } else if (winnerParticipantId === match.player2_participant_id) {
        seriesWinsP2 = requiredWins;
      }
    } else {
      if (winnerParticipantId === match.player1_participant_id) {
        seriesWinsP1 += 1;
      } else if (winnerParticipantId === match.player2_participant_id) {
        seriesWinsP2 += 1;
      }
    }

    var seriesComplete = forceSeriesComplete || seriesWinsP1 >= requiredWins || seriesWinsP2 >= requiredWins;

    var winnerIsPlayer1 = winnerParticipantId === match.player1_participant_id;
    var loserStatus = winnerIsPlayer1 ? match.player2_status : match.player1_status;
    var loserRemoved = loserStatus === 'disqualified' || loserStatus === 'forfeited';
    var loserLossesCount = winnerIsPlayer1 ? player2Losses : player1Losses;
    var isGrandFinal = match.bracket_type === 'grand_final';
    var shouldResetGrandFinal = isDoubleElimination && isGrandFinal &&
      (match.match_number || 1) === 1 && parsePgBoolean(match.grand_final_reset) && loserLossesCount === 0 && !loserRemoved;
    var loserContinues = isDoubleElimination && !loserRemoved &&
      (match.bracket_type === 'winners' || shouldResetGrandFinal);
    var loserBracket = match.bracket_type === 'winners' ? 'losers' : 'grand_final';
    var eliminationRound = isGrandFinal
      ? Math.max(0, (match.total_rounds - 1) * 2) + (match.match_number || 1)
      : match.round_number;

    // One PostgreSQL statement is the acceptance boundary: the ordinal and all
    // participant effects either commit together or remain available for replay.
    var updateResult = nk.sqlQuery(
      `WITH event_state AS MATERIALIZED (
         SELECT t.id FROM tournaments t JOIN tournament_matches m ON m.tournament_id=t.id
         WHERE m.id=$7::uuid AND t.status IN ('in_progress', 'paused') FOR UPDATE OF t
       ), winner_state AS MATERIALIZED (
         SELECT wp.id FROM tournament_participants wp
         WHERE wp.id = $1::uuid AND wp.status NOT IN ('disqualified', 'forfeited', 'eliminated')
           AND EXISTS(SELECT 1 FROM event_state)
         FOR UPDATE
       ), accepted AS (
         UPDATE tournament_matches tm SET
           status = CASE WHEN $9::boolean THEN 'completed' ELSE 'ready' END,
           winner_participant_id = CASE WHEN $9::boolean THEN $1::uuid ELSE NULL END,
           player1_score = $2::integer, player2_score = $3::integer,
           series_wins_player1 = $4::integer, series_wins_player2 = $5::integer,
           series_game_count = $6::integer,
           nakama_match_id = NULL, spectator_count = 0,
           ready_player1 = false, ready_player2 = false,
           ready_at = CASE WHEN $9::boolean THEN ready_at ELSE NOW() END,
           started_at = CASE WHEN $9::boolean THEN started_at ELSE NULL END,
           completed_at = CASE WHEN $9::boolean THEN NOW() ELSE NULL END,
           last_activity_at = NOW()
         WHERE tm.id = $7::uuid AND tm.status IN ('ready', 'in_progress', 'tiebreak_pending')
           AND tm.series_game_count = $8::integer
           AND ($15::text IS NULL OR tm.nakama_match_id = $15)
           AND ($15::text IS NOT NULL OR tournament_match_admission(tm.id)->>'state' IN('legacy','ready'))
           AND EXISTS (SELECT 1 FROM winner_state)
           AND EXISTS (SELECT 1 FROM event_state t WHERE t.id = tm.tournament_id)
         RETURNING tm.id, tm.player1_participant_id, tm.player2_participant_id
       ), accounting AS (
         UPDATE tournament_participants p SET
           total_score = p.total_score + CASE WHEN p.id = a.player1_participant_id THEN $2::integer ELSE $3::integer END,
           matches_won = p.matches_won + CASE WHEN $9::boolean AND p.id = $1::uuid THEN 1 ELSE 0 END,
           matches_played = p.matches_played + CASE WHEN $9::boolean THEN 1 ELSE 0 END,
           losses_count = p.losses_count + CASE WHEN $9::boolean AND $10::boolean AND p.id <> $1::uuid THEN 1 ELSE 0 END,
           bracket_position = CASE WHEN $9::boolean AND $11::boolean AND p.id <> $1::uuid THEN $12::varchar ELSE p.bracket_position END,
           status = CASE WHEN $9::boolean AND NOT $11::boolean AND p.id <> $1::uuid
                           AND p.status NOT IN ('disqualified', 'forfeited')
                         THEN 'eliminated' ELSE p.status END,
           eliminated_at = CASE WHEN $9::boolean AND NOT $11::boolean AND p.id <> $1::uuid THEN NOW() ELSE p.eliminated_at END,
           elimination_round = CASE WHEN $9::boolean AND NOT $11::boolean AND p.id <> $1::uuid THEN $13::integer ELSE p.elimination_round END,
           bot_influenced = p.bot_influenced OR ($14::boolean AND NOT COALESCE(p.is_bot, false))
         FROM accepted a
         WHERE p.id IN (a.player1_participant_id, a.player2_participant_id)
         RETURNING p.id
       ) SELECT id FROM accepted`,
      [winnerParticipantId, player1ScoreValue, player2ScoreValue, seriesWinsP1, seriesWinsP2,
        seriesGameCount, tournamentMatchId, expectedSeriesGameCount, !!seriesComplete,
        isDoubleElimination, loserContinues, loserBracket, eliminationRound, botInvolvedMatch, expectedRuntimeId || null]
    );
    var updateRows = Array.isArray(updateResult) ? updateResult : [];
    if (updateRows.length === 0) {
      if (isStrict) throw new Error('Tournament match was updated concurrently');
      return;
    }
    if (!seriesComplete) {
      logger.info('Series ongoing for tournament match ' + tournamentMatchId);
      return;
    }

    if (completedWhilePaused) {
      logger.info('Saved tournament match result while paused; advancement deferred: ' + tournamentMatchId);
      return;
    }

    if (drainTournamentProgression(nk, logger, match.tournament_id, function() {
      runInitialTournamentProgressionPass(nk, logger, match.tournament_id, true);
    })) {
      // The result trigger saved the request, even if another owner is advancing.
    } else if (isDoubleElimination) {
      advanceDoubleElimination(nk, logger, match, winnerParticipantId, loserParticipantId, shouldResetGrandFinal);
    } else {
      // Check if round is complete and advance
      checkRoundCompletionAndAdvance(nk, logger, match, winnerParticipantId);
    }

    if (!skipBotAutoResolve) {
      autoResolveReadyBotMatches(nk, logger, match.tournament_id);
    }

    logger.info('Tournament match auto-reported successfully: ' + tournamentMatchId);

  } catch (error) {
    logger.error('Error auto-reporting tournament match result: ' + error);
    if (isStrict) {
      throw error;
    }
  }
}

export function autoResolveReadyBotMatches(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger,
  tournamentId: string,
  maxMatchesToResolve?: number
): number {
  // Human-only events have no bot lanes to resolve. Avoid contending on the
  // tournament-wide lease after every reported game in those events.
  var botRows = nk.sqlQuery(`SELECT EXISTS (
    SELECT 1 FROM tournament_participants WHERE tournament_id=$1 AND is_bot=true
  ) AS has_bots`, [tournamentId]);
  if (Array.isArray(botRows) && botRows.length
    && Object.prototype.hasOwnProperty.call(botRows[0], 'has_bots')
    && !parsePgBoolean(botRows[0].has_bots)) return 0;
  var lockKey = 'tournament_bot_auto_resolve:' + tournamentId;
  var lock = tryAcquireTournamentLock(nk, logger, lockKey, TOURNAMENT_LOCK_LEASE_MS);
  if (!lock) {
    return 0;
  }

  var resolvedCount = 0;
  var maxIterations = Number(maxMatchesToResolve) || 512;
  if (maxIterations < 1) {
    maxIterations = 1;
  }

  // Track matches that failed resolution so we can skip them and continue
  // resolving other matches.  Without this, a single poisoned bot match
  // blocks resolution of ALL remaining bot matches until the next cron tick.
  var failedMatchIds: string[] = [];
  var consecutiveFailures = 0;
  var MAX_CONSECUTIVE_FAILURES = 5;

  try {
    for (var i = 0; i < maxIterations; i++) {
      // Build exclusion clause for matches that already failed this cycle.
      var queryParams: any[] = [tournamentId];
      var excludeClause = '';
      if (failedMatchIds.length > 0) {
        for (var fi = 0; fi < failedMatchIds.length; fi++) {
          excludeClause += ' AND tm.id != $' + (queryParams.length + 1);
          queryParams.push(failedMatchIds[fi]);
        }
      }

      var matchResult = nk.sqlQuery(
        `SELECT tm.id, tm.player1_participant_id, tm.player2_participant_id,
                p1.seed_number as player1_seed, p2.seed_number as player2_seed,
                t.question_count
         FROM tournament_matches tm
         JOIN tournaments t ON t.id = tm.tournament_id
         JOIN tournament_participants p1 ON p1.id = tm.player1_participant_id
         JOIN tournament_participants p2 ON p2.id = tm.player2_participant_id
         WHERE tm.tournament_id = $1
           AND tm.status = 'ready'
           AND t.status = 'in_progress'
           AND p1.is_bot = true
           AND p2.is_bot = true
           AND tournament_match_admission(tm.id)->>'state' IN('legacy','ready')
           AND p1.status NOT IN ('forfeited', 'eliminated', 'disqualified')
           AND p2.status NOT IN ('forfeited', 'eliminated', 'disqualified')` +
           excludeClause +
         ` ORDER BY tm.round_number ASC, tm.match_number ASC
         LIMIT 1`,
        queryParams
      );
      var matchRows = Array.isArray(matchResult) ? matchResult : [];
      if (matchRows.length === 0) {
        break;
      }

      var match = matchRows[0];
      var questionCount = Number(match.question_count);
      if (!Number.isFinite(questionCount) || questionCount <= 0) {
        questionCount = 10;
      }

      var player1Seed = Number(match.player1_seed);
      var player2Seed = Number(match.player2_seed);
      if (!Number.isFinite(player1Seed)) player1Seed = Number.MAX_SAFE_INTEGER;
      if (!Number.isFinite(player2Seed)) player2Seed = Number.MAX_SAFE_INTEGER;

      var winnerIsPlayer1 = false;
      if (player1Seed === player2Seed) {
        winnerIsPlayer1 = Math.random() < 0.5;
      } else {
        winnerIsPlayer1 = player1Seed < player2Seed;
      }

      var maxScore = Math.max(1, Math.floor(questionCount));
      var spread = Math.max(1, Math.floor(maxScore * 0.2));
      var loserScore = Math.max(0, maxScore - spread - Math.floor(Math.random() * Math.max(1, spread / 2)));
      var winnerScore = Math.min(maxScore, loserScore + Math.max(1, Math.floor(Math.random() * spread) + 1));
      if (winnerScore <= loserScore) {
        winnerScore = Math.min(maxScore, loserScore + 1);
      }

      var player1Score = winnerIsPlayer1 ? winnerScore : loserScore;
      var player2Score = winnerIsPlayer1 ? loserScore : winnerScore;

      autoReportTournamentResult(
        nk,
        logger,
        match.id,
        null,
        player1Score,
        player2Score,
        false,
        true,
        true
      );

      var verifyResult = nk.sqlQuery(
        `SELECT status FROM tournament_matches WHERE id = $1`,
        [match.id]
      );
      var verifyRows = Array.isArray(verifyResult) ? verifyResult : [];
      if (verifyRows.length > 0 && verifyRows[0].status !== 'ready') {
        resolvedCount++;
        consecutiveFailures = 0;
        if (
          resolvedCount % BOT_AUTO_RESOLVE_LOCK_REFRESH_EVERY === 0 &&
          !refreshTournamentLock(nk, logger, lock)
        ) {
          logger.warn(
            'Bot auto-resolve lock refresh failed for tournament ' +
            tournamentId +
            '; ending this cycle before the lease can overlap.'
          );
          break;
        }
      } else {
        // Track the failed match so we skip it on subsequent iterations
        // and continue resolving other bot matches.
        failedMatchIds.push(match.id);
        consecutiveFailures++;
        logger.warn(
          'Bot auto-resolve failed for match ' + match.id +
          ' (tournament ' + tournamentId + ')' +
          ' — consecutive failures: ' + consecutiveFailures +
          ', total skipped this cycle: ' + failedMatchIds.length
        );
        if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
          logger.error(
            'Bot auto-resolve: ' + MAX_CONSECUTIVE_FAILURES +
            ' consecutive failures for tournament ' + tournamentId +
            ' — bailing out. Skipped IDs: ' + failedMatchIds.join(',')
          );
          break;
        }
        continue;
      }
    }

    // Human-vs-bot matches: only auto-start if the match has been
    // sitting in 'ready' past the no-show window (60s). Otherwise the
    // human presses Play and the match starts instantly via ready-check.
    for (var j = 0; j < maxIterations; j++) {
      var hvbMatchResult = nk.sqlQuery(
        `SELECT tm.id
         FROM tournament_matches tm
         JOIN tournaments t ON t.id = tm.tournament_id
         LEFT JOIN tournament_participants p1 ON p1.id = tm.player1_participant_id
         LEFT JOIN tournament_participants p2 ON p2.id = tm.player2_participant_id
         WHERE tm.tournament_id = $1
           AND tm.status = 'ready'
           AND tm.ready_at IS NOT NULL
           AND tournament_match_admission(tm.id)->>'state' IN('ready','legacy')
           AND (
             (tm.round_number = 1 AND tm.ready_at < NOW() - INTERVAL '60 seconds')
             OR
             (tm.round_number > 1 AND tm.ready_at < NOW() - INTERVAL '10 seconds')
           )
           AND t.status = 'in_progress'
           AND COALESCE(p1.status, 'active') NOT IN ('forfeited', 'eliminated', 'disqualified')
           AND COALESCE(p2.status, 'active') NOT IN ('forfeited', 'eliminated', 'disqualified')
           AND (
             (p1.is_bot = true AND (p2.is_bot = false OR p2.is_bot IS NULL))
             OR (p2.is_bot = true AND (p1.is_bot = false OR p1.is_bot IS NULL))
           )
         ORDER BY tm.round_number ASC, tm.match_number ASC
         LIMIT 1`,
        [tournamentId]
      );
      var hvbRows = Array.isArray(hvbMatchResult) ? hvbMatchResult : [];
      if (hvbRows.length === 0) {
        break;
      }

      try {
        startTournamentRuntimeMatch(nk, logger, hvbRows[0].id, {});
        resolvedCount++;
        if (
          resolvedCount % BOT_AUTO_RESOLVE_LOCK_REFRESH_EVERY === 0 &&
          !refreshTournamentLock(nk, logger, lock)
        ) {
          logger.warn(
            'Bot auto-start lock refresh failed for tournament ' +
            tournamentId +
            '; ending this cycle before the lease can overlap.'
          );
          break;
        }
        logger.info('Auto-started human-vs-bot tournament match: ' + hvbRows[0].id);
      } catch (hvbError) {
        logger.warn('Failed to auto-start human-vs-bot match ' + hvbRows[0].id + ': ' + hvbError);
        break;
      }
    }
  } catch (error) {
    logger.error('Failed to auto-resolve bot tournament matches: ' + error);
  } finally {
    releaseRuntimeLock(nk, logger, lock);
  }

  if (resolvedCount > 0) {
    logger.info(
      'Auto-resolved ' + resolvedCount + ' bot tournament matches for tournament ' + tournamentId
    );
  }

  return resolvedCount;
}

export function checkRoundCompletionAndAdvance(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger,
  match: any,
  winnerParticipantId: string | null,
  strict = false
): void {
  var lockKey =
    'tournament_round_advance:' +
    match.tournament_id + ':' +
    String(match.round_number) + ':' +
    String(match.bracket_type || 'winners');
  var lock = tryAcquireTournamentLock(nk, logger, lockKey, 120000);
  if (!lock) {
    if (strict) throw new Error('Tournament progression is busy; retry required');
    logger.info('Round advance lock busy, skipping duplicate check: ' + lockKey);
    return;
  }
  try {
    var statusResult = nk.sqlQuery(
      `SELECT status, total_rounds, rewards FROM tournaments WHERE id = $1`,
      [match.tournament_id]
    );
    var statusRows = Array.isArray(statusResult) ? statusResult : [];
    if (statusRows.length === 0) {
      return;
    }
    var tournamentStatus = statusRows[0].status;
    if (tournamentStatus !== 'in_progress') {
      logger.info(
        'Skipping round advance because tournament is not in progress: ' +
        match.tournament_id + ' status=' + tournamentStatus
      );
      return;
    }
    var totalRounds = parseInt(statusRows[0].total_rounds) || parseInt(match.total_rounds) || 0;
    var rewards = statusRows[0].rewards !== undefined ? statusRows[0].rewards : match.rewards;

    // Check if all matches in current round are complete. Pending empty
    // placeholders still count as pending; otherwise bye-heavy rounds can
    // advance before the whole round has been populated.
    var roundCheck = nk.sqlQuery(
      `SELECT COUNT(*) as total,
              SUM(CASE WHEN status NOT IN ('completed', 'bye', 'forfeit') THEN 1 ELSE 0 END) as pending
       FROM tournament_matches
       WHERE tournament_id = $1 AND round_number = $2 AND bracket_type = $3
       `,
      [match.tournament_id, match.round_number, match.bracket_type || 'winners']
    );
    var roundRows = Array.isArray(roundCheck) ? roundCheck : [];
    var totalMatches = roundRows.length > 0 ? parseInt(roundRows[0].total) || 0 : 0;
    var pendingMatches = roundRows.length > 0 ? parseInt(roundRows[0].pending) : 1;

    logger.info(
      'Round ' + match.round_number + ' check: ' +
      pendingMatches + ' pending matches out of ' + totalMatches
    );

    if (totalMatches > 0 && pendingMatches === 0) {
      // All matches in round complete
      if (totalRounds > 0 && match.round_number >= totalRounds) {
        // Before completing, check no matches are still in_progress or ready
        // (same guard as double elimination — prevents premature crown).
        var activeCheckResult = nk.sqlQuery(
          `SELECT 1 FROM tournament_matches
           WHERE tournament_id = $1
             AND status IN ('in_progress', 'ready')
           LIMIT 1`,
          [match.tournament_id]
        );
        var activeCheckRows = Array.isArray(activeCheckResult) ? activeCheckResult : [];
        if (activeCheckRows.length > 0) {
          logger.info(
            'Delaying single-elimination completion: matches still active for tournament ' +
            match.tournament_id
          );
          return;
        }
        // Recovery runs without a reporting callback, so recover the champion
        // from the persisted final instead of completing with a null winner.
        if (!winnerParticipantId) {
          var finalResult = nk.sqlQuery(
            `SELECT winner_participant_id FROM tournament_matches
             WHERE tournament_id = $1 AND round_number = $2
               AND bracket_type = 'winners'
               AND status IN ('completed', 'bye', 'forfeit')
               AND winner_participant_id IS NOT NULL
             LIMIT 1`,
            [match.tournament_id, totalRounds]
          );
          var finalRows = Array.isArray(finalResult) ? finalResult : [];
          winnerParticipantId = finalRows.length > 0 ? finalRows[0].winner_participant_id : null;
        }

        // Tournament complete
        completeTournament(nk, logger, match.tournament_id, winnerParticipantId, rewards, strict);
      } else {
        // Advance to next round
        advanceWinnersToNextRound(nk, logger, match, strict);
      }
    }

  } catch (error) {
    if (strict) throw error;
    logger.error('Error checking round completion: ' + error);
  } finally {
    releaseRuntimeLock(nk, logger, lock);
  }
}

// A substitute owns this slot while its feeder still points to the player
// who left. A corrected feeder is free to assign a different participant.
function tournamentSlotParticipant(match: any, slot: 1 | 2, feeder: string | null): string | null {
  if (!match || !feeder) return feeder;
  var original = slot === 1 ? match.replaced_player1_participant_id : match.replaced_player2_participant_id;
  var assigned = slot === 1 ? match.player1_participant_id : match.player2_participant_id;
  return original === feeder && assigned ? assigned : feeder;
}

export function advanceWinnersToNextRound(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger,
  match: any,
  strict = false
): void {
  var nextRound = match.round_number + 1;
  var lockKey =
    'tournament_winners_advance:' +
    match.tournament_id + ':' +
    String(nextRound) + ':' +
    String(match.bracket_type || 'winners');
  var lock = tryAcquireTournamentLock(nk, logger, lockKey, 120000);
  if (!lock) {
    if (strict) throw new Error('Tournament progression is busy; retry required');
    logger.info('Winners advance lock busy, skipping duplicate advance: ' + lockKey);
    return;
  }
  try {
    // Update tournament current round
    nk.sqlExec(
      `UPDATE tournaments
       SET current_round = CASE WHEN current_round < $1 THEN $1 ELSE current_round END,
           updated_at = NOW()
       WHERE id = $2
         AND status IN ('in_progress', 'paused')`,
      [nextRound, match.tournament_id]
    );

    // Get all winners from the completed round
    var winnersResult = nk.sqlQuery(
      `SELECT tm.match_number, tm.winner_participant_id
       FROM tournament_matches tm
       WHERE tm.tournament_id = $1 AND tm.round_number = $2 AND tm.bracket_type = $3
       AND tm.status IN ('completed', 'bye', 'forfeit')
       ORDER BY tm.match_number ASC`,
      [match.tournament_id, match.round_number, match.bracket_type || 'winners']
    );
    var winners = Array.isArray(winnersResult) ? winnersResult : [];

    logger.debug('Evaluating winners advancement from round ' + match.round_number + ' to round ' + nextRound + ' with ' + winners.length + ' winners');
    var changedMatches = 0;

    var shouldCheckAutoAdvancedNextRound = false;
    var autoAdvancedWinnerForNextRound: string | null = null;

    // Pair winners for next round (match 1&2 winners -> next round match 1, etc.)
    for (var w = 0; w < winners.length; w += 2) {
      var nextMatchNumber = Math.ceil((w + 1) / 2);
      var player1Winner = winners[w]?.winner_participant_id || null;
      var player2Winner = winners[w + 1]?.winner_participant_id || null;

      // Handle byes - if only one player, they win automatically
      var nextStatus = 'pending';
      var autoWinner: string | null = null;
      if (player1Winner && player2Winner) {
        nextStatus = 'ready';
      } else if (player1Winner || player2Winner) {
        nextStatus = 'bye';
        autoWinner = player1Winner || player2Winner;
      } else {
        nextStatus = 'bye';
      }

      // Check if next round match exists
      var existingMatch = nk.sqlQuery(
        `SELECT id, status, player1_participant_id, player2_participant_id, winner_participant_id, operations_revision,
                replaced_player1_participant_id, replaced_player2_participant_id
         FROM tournament_matches
         WHERE tournament_id = $1 AND round_number = $2 AND match_number = $3 AND bracket_type = $4`,
        [match.tournament_id, nextRound, nextMatchNumber, match.bracket_type || 'winners']
      );
      var matchChanged = false;

      if (Array.isArray(existingMatch) && existingMatch.length > 0) {
        var existing = existingMatch[0];
        player1Winner = tournamentSlotParticipant(existing, 1, player1Winner);
        player2Winner = tournamentSlotParticipant(existing, 2, player2Winner);
        if (autoWinner) autoWinner = player1Winner || player2Winner;
        var existingStatus = String(existing.status || '');
        if (['in_progress','completed','forfeit','tiebreak_pending'].indexOf(existingStatus) >= 0) {
          logger.debug(
            'Skipping winners advancement overwrite for active/completed match ' +
            existing.id +
            ' status=' +
            existingStatus
          );
          continue;
        }

        var existingP1 = existing.player1_participant_id || null;
        var existingP2 = existing.player2_participant_id || null;
        var existingWinner = existing.winner_participant_id || null;
        if (
          existingP1 === player1Winner &&
          existingP2 === player2Winner &&
          existingWinner === autoWinner &&
          existingStatus === nextStatus
        ) {
          continue;
        }

        if (nextStatus === 'pending' && (existingStatus === 'ready' || existingStatus === 'bye')) {
          logger.debug(
            'Skipping winners advancement downgrade to pending for match ' +
            existing.id
          );
          continue;
        }

        // Compare again in SQL: a game or reviewed correction can start after
        // the snapshot above, while this pass is waiting on the event lock.
        var advanced = nk.sqlExec(
          `WITH ops_event_lock AS MATERIALIZED (SELECT id FROM tournaments WHERE id=$5 FOR UPDATE)
      UPDATE tournament_matches SET
           player1_participant_id = $1,
           player2_participant_id = $2,
           status = $3,
           winner_participant_id = $4,
           completed_at = CASE WHEN $3::VARCHAR = 'bye' THEN NOW() ELSE NULL END,
           ready_player1 = false,
           ready_player2 = false,
           ready_at = CASE WHEN $3::VARCHAR = 'ready' THEN NOW() ELSE NULL END,
           nakama_match_id = CASE WHEN $3::VARCHAR IN ('ready', 'pending') THEN NULL ELSE nakama_match_id END,
           started_at = CASE WHEN $3::VARCHAR IN ('ready', 'pending') THEN NULL ELSE started_at END,
           spectator_count = CASE WHEN $3::VARCHAR IN ('ready', 'pending') THEN 0 ELSE spectator_count END,
           last_activity_at = CASE WHEN $3::VARCHAR IN ('ready', 'pending') THEN NOW() ELSE last_activity_at END
           WHERE tournament_matches.tournament_id IN(SELECT id FROM ops_event_lock) AND tournament_id = $5 AND round_number = $6 AND match_number = $7 AND bracket_type = $8
             AND status=$9 AND status NOT IN('in_progress','completed','forfeit','tiebreak_pending') AND operations_revision=$10`,
          [player1Winner, player2Winner, nextStatus, autoWinner, match.tournament_id, nextRound, nextMatchNumber, match.bracket_type || 'winners', existingStatus, Number(existing.operations_revision) || 0]
        );
        if (!advanced.rowsAffected) throw new Error('Match changed during winners advancement; retry required');
        matchChanged = true;
      } else {
        // Create new match (shouldn't happen if bracket was generated correctly)
        var fallbackBestOf = getBestOfForTournamentMatch(nk, match.tournament_id, match.bracket_type || 'winners', nextRound);
        nk.sqlExec(
          `INSERT INTO tournament_matches (tournament_id, round_number, match_number, bracket_type,
                                           player1_participant_id, player2_participant_id, status,
                                           winner_participant_id, completed_at, best_of,
                                           ready_player1, ready_player2, ready_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, CASE WHEN $7::VARCHAR = 'bye' THEN NOW() ELSE NULL END, $9,
                   false, false, CASE WHEN $7::VARCHAR = 'ready' THEN NOW() ELSE NULL END)`,
          [match.tournament_id, nextRound, nextMatchNumber, match.bracket_type || 'winners',
           player1Winner, player2Winner, nextStatus, autoWinner, fallbackBestOf]
        );
        matchChanged = true;
      }

      if (matchChanged) {
        changedMatches++;
      }

      if (matchChanged && nextStatus === 'bye' && autoWinner) {
        shouldCheckAutoAdvancedNextRound = true;
        autoAdvancedWinnerForNextRound = autoWinner;
      }

      // Send notifications to players for their next match
      if (matchChanged && nextStatus === 'ready' && player1Winner && player2Winner) {
        notifyPlayersOfNextMatch(nk, logger, match.tournament_id, player1Winner, player2Winner);
      }
    }

    if (changedMatches > 0) {
      broadcastTournamentBracketUpdate(nk, logger, match.tournament_id);
      logger.info(
        'Round ' +
        match.round_number +
        ' complete, advanced to round ' +
        nextRound +
        ' (matches updated=' +
        changedMatches +
        ')'
      );
    } else {
      logger.debug(
        'No winners advancement changes required for round ' +
        match.round_number +
        ' -> ' +
        nextRound
      );
    }

    // Evaluate bye-only progress only after every match in the next round has
    // been populated. Doing this inside the loop can advance from a partially
    // written round and strand later human participants behind pending
    // placeholders.
    if (!strict && shouldCheckAutoAdvancedNextRound && autoAdvancedWinnerForNextRound) {
      var nextMatch = {
        tournament_id: match.tournament_id,
        round_number: nextRound,
        match_number: 1,
        bracket_type: match.bracket_type || 'winners',
        total_rounds: match.total_rounds,
        format: match.format,
        bracket_size: match.bracket_size,
        rewards: match.rewards,
      };
      if (match.format === 'double_elimination') {
        logger.info('Auto-advanced bye in double elimination round ' + nextRound);
        advanceDoubleElimination(nk, logger, nextMatch, autoAdvancedWinnerForNextRound, null, true);
      } else {
        checkRoundCompletionAndAdvance(nk, logger, nextMatch, autoAdvancedWinnerForNextRound);
      }
    }

  } catch (error) {
    if (strict) throw error;
    logger.error('Error advancing winners to next round: ' + error);
  } finally {
    releaseRuntimeLock(nk, logger, lock);
  }
}

export function getLosersRoundMatchCount(bracketSize: number, roundNumber: number): number {
  if (!bracketSize || roundNumber <= 0) return 0;
  if (roundNumber % 2 === 1) {
    return Math.floor(bracketSize / Math.pow(2, (roundNumber + 3) / 2));
  }
  return Math.floor(bracketSize / Math.pow(2, (roundNumber / 2) + 1));
}

export function isRoundComplete(
  nk: nkruntime.Nakama,
  tournamentId: string,
  roundNumber: number,
  bracketType: string
): boolean {
  // Count both total matches and pending matches. Pending empty placeholders
  // are not complete; they mean the round still needs population. Bye matches
  // with no winner are already resolved empty slots and do not block progress.
  var roundCheck = nk.sqlQuery(
    `SELECT COUNT(*) as total,
            SUM(CASE WHEN status NOT IN ('completed', 'bye', 'forfeit') THEN 1 ELSE 0 END) as pending
     FROM tournament_matches
     WHERE tournament_id = $1 AND round_number = $2 AND bracket_type = $3`,
    [tournamentId, roundNumber, bracketType]
  );
  var roundRows = Array.isArray(roundCheck) ? roundCheck : [];
  if (roundRows.length === 0) return false;
  var totalMatches = parseInt(roundRows[0].total) || 0;
  var pendingMatches = parseInt(roundRows[0].pending) || 0;
  return totalMatches > 0 && pendingMatches === 0;
}

export function getWinnersFromRound(
  nk: nkruntime.Nakama,
  tournamentId: string,
  roundNumber: number,
  bracketType: string
): string[] {
  var result = nk.sqlQuery(
    `SELECT match_number, winner_participant_id
     FROM tournament_matches
     WHERE tournament_id = $1 AND round_number = $2 AND bracket_type = $3
       AND status IN ('completed', 'bye', 'forfeit')
     ORDER BY match_number ASC`,
    [tournamentId, roundNumber, bracketType]
  );
  var rows = Array.isArray(result) ? result : [];
  var winners: string[] = [];
  for (var i = 0; i < rows.length; i++) {
    // Push null for NULL winners to preserve bracket slot positions.
    // Skipping nulls (e.g. double-forfeit) would misalign all subsequent
    // pairings in populateLosersRound, routing wrong participants into
    // losers bracket matches.
    winners.push(rows[i].winner_participant_id || null);
  }
  return winners;
}

export function getLosersFromWinnersRound(
  nk: nkruntime.Nakama,
  tournamentId: string,
  roundNumber: number
): string[] {
  var result = nk.sqlQuery(
    `SELECT match_number, player1_participant_id, player2_participant_id, winner_participant_id, status
     FROM tournament_matches
     WHERE tournament_id = $1 AND round_number = $2 AND bracket_type = 'winners'
       AND status IN ('completed', 'bye', 'forfeit')
     ORDER BY match_number ASC`,
    [tournamentId, roundNumber]
  );
  var rows = Array.isArray(result) ? result : [];
  var losers: string[] = [];
  for (var i = 0; i < rows.length; i++) {
    var row = rows[i];
    if (row.status === 'bye') {
      // Bye matches have no loser — push null to preserve slot position.
      losers.push(null as any);
      continue;
    }
    // A departure must not introduce a new losers entrant, but an entrant
    // already routed there remains part of the immutable earlier pairing.
    if (row.winner_participant_id === row.player1_participant_id) {
      var loser2 = row.player2_participant_id || null;
      if (loser2) {
        var status2 = nk.sqlQuery(`SELECT status, EXISTS(SELECT 1 FROM tournament_matches m
          WHERE m.tournament_id=p.tournament_id AND m.bracket_type='losers'
            AND p.id IN(m.player1_participant_id,m.player2_participant_id,
                        m.replaced_player1_participant_id,m.replaced_player2_participant_id)) AS entered_losers
          FROM tournament_participants p WHERE id = $1`, [loser2]);
        if (Array.isArray(status2) && status2.length &&
            status2[0].entered_losers !== true && (status2[0].status === 'disqualified' || status2[0].status === 'forfeited')) loser2 = null;
      }
      losers.push(loser2);
    } else if (row.winner_participant_id === row.player2_participant_id) {
      var loser1 = row.player1_participant_id || null;
      if (loser1) {
        var status1 = nk.sqlQuery(`SELECT status, EXISTS(SELECT 1 FROM tournament_matches m
          WHERE m.tournament_id=p.tournament_id AND m.bracket_type='losers'
            AND p.id IN(m.player1_participant_id,m.player2_participant_id,
                        m.replaced_player1_participant_id,m.replaced_player2_participant_id)) AS entered_losers
          FROM tournament_participants p WHERE id = $1`, [loser1]);
        if (Array.isArray(status1) && status1.length &&
            status1[0].entered_losers !== true && (status1[0].status === 'disqualified' || status1[0].status === 'forfeited')) loser1 = null;
      }
      losers.push(loser1);
    } else {
      // Unresolved winner (NULL or neither player) — push null to preserve slot.
      losers.push(null as any);
    }
  }
  return losers;
}

export function populateLosersRound(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger,
  tournamentId: string,
  bracketSize: number,
  totalRounds: number,
  roundNumber: number
): boolean {
  var matchesInRound = getLosersRoundMatchCount(bracketSize, roundNumber);
  if (matchesInRound <= 0) return false;

  var ready = false;
  if (roundNumber === 1) {
    ready = isRoundComplete(nk, tournamentId, 1, 'winners');
  } else if (roundNumber % 2 === 0) {
    var winnersRound = (roundNumber / 2) + 1;
    ready = isRoundComplete(nk, tournamentId, roundNumber - 1, 'losers') &&
      isRoundComplete(nk, tournamentId, winnersRound, 'winners');
  } else {
    ready = isRoundComplete(nk, tournamentId, roundNumber - 1, 'losers');
  }

  if (!ready) return false;

  var participants: Array<string | null> = [];

  if (roundNumber === 1) {
    var w1Losers = getLosersFromWinnersRound(nk, tournamentId, 1);
    for (var l = 0; l < w1Losers.length; l++) {
      participants.push(w1Losers[l]);
    }
  } else if (roundNumber % 2 === 0) {
    var winnersRoundNumber = (roundNumber / 2) + 1;
    var losersFromWinners = getLosersFromWinnersRound(nk, tournamentId, winnersRoundNumber);
    var winnersFromLosers = getWinnersFromRound(nk, tournamentId, roundNumber - 1, 'losers');
    var maxPairs = Math.max(winnersFromLosers.length, losersFromWinners.length);
    for (var p = 0; p < maxPairs; p++) {
      participants.push(winnersFromLosers[p] || null);
      participants.push(losersFromWinners[p] || null);
    }
  } else {
    var winnersOnly = getWinnersFromRound(nk, tournamentId, roundNumber - 1, 'losers');
    for (var w = 0; w < winnersOnly.length; w++) {
      participants.push(winnersOnly[w]);
    }
  }

  var expectedSlots = matchesInRound * 2;
  while (participants.length < expectedSlots) {
    participants.push(null);
  }

  var updated = false;

  for (var matchNum = 1; matchNum <= matchesInRound; matchNum++) {
    var p1 = participants[(matchNum - 1) * 2] || null;
    var p2 = participants[(matchNum - 1) * 2 + 1] || null;
    var nextStatus = 'pending';
    var autoWinner: string | null = null;

    if (p1 && p2) {
      nextStatus = 'ready';
    } else if (p1 || p2) {
      nextStatus = 'bye';
      autoWinner = p1 || p2;
    } else {
      nextStatus = 'bye';
    }

    var existingMatch = nk.sqlQuery(
      `SELECT id, status, player1_participant_id, player2_participant_id, winner_participant_id, operations_revision,
              replaced_player1_participant_id, replaced_player2_participant_id
       FROM tournament_matches
       WHERE tournament_id = $1 AND round_number = $2 AND match_number = $3 AND bracket_type = 'losers'`,
      [tournamentId, roundNumber, matchNum]
    );
    var existingRows = Array.isArray(existingMatch) ? existingMatch : [];
    if (existingRows.length > 0) {
      var existingRow = existingRows[0];
      p1 = tournamentSlotParticipant(existingRow, 1, p1);
      p2 = tournamentSlotParticipant(existingRow, 2, p2);
      if (autoWinner) autoWinner = p1 || p2;
      var existingStatus = existingRow.status;
      // Never touch a match that is currently being played.
      if (existingStatus === 'in_progress') {
        continue;
      }
      // Accepted series are immutable here. A different pairing requires an
      // audited replay, never an automatic reset that discards its result.
      if (existingStatus === 'completed' || existingStatus === 'forfeit' || existingStatus === 'tiebreak_pending') {
        if (existingRow.player1_participant_id === p1 && existingRow.player2_participant_id === p2) continue;
        throw new Error('Accepted losers match has different participants; reviewed replay required');
      }
      if (existingRow.player1_participant_id === p1 &&
          existingRow.player2_participant_id === p2 &&
          existingRow.status === nextStatus) {
        continue;
      }
      var advanced = nk.sqlExec(
        `WITH ops_event_lock AS MATERIALIZED (SELECT id FROM tournaments WHERE id=(SELECT tournament_id FROM tournament_matches WHERE id=$5) FOR UPDATE)
      UPDATE tournament_matches SET
         player1_participant_id = $1,
         player2_participant_id = $2,
         status = $3,
         winner_participant_id = $4,
         completed_at = CASE WHEN $3::VARCHAR = 'bye' THEN NOW() ELSE NULL END,
         ready_at = CASE WHEN $3::VARCHAR = 'ready' THEN NOW() ELSE NULL END,
         nakama_match_id = CASE WHEN $3::VARCHAR IN ('ready', 'pending') THEN NULL ELSE nakama_match_id END,
         started_at = CASE WHEN $3::VARCHAR IN ('ready', 'pending') THEN NULL ELSE started_at END,
         spectator_count = CASE WHEN $3::VARCHAR IN ('ready', 'pending') THEN 0 ELSE spectator_count END,
         last_activity_at = NOW()
         WHERE tournament_matches.tournament_id IN(SELECT id FROM ops_event_lock) AND id = $5
           AND status=$6 AND status NOT IN('in_progress','completed','forfeit','tiebreak_pending') AND operations_revision=$7`,
        [p1, p2, nextStatus, autoWinner, existingRows[0].id, existingStatus, Number(existingRow.operations_revision) || 0]
      );
      if (!advanced.rowsAffected) throw new Error('Match changed during losers advancement; retry required');
    } else {
      var losersBestOf = getBestOfForTournamentMatch(nk, tournamentId, 'losers', roundNumber);
      nk.sqlExec(
        `INSERT INTO tournament_matches (tournament_id, round_number, match_number, bracket_type,
                                         player1_participant_id, player2_participant_id, status,
                                         winner_participant_id, completed_at, best_of,
                                         ready_at, ready_player1, ready_player2)
         VALUES ($1, $2, $3, 'losers', $4, $5, $6, $7,
                 CASE WHEN $6::VARCHAR = 'bye' THEN NOW() ELSE NULL END, $8,
                 CASE WHEN $6::VARCHAR = 'ready' THEN NOW() ELSE NULL END, false, false)`,
        [tournamentId, roundNumber, matchNum, p1, p2, nextStatus, autoWinner, losersBestOf]
      );
    }
    updated = true;

    if (nextStatus === 'ready' && p1 && p2) {
      notifyPlayersOfNextMatch(nk, logger, tournamentId, p1, p2);
    }
  }

  if (updated) {
    broadcastTournamentBracketUpdate(nk, logger, tournamentId);
  }
  return updated;
}

export function tryPopulateLosersRounds(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger,
  tournamentId: string,
  bracketSize: number,
  totalRounds: number
): void {
  var totalLosersRounds = Math.max(0, (totalRounds - 1) * 2);
  var madeProgress = true;
  var safety = 0;
  while (madeProgress && safety < totalLosersRounds + 1) {
    madeProgress = false;
    for (var round = 1; round <= totalLosersRounds; round++) {
      if (populateLosersRound(nk, logger, tournamentId, bracketSize, totalRounds, round)) {
        madeProgress = true;
      }
    }
    safety++;
  }
}

export function tryCreateGrandFinal(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger,
  tournamentId: string,
  totalRounds: number
): void {
  var totalLosersRounds = Math.max(0, (totalRounds - 1) * 2);
  if (!isRoundComplete(nk, tournamentId, totalRounds, 'winners')) return;
  if (!isRoundComplete(nk, tournamentId, totalLosersRounds, 'losers')) return;

  // Defence: ensure no lower losers rounds are still waiting on matches.
  // The last-round check alone can pass while earlier rounds still have
  // 'ready' or 'pending' matches (e.g. when the bracket populates slowly
  // after a fast all-bot winners bracket).
  var unfinishedLosersResult = nk.sqlQuery(
    `SELECT 1 FROM tournament_matches
     WHERE tournament_id = $1
       AND bracket_type = 'losers'
       AND status IN ('ready', 'in_progress', 'pending')
     LIMIT 1`,
    [tournamentId]
  );
  var unfinishedRows = Array.isArray(unfinishedLosersResult) ? unfinishedLosersResult : [];
  if (unfinishedRows.length > 0) {
    logger.info(
      'Delaying grand final creation: losers bracket has unfinished matches for tournament ' + tournamentId
    );
    return;
  }

  var winnersFinal = nk.sqlQuery(
    `SELECT winner_participant_id FROM tournament_matches
     WHERE tournament_id = $1 AND round_number = $2 AND bracket_type = 'winners'
       AND status IN ('completed', 'bye', 'forfeit')
     ORDER BY match_number ASC LIMIT 1`,
    [tournamentId, totalRounds]
  );
  // The last losers round is authoritative. Searching earlier rounds can
  // resurrect a player who later departed or lost in an empty final branch.
  var losersFinal = nk.sqlQuery(
    `SELECT winner_participant_id FROM tournament_matches
     WHERE tournament_id = $1 AND round_number = $2 AND bracket_type = 'losers'
       AND status IN ('completed', 'bye', 'forfeit')
     ORDER BY match_number ASC LIMIT 1`,
    [tournamentId, totalLosersRounds]
  );
  var winnersRows = Array.isArray(winnersFinal) ? winnersFinal : [];
  var losersRows = Array.isArray(losersFinal) ? losersFinal : [];
  if (!winnersRows.length || !losersRows.length) return;
  var grandFinalResult = nk.sqlQuery(
    `SELECT id, status, player1_participant_id, player2_participant_id, winner_participant_id, operations_revision,
            replaced_player1_participant_id, replaced_player2_participant_id
     FROM tournament_matches
     WHERE tournament_id = $1 AND bracket_type = 'grand_final'
     ORDER BY round_number ASC, match_number ASC LIMIT 1`,
    [tournamentId]
  );
  var grandRows = Array.isArray(grandFinalResult) ? grandFinalResult : [];
  var winnerParticipantId = tournamentSlotParticipant(grandRows[0], 1, winnersRows[0].winner_participant_id || null);
  var loserParticipantId = tournamentSlotParticipant(grandRows[0], 2, losersRows[0].winner_participant_id || null);
  var eligible = nk.sqlQuery(`SELECT id FROM tournament_participants WHERE tournament_id=$1
    AND id IN($2::uuid,$3::uuid) AND status IN('active','winner')`,
    [tournamentId,winnerParticipantId,loserParticipantId]);
  var eligibleIds = (Array.isArray(eligible) ? eligible : []).map(function(p: any) { return p.id; });
  if (eligibleIds.indexOf(winnerParticipantId) < 0) winnerParticipantId = null;
  if (eligibleIds.indexOf(loserParticipantId) < 0) loserParticipantId = null;
  var finalStatus = winnerParticipantId && loserParticipantId ? 'ready' : 'bye';
  var finalWinner = finalStatus === 'bye' ? winnerParticipantId || loserParticipantId : null;

  if (grandRows.length > 0) {
    if (['completed','forfeit','tiebreak_pending','in_progress'].indexOf(grandRows[0].status) >= 0) {
      return;
    }
    if (grandRows[0].player1_participant_id === winnerParticipantId &&
        grandRows[0].player2_participant_id === loserParticipantId &&
        grandRows[0].status === finalStatus && grandRows[0].winner_participant_id === finalWinner) {
      return;
    }
    var advanced = nk.sqlExec(
      `WITH ops_event_lock AS MATERIALIZED (SELECT id FROM tournaments WHERE id=(SELECT tournament_id FROM tournament_matches WHERE id=$3) FOR UPDATE)
      UPDATE tournament_matches SET
       player1_participant_id = $1,
       player2_participant_id = $2,
       status = $6,
       winner_participant_id = $7,
       completed_at = CASE WHEN $6::varchar='bye' THEN NOW() ELSE NULL END,
       ready_player1 = false,
       ready_player2 = false,
       ready_at = CASE WHEN $6::varchar='ready' THEN NOW() ELSE NULL END,
       nakama_match_id = NULL,
       started_at = NULL,
       spectator_count = 0,
       last_activity_at = NOW()
       WHERE tournament_matches.tournament_id IN(SELECT id FROM ops_event_lock) AND id = $3
         AND status=$4 AND status NOT IN('in_progress','completed','forfeit','tiebreak_pending') AND operations_revision=$5`,
      [winnerParticipantId, loserParticipantId, grandRows[0].id, grandRows[0].status, Number(grandRows[0].operations_revision) || 0, finalStatus, finalWinner]
    );
    if (!advanced.rowsAffected) throw new Error('Match changed during final advancement; retry required');
  } else {
    var grandFinalBestOf = getBestOfForTournamentMatch(nk, tournamentId, 'grand_final', 1);
    nk.sqlExec(
      `INSERT INTO tournament_matches (tournament_id, round_number, match_number, bracket_type,
                                       player1_participant_id, player2_participant_id, status, best_of,
                                       ready_player1, ready_player2, ready_at,winner_participant_id,completed_at)
       VALUES ($1, $2, 1, 'grand_final', $3, $4, $6, $5, false, false, CASE WHEN $6::varchar='ready' THEN NOW() END,$7,CASE WHEN $6::varchar='bye' THEN NOW() END)`,
      [tournamentId, totalRounds + totalLosersRounds + 1, winnerParticipantId, loserParticipantId, grandFinalBestOf,finalStatus,finalWinner]
    );
  }

  if (winnerParticipantId && loserParticipantId) notifyPlayersOfNextMatch(nk, logger, tournamentId, winnerParticipantId, loserParticipantId);
  broadcastTournamentBracketUpdate(nk, logger, tournamentId);
}

export function createGrandFinalReset(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger,
  tournamentId: string,
  totalRounds: number,
  winnerParticipantId: string | null,
  loserParticipantId: string | null
): void {
  if (!winnerParticipantId || !loserParticipantId) return;

  var totalLosersRounds = Math.max(0, (totalRounds - 1) * 2);
  var existingReset = nk.sqlQuery(
    `SELECT id, status, player1_participant_id, player2_participant_id, operations_revision,
            replaced_player1_participant_id, replaced_player2_participant_id
     FROM tournament_matches
     WHERE tournament_id = $1 AND bracket_type = 'grand_final' AND match_number = 2
     LIMIT 1`,
    [tournamentId]
  );
  var resetRows = Array.isArray(existingReset) ? existingReset : [];
  winnerParticipantId = tournamentSlotParticipant(resetRows[0], 1, winnerParticipantId);
  loserParticipantId = tournamentSlotParticipant(resetRows[0], 2, loserParticipantId);
  if (!winnerParticipantId || !loserParticipantId) return;

  if (resetRows.length === 0) {
    var resetBestOf = getBestOfForTournamentMatch(nk, tournamentId, 'grand_final', totalRounds + totalLosersRounds + 2);
    nk.sqlExec(
      `INSERT INTO tournament_matches (tournament_id, round_number, match_number, bracket_type,
                                       player1_participant_id, player2_participant_id, status, best_of,
                                       ready_player1, ready_player2, ready_at)
       VALUES ($1, $2, 2, 'grand_final', $3, $4, 'ready', $5, false, false, NOW())`,
      [tournamentId, totalRounds + totalLosersRounds + 2, winnerParticipantId, loserParticipantId, resetBestOf]
    );
  } else {
    if (['completed','forfeit','tiebreak_pending','in_progress'].indexOf(resetRows[0].status) >= 0) {
      return;
    }
    if (resetRows[0].player1_participant_id === winnerParticipantId &&
        resetRows[0].player2_participant_id === loserParticipantId &&
        resetRows[0].status === 'ready') {
      return;
    }
    var advanced = nk.sqlExec(
      `WITH ops_event_lock AS MATERIALIZED (SELECT id FROM tournaments WHERE id=(SELECT tournament_id FROM tournament_matches WHERE id=$3) FOR UPDATE)
      UPDATE tournament_matches SET
       player1_participant_id = $1,
       player2_participant_id = $2,
       status = 'ready',
       ready_player1 = false,
       ready_player2 = false,
       ready_at = NOW(),
       nakama_match_id = NULL,
       started_at = NULL,
       spectator_count = 0,
       last_activity_at = NOW()
       WHERE tournament_matches.tournament_id IN(SELECT id FROM ops_event_lock) AND id = $3
         AND status=$4 AND status NOT IN('in_progress','completed','forfeit','tiebreak_pending') AND operations_revision=$5`,
      [winnerParticipantId, loserParticipantId, resetRows[0].id, resetRows[0].status, Number(resetRows[0].operations_revision) || 0]
    );
    if (!advanced.rowsAffected) throw new Error('Match changed during final advancement; retry required');
  }

  notifyPlayersOfNextMatch(nk, logger, tournamentId, winnerParticipantId, loserParticipantId);
  broadcastTournamentBracketUpdate(nk, logger, tournamentId);
}

export function advanceDoubleElimination(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger,
  match: any,
  winnerParticipantId: string | null,
  loserParticipantId: string | null,
  shouldResetGrandFinal: boolean,
  strict = false
): void {
  var lockKey = 'tournament_double_advance:' + match.tournament_id;
  var lock = tryAcquireTournamentLock(nk, logger, lockKey, 120000);
  if (!lock) {
    if (strict) throw new Error('Tournament progression is busy; retry required');
    logger.info('Double elimination advance lock busy, skipping duplicate advance: ' + match.tournament_id);
    return;
  }
  try {
    var statusResult = nk.sqlQuery(
      `SELECT status FROM tournaments WHERE id = $1`,
      [match.tournament_id]
    );
    var statusRows = Array.isArray(statusResult) ? statusResult : [];
    if (statusRows.length === 0) return;
    if (statusRows[0].status !== 'in_progress') {
      logger.info(
        'Skipping double elimination advance because tournament is not in progress: ' +
        match.tournament_id + ' status=' + statusRows[0].status
      );
      return;
    }

  var bracketSize = parseInt(match.bracket_size) || 0;
  var totalRounds = parseInt(match.total_rounds) || 0;
  if (!bracketSize || !totalRounds) {
    return;
  }

  if (match.bracket_type === 'grand_final') {
    if (shouldResetGrandFinal) {
      createGrandFinalReset(nk, logger, match.tournament_id, totalRounds, winnerParticipantId, loserParticipantId);
      return;
    }
    // Before completing, ensure the losers bracket is fully resolved.
    // Otherwise a fast all-bot winners bracket can crown a champion while
    // human players are still waiting for losers matches.
    tryPopulateLosersRounds(nk, logger, match.tournament_id, bracketSize, totalRounds);
    autoResolveReadyBotMatches(nk, logger, match.tournament_id);
    var remainingLosersResult = nk.sqlQuery(
      `SELECT 1 FROM tournament_matches
       WHERE tournament_id = $1
         AND bracket_type = 'losers'
         AND status IN ('ready', 'in_progress', 'pending')
       LIMIT 1`,
      [match.tournament_id]
    );
    var remainingRows = Array.isArray(remainingLosersResult) ? remainingLosersResult : [];
    if (remainingRows.length > 0) {
      logger.info(
        'Delaying tournament completion: losers bracket still has ' +
        'unresolved matches for tournament ' + match.tournament_id
      );
      return;
    }
    completeTournament(nk, logger, match.tournament_id, winnerParticipantId, match.rewards, strict);
    return;
  }

  if (match.bracket_type === 'winners') {
    if (match.round_number < totalRounds && isRoundComplete(nk, match.tournament_id, match.round_number, 'winners')) {
      advanceWinnersToNextRound(nk, logger, match, strict);
    }
  }

  tryPopulateLosersRounds(nk, logger, match.tournament_id, bracketSize, totalRounds);
  tryCreateGrandFinal(nk, logger, match.tournament_id, totalRounds);
  } finally {
    releaseRuntimeLock(nk, logger, lock);
  }
}

export function runInitialTournamentProgressionPass(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger,
  tournamentId: string,
  strict = false
): void {
  var lockKey = 'tournament_initial_progress:' + tournamentId;
  var lock = tryAcquireTournamentLock(nk, logger, lockKey, 120000);
  if (!lock) {
    if (strict) throw new Error('Tournament progression is busy; retry required');
    logger.debug('Initial tournament progression lock busy, skipping duplicate pass: ' + tournamentId);
    return;
  }

  try {
    var metaResult = nk.sqlQuery(
      `SELECT id, status, format, bracket_size, total_rounds, rewards, grand_final_reset
       FROM tournaments
       WHERE id = $1`,
      [tournamentId]
    );
    var metaRows = Array.isArray(metaResult) ? metaResult : [];
    if (metaRows.length === 0) {
      if (strict) throw new Error('Tournament not found');
      logger.warn('Initial progression skipped: tournament not found ' + tournamentId);
      return;
    }

    var meta = metaRows[0];
    if (meta.status !== 'in_progress') {
      if (strict && meta.status !== 'completed' && meta.status !== 'cancelled') throw new Error('Progression deferred until event resumes');
      logger.info(
        'Initial progression skipped because tournament is not in progress: ' +
        tournamentId +
        ' status=' +
        meta.status
      );
      return;
    }

    var abandoned = nk.sqlQuery(`SELECT cancel_empty_legacy_tournament($1) AS cancelled`, [tournamentId]);
    if (Array.isArray(abandoned) && abandoned.length && abandoned[0].cancelled === true) return;

    var bracketSize = parseInt(meta.bracket_size) || 0;
    var totalRounds = parseInt(meta.total_rounds) || 0;

    if (!bracketSize) {
      if (strict) throw new Error('Tournament bracket size is missing');
      logger.warn(
        'Initial progression skipped: bracket_size is missing for ' + tournamentId
      );
      return;
    }

    // Auto-recover: if total_rounds is NULL but bracket_size is set,
    // compute it and fix the DB instead of skipping the tournament.
    if (!totalRounds) {
      totalRounds = Math.ceil(Math.log2(bracketSize));
      if (totalRounds < 1) {
        totalRounds = 1;
      }
      nk.sqlExec(
        `UPDATE tournaments SET total_rounds = $1, updated_at = NOW()
         WHERE id = $2 AND total_rounds IS NULL`,
        [totalRounds, tournamentId]
      );
      logger.info(
        'Fixed NULL total_rounds for tournament ' + tournamentId +
        ': computed ' + totalRounds + ' from bracket_size=' + bracketSize
      );
    }

    var summaryResult = nk.sqlQuery(
      `SELECT bracket_type, status, COUNT(*)::int as count
       FROM tournament_matches
       WHERE tournament_id = $1
       GROUP BY bracket_type, status`,
      [tournamentId]
    );
    var summaryRows = Array.isArray(summaryResult) ? summaryResult : [];
    var beforeCounts: {[key: string]: number} = {};
    for (var i = 0; i < summaryRows.length; i++) {
      var summaryKey = String(summaryRows[i].bracket_type || 'winners') + ':' + String(summaryRows[i].status || '');
      beforeCounts[summaryKey] = Number(summaryRows[i].count) || 0;
    }
    logger.info(
      'Running initial tournament progression pass for ' +
      tournamentId +
      ' (format=' +
      meta.format +
      ', rounds=' +
      totalRounds +
      ', bracketSize=' +
      bracketSize +
      ', before=' +
      JSON.stringify(beforeCounts) +
      ')'
    );

    if (meta.format === 'double_elimination') {
      for (var winnersRound = 1; winnersRound < totalRounds; winnersRound++) {
        if (!isRoundComplete(nk, tournamentId, winnersRound, 'winners')) {
          break;
        }
        advanceWinnersToNextRound(
          nk,
          logger,
          {
            tournament_id: tournamentId,
            round_number: winnersRound,
            bracket_type: 'winners',
            total_rounds: totalRounds,
            format: meta.format,
            bracket_size: bracketSize,
            rewards: meta.rewards,
          },
          strict
        );
      }
      tryPopulateLosersRounds(nk, logger, tournamentId, bracketSize, totalRounds);
      tryCreateGrandFinal(nk, logger, tournamentId, totalRounds);

      // A completed first final may still need its reset: the result is saved
      // before advancement acquires its lock. Reconstruct that next step when
      // contention or a failed callback left no reset row behind.
      var pendingResetResult = nk.sqlQuery(
        `SELECT id FROM tournament_matches
         WHERE tournament_id = $1
           AND bracket_type = 'grand_final'
           AND match_number >= 2
           AND status IN ('pending', 'ready', 'in_progress')
           AND (status <> 'pending' OR player1_participant_id IS NOT NULL OR player2_participant_id IS NOT NULL)
         LIMIT 1`,
        [tournamentId]
      );
      var pendingResetRows = Array.isArray(pendingResetResult) ? pendingResetResult : [];
      if (pendingResetRows.length === 0) {
        var grandFinalRowsResult = nk.sqlQuery(
          `SELECT winner_participant_id, match_number, player1_participant_id, player2_participant_id,
             EXISTS(SELECT 1 FROM tournament_participants p WHERE p.id=player1_participant_id AND p.status='active') AS player1_continues
           FROM tournament_matches
           WHERE tournament_id = $1
             AND bracket_type = 'grand_final'
             AND status IN ('completed','bye','forfeit')
             AND winner_participant_id IS NOT NULL
           ORDER BY match_number DESC, round_number DESC
           LIMIT 1`,
          [tournamentId]
        );
        var grandFinalRows = Array.isArray(grandFinalRowsResult) ? grandFinalRowsResult : [];
        if (grandFinalRows.length > 0 && grandFinalRows[0].winner_participant_id) {
          var grandFinal = grandFinalRows[0];
          // GF1 always places the undefeated winners champion in player 1.
          // A player-2 win gives that champion their first loss, requiring GF2.
          var needsReset = meta.grand_final_reset === true
            && Number(grandFinal.match_number) === 1
            && !!grandFinal.player1_participant_id
            && !!grandFinal.player2_participant_id
            && grandFinal.player1_continues === true
            && grandFinal.winner_participant_id === grandFinal.player2_participant_id;
          if (needsReset) {
            // Share normal advancement's lock. If it is still busy, leave the
            // event active and retry next cycle rather than crown GF1's winner.
            advanceDoubleElimination(
              nk,
              logger,
              {
                tournament_id: tournamentId,
                bracket_type: 'grand_final',
                bracket_size: bracketSize,
                total_rounds: totalRounds,
              },
              grandFinal.winner_participant_id,
              grandFinal.player1_participant_id,
              true,
              strict
            );
          } else {
            completeTournament(nk, logger, tournamentId, grandFinal.winner_participant_id, meta.rewards, strict);
          }
        }
      }
    } else {
      // Results saved during a pause (or before a lost advancement lock) can
      // belong to any round, including an already completed final.
      for (var singleRound = 1; singleRound <= totalRounds; singleRound++) {
        if (!isRoundComplete(nk, tournamentId, singleRound, 'winners')) break;
        checkRoundCompletionAndAdvance(
          nk,
          logger,
          {
            tournament_id: tournamentId,
            round_number: singleRound,
            bracket_type: 'winners',
            total_rounds: totalRounds,
            format: meta.format,
            rewards: meta.rewards,
          },
          null,
          strict
        );
      }
    }

    var afterResult = nk.sqlQuery(
      `SELECT bracket_type, status, COUNT(*)::int as count
       FROM tournament_matches
       WHERE tournament_id = $1
       GROUP BY bracket_type, status`,
      [tournamentId]
    );
    var afterRows = Array.isArray(afterResult) ? afterResult : [];
    var afterCounts: {[key: string]: number} = {};
    for (var j = 0; j < afterRows.length; j++) {
      var afterKey = String(afterRows[j].bracket_type || 'winners') + ':' + String(afterRows[j].status || '');
      afterCounts[afterKey] = Number(afterRows[j].count) || 0;
    }

    logger.info(
      'Initial tournament progression pass completed for ' +
      tournamentId +
      ' (after=' +
      JSON.stringify(afterCounts) +
      ')'
    );

    if (JSON.stringify(beforeCounts) === JSON.stringify(afterCounts)) {
      logger.debug('Progression is up to date; waiting on matches for tournament ' + tournamentId);
    }
  } catch (error) {
    if (strict) throw error;
    logger.error('Failed initial tournament progression pass for ' + tournamentId + ': ' + error);
  } finally {
    releaseRuntimeLock(nk, logger, lock);
  }
}

export function runTournamentMaintenanceCycle(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger,
  tournamentId: string,
  maxCycles?: number
): number {
  var lockKey = 'tournament_maintenance:' + tournamentId;
  var lock = tryAcquireTournamentLock(nk, logger, lockKey, TOURNAMENT_LOCK_LEASE_MS);
  if (!lock) {
    logger.info('Tournament maintenance lock busy, skipping duplicate cycle: ' + tournamentId);
    return 0;
  }

  var cycles = Number(maxCycles) || 16;
  if (cycles < 1) cycles = 1;
  if (cycles > 64) cycles = 64;
  var totalResolved = 0;

  try {
    for (var cycle = 0; cycle < cycles; cycle++) {
      runInitialTournamentProgressionPass(nk, logger, tournamentId);
      if (!refreshTournamentLock(nk, logger, lock)) {
        logger.warn(
          'Tournament maintenance lock refresh failed after progression for tournament ' +
          tournamentId +
          '; ending this cycle before the lease can overlap.'
        );
        break;
      }
      var resolved = autoResolveReadyBotMatches(nk, logger, tournamentId, 32);
      totalResolved += resolved;
      if (!refreshTournamentLock(nk, logger, lock)) {
        logger.warn(
          'Tournament maintenance lock refresh failed after bot resolution for tournament ' +
          tournamentId +
          '; ending this cycle before the lease can overlap.'
        );
        break;
      }

      if (resolved > 0) {
        runInitialTournamentProgressionPass(nk, logger, tournamentId);
        continue;
      }

      break;
    }

    if (totalResolved > 0) {
      logger.info(
        'Tournament maintenance cycle resolved ' +
        totalResolved +
        ' bot/stale matches for tournament ' +
        tournamentId
      );
    }
  } catch (error) {
    logger.error('Tournament maintenance cycle failed for ' + tournamentId + ': ' + error);
  } finally {
    releaseRuntimeLock(nk, logger, lock);
  }

  return totalResolved;
}

export function recoverTournamentFinalizations(nk: nkruntime.Nakama, logger: nkruntime.Logger): void {
  try {
    var result = nk.sqlQuery(`SELECT t.id, t.rewards,
      (SELECT p.id FROM tournament_participants p WHERE p.tournament_id = t.id AND p.status = 'winner' LIMIT 1) AS winner_participant_id
      FROM tournaments t WHERE t.status = 'completed' AND t.finalization_completed_at IS NULL
      ORDER BY t.finalization_attempted_at ASC NULLS FIRST, t.completed_at ASC LIMIT 25`, []);
    var pending = Array.isArray(result) ? result : [];
    for (var i = 0; i < pending.length; i++) {
      completeTournament(nk, logger, pending[i].id, pending[i].winner_participant_id || null, pending[i].rewards);
    }
  } catch (error) { logger.warn('Tournament finalization recovery unavailable: ' + error); }
}

export function completeTournament(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger,
  tournamentId: string,
  winnerParticipantId: string | null,
  rewards: any,
  strict = false
): void {
  var lockKey = 'tournament_complete:' + tournamentId;
  var lock = tryAcquireTournamentLock(nk, logger, lockKey, 120000);
  if (!lock) {
    if (strict) throw new Error('Tournament progression is busy; retry required');
    logger.info('Tournament completion lock busy, skipping duplicate completion: ' + tournamentId);
    return;
  }
  try {
    logger.info('Completing tournament: ' + tournamentId);

    var tournamentResult = nk.sqlQuery(
      `SELECT status, winner_id FROM tournaments WHERE id = $1`,
      [tournamentId]
    );
    var tournamentRows = Array.isArray(tournamentResult) ? tournamentResult : [];
    if (tournamentRows.length === 0) {
      logger.warn('Tournament not found while completing: ' + tournamentId);
      return;
    }
    var tournamentRow = tournamentRows[0];
    var currentStatus = tournamentRow.status;
    if (currentStatus !== 'in_progress' && currentStatus !== 'paused' && currentStatus !== 'completed') {
      logger.warn(
        'Skipping completion for tournament in invalid status: ' +
        tournamentId + ' status=' + currentStatus
      );
      return;
    }

    var finalized = nk.sqlQuery(`SELECT * FROM begin_tournament_finalization($1::uuid, $2::uuid)`,
      [tournamentId, winnerParticipantId]);
    var finalRows = Array.isArray(finalized) ? finalized : [];
    if (!finalRows.length) return;
    var winnerId: string | null = finalRows[0].winner_id || null;
    var transitioned = currentStatus !== 'completed';

    var publication = nk.sqlQuery(`SELECT publication_version,publication_state FROM tournament_operations WHERE tournament_id=$1 AND enabled`, [tournamentId]);
    var publicationRow = Array.isArray(publication) && publication.length ? publication[0] : null;
    var correctingPublication = publicationRow && (Number(publicationRow.publication_version) > 1 ||
      (Number(publicationRow.publication_version) > 0 && publicationRow.publication_state !== 'published'));
    if (!correctingPublication && captureTournamentProgression(nk, logger, tournamentId) === false) {
      throw new Error('Tournament progression capture pending retry');
    }

    var unresolvedClaims = nk.sqlQuery(`SELECT id FROM tournament_reward_claims
      WHERE tournament_id = $1 AND grant_status = 'legacy_unknown' LIMIT 1`, [tournamentId]);
    if (Array.isArray(unresolvedClaims) && unresolvedClaims.length) {
      throw new Error('Legacy tournament payout claims require evidence-based reconciliation');
    }
    // Distribute rewards safely (idempotent per user/reward type).
    if (!correctingPublication) distributeTournamentRewards(nk, logger, tournamentId, rewards);

    nk.sqlQuery('SELECT tournament_operations_publish_snapshot($1::uuid)', [tournamentId]);

    // Notify all participants (deduped by notification unique index).
    // The existing finalization queue retries until every inbox write is durable.
    if (!notifyTournamentCompletion(nk, logger, tournamentId, winnerId)) {
      throw new Error('Tournament completion notifications pending retry');
    }
    nk.sqlExec(`UPDATE tournaments SET finalization_completed_at = NOW()
      WHERE id = $1 AND status = 'completed'`, [tournamentId]);
    broadcastTournamentBracketUpdate(nk, logger, tournamentId);

    logger.info(
      'Tournament completion processed: ' +
      tournamentId +
      ', winner: ' + winnerId +
      ', transitioned=' + transitioned
    );

  } catch (error) {
    if (strict) throw error;
    logger.error('Error completing tournament: ' + error);
  } finally {
    releaseRuntimeLock(nk, logger, lock);
  }
}

export function assignFinalPlacements(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger,
  tournamentId: string
): void {
  try {
    // Get participants ordered by: winner first, then by elimination round (later = better), then by score
    var participantsResult = nk.sqlQuery(
      `SELECT id, user_id, status, elimination_round, total_score
       FROM tournament_participants
       WHERE tournament_id = $1 AND NOT withdrawn_before_draw AND status <> 'disqualified'
       ORDER BY
         CASE WHEN status = 'winner' THEN 0 ELSE 1 END,
         elimination_round DESC NULLS LAST,
         total_score DESC, id ASC`,
      [tournamentId]
    );

    var participants = Array.isArray(participantsResult) ? participantsResult : [];

    for (var i = 0; i < participants.length; i++) {
      var placement = i + 1;
      if (participants[i].status !== 'winner') {
        nk.sqlExec(
          `UPDATE tournament_participants SET final_placement = $1 WHERE id = $2`,
          [placement, participants[i].id]
        );
      }
    }

    logger.info('Assigned placements for ' + participants.length + ' participants');

  } catch (error) {
    logger.error('Error assigning final placements: ' + error);
    throw error;
  }
}

export function distributeTournamentRewards(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger,
  tournamentId: string,
  rewards: any
): void {
  try {
    // Nakama may return JSONB as a byte array rather than a decoded object.
    var decodedRewards = parseJsonFromByteArrayMain(rewards);
    if (decodedRewards !== null) rewards = decodedRewards;

    // Parse rewards if string
    if (typeof rewards === 'string') {
      try {
        rewards = JSON.parse(rewards);
      } catch (e) {
        rewards = {};
      }
    }
    if (!rewards) rewards = {};

    var botPolicy = getTournamentBotPolicy(nk, logger, tournamentId);

    // Get participants with placements
    var participantsResult = nk.sqlQuery(
      `SELECT id, user_id, final_placement, is_bot, bot_influenced, status
       FROM tournament_participants
       WHERE tournament_id = $1 AND final_placement IS NOT NULL
         AND status <> 'disqualified' AND NOT withdrawn_before_draw
       ORDER BY final_placement`,
      [tournamentId]
    );
    var participants = Array.isArray(participantsResult) ? participantsResult : [];
    var humanPlacement = 0;

    for (var i = 0; i < participants.length; i++) {
      var p = participants[i];
      var isBot = parsePgBoolean(p.is_bot);
      var botInfluenced = parsePgBoolean(p.bot_influenced);

      if (isBot || !p.user_id || p.status === 'disqualified') {
        continue;
      }

      var rewardKey = '';
      if (p.status === 'forfeited') {
        // A forfeit retains its participation reward, never a podium award.
        rewardKey = 'participant';
      } else {
        humanPlacement += 1;
        if (humanPlacement === 1) rewardKey = '1st';
        else if (humanPlacement === 2) rewardKey = '2nd';
        else if (humanPlacement === 3) rewardKey = '3rd';
        else if (humanPlacement <= 8) rewardKey = 'top8';
        else rewardKey = 'participant';
      }

      var reward = rewards[rewardKey];
      if (!reward) continue;

      // Award coin reward; bot-influenced placements can be scaled down by policy.
      var rewardCoins = Number(reward.coins);
      if (Number.isFinite(rewardCoins) && rewardCoins > 0) {
        var coinMultiplier = botInfluenced ? botPolicy.rewardCoinMultiplier : 1;
        var scaledCoins = Math.floor(rewardCoins * coinMultiplier);
        if (scaledCoins > 0) {
          awardTournamentSqlReward(nk, tournamentId, p.user_id, rewardKey, 'coins', scaledCoins, '');
        }
      }

      // Award badge reward.
      var badgeKey = typeof reward.badge === 'string' ? reward.badge.trim() : '';
      if (badgeKey) {
        awardTournamentSqlReward(nk, tournamentId, p.user_id, rewardKey, 'badge', 0, badgeKey);
      }

      var competitionPoints=Number(reward.competition_points);
      if(Number.isInteger(competitionPoints) && competitionPoints>0) {
        nk.sqlQuery('SELECT award_tournament_competition_points($1,$2,$3,$4)',[tournamentId,p.user_id,rewardKey,competitionPoints]);
      }
      // Honor legacy advertised MMR prizes; new events cannot configure them.
      var rewardMmrBonus = Number(reward.mmr_bonus);
      var skipMmrBonus = botInfluenced && botPolicy.skipMmrBonusWhenBotInfluenced;
      if (!skipMmrBonus &&
          Number.isFinite(rewardMmrBonus) && rewardMmrBonus > 0 &&
          claimTournamentRewardGrant(nk, logger, tournamentId, p.user_id, rewardKey, 'mmr_bonus')) {
        var receiptKey = 'tournament:' + tournamentId + ':' + rewardKey + ':mmr_bonus';
        if (!awardMmrBonus(nk, logger, p.user_id, rewardMmrBonus, receiptKey)) {
          throw new Error('Tournament MMR reward pending retry for ' + p.user_id);
        }
        nk.sqlExec(`UPDATE tournament_reward_claims SET grant_status = 'granted', granted_at = NOW()
          WHERE tournament_id = $1 AND user_id = $2 AND reward_key = $3 AND reward_type = 'mmr_bonus'
            AND grant_status = 'pending'`, [tournamentId, p.user_id, rewardKey]);
      }

      logger.info(
        'Processed ' +
        rewardKey +
        ' tournament result for user ' +
        p.user_id +
        ' (humanPlacement=' +
        humanPlacement +
        ', botInfluenced=' +
        botInfluenced +
        ')'
      );
    }

  } catch (error) {
    logger.error('Error distributing tournament rewards: ' + error);
    throw error;
  }
}

export function awardMmrBonus(
  nk: nkruntime.Nakama, logger: nkruntime.Logger, userId: string,
  mmrBonus: number, receiptKey: string
): boolean {
  return applyMmrBonusDelta(nk, logger, userId, mmrBonus, receiptKey);
}

export function notifyPlayersOfNextMatch(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger,
  tournamentId: string,
  participant1Id: string,
  participant2Id: string
): void {
  try {
    // Get match, users, and names for notification context
    var result = nk.sqlQuery(
      `SELECT tm.id as match_id, t.name as tournament_name, tm.round_number, tm.match_number, tm.bracket_type,
              p1.id as player1_participant_id, p2.id as player2_participant_id,
              p1.user_id as player1_user_id, p2.user_id as player2_user_id,
              p1.is_bot as player1_is_bot, p2.is_bot as player2_is_bot,
              bp1.bot_key as player1_bot_key, bp2.bot_key as player2_bot_key,
              COALESCE(bp1.display_name, tournament_player_name(p1.user_id), 'Player') as player1_name,
              COALESCE(bp2.display_name, tournament_player_name(p2.user_id), 'Player') as player2_name
       FROM tournament_matches tm
       JOIN tournaments t ON t.id = tm.tournament_id
       LEFT JOIN tournament_participants p1 ON p1.id = tm.player1_participant_id
       LEFT JOIN tournament_participants p2 ON p2.id = tm.player2_participant_id
       LEFT JOIN tournament_bot_profiles bp1 ON bp1.id = p1.bot_profile_id
       LEFT JOIN tournament_bot_profiles bp2 ON bp2.id = p2.bot_profile_id
       WHERE tm.tournament_id = $1
         AND (
           (tm.player1_participant_id = $2 AND tm.player2_participant_id = $3) OR
           (tm.player1_participant_id = $3 AND tm.player2_participant_id = $2)
         )
       ORDER BY tm.round_number DESC, tm.match_number DESC
       LIMIT 1`,
      [tournamentId, participant1Id, participant2Id]
    );

    if (!Array.isArray(result) || result.length === 0) return;

    var row = result[0];
    var managedNotice = nk.sqlQuery('SELECT tournament_operations_schedule_notices($1::uuid) AS count', [row.match_id]);
    if (Array.isArray(managedNotice) && managedNotice.length && Number(managedNotice[0].count) >= 0) return;
    var tournamentName = row.tournament_name || 'Tournament';
    var matchId = row.match_id;
    var roundNumber = parseInt(row.round_number) || null;
    var matchNumber = parseInt(row.match_number) || null;
    var bracketType = row.bracket_type || null;
    var player1Id = row.player1_user_id;
    var player2Id = row.player2_user_id;
    var player1IsBot = parsePgBoolean(row.player1_is_bot);
    var player2IsBot = parsePgBoolean(row.player2_is_bot);
    var player1Name = player1IsBot
      ? getTournamentBotDisplayName(row.player1_bot_key, row.player1_participant_id, row.player1_name)
      : (row.player1_name || 'Player');
    var player2Name = player2IsBot
      ? getTournamentBotDisplayName(row.player2_bot_key, row.player2_participant_id, row.player2_name)
      : (row.player2_name || 'Player');

    var roundText = bracketType === 'grand_final'
      ? 'Grand Final'
      : (roundNumber
        ? ((bracketType === 'losers' ? 'Losers Round ' : 'Round ') + roundNumber)
        : 'Your next match');
    var title = roundText + ' is Ready!';
    var body = roundText + ' in ' + tournamentName + ' is ready to play!';

    if (player1Id && !player1IsBot) {
      tournamentExperienceHelpers.createTournamentNotification(
        nk,
        logger,
        player1Id,
        'tournament_match_ready',
        title,
        body,
	        {
	          tournamentId: tournamentId,
	          tournamentName: tournamentName,
	          matchId: matchId,
	          opponentName: player2Name,
	          roundNumber: roundNumber,
	          matchNumber: matchNumber,
	          bracketType: bracketType,
	        },
        '/tournament/' + tournamentId
      );
    }

    if (player2Id && !player2IsBot) {
      tournamentExperienceHelpers.createTournamentNotification(
        nk,
        logger,
        player2Id,
        'tournament_match_ready',
        title,
        body,
	        {
	          tournamentId: tournamentId,
	          tournamentName: tournamentName,
	          matchId: matchId,
	          opponentName: player1Name,
	          roundNumber: roundNumber,
	          matchNumber: matchNumber,
	          bracketType: bracketType,
	        },
        '/tournament/' + tournamentId
      );
    }
  } catch (e) {
    logger.error('Failed to notify players of next match: ' + e);
  }
}

/**
 * Broadcast a bracket-state-change notification to all active human
 * participants so clients can refresh their bracket view without polling.
 * Runs outside advisory locks — best-effort, non-blocking.
 */
export function broadcastTournamentBracketUpdate(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger,
  tournamentId: string
): void {
  try {
    var result = nk.sqlQuery(
      `SELECT tp.user_id, t.name as tournament_name
       FROM tournament_participants tp
       JOIN tournaments t ON t.id = tp.tournament_id
       WHERE tp.tournament_id = $1
         AND tp.user_id IS NOT NULL
         AND COALESCE(tp.is_bot, false) = false
         AND tp.status NOT IN ('forfeited', 'disqualified')`,
      [tournamentId]
    );
    var rows = Array.isArray(result) ? result : [];
    var tournamentName = rows.length > 0 ? (rows[0].tournament_name || 'Tournament') : 'Tournament';

    // Include a timestamp-based matchId so each broadcast is a new
    // notification (the unique index key is user_id+type+tournamentId+matchId).
    var broadcastNonce = Date.now().toString(36);
    for (var i = 0; i < rows.length; i++) {
      var userId = rows[i].user_id;
      if (!userId) continue;
      try {
        tournamentExperienceHelpers.createTournamentNotification(
          nk,
          logger,
          userId,
          'tournament_bracket_update',
          tournamentName + ' — Bracket Updated',
          'The tournament bracket has advanced. Tap to see the latest matches.',
          {
            tournamentId: tournamentId,
            tournamentName: tournamentName,
            matchId: 'bracket_' + broadcastNonce,
          },
          '/tournament/' + tournamentId
        );
      } catch (notifyErr) {
        // Best-effort — skip users whose notifications fail.
      }
    }
    logger.debug(
      'Broadcast bracket update for tournament ' + tournamentId +
      ' to ' + rows.length + ' participants'
    );
  } catch (e) {
    logger.warn('Failed to broadcast bracket update for tournament ' + tournamentId + ': ' + e);
  }
}

export function notifyTournamentCompletion(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger,
  tournamentId: string,
  winnerId: string | null
): boolean {
  try {
    // Get tournament name and all participants
    var result = nk.sqlQuery(
      `SELECT tp.user_id, tp.final_placement, tp.is_bot, t.name as tournament_name
       FROM tournament_participants tp
       JOIN tournaments t ON t.id = tp.tournament_id
       WHERE tp.tournament_id = $1
         AND NOT tp.withdrawn_before_draw AND tp.final_placement IS NOT NULL
         AND tp.user_id IS NOT NULL`,
      [tournamentId]
    );

    if (!Array.isArray(result) || result.length === 0) return true;

    var tournamentName = result[0].tournament_name || 'Tournament';
    var delivered = true;

    for (var i = 0; i < result.length; i++) {
      var userId = result[i].user_id;
      if (!userId || parsePgBoolean(result[i].is_bot)) {
        continue;
      }
      var placement = result[i].final_placement;
      var isWinner = userId === winnerId;
      if (!tournamentExperienceHelpers.createTournamentNotification(
        nk,
        logger,
        userId,
        'tournament_complete',
        isWinner ? 'Congratulations Champion!' : tournamentName + ' Complete',
        isWinner
          ? 'You won ' + tournamentName + '!'
          : 'You finished #' + placement + ' in ' + tournamentName + '. Check final standings!',
        {
          tournamentId: tournamentId,
          placement: placement,
          tournamentName: tournamentName,
          winner: isWinner,
        },
        '/tournament/' + tournamentId
      )) delivered = false;
    }
    return delivered;
  } catch (e) {
    logger.error('Failed to notify tournament completion: ' + e);
    return false;
  }
}

export function updateTimeBasedLeaderboards(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger,
  userId: string,
  displayName: string,
  targetMmr: number
): void {
  if (typeof targetMmr !== 'number') {
    return;
  }

  var targetMmrInt = Math.round(targetMmr);
  var leaderboards = ['daily_mmr', 'weekly_mmr', 'monthly_mmr'];
  for (var i = 0; i < leaderboards.length; i++) {
    try {
      nk.leaderboardRecordWrite(leaderboards[i], userId, displayName, targetMmrInt, undefined, undefined);
    } catch (e) {
      logger.warn('Error updating leaderboard ' + leaderboards[i] + ': ' + e);
    }
  }
}

export function updateCategoryTimeLeaderboards(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger,
  userId: string,
  displayName: string,
  category: string,
  targetMmr: number
): void {
  if (typeof targetMmr !== 'number') {
    return;
  }

  var targetMmrInt = Math.round(targetMmr);
  var leaderboards = [
    buildLeaderboardId(category, 'all'),
    'category_' + category + '_daily',
    'category_' + category + '_weekly',
    'category_' + category + '_monthly',
  ];
  for (var i = 0; i < leaderboards.length; i++) {
    try {
      nk.leaderboardRecordWrite(leaderboards[i], userId, displayName, targetMmrInt, undefined, undefined);
    } catch (e) {
      logger.warn('Error updating leaderboard ' + leaderboards[i] + ': ' + e);
    }
  }
}
