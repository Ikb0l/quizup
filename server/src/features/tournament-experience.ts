import { START_QUEUED } from '../main/tournament-match-start';
import { runInitialTournamentProgressionPass } from '../main/tournament-advance';
import { recoverPendingTournamentProgression } from '../main/tournament-progression-work';
import { tournamentRuntimeMayExist } from '../main/tournament-runtime';
import { maintainTournamentOperations, operationsJson } from './tournament-operations';
import { autoReportTournamentResult, runTournamentMaintenanceCycle, recoverTournamentFinalizations } from '../main/tournament-advance';
import { replaceParticipantInPendingOrReadyMatchWithBot } from '../main/tournament-bots';
import { startTournamentRuntimeMatch, MATCH_START_INITIALIZATION_GRACE_MS } from '../main/tournament-match-start';
import { shouldSendRealtimeNotification, shouldStoreNotification } from './notifications';
import { sendTournamentEventNotification } from '../telegram-bot';
import { releaseRuntimeLock, tryAcquireRuntimeLock } from '../main/runtime-locks';

// TOURNAMENT EXPERIENCE RPCs
// ============================================================================

// Ready check timeout in milliseconds (60 seconds).
export var READY_CHECK_TIMEOUT_MS = 60000;
// Match no-show timeout mirrors the client ready-check window.
export var MATCH_NOSHOW_TIMEOUT_MS = READY_CHECK_TIMEOUT_MS;
// Human-vs-human no-show mirrors the client ready-check window too; local
// timeout only closes UI, while this server-side timer advances the bracket.
export var MATCH_NOSHOW_HVH_TIMEOUT_MS = READY_CHECK_TIMEOUT_MS;
// Disconnect grace for stalled in-progress matches (60 seconds)
export var DISCONNECT_GRACE_MS = 60000;
// Both-ready rows should have a runtime match almost immediately.
export var READY_MATCH_START_REPAIR_GRACE_MS = 5000;

function parsePgBoolean(value: any): boolean {
  return value === true || value === 't' || value === 'true' || value === 1 || value === '1';
}

function getTournamentMatchContextLabel(row: any): string {
  var bracketType = String(row.bracket_type || 'winners');
  var roundNumber = parseInt(row.round_number) || 0;
  if (bracketType === 'grand_final') return 'Grand Final';
  if (!roundNumber) return 'Match';
  if (bracketType === 'losers') return 'Losers Round ' + roundNumber;
  return 'Round ' + roundNumber;
}

function buildTournamentActionLabel(action: string, row: any, opponentName: string): string {
  var context = getTournamentMatchContextLabel(row);
  var opponent = opponentName || 'Opponent';
  if (action === 'rejoin_match') return context + ' - Rejoin vs ' + opponent;
  if (action === 'play_match') return context + ' - Play vs ' + opponent;
  if (action === 'ready_up') return context + ' - Ready vs ' + opponent;
  if (action === 'waiting_for_opponent') return context + ' - Waiting for ' + opponent;
  return context;
}

function updateTournamentReadyTransition(
  nk: nkruntime.Nakama,
  matchId: string,
  isPlayer1: boolean,
  ready: boolean
): any | null {
  var ownFlag = isPlayer1 ? 'ready_player1' : 'ready_player2';
  var opponentFlag = isPlayer1 ? 'ready_player2' : 'ready_player1';
  var result = nk.sqlQuery(
    `WITH ops_event_lock AS MATERIALIZED (SELECT id FROM tournaments WHERE id=(SELECT tournament_id FROM tournament_matches WHERE id=$1) FOR UPDATE)
      UPDATE tournament_matches SET
       ${ownFlag} = $2,
       ready_revision = ready_revision + 1,
       ready_at = CASE WHEN $2 OR ${opponentFlag} THEN COALESCE(ready_at, NOW()) ELSE NULL END
     WHERE tournament_matches.tournament_id IN(SELECT id FROM ops_event_lock) AND id = $1 AND status = 'ready' AND ${ownFlag} IS DISTINCT FROM $2
     RETURNING ready_revision, series_game_count, ready_player1, ready_player2`,
    [matchId, ready]
  );
  var rows = Array.isArray(result) ? result : [];
  return rows.length > 0 ? rows[0] : null;
}

// Both-ready flags are the durable queue. Let the next poll return the runtime ID
// when another caller owns the start or both preparation slots are occupied.
function startReadyPair(nk: nkruntime.Nakama, logger: nkruntime.Logger, matchId: string, userId: string) {
  try {
    return startTournamentRuntimeMatch(nk, logger, matchId, { actorUserId: userId, requireParticipantUser: true });
  } catch (error) {
    if (String(error) === 'Error: ' + START_QUEUED) return null;
    throw error;
  }
}

export function rpcTournamentReadyCheck(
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
    var tournamentId = request.tournamentId;
    var matchId = request.matchId;
    var ready = request.ready === true;

    if (!tournamentId || !matchId) {
      throw new Error('tournamentId and matchId are required');
    }

    // Get the match details to verify user is a participant
    var matchResult = nk.sqlQuery(
      `SELECT tm.id, tm.status, tm.ready_player1, tm.ready_player2,
              tm.ready_revision, tm.series_game_count,
              tm.nakama_match_id, tm.started_at,
              p1.user_id as player1_id, p2.user_id as player2_id,
              p1.is_bot as p1_is_bot, p2.is_bot as p2_is_bot,
              p1.status as p1_status, p2.status as p2_status,
              COALESCE(
                NULLIF(TRIM(CONCAT(s1.value->>'firstName', ' ', s1.value->>'lastName')), ''),
                s1.value->>'username',
                u1.display_name,
                u1.username,
                'Player'
              ) as p1_name,
              COALESCE(
                NULLIF(TRIM(CONCAT(s2.value->>'firstName', ' ', s2.value->>'lastName')), ''),
                s2.value->>'username',
                u2.display_name,
                u2.username,
                'Player'
              ) as p2_name,
              t.status as tournament_status
       FROM tournament_matches tm
       JOIN tournaments t ON t.id = tm.tournament_id
       LEFT JOIN tournament_participants p1 ON p1.id = tm.player1_participant_id
       LEFT JOIN tournament_participants p2 ON p2.id = tm.player2_participant_id
       LEFT JOIN users u1 ON u1.id = p1.user_id
       LEFT JOIN users u2 ON u2.id = p2.user_id
       LEFT JOIN storage s1 ON s1.user_id = p1.user_id AND s1.collection = 'player_data' AND s1.key = 'telegram'
       LEFT JOIN storage s2 ON s2.user_id = p2.user_id AND s2.collection = 'player_data' AND s2.key = 'telegram'
       WHERE tm.id = $1 AND tm.tournament_id = $2`,
      [matchId, tournamentId]
    );

    var matchRows = Array.isArray(matchResult) ? matchResult : [];
    if (matchRows.length === 0) {
      throw new Error('Match not found');
    }

    var match = matchRows[0];
    var isPlayer1 = match.player1_id === ctx.userId;
    var isPlayer2 = match.player2_id === ctx.userId;

    if (!isPlayer1 && !isPlayer2) {
      throw new Error('User is not a participant in this match');
    }

    var opponentIsBot = isPlayer1
      ? (match.p2_is_bot === true || match.p2_is_bot === 't')
      : (match.p1_is_bot === true || match.p1_is_bot === 't');
    var userIsBot = isPlayer1
      ? (match.p1_is_bot === true || match.p1_is_bot === 't')
      : (match.p2_is_bot === true || match.p2_is_bot === 't');

    if (userIsBot) {
      throw new Error('Bots cannot perform ready checks');
    }

    if (match.tournament_status === 'completed' || match.tournament_status === 'cancelled') {
      throw new Error('Tournament is ' + match.tournament_status);
    }

    // Check participant status before the bot-opponent shortcut. Otherwise a
    // stale ready row can let an already forfeited/eliminated player start a
    // new human-vs-bot runtime match.
    var invalidStatuses = ['disqualified', 'forfeited', 'eliminated'];
    var userParticipantStatus = isPlayer1 ? match.p1_status : match.p2_status;
    if (userParticipantStatus && invalidStatuses.indexOf(userParticipantStatus) !== -1) {
      throw new Error('You cannot mark ready - your status is: ' + userParticipantStatus);
    }
    var opponentParticipantStatus = isPlayer1 ? match.p2_status : match.p1_status;
    if (opponentParticipantStatus && invalidStatuses.indexOf(opponentParticipantStatus) !== -1) {
      throw new Error('Opponent is no longer active in this tournament');
    }

    // Pause prevents new readiness, while an existing runtime and an explicit
    // cancellation remain recoverable. This applies to human and bot opponents.
    if (match.status === 'in_progress' && match.nakama_match_id && String(match.nakama_match_id).indexOf('__starting__:') !== 0) {
      if (!tournamentRuntimeMayExist(nk, logger, String(match.nakama_match_id))) {
        throw new Error('Match runtime is unavailable; recovery will open a fresh ready window');
      }
      return JSON.stringify({
        success: true,
        ready: true,
        bothReady: true,
        nakamaMatchId: match.nakama_match_id,
        matchId: matchId,
        tournamentMatchId: matchId,
        startedAt: match.started_at || null,
        alreadyInProgress: true,
      });
    }

    if (match.tournament_status === 'paused' && ready) {
      throw new Error('Tournament is paused');
    }

    if (opponentIsBot) {
      // Bot opponent — auto-accept: the human pressing ready immediately starts the match.
      if (!ready) {
        // Cancel: clear human ready flag as normal.
        if (isPlayer1) {
          nk.sqlExec(
            `WITH ops_event_lock AS MATERIALIZED (SELECT id FROM tournaments WHERE id=(SELECT tournament_id FROM tournament_matches WHERE id=$1) FOR UPDATE)
      UPDATE tournament_matches
             SET ready_player1 = false, ready_revision = ready_revision + 1,
                 ready_at = CASE WHEN ready_player2 = true THEN COALESCE(ready_at, NOW()) ELSE NULL END
             WHERE tournament_matches.tournament_id IN(SELECT id FROM ops_event_lock) AND id = $1 AND status = 'ready' AND ready_player1 = true`,
            [matchId]
          );
        } else {
          nk.sqlExec(
            `WITH ops_event_lock AS MATERIALIZED (SELECT id FROM tournaments WHERE id=(SELECT tournament_id FROM tournament_matches WHERE id=$1) FOR UPDATE)
      UPDATE tournament_matches
             SET ready_player2 = false, ready_revision = ready_revision + 1,
                 ready_at = CASE WHEN ready_player1 = true THEN COALESCE(ready_at, NOW()) ELSE NULL END
             WHERE tournament_matches.tournament_id IN(SELECT id FROM ops_event_lock) AND id = $1 AND status = 'ready' AND ready_player2 = true`,
            [matchId]
          );
        }
        return JSON.stringify({ success: true, ready: false, cancelled: true });
      }

      // Mark both ready (bot is always ready) and start the runtime match.
      nk.sqlExec(
        `WITH ops_event_lock AS MATERIALIZED (SELECT id FROM tournaments WHERE id=(SELECT tournament_id FROM tournament_matches WHERE id=$1) FOR UPDATE)
      UPDATE tournament_matches
         SET ready_player1 = true,
             ready_player2 = true,
             ready_at = COALESCE(ready_at, NOW())
         WHERE tournament_matches.tournament_id IN(SELECT id FROM ops_event_lock) AND id = $1`,
        [matchId]
      );
      var botStartResult = startReadyPair(nk, logger, matchId, ctx.userId);
      return JSON.stringify({
        success: true,
        ready: true,
        bothReady: true,
        nakamaMatchId: botStartResult ? botStartResult.matchId : null,
        matchId: matchId,
        tournamentMatchId: matchId,
        startedAt: botStartResult ? botStartResult.startedAt : null,
        alreadyInProgress: botStartResult ? botStartResult.alreadyInProgress : false,
      });
    }

    if (match.status === 'tiebreak_pending') throw new Error('This tied game is awaiting an administrator tiebreak replay');
    if (match.status !== 'ready') {
      throw new Error('Match is not in ready state');
    }

    // The returned revision belongs to this exact state transition. A later
    // cancellation cannot be mislabeled by a delayed ready notification.
    if (ready) {
      var readyTransition = updateTournamentReadyTransition(nk, matchId, isPlayer1, true);

      // Check if both players are now ready
      var checkResult = nk.sqlQuery(
        `SELECT ready_player1, ready_player2 FROM tournament_matches WHERE id = $1`,
        [matchId]
      );
      var checkRows = Array.isArray(checkResult) ? checkResult : [];
      var bothReady = checkRows.length > 0
        && parsePgBoolean(checkRows[0].ready_player1)
        && parsePgBoolean(checkRows[0].ready_player2);
      var startResult: any = null;
      if (bothReady) {
        startResult = startReadyPair(nk, logger, matchId, ctx.userId);
      } else {
        // Race window: the opponent may have started the match between
        // our ready-set and both-check above. Re-query for the nakama_match_id.
        var raceCheckResult = nk.sqlQuery(
          `SELECT nakama_match_id, started_at FROM tournament_matches WHERE id = $1`,
          [matchId]
        );
        var raceCheckRows = Array.isArray(raceCheckResult) ? raceCheckResult : [];
        var raceNakamaId = raceCheckRows.length > 0 ? raceCheckRows[0].nakama_match_id : null;
        if (raceNakamaId && String(raceNakamaId).indexOf('__starting__:') !== 0) {
          bothReady = true;
          startResult = {
            matchId: String(raceNakamaId),
            tournamentMatchId: matchId,
            startedAt: raceCheckRows[0].started_at || null,
            alreadyInProgress: true,
          };
        }
      }

      // Notify opponent that we're ready
      var opponentId = isPlayer1 ? match.player2_id : match.player1_id;
      if (opponentId && readyTransition) {
        var senderName = isPlayer1 ? match.p1_name : match.p2_name;
        var readyTitle = 'Opponent is ready!';
        var readyBody = (senderName ? senderName : 'Your opponent') + ' is ready to play.';
        try {
          createTournamentNotification(
            nk,
            logger,
            opponentId,
            'tournament_ready_check',
            readyTitle,
            readyBody,
            {
              matchId: matchId,
              tournamentId: tournamentId,
              opponentName: senderName || 'Opponent',
              opponentReady: true,
              readyRevision: Number(readyTransition.ready_revision) || 0,
              gameOrdinal: (Number(readyTransition.series_game_count) || 0) + 1,
              bothReady: bothReady,
              nakamaMatchId: startResult ? startResult.matchId : null,
              tournamentMatchId: matchId,
              startedAt: startResult ? startResult.startedAt : null,
            },
            '/tournament/' + tournamentId
          );
        } catch (notifyError) {
          logger.warn('Failed to send ready notification: ' + notifyError);
        }
      }

      return JSON.stringify({
        success: true,
        ready: true,
        bothReady: bothReady,
        nakamaMatchId: startResult ? startResult.matchId : null,
        matchId: matchId,
        tournamentMatchId: matchId,
        startedAt: startResult ? startResult.startedAt : null,
        alreadyInProgress: startResult ? startResult.alreadyInProgress : false,
      });
    } else {
      // User cancelled ready check - clear only this user's ready flag.
      var cancelTransition = updateTournamentReadyTransition(nk, matchId, isPlayer1, false);

      // Notify opponent that ready check was cancelled
      var opponentId = isPlayer1 ? match.player2_id : match.player1_id;
      if (opponentId && cancelTransition) {
        var cancelSenderName = isPlayer1 ? match.p1_name : match.p2_name;
        var cancelTitle = 'Ready check cancelled';
        var cancelBody = (cancelSenderName ? cancelSenderName : 'Your opponent') + ' cancelled the ready check.';
        try {
          createTournamentNotification(
            nk,
            logger,
            opponentId,
            'tournament_ready_check',
            cancelTitle,
            cancelBody,
            {
              matchId: matchId,
              tournamentId: tournamentId,
              opponentName: cancelSenderName || 'Opponent',
              opponentReady: false,
              readyRevision: Number(cancelTransition.ready_revision) || 0,
              gameOrdinal: (Number(cancelTransition.series_game_count) || 0) + 1,
              cancelled: true,
            },
            '/tournament/' + tournamentId
          );
        } catch (notifyError) {
          logger.warn('Failed to send ready cancel notification: ' + notifyError);
        }
      }

      return JSON.stringify({
        success: true,
        ready: false,
        cancelled: true,
      });
    }
  } catch (error) {
    logger.error('Error in tournament ready check: ' + error);
    throw error;
  }
}

export function rpcCheckActiveTournamentMatch(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  _payload: string
): string {
  if (!ctx.userId) {
    throw new Error('Authentication required');
  }

  try {
    // Check if user has an active tournament match (in_progress status)
    var result = nk.sqlQuery(
      `SELECT tm.id as match_id, tm.tournament_id, tm.nakama_match_id,
              tm.last_activity_at,
              EXTRACT(EPOCH FROM (NOW() - tm.last_activity_at))::int as idle_seconds,
              t.name as tournament_name
       FROM tournament_matches tm
       JOIN tournament_participants p ON p.tournament_id = tm.tournament_id AND p.user_id = $1
       JOIN tournaments t ON t.id = tm.tournament_id
       WHERE tm.status = 'in_progress'
         AND tm.nakama_match_id IS NOT NULL
         AND tm.nakama_match_id NOT LIKE '__starting__:%'
         AND (
           tm.player1_participant_id = p.id
           OR tm.player2_participant_id = p.id
         )
         AND t.status IN ('in_progress', 'paused') AND p.status NOT IN ('forfeited', 'eliminated', 'disqualified')
       LIMIT 1`,
      [ctx.userId]
    );

    var rows = Array.isArray(result) ? result : [];
    if (rows.length === 0) {
      var initializingResult = nk.sqlQuery(
        `SELECT tm.id as match_id, tm.tournament_id, t.name as tournament_name
         FROM tournament_matches tm
         JOIN tournament_participants p ON p.tournament_id = tm.tournament_id AND p.user_id = $1
         JOIN tournaments t ON t.id = tm.tournament_id
         WHERE tm.status = 'in_progress'
           AND tm.nakama_match_id LIKE '__starting__:%'
           AND (
             tm.player1_participant_id = p.id
             OR tm.player2_participant_id = p.id
           )
           AND t.status IN ('in_progress', 'paused') AND p.status NOT IN ('forfeited', 'eliminated', 'disqualified')
         LIMIT 1`,
        [ctx.userId]
      );
      var initializingRows = Array.isArray(initializingResult) ? initializingResult : [];
      if (initializingRows.length > 0) {
        var initMatch = initializingRows[0];
        return JSON.stringify({
          hasActiveMatch: false,
          initializing: true,
          tournamentId: initMatch.tournament_id,
          tournamentName: initMatch.tournament_name,
          matchId: initMatch.match_id,
        });
      }
      return JSON.stringify({
        hasActiveMatch: false,
        initializing: false,
      });
    }

    var match = rows[0];

    if (!tournamentRuntimeMayExist(nk, logger, String(match.nakama_match_id || ''))) {
      return JSON.stringify({
        hasActiveMatch: false,
        initializing: false,
      });
    }

    return JSON.stringify({
      hasActiveMatch: true,
      initializing: false,
      tournamentId: match.tournament_id,
      tournamentName: match.tournament_name,
      matchId: match.match_id,
      nakamaMatchId: match.nakama_match_id,
    });
  } catch (error) {
    logger.error('Error checking active tournament match: ' + error);
    throw error;
  }
}

function isInactiveTournamentParticipantStatus(status: any): boolean {
  var normalized = String(status || '').trim().toLowerCase();
  return normalized === 'forfeited' || normalized === 'eliminated' || normalized === 'disqualified';
}

export function resolvePlayableTournamentMatchesWithInactiveParticipants(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger,
  tournamentId?: string | null,
  maxRows?: number
): number {
  var limit = Number(maxRows) || 50;
  if (limit < 1) limit = 1;
  if (limit > 200) limit = 200;

  var params: any[] = [];
  var tournamentFilter = '';
  if (tournamentId) {
    params.push(tournamentId);
    tournamentFilter = ' AND tm.tournament_id = $1';
  }

  var result = nk.sqlQuery(
    `SELECT tm.id as match_id, tm.tournament_id, tm.status as match_status,
            tm.round_number, tm.match_number, tm.bracket_type,
            tm.player1_participant_id, tm.player2_participant_id,
            p1.user_id as p1_user_id, p2.user_id as p2_user_id,
            p1.status as p1_status, p2.status as p2_status,
            p1.seed_number as p1_seed, p2.seed_number as p2_seed
     FROM tournament_matches tm
     JOIN tournaments t ON t.id = tm.tournament_id
     LEFT JOIN tournament_participants p1 ON p1.id = tm.player1_participant_id
     LEFT JOIN tournament_participants p2 ON p2.id = tm.player2_participant_id
     WHERE t.status = 'in_progress'
       AND NOT EXISTS(SELECT 1 FROM tournament_operations o WHERE o.tournament_id=t.id AND o.enabled)
       AND tm.status IN ('ready', 'in_progress', 'tiebreak_pending')
       AND tm.player1_participant_id IS NOT NULL
       AND tm.player2_participant_id IS NOT NULL
       AND (
         p1.status IN ('forfeited', 'eliminated', 'disqualified')
         OR p2.status IN ('forfeited', 'eliminated', 'disqualified')
       )` +
      tournamentFilter +
    ` ORDER BY tm.round_number ASC, tm.match_number ASC
      LIMIT ` + limit,
    params
  );

  var rows = Array.isArray(result) ? result : [];
  var resolvedCount = 0;
  for (var i = 0; i < rows.length; i++) {
    var row = rows[i];
    var p1Inactive = isInactiveTournamentParticipantStatus(row.p1_status);
    var p2Inactive = isInactiveTournamentParticipantStatus(row.p2_status);
    if (!p1Inactive && !p2Inactive) {
      continue;
    }

    var winnerIsP1 = true;
    var reason = 'inactive_participant';
    if (p1Inactive && !p2Inactive) {
      winnerIsP1 = false;
    } else if (!p1Inactive && p2Inactive) {
      winnerIsP1 = true;
    } else {
      reason = 'inactive_participants';

    }

    var bothInactive = p1Inactive && p2Inactive;
    var winnerUserId = bothInactive ? null : winnerIsP1 ? row.p1_user_id : row.p2_user_id;
    var player1Score = !bothInactive && winnerIsP1 ? 1 : 0;
    var player2Score = !bothInactive && !winnerIsP1 ? 1 : 0;

    try {
      autoReportTournamentResult(
        nk,
        logger,
        row.match_id,
        winnerUserId || null,
        player1Score,
        player2Score,
        true,
        true,
        false,
        undefined,
        bothInactive ? null : winnerIsP1 ? 1 : 2
      );
      nk.sqlExec(
        `WITH ops_event_lock AS MATERIALIZED (SELECT id FROM tournaments WHERE id=(SELECT tournament_id FROM tournament_matches WHERE id=$2) FOR UPDATE)
      UPDATE tournament_matches
         SET forfeit_reason = $1,
             nakama_match_id = NULL,
             spectator_count = 0,
             last_activity_at = NOW()
         WHERE tournament_matches.tournament_id IN(SELECT id FROM ops_event_lock) AND id = $2
           AND status IN ('completed', 'forfeit')`,
        [reason, row.match_id]
      );
      resolvedCount++;
      logger.warn(
        'Resolved tournament match with inactive participant(s): ' +
        row.match_id +
        ' tournament=' + row.tournament_id +
        ' p1_status=' + row.p1_status +
        ' p2_status=' + row.p2_status +
        ' winner_slot=' + (winnerIsP1 ? 'player1' : 'player2')
      );
    } catch (resolveError) {
      logger.error('Failed to resolve inactive-participant tournament match ' + row.match_id + ': ' + resolveError);
    }
  }

  return resolvedCount;
}

export function repairStuckTournamentMatchStarts(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger
): void {
  try {
    resolvePlayableTournamentMatchesWithInactiveParticipants(nk, logger);

    // SQL age only selects candidates. Preserve authoritative runtimes,
    // including empty ones inside their reconnect grace and failed lookups.
    var deadResult = nk.sqlQuery(
      `SELECT tm.id, tm.tournament_id, tm.player1_participant_id, tm.player2_participant_id,
              p1.is_bot as p1_bot, p2.is_bot as p2_bot,
              p1.user_id as p1_uid, p2.user_id as p2_uid,
              p1.status as p1_status, p2.status as p2_status,
              tm.started_at, tm.last_activity_at, tm.nakama_match_id,
              EXISTS(SELECT 1 FROM tournament_operations o WHERE o.tournament_id=t.id AND o.enabled) operations_enabled,
              EXTRACT(EPOCH FROM (NOW() - tm.last_activity_at))::int as stale_seconds
       FROM tournament_matches tm
       JOIN tournaments t ON t.id = tm.tournament_id
       LEFT JOIN tournament_participants p1 ON p1.id = tm.player1_participant_id
       LEFT JOIN tournament_participants p2 ON p2.id = tm.player2_participant_id
       WHERE t.status = 'in_progress'
         AND tm.status = 'in_progress'
         AND tm.nakama_match_id IS NOT NULL
         AND tm.operations_hold IS NULL
         AND (tm.nakama_match_id NOT LIKE '__starting__:%' OR (
           tm.started_at < now()-interval '60 seconds'
           AND EXISTS (SELECT 1 FROM tournament_operations o WHERE o.tournament_id=t.id AND o.enabled
                       AND o.held_reason IS NULL AND o.outage_at IS NULL)
           AND NOT EXISTS (SELECT 1 FROM runtime_locks l
                           WHERE l.lock_key='tournament_match_start:'||tm.id AND l.expires_at>now())
         ))
         AND tm.last_activity_at IS NOT NULL
         AND tm.last_activity_at < NOW() - INTERVAL '45 seconds'
       ORDER BY tm.last_activity_at,tm.id LIMIT 25`,
      []
    );
    var deadRows = Array.isArray(deadResult) ? deadResult : [];
    for (var di = 0; di < deadRows.length; di++) {
      var deadMatch = deadRows[di];
      if (
        isInactiveTournamentParticipantStatus(deadMatch.p1_status) ||
        isInactiveTournamentParticipantStatus(deadMatch.p2_status)
      ) {
        logger.warn(
          'Skipping dead-match reset because participant is inactive: ' +
          deadMatch.id +
          ' p1_status=' + deadMatch.p1_status +
          ' p2_status=' + deadMatch.p2_status
        );
        continue;
      }
      if (tournamentRuntimeMayExist(nk, logger, String(deadMatch.nakama_match_id || ''))) continue;
      if (parsePgBoolean(deadMatch.operations_enabled)) {
        nk.sqlQuery('SELECT tournament_operations_runtime_lost($1::uuid,$2)', [deadMatch.id,deadMatch.nakama_match_id]);
        continue;
      }
      // Runtime loss grants a fresh ready window. Absence is decided by the
      // existing no-show policy, never by the age of a runtime SQL timestamp.
      nk.sqlExec(
        `WITH ops_event_lock AS MATERIALIZED (SELECT id FROM tournaments WHERE id=(SELECT tournament_id FROM tournament_matches WHERE id=$1) FOR UPDATE)
      UPDATE tournament_matches tm
         SET status = 'ready', nakama_match_id = NULL, started_at = NULL,
             ready_at = NOW(), ready_player1 = false, ready_player2 = false,
             spectator_count = 0, last_activity_at = NOW()
         WHERE tm.tournament_id IN(SELECT id FROM ops_event_lock) AND id = $1 AND status = 'in_progress' AND nakama_match_id = $2
           AND last_activity_at = $3::timestamptz
           AND EXISTS (SELECT 1 FROM tournaments t WHERE t.id = tm.tournament_id AND t.status = 'in_progress')`,
        [deadMatch.id, deadMatch.nakama_match_id, deadMatch.last_activity_at]
      );
    }

    var placeholderCutoffIso = new Date(Date.now() - MATCH_START_INITIALIZATION_GRACE_MS).toISOString();
    nk.sqlExec(
      `UPDATE tournament_matches tm
       SET status = 'ready',
           nakama_match_id = NULL,
           started_at = NULL,
           ready_at = COALESCE(tm.ready_at, NOW()),
           spectator_count = 0,
           last_activity_at = NOW()
       FROM tournaments t
       WHERE tm.tournament_id = t.id
         AND t.status = 'in_progress'
         AND tm.status = 'in_progress'
         AND (
           tm.nakama_match_id LIKE '__starting__:%'
           OR tm.nakama_match_id IS NULL
         )
         AND (tm.started_at IS NULL OR tm.started_at < $1)
         AND NOT EXISTS(SELECT 1 FROM tournament_operations o WHERE o.tournament_id=t.id AND o.enabled)`,
      [placeholderCutoffIso]
    );

    var readyCutoffIso = new Date(Date.now() - READY_MATCH_START_REPAIR_GRACE_MS).toISOString();
    var readyResult = nk.sqlQuery(
      `SELECT tm.id as match_id
       FROM tournament_matches tm
       JOIN tournaments t ON t.id = tm.tournament_id
       JOIN tournament_participants p1 ON p1.id = tm.player1_participant_id
       JOIN tournament_participants p2 ON p2.id = tm.player2_participant_id
       WHERE t.status = 'in_progress'
         AND tm.status = 'ready'
         AND tm.ready_player1 = true
         AND tm.ready_player2 = true
         AND tm.ready_at IS NOT NULL
         AND tm.ready_at < $1
         AND tm.player1_participant_id IS NOT NULL
         AND tm.player2_participant_id IS NOT NULL
         AND tm.nakama_match_id IS NULL
         AND p1.status NOT IN ('forfeited', 'eliminated', 'disqualified')
         AND p2.status NOT IN ('forfeited', 'eliminated', 'disqualified')
         AND tm.operations_hold IS NULL
         AND NOT EXISTS (SELECT 1 FROM tournament_operations o WHERE o.tournament_id=t.id AND o.enabled
                         AND (o.outage_at IS NOT NULL OR o.held_reason IS NOT NULL))
         AND tournament_match_admission(tm.id)->>'state' IN ('ready','legacy')
         AND (tm.start_retry_at IS NULL OR tm.start_retry_at <= now())
       ORDER BY tm.start_retry_at NULLS FIRST, tm.ready_at, tm.id
       LIMIT 8`,
      [readyCutoffIso]
    );
    var readyRows = Array.isArray(readyResult) ? readyResult : [];
    for (var i = 0; i < readyRows.length; i++) {
      try {
        var startResult = startTournamentRuntimeMatch(nk, logger, readyRows[i].match_id, {});
        logger.info('Repaired both-ready tournament match start: ' + readyRows[i].match_id + ' -> ' + startResult.matchId);
      } catch (startError) {
        try {
          nk.sqlExec(`WITH ops_event_lock AS MATERIALIZED (SELECT id FROM tournaments WHERE id=(SELECT tournament_id FROM tournament_matches WHERE id=$1) FOR UPDATE)
          UPDATE tournament_matches SET start_retry_at=now()+make_interval(secs =>
          least(30, power(2,least(start_retries,5))::int) + floor(random()*3)::int),
          start_retries=least(start_retries+1,6)
          WHERE tournament_id IN(SELECT id FROM ops_event_lock) AND id=$1 AND status='ready' AND ready_player1 AND ready_player2`, [readyRows[i].match_id]);
        } catch (retryError) {
          logger.warn('Failed to schedule tournament match retry ' + readyRows[i].match_id + ': ' + retryError);
        }
        logger.warn('Failed to repair both-ready tournament match start ' + readyRows[i].match_id + ': ' + startError);
      }
    }
  } catch (error) {
    logger.error('Error repairing stuck tournament match starts: ' + error);
  }
}

export function rpcGetCurrentTournamentAction(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  _payload: string
): string {
  if (!ctx.userId) {
    throw new Error('Authentication required');
  }

  try {
    var result = nk.sqlQuery(
      `SELECT t.id as tournament_id, t.name as tournament_name, t.status as tournament_status,
              t.tournament_start, t.total_rounds,
              gate.admission::text operations_admission,
              tp.id as participant_id, tp.status as participant_status, tp.final_placement,
              tm.id as match_id, tm.status as match_status, tm.nakama_match_id, tm.last_activity_at,
              CASE
                WHEN tm.last_activity_at IS NOT NULL THEN EXTRACT(EPOCH FROM (NOW() - tm.last_activity_at))::int
                ELSE NULL
              END as match_idle_seconds,
              tm.ready_player1, tm.ready_player2, tm.round_number, tm.match_number, tm.bracket_type,
              tm.player1_participant_id, tm.player2_participant_id,
              p1.user_id as player1_user_id, p2.user_id as player2_user_id,
              p1.is_bot as player1_is_bot, p2.is_bot as player2_is_bot,
              COALESCE(
                NULLIF(TRIM(CONCAT(s1.value->>'firstName', ' ', s1.value->>'lastName')), ''),
                s1.value->>'username',
                u1.display_name,
                u1.username,
                'Player'
              ) as p1_name,
              COALESCE(
                NULLIF(TRIM(CONCAT(s2.value->>'firstName', ' ', s2.value->>'lastName')), ''),
                s2.value->>'username',
                u2.display_name,
                u2.username,
                'Player'
              ) as p2_name
       FROM tournament_participants tp
       JOIN tournaments t ON t.id = tp.tournament_id
       LEFT JOIN tournament_matches tm ON tm.tournament_id = t.id
        AND (tm.player1_participant_id = tp.id OR tm.player2_participant_id = tp.id)
        AND tm.status IN ('ready', 'in_progress', 'tiebreak_pending')
       LEFT JOIN LATERAL (
         SELECT CASE WHEN tm.id IS NULL THEN NULL::jsonb
                     ELSE tournament_match_admission(tm.id,$1::uuid)
                END AS admission
       ) gate ON true
       LEFT JOIN tournament_participants p1 ON p1.id = tm.player1_participant_id
       LEFT JOIN tournament_participants p2 ON p2.id = tm.player2_participant_id
       LEFT JOIN users u1 ON u1.id = p1.user_id
       LEFT JOIN users u2 ON u2.id = p2.user_id
       LEFT JOIN storage s1 ON s1.user_id = p1.user_id AND s1.collection = 'player_data' AND s1.key = 'telegram'
       LEFT JOIN storage s2 ON s2.user_id = p2.user_id AND s2.collection = 'player_data' AND s2.key = 'telegram'
       WHERE tp.user_id = $1
         AND t.status IN ('registration', 'upcoming', 'in_progress', 'paused', 'completed')
       ORDER BY
         CASE
           WHEN t.status IN ('completed', 'cancelled') THEN 99
           WHEN tm.status = 'in_progress'
             AND tm.nakama_match_id IS NOT NULL
             AND tm.nakama_match_id NOT LIKE '__starting__:%'
             AND tm.last_activity_at IS NOT NULL
             AND tm.last_activity_at > NOW() - INTERVAL '180 seconds' THEN 0
           WHEN tm.status = 'in_progress'
             AND tm.nakama_match_id IS NOT NULL
             AND tm.nakama_match_id NOT LIKE '__starting__:%'
             AND (tm.last_activity_at IS NULL OR tm.last_activity_at <= NOW() - INTERVAL '180 seconds') THEN 9
           WHEN tm.status = 'ready' AND t.status = 'in_progress' AND gate.admission->>'state' IN('ready','legacy','checkin_required') THEN 1
           WHEN t.status = 'in_progress' AND tp.status = 'active' THEN 2
           WHEN t.status = 'paused' AND tp.status = 'active' THEN 3
           WHEN t.status = 'registration' THEN 4
           WHEN t.status = 'upcoming' THEN 5
           WHEN t.status IN ('in_progress', 'paused') THEN 6
           WHEN t.status = 'completed' THEN 7
           ELSE 8
         END,
         CASE
           WHEN t.status IN ('registration', 'upcoming', 'in_progress', 'paused') THEN t.tournament_start
           ELSE NULL
         END ASC NULLS LAST,
         t.tournament_start DESC NULLS LAST
       LIMIT 1`,
      [ctx.userId]
    );
    var rows = Array.isArray(result) ? result : [];
    if (rows.length === 0) {
      return JSON.stringify({
        action: {
          kind: 'none',
          label: 'Tournaments',
        },
      });
    }

    var row = rows[0];
    var kind = 'view';
    var label = 'View tournament';
    var rawNakamaMatchId = row.nakama_match_id ? String(row.nakama_match_id) : '';
    var liveNakamaMatchId = rawNakamaMatchId && rawNakamaMatchId.indexOf('__starting__:') !== 0
      ? rawNakamaMatchId
      : '';
    var isPlayer1 = row.player1_participant_id === row.participant_id;
    var userReady = isPlayer1 ? parsePgBoolean(row.ready_player1) : parsePgBoolean(row.ready_player2);
    var opponentReady = isPlayer1 ? parsePgBoolean(row.ready_player2) : parsePgBoolean(row.ready_player1);
    var opponentName = isPlayer1 ? row.p2_name : row.p1_name;
    var opponentIsBot = isPlayer1 ? parsePgBoolean(row.player2_is_bot) : parsePgBoolean(row.player1_is_bot);

    // Forfeited / eliminated / disqualified players must never see play or
    // rejoin actions — their tournament journey is over.  Check this before
    // the per-match-state branches below so a stale in_progress / ready match
    // doesn't let them back in.
    var inactiveStatuses = ['eliminated', 'forfeited', 'disqualified'];
    if (inactiveStatuses.indexOf(String(row.participant_status || '')) !== -1) {
      kind = 'view_results';
      label = 'View results';
    } else if (row.tournament_status === 'completed' || row.tournament_status === 'cancelled') {
      kind = 'view_results';
      label = 'View results';
    } else if (row.match_status === 'in_progress' && liveNakamaMatchId) {
      if (tournamentRuntimeMayExist(nk, logger, liveNakamaMatchId)) {
        kind = 'rejoin_match';
        label = buildTournamentActionLabel(kind, row, opponentName);
      }
      // If stale/unknown, keep the default view action.
    } else if (row.tournament_status === 'paused') {
      kind = 'view';
      label = 'Tournament paused';
    } else if (row.match_status === 'tiebreak_pending') {
      kind = 'waiting_tiebreak';
      label = 'Tied match — awaiting organizer';
    } else if (row.match_status === 'ready') {
      if (opponentIsBot) {
        kind = 'play_match';
        label = buildTournamentActionLabel(kind, row, opponentName);
      } else if (userReady && !opponentReady) {
        kind = 'waiting_for_opponent';
        label = buildTournamentActionLabel(kind, row, opponentName);
      } else {
        kind = 'ready_up';
        label = buildTournamentActionLabel(kind, row, opponentName);
      }
    } else if (row.tournament_status === 'in_progress' || row.tournament_status === 'paused') {
        kind = 'waiting_next_round';
        label = 'Waiting next round';
    } else if (row.tournament_status === 'completed') {
      kind = 'view_results';
      label = 'View results';
    } else if (row.tournament_status === 'registration') {
      kind = 'registered';
      label = 'Registered';
    } else if (row.tournament_status === 'upcoming') {
      kind = 'waiting_start';
      label = 'Waiting for start';
    }

    var admission = row.operations_admission ? operationsJson(row.operations_admission) : null;
    if (admission && admission.state === 'held' && kind !== 'rejoin_match' && kind !== 'view_results') {
      kind = 'view';
      label = 'Tournament on hold — waiting for the organizer';
    } else if (admission && ['ready_up','play_match','waiting_for_opponent'].indexOf(kind) >= 0 && ['ready','legacy'].indexOf(admission.state) < 0) {
      kind = 'view';
      label = admission.state === 'checkin_required' ? 'Check in for today' : admission.state === 'scheduled' ? 'View match schedule' : 'View tournament update';
    }

    return JSON.stringify({
      action: {
        kind: kind,
        label: label,
        tournamentId: row.tournament_id,
        tournamentName: row.tournament_name,
        tournamentStatus: row.tournament_status,
        participantStatus: row.participant_status || null,
        finalPlacement: row.final_placement ? parseInt(row.final_placement) : null,
        matchId: row.match_id || null,
        nakamaMatchId: liveNakamaMatchId || null,
        opponentName: opponentName || 'Opponent',
        roundNumber: row.round_number ? parseInt(row.round_number) : null,
        matchNumber: row.match_number ? parseInt(row.match_number) : null,
        bracketType: row.bracket_type || null,
        totalRounds: row.total_rounds ? parseInt(row.total_rounds) : null,
        userReady: userReady,
        opponentReady: opponentReady,
        admission: admission,
      },
    });
  } catch (error) {
    logger.error('Error getting current tournament action: ' + error);
    throw error;
  }
}

// Auto-forfeit helper function for cron job
export function autoForfeitNoShowMatches(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger
): boolean {
  try {
    maintainTournamentOperations(nk, logger);
    recoverPendingTournamentProgression(nk, logger, function(eventId) {
      runInitialTournamentProgressionPass(nk, logger, eventId, true);
    });
    recoverTournamentFinalizations(nk, logger);
    repairStuckTournamentMatchStarts(nk, logger);

    // Backfill legacy rows where ready_at was historically null after entering ready state.
    nk.sqlExec(
      `UPDATE tournament_matches tm
       SET ready_at = NOW()
       FROM tournaments t
       WHERE tm.tournament_id = t.id
         AND t.status = 'in_progress'
         AND tm.status = 'ready'
         AND tm.ready_at IS NULL
         AND NOT EXISTS(SELECT 1 FROM tournament_operations o WHERE o.tournament_id=t.id AND o.enabled)`,
      []
    );

    // Find matches that stayed in ready state beyond no-show timeout.
    // Using NOW() - INTERVAL in SQL gives exact timing regardless of cron schedule.
    // Human-vs-bot: 60s (bot auto-readies, human just clicks Play).
    // Human-vs-human: same server-authoritative 60s ready-check window.
    var hvbNoShowSeconds = Math.max(1, Math.ceil(MATCH_NOSHOW_TIMEOUT_MS / 1000));
    var hvhNoShowSeconds = Math.max(1, Math.ceil(MATCH_NOSHOW_HVH_TIMEOUT_MS / 1000));

    var result = nk.sqlQuery(
      `SELECT tm.id as match_id, tm.tournament_id, tm.ready_player1, tm.ready_player2,
              tm.round_number, tm.match_number, tm.bracket_type, tm.ready_at, tm.series_game_count,
              tm.player1_participant_id, tm.player2_participant_id,
              p1.user_id as player1_user_id, p2.user_id as player2_user_id,
              p1.is_bot as player1_is_bot, p2.is_bot as player2_is_bot,
              p1.seed_number as player1_seed, p2.seed_number as player2_seed
       FROM tournament_matches tm
       LEFT JOIN tournament_participants p1 ON p1.id = tm.player1_participant_id
       LEFT JOIN tournament_participants p2 ON p2.id = tm.player2_participant_id
       JOIN tournaments t ON t.id = tm.tournament_id
       WHERE tm.status = 'ready'
         AND NOT EXISTS(SELECT 1 FROM tournament_operations o WHERE o.tournament_id=t.id AND o.enabled)
         AND tm.ready_at IS NOT NULL
         AND t.status = 'in_progress'
         AND NOT (tm.ready_player1 = true AND tm.ready_player2 = true)
         AND NOT (COALESCE(p1.is_bot, false) = true AND COALESCE(p2.is_bot, false) = true)
         AND (
           -- Human-vs-bot: 60s (bot is always ready, the human just clicks Play)
           ((COALESCE(p1.is_bot, false) = true OR COALESCE(p2.is_bot, false) = true)
            AND tm.ready_at < NOW() - INTERVAL '` + hvbNoShowSeconds + ` seconds')
           OR
           -- Human-vs-human: aligns with client READY_CHECK_TIMEOUT_MS
           ((COALESCE(p1.is_bot, false) = false AND COALESCE(p2.is_bot, false) = false)
            AND tm.ready_at < NOW() - INTERVAL '` + hvhNoShowSeconds + ` seconds')
         )`,
      []
    );

    var rows = Array.isArray(result) ? result : [];
    for (var i = 0; i < rows.length; i++) {
      var match = rows[i];
      var player1IsBot = parsePgBoolean(match.player1_is_bot);
      var player2IsBot = parsePgBoolean(match.player2_is_bot);
      var readyPlayer1 = parsePgBoolean(match.ready_player1);
      var readyPlayer2 = parsePgBoolean(match.ready_player2);
      var absentParticipant1 = !readyPlayer1 && !player1IsBot ? match.player1_participant_id : null;
      var absentParticipant2 = !readyPlayer2 && !player2IsBot ? match.player2_participant_id : null;
      if ((!absentParticipant1 && !absentParticipant2) ||
          !match.player1_participant_id || !match.player2_participant_id) continue;

      // Serialize with runtime creation. A scan is only a candidate: readiness,
      // cancellation, participant replacement, or the next series game may have
      // changed this row while earlier candidates were being processed.
      var noShowLock = tryAcquireRuntimeLock(nk, logger, 'tournament_match_start:' + match.match_id, 30000);
      if (!noShowLock) continue;
      try {
        var claimedNoShows = nk.sqlQuery(
          `WITH active_event AS MATERIALIZED (
             SELECT id FROM tournaments WHERE id = $2 AND status = 'in_progress' FOR UPDATE
           ) UPDATE tournament_participants tp
           SET status = 'forfeited', eliminated_at = COALESCE(tp.eliminated_at, NOW())
           FROM tournament_matches tm JOIN tournaments t ON t.id = tm.tournament_id
           JOIN active_event e ON e.id = t.id
           WHERE tm.id = $1 AND tm.tournament_id = $2
             AND tm.status = 'ready' AND t.status = 'in_progress'
             AND tm.ready_at = $3::timestamptz
             AND COALESCE(tm.series_game_count, 0) = $4
             AND tm.ready_player1 IS NOT DISTINCT FROM $5::boolean
             AND tm.ready_player2 IS NOT DISTINCT FROM $6::boolean
             AND tm.player1_participant_id = $7::uuid
             AND tm.player2_participant_id = $8::uuid
             AND tp.tournament_id = tm.tournament_id
             AND tp.id IN ($9::uuid, $10::uuid)
             AND COALESCE(tp.is_bot, false) = false
             AND tp.status NOT IN ('forfeited', 'disqualified', 'eliminated')
           RETURNING tp.id`,
          [match.match_id, match.tournament_id, match.ready_at, Number(match.series_game_count) || 0,
            match.ready_player1, match.ready_player2, match.player1_participant_id, match.player2_participant_id,
            absentParticipant1, absentParticipant2]
        );
        if (!Array.isArray(claimedNoShows) || claimedNoShows.length === 0) continue;
        var sendNoShowLoss = function(userId: string | null | undefined, reason: string, bodyText: string): void {
          if (!userId) return;
          try {
            createTournamentNotification(
              nk,
              logger,
              userId,
              'tournament_match_forfeit_loss',
              'Match Forfeited - No Show',
              bodyText,
              {
                matchId: match.match_id,
                tournamentId: match.tournament_id,
                reason: reason,
                roundNumber: match.round_number ? parseInt(match.round_number) : null,
                matchNumber: match.match_number ? parseInt(match.match_number) : null,
                bracketType: match.bracket_type || null,
              },
              '/tournament/' + match.tournament_id
            );
          } catch (notifyError) {
            logger.warn('Failed to send no-show forfeit notification: ' + notifyError);
          }
        };

        if (!readyPlayer1 && !readyPlayer2) {
          logger.info('Double no-show detected in match ' + match.match_id);
          var participant1 = match.player1_participant_id ? String(match.player1_participant_id) : '';
          var participant2 = match.player2_participant_id ? String(match.player2_participant_id) : '';
          if (!participant1 || !participant2) {
            logger.warn('Double no-show skipped due to missing participants for match ' + match.match_id);
            continue;
          }

          var replacedAny = false;
          var replacementP1 = replaceParticipantInPendingOrReadyMatchWithBot(
            nk,
            logger,
            match.tournament_id,
            participant1
          );
          if (replacementP1.replaced) {
            replacedAny = true;
          }
          var replacementP2 = replaceParticipantInPendingOrReadyMatchWithBot(
            nk,
            logger,
            match.tournament_id,
            participant2
          );
          if (replacementP2.replaced) {
            replacedAny = true;
          }

          sendNoShowLoss(
            match.player1_user_id,
            'double_no_show',
            'You missed the ready-check window and were marked as a no-show.'
          );
          sendNoShowLoss(
            match.player2_user_id,
            'double_no_show',
            'You missed the ready-check window and were marked as a no-show.'
          );

          if (replacedAny) {
            nk.sqlExec(
              `WITH ops_event_lock AS MATERIALIZED (SELECT id FROM tournaments WHERE id=(SELECT tournament_id FROM tournament_matches WHERE id=$1) FOR UPDATE)
      UPDATE tournament_matches
               SET forfeit_reason = 'double_no_show_replaced'
               WHERE tournament_matches.tournament_id IN(SELECT id FROM ops_event_lock) AND id = $1`,
              [match.match_id]
            );
            runTournamentMaintenanceCycle(nk, logger, match.tournament_id);
            logger.info('Double no-show participants replaced by bots for match ' + match.match_id);
            continue;
          }

          // No eligible winner remains in this pairing. Preserve the empty
          // slot so later rounds can award a bye only to a present opponent.
          autoReportTournamentResult(nk, logger, match.match_id, null, 0, 0, true, true);
          nk.sqlExec(
            `WITH ops_event_lock AS MATERIALIZED (SELECT id FROM tournaments WHERE id=$2 FOR UPDATE)
             UPDATE tournament_matches SET forfeit_reason='double_no_show'
             WHERE tournament_id IN(SELECT id FROM ops_event_lock) AND id=$1 AND status='forfeit'`,
            [match.match_id, match.tournament_id]
          );
          logger.info('Double no-show settled without a winner for match ' + match.match_id);
          continue;
        }

        var readyParticipantId: string | null = null;
        var readyUserId: string | null = null;
        var noShowParticipantId: string | null = null;
        var noShowUserId: string | null = null;

        // Determine winner (the one who was ready) and loser (no-show)
        if (readyPlayer1 && !readyPlayer2) {
          readyParticipantId = match.player1_participant_id;
          readyUserId = match.player1_user_id;
          noShowParticipantId = match.player2_participant_id;
          noShowUserId = match.player2_user_id;
          logger.info('No-show detected in match ' + match.match_id + ': player 2');
        } else if (readyPlayer2 && !readyPlayer1) {
          readyParticipantId = match.player2_participant_id;
          readyUserId = match.player2_user_id;
          noShowParticipantId = match.player1_participant_id;
          noShowUserId = match.player1_user_id;
          logger.info('No-show detected in match ' + match.match_id + ': player 1');
        } else {
          logger.warn('Unexpected ready flags during no-show evaluation for match ' + match.match_id);
          continue;
        }

        if (!readyParticipantId || !noShowParticipantId) {
          logger.warn('Auto-forfeit skipped: missing participants for match ' + match.match_id);
          continue;
        }

        var replacementResult = replaceParticipantInPendingOrReadyMatchWithBot(
          nk,
          logger,
          match.tournament_id,
          noShowParticipantId
        );

        if (replacementResult.replaced) {
          nk.sqlExec(
            `WITH ops_event_lock AS MATERIALIZED (SELECT id FROM tournaments WHERE id=(SELECT tournament_id FROM tournament_matches WHERE id=$1) FOR UPDATE)
      UPDATE tournament_matches
             SET forfeit_reason = 'no_show_replaced'
             WHERE tournament_matches.tournament_id IN(SELECT id FROM ops_event_lock) AND id = $1`,
            [match.match_id]
          );
          try {
            if (readyUserId) createTournamentNotification(
              nk,
              logger,
              readyUserId,
              'tournament_match_ready',
              'Opponent Replaced By Bot',
              'Your opponent no-showed. A tournament bot has been assigned. Start the match to continue.',
              {
                matchId: match.match_id,
                tournamentId: match.tournament_id,
                reason: 'opponent_no_show_replaced',
                roundNumber: match.round_number ? parseInt(match.round_number) : null,
                bracketType: match.bracket_type || null,
              },
              '/tournament/' + match.tournament_id
            );
          } catch (notifyError) {
            logger.warn('Failed to send no-show replacement notification: ' + notifyError);
          }

          if (noShowUserId) {
            sendNoShowLoss(
              noShowUserId,
              'no_show_replaced',
              'You missed the match start time and were replaced by a bot.'
            );
          }
          runTournamentMaintenanceCycle(nk, logger, match.tournament_id);
          logger.info('Replaced no-show participant with bot for match ' + match.match_id);
          continue;
        }

        // Fallback: if replacement could not be applied, keep legacy auto-forfeit advancement.
        var winnerIsPlayer1 = readyParticipantId === match.player1_participant_id;
        var player1Score = winnerIsPlayer1 ? 1 : 0;
        var player2Score = winnerIsPlayer1 ? 0 : 1;
        autoReportTournamentResult(nk, logger, match.match_id, readyUserId, player1Score, player2Score, false, true);
        nk.sqlExec(
          `WITH ops_event_lock AS MATERIALIZED (SELECT id FROM tournaments WHERE id=(SELECT tournament_id FROM tournament_matches WHERE id=$1) FOR UPDATE)
      UPDATE tournament_matches SET forfeit_reason = 'no_show' WHERE tournament_matches.tournament_id IN(SELECT id FROM ops_event_lock) AND id = $1 AND status = 'completed'`,
          [match.match_id]
        );
        logger.info('Fallback no-show auto-forfeit applied for match ' + match.match_id);
      } finally {
        releaseRuntimeLock(nk, logger, noShowLock);
      }
    }

    resolvePlayableTournamentMatchesWithInactiveParticipants(nk, logger);

    // Resolve in-progress matches with no connected players past grace window
    try {
      var graceMs = DISCONNECT_GRACE_MS;
      var cutoffIso = new Date(Date.now() - graceMs).toISOString();
      var initializationCutoffIso = new Date(Date.now() - MATCH_START_INITIALIZATION_GRACE_MS).toISOString();
      var stalledResult = nk.sqlQuery(
        `SELECT tm.id as match_id, tm.nakama_match_id,
                (EXTRACT(EPOCH FROM (NOW() - COALESCE(tm.last_activity_at, tm.started_at, NOW()))) * 1000)::int as stale_ms
         FROM tournament_matches tm
         JOIN tournaments t ON t.id = tm.tournament_id
         WHERE tm.status = 'in_progress'
           AND tm.nakama_match_id IS NOT NULL
           AND tm.nakama_match_id NOT LIKE '__starting__:%'
           AND t.status = 'in_progress'
           AND tm.last_activity_at IS NOT NULL
           AND tm.last_activity_at < $1
           AND (tm.started_at IS NULL OR tm.started_at < $2)`,
        [cutoffIso, initializationCutoffIso]
      );
      var stalledRows = Array.isArray(stalledResult) ? stalledResult : [];
      for (var k = 0; k < stalledRows.length; k++) {
        var stalled = stalledRows[k];
        var nakamaMatchId = stalled.nakama_match_id;
        var shouldResolve = false;
        if (!nakamaMatchId) {
          shouldResolve = true;
        } else if (String(nakamaMatchId).indexOf('__starting__:') === 0) {
          // Defensive guard in case old rows bypass query filters.
          shouldResolve = false;
        } else {
          try {
            var matchInfo = nk.matchGet(nakamaMatchId);
            shouldResolve = !matchInfo;
          } catch (matchError) {
            // NEVER force-resolve on a transient matchGet error.  If Nakama is
            // restarting or has a momentary hiccup, falsely resolving a LIVE
            // match would award the win to the wrong player (0-0 → seed
            // tiebreaker).  Instead, skip this match this tick — the next cron
            // run (20 s later) will re-evaluate.
            logger.warn(
              'matchGet failed for ' + nakamaMatchId +
              ' (match ' + stalled.match_id + ') — skipping, will retry: ' + matchError
            );
            shouldResolve = false;
          }
        }
        if (shouldResolve) {
          nk.sqlExec(
            `WITH ops_event_lock AS MATERIALIZED (SELECT id FROM tournaments WHERE id=(SELECT tournament_id FROM tournament_matches WHERE id=$1) FOR UPDATE)
      UPDATE tournament_matches tm
             SET status = 'ready', nakama_match_id = NULL, started_at = NULL,
                 ready_at = NOW(), ready_player1 = false, ready_player2 = false,
                 spectator_count = 0, last_activity_at = NOW()
             WHERE tm.tournament_id IN(SELECT id FROM ops_event_lock) AND id = $1 AND status = 'in_progress' AND nakama_match_id = $2
               AND EXISTS (SELECT 1 FROM tournaments t WHERE t.id = tm.tournament_id AND t.status = 'in_progress')`,
            [stalled.match_id, nakamaMatchId]
          );
        }
      }
    } catch (stalledError) {
      logger.error('Error checking stalled tournament matches: ' + stalledError);
    }

    try {
      var allActiveResult = nk.sqlQuery(
        `SELECT id FROM tournaments WHERE status = 'in_progress'`,
        []
      );
      var allActiveRows = Array.isArray(allActiveResult) ? allActiveResult : [];
      for (var p = 0; p < allActiveRows.length && p < 50; p++) {
        try {
          runTournamentMaintenanceCycle(nk, logger, allActiveRows[p].id);
        } catch (progErr) {
          logger.warn('Failed tournament maintenance cycle for ' + allActiveRows[p].id + ': ' + progErr);
        }
      }
    } catch (allErr) {
      logger.error('Error in unconditional bot-match resolution: ' + allErr);
    }
  } catch (error) {
    logger.error('Error in auto-forfeit job: ' + error);
    return false;
  }
  return true;
}

// Tournament notification helper - creates a notification for a user
export function createTournamentNotification(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger,
  userId: string,
  type: string,
  title: string,
  body: string,
  data: any,
  actionUrl?: string,
  expiresAtMinutes?: number
): boolean {
  try {
    if (!shouldStoreNotification(nk, userId, type)) {
      return true;
    }

    var payloadData: any = {};
    if (data && typeof data === 'object') {
      for (var key in data) {
        if (Object.prototype.hasOwnProperty.call(data, key)) {
          payloadData[key] = data[key];
        }
      }
    }
    payloadData.type = type;
    payloadData.title = title;
    payloadData.body = body;
    payloadData.inbox = true;
    payloadData.createdAt = new Date().toISOString();
    if (actionUrl) {
      payloadData.actionUrl = actionUrl;
    }

    // Compute expires_at based on notification type to prevent stale alerts.
    var expiresAt: string | null = null;
    var expiresMinutes = expiresAtMinutes;
    if (expiresMinutes === undefined || expiresMinutes === null) {
      if (type === 'tournament_ready_check' || type === 'tournament_match_ready') {
        expiresMinutes = 30;
      } else if (type === 'tournament_reminder_1h' || type === 'tournament_reminder_15m') {
        expiresMinutes = 120;
      } else if (type === 'tournament_match_forfeit_win' || type === 'tournament_match_forfeit_loss') {
        expiresMinutes = 1440;
      } else if (type === 'tournament_eliminated' || type === 'tournament_victory' || type === 'tournament_complete') {
        expiresMinutes = 4320;
      } else {
        expiresMinutes = 1440;
      }
    }
    if (expiresMinutes > 0) {
      var expireDate = new Date(Date.now() + expiresMinutes * 60 * 1000);
      expiresAt = expireDate.toISOString();
    }

    // Insert into notifications table with idempotency guard.
    var insertResult = nk.sqlQuery(
      `INSERT INTO notifications (user_id, type, title, body, data, action_url, is_read, created_at, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, false, NOW(), $7)
       ON CONFLICT DO NOTHING
       RETURNING id`,
      [userId, type, title, body, JSON.stringify(payloadData), actionUrl || null, expiresAt]
    );
    var insertRows = Array.isArray(insertResult) ? insertResult : [];
    var persisted = insertRows.length > 0;
    if (!persisted && type === 'tournament_ready_check' && payloadData.tournamentId && payloadData.matchId) {
      var updateResult = nk.sqlQuery(
        `UPDATE notifications
         SET title = $3,
             body = $4,
             data = $5,
             action_url = $6,
             is_read = false,
             created_at = NOW(),
             expires_at = $9
         WHERE user_id = $1
           AND type = $2
           AND data->>'tournamentId' = $7
           AND data->>'matchId' = $8
           AND (
             COALESCE((data->>'readyRevision')::bigint, -1) < $10::bigint
             OR (COALESCE((data->>'readyRevision')::bigint, -1) = $10::bigint
                 AND NULLIF(data->>'nakamaMatchId', '') IS NULL
                 AND $11::text IS NOT NULL)
           )
         RETURNING id`,
        [
          userId,
          type,
          title,
          body,
          JSON.stringify(payloadData),
          actionUrl || null,
          String(payloadData.tournamentId),
          String(payloadData.matchId),
          expiresAt,
          Number(payloadData.readyRevision) || 0,
          payloadData.nakamaMatchId || null,
        ]
      );
      var updateRows = Array.isArray(updateResult) ? updateResult : [];
      persisted = updateRows.length > 0;
    }
    if (!persisted) {
      return true;
    }

    // Send real-time only if user notification preferences allow it.
    try {
      if (shouldSendRealtimeNotification(nk, userId, type)) {
        nk.notificationSend(userId, title, payloadData, 1, undefined, true);
      }
    } catch (realtimeError) { logger.warn('Failed to send tournament realtime notification: ' + realtimeError); }

    // Send Telegram bot notification for selected tournament event types.
    try {
      sendTournamentEventNotification(nk, logger, userId, type, payloadData, title, body);
    } catch (botError) {
      logger.warn('Failed to send tournament bot notification: ' + botError);
    }
    return true;
  } catch (error) {
    var message = '' + error;
    if (message.indexOf('idx_notifications_tournament_reminder_unique') !== -1) {
      logger.debug('Duplicate tournament reminder suppressed for user ' + userId);
      return true;
    }
    if (message.indexOf('idx_notifications_tournament_event_unique') !== -1) {
      logger.debug('Duplicate tournament event notification suppressed for user ' + userId);
      return true;
    }
    logger.warn('Failed to create tournament notification: ' + error);
    return false;
  }
}

// Match ready notification - called when a match becomes ready
export function sendMatchReadyNotification(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger,
  userId: string,
  tournamentId: string,
  tournamentName: string,
  matchId: string,
  opponentName: string,
  matchContext?: {
    roundNumber?: number | null;
    matchNumber?: number | null;
    bracketType?: string | null;
  }
): void {
  var roundText = matchContext && matchContext.bracketType === 'grand_final'
    ? 'Grand Final'
    : (matchContext && matchContext.roundNumber
      ? ((matchContext.bracketType === 'losers' ? 'Losers Round ' : 'Round ') + matchContext.roundNumber)
      : 'Your tournament match');
  var body = roundText + ' against ' + opponentName + ' in ' + tournamentName + ' is ready. Tap to play.';
  createTournamentNotification(
    nk,
    logger,
    userId,
    'tournament_match_ready',
    roundText + ' is Ready!',
    body,
    {
      tournamentId: tournamentId,
      matchId: matchId,
      opponentName: opponentName,
      tournamentName: tournamentName,
      roundNumber: matchContext?.roundNumber || null,
      matchNumber: matchContext?.matchNumber || null,
      bracketType: matchContext?.bracketType || null,
    },
    '/tournament/' + tournamentId
  );
}

// Elimination notification - called when user is eliminated
export function sendEliminationNotification(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger,
  userId: string,
  tournamentId: string,
  tournamentName: string,
  placement: number
): void {
  var title = 'Tournament Result';
  var body = 'You finished #' + placement + ' in ' + tournamentName;

  createTournamentNotification(
    nk,
    logger,
    userId,
    'tournament_eliminated',
    title,
    body,
    {
      tournamentId: tournamentId,
      placement: placement,
      tournamentName: tournamentName,
    },
    '/tournament/' + tournamentId
  );
}

// Victory notification - called when user wins tournament
export function sendVictoryNotification(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger,
  userId: string,
  tournamentId: string,
  tournamentName: string,
  rewards: any
): void {
  createTournamentNotification(
    nk,
    logger,
    userId,
    'tournament_victory',
    'Congratulations - You Won!',
    'You won ' + tournamentName + '! Check the final standings.',
    {
      tournamentId: tournamentId,
      tournamentName: tournamentName,
      rewards: rewards,
    },
    '/tournament/' + tournamentId
  );
}

// Export the auto-forfeit function for use in cron job
export var tournamentExperienceHelpers = {
  autoForfeitNoShowMatches: autoForfeitNoShowMatches,
  sendMatchReadyNotification: sendMatchReadyNotification,
  sendEliminationNotification: sendEliminationNotification,
  sendVictoryNotification: sendVictoryNotification,
  createTournamentNotification: createTournamentNotification,
  MATCH_NOSHOW_TIMEOUT_MS: MATCH_NOSHOW_TIMEOUT_MS,
  MATCH_NOSHOW_HVH_TIMEOUT_MS: MATCH_NOSHOW_HVH_TIMEOUT_MS,
};
