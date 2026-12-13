import { recoverMatchCompletions } from '../match-completion';
import { endMatch } from '../match-helpers';
import { getProgressionConfig, reconcileProgression } from './service';
import { captureTournamentProgression } from './sources';
import { autoReportTournamentResult } from '../tournament-advance';
import { clearPlayerGameState } from '../friends';
import { REPORTABLE_MATCH_REASONS } from '../match-outcome';

function rows(value: any): any[] { return Array.isArray(value) ? value : []; }
function canStartWork(deadlineMs: number): boolean { return Date.now() + 500 < deadlineMs; }
function canStartProgressionBatch(deadlineMs: number): boolean { return Date.now() + 2500 < deadlineMs; }

export const PROGRESSION_TOURNAMENT_REPORT_QUERY = `SELECT tm.id,s.match_id,
    s.user_id::text AS user_id,s.facts->>'opponentId' AS opponent_id,
    (s.facts->'tournamentReport')::text AS report
    FROM tournament_matches tm
    JOIN tournaments t ON t.id=tm.tournament_id
    JOIN LATERAL (
      SELECT s.match_id,s.user_id,s.facts FROM progression_sources s
      WHERE s.source_kind='match_completed' AND s.facts->'tournamentReport' IS NOT NULL
        AND s.facts->>'tournamentMatchId'=tm.id::text
        AND jsonb_typeof(s.facts->'tournamentReport')='object'
        AND s.facts->>'reason' IN ('${REPORTABLE_MATCH_REASONS.join("','")}')
        AND s.match_id=tm.nakama_match_id
        AND COALESCE(s.facts#>>'{tournamentReport,runtimeId}',s.match_id)=s.match_id
        AND s.captured_at<=NOW()-INTERVAL '30 seconds'
        AND (s.facts#>>'{tournamentReport,ordinal}')::integer=tm.series_game_count+1
      ORDER BY s.sequence LIMIT 1
    ) s ON true
    WHERE tm.status='in_progress' AND t.status IN ('in_progress','paused')
    ORDER BY tm.id LIMIT 5`;

export function recoverProgressionTournamentReports(nk: nkruntime.Nakama, logger: nkruntime.Logger,
  deadlineMs = Infinity): number {
  // The result travels in the same immutable transaction as every participant's
  // progression source. Recovery survives a runtime crash before bracket advancement.
  var pending = rows(nk.sqlQuery(PROGRESSION_TOURNAMENT_REPORT_QUERY));
  var completed = 0;
  for (var row of pending) {
    if (!canStartWork(deadlineMs)) break;
    try {
      var report = JSON.parse(row.report);
      var owners = [row.user_id, row.opponent_id].filter(function(id) { return !!id; });
      if (owners.length && !row.match_id) throw new Error('Durable tournament report has no match owner');
      var released = true;
      owners.forEach(function(id) {
        if (!clearPlayerGameState(nk, id, row.match_id)) released = false;
      });
      if (!released) throw new Error('Completed match ownership still held');
      autoReportTournamentResult(nk, logger, row.id, report.winnerId,
        report.player1Score, report.player2Score, true, false, false, report.ordinal, report.winnerSlot, report.runtimeId || row.match_id);
      completed++;
    } catch (_) { logger.warn('Durable tournament report will retry: ' + row.id); }
  }
  return completed;
}

export function deliverProgressionNotifications(nk: nkruntime.Nakama, logger: nkruntime.Logger,
  limit = 30, deadlineMs = Infinity): any {
  var config = getProgressionConfig(nk);
  if (!config || !config.notificationsEnabled) return { sent: 0, failed: 0 };
  var candidates = rows(nk.sqlQuery(`SELECT o.id FROM progression_delivery_outbox o
    JOIN users u ON u.id=o.user_id WHERE o.delivered_at IS NULL AND o.next_attempt_at<=NOW()
    AND (u.disable_time IS NULL OR u.disable_time<='1970-01-02 00:00:00 UTC')
    AND NOT EXISTS(SELECT 1 FROM user_bans b WHERE b.user_id=u.id AND b.is_active
      AND (b.is_permanent OR b.expires_at>NOW()))
    ORDER BY o.next_attempt_at,o.id LIMIT $1`, [Math.min(50, Math.max(1, limit))]));
  var sent = 0, failed = 0, started = Date.now();
  for (var candidate of candidates) {
    if (Date.now() - started > 1000 || !canStartWork(deadlineMs)) break;
    try {
      var prepared = rows(nk.sqlQuery('SELECT prepare_progression_notification($1)::text AS delivery', [candidate.id]));
      var delivery = prepared.length && prepared[0].delivery ? JSON.parse(prepared[0].delivery) : null;
      if (!delivery) continue;
      nk.notificationSend(delivery.userId, 'Progression changed', { type: 'progression_changed',
        revision: delivery.revision, sourceId: delivery.sourceId }, 130, undefined, false);
      nk.sqlExec(`UPDATE progression_delivery_outbox SET delivered_at=NOW(),last_error=NULL WHERE id=$1`, [candidate.id]);
      sent++;
    } catch (error) {
      failed++;
      logger.warn('Progression notification will retry for event ' + candidate.id);
      try { nk.sqlExec(`UPDATE progression_delivery_outbox SET last_error='delivery_failed',
        next_attempt_at=NOW()+INTERVAL '30 seconds' WHERE id=$1`, [candidate.id]); } catch (_) { /* Retain pending row. */ }
    }
  }
  return { sent: sent, failed: failed };
}

export function reconcileCompletedTournamentProgression(nk: nkruntime.Nakama, logger: nkruntime.Logger,
  deadlineMs = Infinity): number {
  var candidates = rows(nk.sqlQuery(`SELECT DISTINCT t.id FROM tournaments t
    JOIN progression_sources s ON s.facts->>'tournamentId'=t.id::text AND s.source_kind='match_completed'
    WHERE t.status='completed' AND t.progression_eligible=true
      AND NOT EXISTS(SELECT 1 FROM tournament_operations o WHERE o.tournament_id=t.id AND o.enabled AND(o.publication_version>1 OR(o.publication_version>0 AND o.publication_state<>'published')))
      AND NOT EXISTS(SELECT 1 FROM progression_sources completion WHERE completion.user_id=s.user_id
        AND completion.epoch_id=s.epoch_id AND completion.source_kind='tournament_completed'
        AND completion.logical_source_id='tournament:'||t.id::text)
      AND NOT EXISTS(SELECT 1 FROM progression_sources waiting WHERE waiting.user_id=s.user_id
        AND waiting.epoch_id=s.epoch_id AND waiting.facts->>'tournamentId'=t.id::text
        AND waiting.source_kind='match_completed' AND waiting.status IN ('pending','review_required'))
    ORDER BY t.id LIMIT 5`));
  var attempted = 0;
  for (var candidate of candidates) {
    if (!canStartWork(deadlineMs)) break;
    captureTournamentProgression(nk, logger, candidate.id);
    attempted++;
  }
  return attempted;
}

export function rpcCronProgressionReconcile(ctx: nkruntime.Context, logger: nkruntime.Logger,
  nk: nkruntime.Nakama, _payload: string): string {
  // Nakama validates its runtime HTTP key for user-less RPC calls. A signed-in
  // player's session is deliberately insufficient for this maintenance endpoint.
  if (ctx.userId || ctx.executionMode !== 'rpc') throw new Error('Service authentication required');
  // curl closes this maintenance request after 8s. Its HTTP/VM queue time
  // precedes this function, so use a conservative 5s work budget and reserve
  // a full batch allowance plus the aggregate heartbeat before starting one.
  var deadlineMs = Date.now() + 5000;
  var recoveredMatches = recoverMatchCompletions(nk, logger, function(state, tick, winner, reason) {
    endMatch(state, tick, { broadcastMessage: function() {} } as any, nk, logger, winner, reason);
  }, Math.min(deadlineMs, Date.now() + 2000));
  var config = getProgressionConfig(nk);
  if (!config) return JSON.stringify({ enabled: false, recoveredMatches: recoveredMatches });
  var result: any = { recoveredMatches: recoveredMatches, enabled: config.applyEnabled, processed: null, tournamentCandidates: 0, delivery: null };
  result.tournamentReports = canStartWork(deadlineMs)
    ? recoverProgressionTournamentReports(nk, logger, deadlineMs) : 0;
  if (config.applyEnabled && canStartWork(deadlineMs)) {
    // The public reconciliation call retains its 50-source bound. During a
    // burst, drain several fresh batches while the RPC still has time; each
    // selection rechecks earlier pending sources for the same user.
    for (var batch = 0; batch < 4 && canStartProgressionBatch(deadlineMs); batch++) {
      var next = reconcileProgression(nk, 50, deadlineMs);
      if (!result.processed) result.processed = { processed: 0, applied: 0, ineligible: 0,
        retries: 0, reviewRequired: 0, pending: 0, paused: next.paused, batches: 0 };
      result.processed.processed += next.processed;
      result.processed.applied += next.applied;
      result.processed.ineligible += next.ineligible;
      result.processed.retries += next.retries;
      result.processed.reviewRequired += next.reviewRequired;
      result.processed.pending = next.pending;
      result.processed.batches++;
      if (next.interrupted) return JSON.stringify(result);
      if (!next.processed) break;
    }
    if (canStartWork(deadlineMs)) {
      result.tournamentCandidates = reconcileCompletedTournamentProgression(nk, logger, deadlineMs);
    }
  }
  if (canStartWork(deadlineMs)) result.delivery = deliverProgressionNotifications(nk, logger, 30, deadlineMs);
  nk.sqlExec(`INSERT INTO progression_runner_health(singleton,last_run_at,summary)
    VALUES(true,NOW(),$1::jsonb) ON CONFLICT(singleton)
    DO UPDATE SET last_run_at=NOW(),summary=EXCLUDED.summary`, [JSON.stringify(result)]);
  return JSON.stringify(result);
}
