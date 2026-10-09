import { runTournamentMaintenanceCycle } from '../main/tournament-advance';
import { getTournamentBotDisplayName } from '../main/tournament-bots';
import { MATCH_START_INITIALIZATION_GRACE_MS } from '../main/tournament-match-start';
import { getAdminInfoForFeatures, parseJsonb, requireAdminForFeatures, requireSuperAdminForFeatures } from './helpers';
import { parseRpcPayload } from './notifications';
import {
  DISCONNECT_GRACE_MS,
  READY_CHECK_TIMEOUT_MS,
  READY_MATCH_START_REPAIR_GRACE_MS,
} from './tournament-experience';

interface DiagnosticPlayer {
  id: string;
  displayName: string;
  isBot: boolean;
  ready: boolean;
  status: string;
}

interface DiagnosticMatch {
  id: string;
  bracketType: string;
  roundNumber: number;
  matchNumber: number;
  status: string;
  bestOf: number;
  seriesGameCount: number;
  seriesWinsPlayer1: number;
  seriesWinsPlayer2: number;
  player1: DiagnosticPlayer | null;
  player2: DiagnosticPlayer | null;
  readyAt: string | null;
  startedAt: string | null;
  lastActivityAt: string | null;
  runtimeId: string | null;
  runtimeState: 'live' | 'missing' | 'unknown' | 'starting' | 'none';
  condition: string;
  severity: 'info' | 'warning';
  explanation: string;
}

function pgBoolean(value: any): boolean {
  return value === true || value === 't' || value === 'true' || value === 1 || value === '1';
}

function timestamp(value: any): string | null {
  if (value === null || value === undefined) return null;
  var date = new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error('A stored tournament timestamp could not be read.');
  return date.toISOString();
}

function elapsed(timestampValue: string | null, checkedAtMs: number): number | null {
  return timestampValue ? Math.max(0, checkedAtMs - new Date(timestampValue).getTime()) : null;
}

function participant(row: any, slot: number): DiagnosticPlayer | null {
  var prefix = 'player' + slot;
  var id = row[prefix + '_participant_id'];
  if (!id) return null;
  var isBot = pgBoolean(row[prefix + '_is_bot']);
  return {
    id: String(id),
    displayName: isBot
      ? getTournamentBotDisplayName(row[prefix + '_bot_key'], id, row[prefix + '_name'])
      : String(row[prefix + '_name'] || 'Player'),
    isBot: isBot,
    ready: pgBoolean(row['ready_player' + slot]),
    status: String(row[prefix + '_status'] || 'unknown'),
  };
}

function describeMatch(
  match: DiagnosticMatch,
  tournamentStatus: string,
  checkedAtMs: number,
  runtimeSize: number | null,
  readinessTimeoutMs: number = READY_CHECK_TIMEOUT_MS
): void {
  function set(condition: string, severity: 'info' | 'warning', explanation: string): void {
    match.condition = condition;
    match.severity = severity;
    match.explanation = explanation;
  }

  if (match.status === 'tiebreak_pending') {
    set('tiebreak_required','warning','The game ended tied. An administrator must prepare a tiebreak replay using unused frozen content, or record an explicit adjudication. Seed alone cannot decide the winner.');
    return;
  }
  if (match.status === 'completed' || match.status === 'bye' || match.status === 'forfeit') {
    set(
      'resolved',
      'info',
      match.status === 'bye' ? 'Bye recorded; no game is required.' : 'The bracket result has been recorded.'
    );
    return;
  }
  if (tournamentStatus === 'completed' || tournamentStatus === 'cancelled') {
    set('event_closed', 'info', 'The tournament is ' + tournamentStatus + '; no new games will start.');
    return;
  }
  if (match.status === 'in_progress' && match.runtimeState === 'live') {
    var idleMs = elapsed(match.lastActivityAt || match.startedAt, checkedAtMs);
    if (runtimeSize === 0 && idleMs !== null && idleMs >= DISCONNECT_GRACE_MS) {
      set(
        'runtime_empty',
        'warning',
        'The game runtime exists with no connected sessions, and the last recorded activity is beyond the disconnect grace period. Refresh to confirm its current state.'
      );
    } else {
      set(
        'live',
        'info',
        tournamentStatus === 'paused'
          ? 'The existing game runtime is live. The tournament is paused, so subsequent games wait for resume.'
          : 'The game runtime is live. Player connection and game progress remain controlled by the game.'
      );
    }
    return;
  }
  if (match.status === 'in_progress' && match.runtimeState === 'missing') {
    set(
      'runtime_missing',
      'warning',
      'The stored game runtime was not found. Refresh to confirm; the progression check does not reset game runtimes.' +
        (tournamentStatus === 'paused' ? ' The tournament remains paused.' : '')
    );
    return;
  }
  if (match.status === 'in_progress' && match.runtimeState === 'unknown') {
    set(
      'runtime_unknown',
      'warning',
      'The runtime lookup failed, so game availability is unknown. Refresh to check again; no missing game is assumed.'
    );
    return;
  }
  if (tournamentStatus === 'paused') {
    set(
      'paused',
      'info',
      'The tournament is paused. New games and bracket progression intentionally wait until an admin resumes it.'
    );
    return;
  }
  if (tournamentStatus !== 'in_progress') {
    set(
      'awaiting_start',
      'info',
      'The tournament has not started. Readiness and bracket progression are not running yet.'
    );
    return;
  }
  if (match.runtimeState === 'starting' || match.status === 'in_progress') {
    var startAgeMs = elapsed(match.startedAt, checkedAtMs);
    if (startAgeMs !== null && startAgeMs < MATCH_START_INITIALIZATION_GRACE_MS) {
      set('starting', 'info', 'A game start is being initialized within the normal startup grace period.');
    } else {
      set(
        'start_delayed',
        'warning',
        'No usable runtime is recorded after a game start was claimed. Scheduled startup repair handles this state; the progression check does not reset runtimes.'
      );
    }
    return;
  }
  if (!match.player1 || !match.player2) {
    set(
      match.status === 'pending' ? 'awaiting_players' : 'missing_players',
      match.status === 'pending' ? 'info' : 'warning',
      match.status === 'pending'
        ? 'Waiting for entrants from earlier bracket results. Empty future-round slots are expected.'
        : 'This match is marked ready but a participant slot is empty. Review the preceding bracket results.'
    );
    return;
  }
  var inactive = ['forfeited', 'eliminated', 'disqualified'];
  if (inactive.indexOf(match.player1.status) !== -1 || inactive.indexOf(match.player2.status) !== -1) {
    set(
      'participant_unavailable',
      'warning',
      'A participant is no longer active. Scheduled participant handling must reconcile this match; the progression check does not force a forfeit.'
    );
    return;
  }
  if (match.status === 'pending') {
    set(
      'awaiting_activation',
      'warning',
      'Both participant slots are assigned, but the match is still pending. A progression check can reevaluate bracket advancement.'
    );
    return;
  }
  if (match.player1.isBot && match.player2.isBot) {
    set(
      'automated_match',
      'info',
      'Both entrants are tournament bots. Existing tournament maintenance processes this match under the configured bot rules.'
    );
    return;
  }
  var readyAgeMs = elapsed(match.readyAt, checkedAtMs);
  var bothReady =
    (match.player1.ready || match.player1.isBot) && (match.player2.ready || match.player2.isBot);
  if (bothReady) {
    set(
      readyAgeMs !== null && readyAgeMs >= READY_MATCH_START_REPAIR_GRACE_MS
        ? 'ready_start_delayed'
        : 'ready_to_start',
      readyAgeMs !== null && readyAgeMs >= READY_MATCH_START_REPAIR_GRACE_MS ? 'warning' : 'info',
      'Both entrants are ready. Waiting for game startup; scheduled startup repair handles delays.'
    );
  } else if (readyAgeMs === null) {
    var anyHumanReady =
      (!match.player1.isBot && match.player1.ready) || (!match.player2.isBot && match.player2.ready);
    set(
      anyHumanReady ? 'readiness_clock_missing' : 'waiting_readiness',
      anyHumanReady ? 'warning' : 'info',
      anyHumanReady
        ? 'A player is ready, but no readiness start time is recorded. A readiness deadline cannot be determined from this snapshot.'
        : 'Waiting for player readiness. No readiness countdown is currently recorded; players can ready up again.'
    );
  } else if (readyAgeMs >= readinessTimeoutMs) {
    set(
      'readiness_overdue',
      'warning',
      'The readiness window has elapsed with an entrant still unready. Scheduled no-show processing applies the existing tournament policy; this check does not force forfeits.'
    );
  } else {
    set(
      'waiting_readiness',
      'info',
      'Waiting for player readiness within the current server readiness window.'
    );
  }
}

function describeProgressionWait(
  matches: DiagnosticMatch[],
  rows: any[],
  tournament: any,
  checkedAtMs: number
): void {
  if (tournament.status !== 'in_progress' || matches.length === 0) return;
  var pending: DiagnosticMatch | null = null;
  var latestResolved: DiagnosticMatch | null = null;
  var final: DiagnosticMatch | null = null;
  var lastProgressionAt = timestamp(tournament.last_progression_at);
  var latestActivityMs = lastProgressionAt ? new Date(lastProgressionAt).getTime() : null;
  for (var i = 0; i < matches.length; i++) {
    var match = matches[i];
    if (match.status === 'ready' || match.status === 'in_progress') return;
    if (match.status === 'pending' && !pending) pending = match;
    if (match.condition === 'resolved') {
      latestResolved = match;
      if (
        tournament.format === 'double_elimination'
          ? match.bracketType === 'grand_final'
          : match.bracketType === 'winners' && match.roundNumber === Number(tournament.total_rounds)
      )
        final = match;
    }
    var activityAt = timestamp(rows[i].completed_at) || timestamp(rows[i].last_activity_at);
    if (activityAt) latestActivityMs = Math.max(latestActivityMs || 0, new Date(activityAt).getTime());
  }
  if (!latestResolved) return;
  var target = pending || final || latestResolved;
  // Match the existing status-sync maintenance window. This is a diagnostic
  // grace period, not a new competition timer or a claim that work has failed.
  var graceMs = 30000;
  var overdue =
    lastProgressionAt !== null && latestActivityMs !== null && checkedAtMs - latestActivityMs >= graceMs;
  target.condition = !pending && final ? 'completion_pending' : 'progression_pending';
  target.severity = overdue ? 'warning' : 'info';
  target.explanation =
    !pending && final
      ? 'A final result is recorded, but the tournament is still in progress. A progression check can reevaluate completion or a required final reset.'
      : 'No ready or running games remain after recorded bracket results. Further bracket progression is pending; a progression check can reevaluate it.';
  if (!overdue) target.explanation += ' The normal maintenance window may still be in progress.';
}

function getTournament(nk: nkruntime.Nakama, tournamentId: string): any {
  var result = nk.sqlQuery(
    `SELECT id, name, status, format, current_round, total_rounds, bracket_size,
            (SELECT policy::text FROM tournament_operations o WHERE o.tournament_id=tournaments.id AND o.enabled) operations_policy,
            (SELECT publication_state FROM tournament_operations o WHERE o.tournament_id=tournaments.id AND o.enabled) publication_state,
            to_char(last_progression_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS last_progression_at
     FROM tournaments WHERE id = $1`,
    [tournamentId]
  );
  var rows = Array.isArray(result) ? result : [];
  if (rows.length === 0) throw new Error('Tournament not found');
  return rows[0];
}

export function buildTournamentProgressSnapshot(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger,
  tournamentId: string
): any {
  var checkedAtMs = Date.now();
  var tournament = getTournament(nk, tournamentId);
  var operationsPolicy = parseJsonb<any>(tournament.operations_policy,null);
  var readinessTimeout = operationsPolicy ? Number(operationsPolicy.noShowMinutes) * 60000 : READY_CHECK_TIMEOUT_MS;
  var result = nk.sqlQuery(
    `SELECT tournament_match_admission(tm.id)::text AS operations_admission, tm.id, tm.bracket_type, tm.round_number, tm.match_number, tm.status,
            tm.best_of, tm.series_game_count, tm.series_wins_player1, tm.series_wins_player2,
            tm.player1_participant_id, tm.player2_participant_id, tm.ready_player1, tm.ready_player2,
            to_char(tm.ready_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS ready_at,
            to_char(tm.started_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS started_at,
            to_char(tm.completed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS completed_at,
            to_char(tm.last_activity_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS last_activity_at,
            tm.nakama_match_id,
            p1.is_bot AS player1_is_bot, p2.is_bot AS player2_is_bot,
            p1.status AS player1_status, p2.status AS player2_status,
            bp1.bot_key AS player1_bot_key, bp2.bot_key AS player2_bot_key,
            COALESCE(bp1.display_name, NULLIF(TRIM(CONCAT(s1.value->>'firstName', ' ', s1.value->>'lastName')), ''),
                     s1.value->>'username', u1.display_name, u1.username, 'Player') AS player1_name,
            COALESCE(bp2.display_name, NULLIF(TRIM(CONCAT(s2.value->>'firstName', ' ', s2.value->>'lastName')), ''),
                     s2.value->>'username', u2.display_name, u2.username, 'Player') AS player2_name
     FROM tournament_matches tm
     LEFT JOIN tournament_participants p1 ON p1.id = tm.player1_participant_id
     LEFT JOIN tournament_participants p2 ON p2.id = tm.player2_participant_id
     LEFT JOIN tournament_bot_profiles bp1 ON bp1.id = p1.bot_profile_id
     LEFT JOIN tournament_bot_profiles bp2 ON bp2.id = p2.bot_profile_id
     LEFT JOIN users u1 ON u1.id = p1.user_id
     LEFT JOIN users u2 ON u2.id = p2.user_id
     LEFT JOIN storage s1 ON s1.user_id = p1.user_id AND s1.collection = 'player_data' AND s1.key = 'telegram'
     LEFT JOIN storage s2 ON s2.user_id = p2.user_id AND s2.collection = 'player_data' AND s2.key = 'telegram'
     WHERE tm.tournament_id = $1
     ORDER BY CASE tm.bracket_type WHEN 'winners' THEN 1 WHEN 'losers' THEN 2 WHEN 'grand_final' THEN 3 ELSE 9 END,
              tm.round_number, tm.match_number, tm.id`,
    [tournamentId]
  );
  var rows = Array.isArray(result) ? result : [];
  var matches: DiagnosticMatch[] = [];
  var summary: { [key: string]: number } = {};
  var rounds: any[] = [];
  var roundsByKey: { [key: string]: any } = {};
  var runtimeStates: { [key: string]: { state: 'live' | 'missing' | 'unknown'; size: number | null } } = {};
  for (var i = 0; i < rows.length; i++) {
    var row = rows[i];
    var rawRuntimeId = String(row.nakama_match_id || '');
    var isStarting = rawRuntimeId.indexOf('__starting__:') === 0;
    var match: DiagnosticMatch = {
      id: String(row.id),
      bracketType: String(row.bracket_type || 'winners'),
      roundNumber: Number(row.round_number) || 0,
      matchNumber: Number(row.match_number) || 0,
      status: String(row.status || 'unknown'),
      bestOf: Number(row.best_of) || 1,
      seriesGameCount: Number(row.series_game_count) || 0,
      seriesWinsPlayer1: Number(row.series_wins_player1) || 0,
      seriesWinsPlayer2: Number(row.series_wins_player2) || 0,
      player1: participant(row, 1),
      player2: participant(row, 2),
      readyAt: timestamp(row.ready_at),
      startedAt: timestamp(row.started_at),
      lastActivityAt: timestamp(row.last_activity_at),
      runtimeId: rawRuntimeId && !isStarting ? rawRuntimeId : null,
      runtimeState: isStarting ? 'starting' : 'none',
      condition: '',
      severity: 'info',
      explanation: '',
    };
    var runtimeSize: number | null = null;
    if (match.status === 'in_progress' && match.runtimeId) {
      var runtime = runtimeStates[match.runtimeId];
      if (!runtime) {
        try {
          var matchInfo = nk.matchGet(match.runtimeId);
          runtime = {
            state: matchInfo ? 'live' : 'missing',
            size: matchInfo && typeof matchInfo.size === 'number' ? matchInfo.size : null,
          };
        } catch (error) {
          runtime = { state: 'unknown', size: null };
          logger.warn('Tournament diagnostics runtime lookup failed for ' + match.id + ': ' + error);
        }
        runtimeStates[match.runtimeId] = runtime;
      }
      match.runtimeState = runtime.state;
      runtimeSize = runtime.size;
    }
    describeMatch(match, String(tournament.status), checkedAtMs, runtimeSize, readinessTimeout);
    var admission = parseJsonb<any>(row.operations_admission,null);
    if (admission && ['ready','legacy','in_progress'].indexOf(admission.state)<0 && ['ready','pending','tiebreak_pending'].indexOf(match.status)>=0) {
      match.condition = 'operations_' + admission.state;
      match.severity = ['held','disputed','deadline_passed','unscheduled','participant_unavailable'].indexOf(admission.state)>=0 ? 'warning' : 'info';
      match.explanation = admission.reason || ('Tournament operations: ' + String(admission.state).replace(/_/g,' ') + (admission.opensAt ? '. Playing window: ' + admission.opensAt + ' – ' + admission.closesAt : '') + '. Use the operations controls above.');
    }
    matches.push(match);
    summary[match.status] = (summary[match.status] || 0) + 1;
    var roundKey = match.bracketType + ':' + match.roundNumber;
    var round = roundsByKey[roundKey];
    if (!round) {
      round = {
        bracketType: match.bracketType,
        roundNumber: match.roundNumber,
        totalCount: 0,
        pendingCount: 0,
        readyCount: 0,
        inProgressCount: 0,
        resolvedCount: 0,
      };
      roundsByKey[roundKey] = round;
      rounds.push(round);
    }
    round.totalCount++;
    if (match.status === 'pending') round.pendingCount++;
    if (match.status === 'ready') round.readyCount++;
    if (match.status === 'in_progress') round.inProgressCount++;
    if (match.status === 'completed' || match.status === 'bye') round.resolvedCount++;
  }

  describeProgressionWait(matches, rows, tournament, checkedAtMs);
  if (['provisional','correcting'].indexOf(tournament.publication_state)>=0) {
    matches.forEach(function(match) {
      if (match.condition==='completion_pending') {
        match.condition='publication_review'; match.severity='info';
        match.explanation='Results await the published appeal period and organizer review. Use Results in tournament operations to publish them.';
      }
    });
  }

  var lockResult = nk.sqlQuery(
    `SELECT rl.lock_key,
            to_char(rl.expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS expires_at,
            (rl.expires_at > NOW()) AS active
     FROM runtime_locks rl
     WHERE (
       split_part(rl.lock_key, ':', 2) = $1::text
       AND split_part(rl.lock_key, ':', 1) IN (
         'tournament_maintenance', 'tournament_initial_progress', 'tournament_bot_auto_resolve',
         'tournament_double_advance', 'tournament_complete', 'tournament_round_advance', 'tournament_winners_advance'
       )
     ) OR EXISTS (
       SELECT 1 FROM tournament_matches tm
       WHERE tm.tournament_id = $1::uuid AND rl.lock_key = 'tournament_match_start:' || tm.id::text
     )
     ORDER BY rl.expires_at DESC, rl.lock_key`,
    [tournamentId]
  );
  var lockRows = Array.isArray(lockResult) ? lockResult : [];
  var locks = lockRows.map(function (row: any) {
    return { key: String(row.lock_key), expiresAt: timestamp(row.expires_at), active: pgBoolean(row.active) };
  });
  var maintenanceBusy = locks.some(function (lock: any) {
    return lock.active && lock.key === 'tournament_maintenance:' + tournamentId;
  });
  var recoveryExplanation =
    tournament.status === 'paused'
      ? 'Resume the tournament before requesting a progression check.'
      : tournament.status !== 'in_progress'
        ? 'Progression checks are available only for tournaments in progress.'
        : maintenanceBusy
          ? 'Another maintenance pass holds the tournament lease. Refresh after it finishes or the lease expires.'
          : 'Reevaluate this tournament using its existing progression and bot rules. This does not reset runtimes or force human results or forfeits.';
  return {
    tournament: {
      id: tournament.id,
      name: tournament.name,
      status: tournament.status,
      format: tournament.format,
      currentRound: Number(tournament.current_round) || 0,
      totalRounds: Number(tournament.total_rounds) || 0,
      bracketSize: Number(tournament.bracket_size) || 0,
    },
    summary: summary,
    rounds: rounds,
    checkedAt: new Date(checkedAtMs).toISOString(),
    lastProgressionAt: timestamp(tournament.last_progression_at),
    readinessTimeoutMs: readinessTimeout,
    matches: matches,
    locks: locks,
    recovery: {
      allowed: tournament.status === 'in_progress' && !maintenanceBusy,
      explanation: recoveryExplanation,
    },
  };
}

function requestedTournamentId(payload: string): string {
  var request = parseRpcPayload(payload || '{}');
  if (!request || typeof request.tournamentId !== 'string' || !request.tournamentId.trim())
    throw new Error('tournamentId is required');
  return request.tournamentId.trim();
}

export function rpcAdminGetTournamentProgressSnapshot(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  requireAdminForFeatures(ctx, nk, logger);
  return JSON.stringify(buildTournamentProgressSnapshot(nk, logger, requestedTournamentId(payload)));
}

export function rpcAdminRecoverTournamentProgress(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  requireSuperAdminForFeatures(ctx, nk, logger);
  var tournamentId = requestedTournamentId(payload);
  var tournament = getTournament(nk, tournamentId);
  var operationsPolicy = parseJsonb<any>(tournament.operations_policy,null);
  var readinessTimeout = operationsPolicy ? Number(operationsPolicy.noShowMinutes) * 60000 : READY_CHECK_TIMEOUT_MS;
  if (tournament.status !== 'in_progress')
    throw new Error(
      tournament.status === 'paused'
        ? 'Resume the tournament before requesting a progression check.'
        : 'Progression checks require a tournament in progress.'
    );

  var admin = getAdminInfoForFeatures(ctx, nk, logger);
  // Record the request before maintenance. An audit failure must prevent this action.
  nk.sqlExec(
    `INSERT INTO admin_audit_log (admin_id, admin_telegram_id, action_type, target_type, target_id, old_value, new_value, metadata)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      admin.adminId,
      admin.telegramId,
      'recover_tournament_progress',
      'tournament',
      tournamentId,
      JSON.stringify({ status: tournament.status }),
      null,
      JSON.stringify({ requestedAt: new Date().toISOString(), maxCycles: 16 }),
    ]
  );
  runTournamentMaintenanceCycle(nk, logger, tournamentId, 16);
  try {
    return JSON.stringify({
      success: true,
      message:
        'Progression check requested. Review the refreshed snapshot; an unchanged bracket can mean there was no eligible work or a maintenance lock was busy.',
      snapshot: buildTournamentProgressSnapshot(nk, logger, tournamentId),
    });
  } catch (error) {
    logger.error('Tournament progression check requested, but its snapshot refresh failed: ' + error);
    throw new Error(
      'The progression check was requested, but the updated diagnostics could not be loaded. Refresh before taking another action.'
    );
  }
}
