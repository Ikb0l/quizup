import { recoverMatchCompletions } from '../match-completion';
import { endMatch } from '../match-helpers';
import { getProgressionConfig, reconcileProgression } from './service';
import { captureTournamentProgression } from './sources';
import { autoReportTournamentResult } from '../tournament-advance';

function rows(value: any): any[] { return Array.isArray(value) ? value : []; }

export function recoverProgressionTournamentReports(nk: nkruntime.Nakama, logger: nkruntime.Logger): number {
  // The result travels in the same immutable transaction as every participant's
  // progression source. Recovery survives a runtime crash before bracket advancement.
  var pending = rows(nk.sqlQuery(`SELECT DISTINCT ON (tm.id) tm.id,
    (s.facts->'tournamentReport')::text AS report FROM progression_sources s
    JOIN tournament_matches tm ON tm.id::text=s.facts->>'tournamentMatchId'
    JOIN tournaments t ON t.id=tm.tournament_id
    WHERE s.source_kind='match_completed' AND s.facts->'tournamentReport' IS NOT NULL
      AND jsonb_typeof(s.facts->'tournamentReport')='object'
      AND tm.status NOT IN ('completed','bye') AND t.status IN ('in_progress','paused')
      AND (s.facts#>>'{tournamentReport,ordinal}')::integer=tm.series_game_count+1
    ORDER BY tm.id,s.sequence LIMIT 5`));
  var completed = 0;
  for (var row of pending) {
    try {
      var report = JSON.parse(row.report);
      autoReportTournamentResult(nk, logger, row.id, report.winnerId,
        report.player1Score, report.player2Score, true, false, false, report.ordinal, report.winnerSlot, report.runtimeId);
      completed++;
    } catch (_) { logger.warn('Durable tournament report will retry: ' + row.id); }
  }
  return completed;
}

export function deliverProgressionNotifications(nk: nkruntime.Nakama, logger: nkruntime.Logger, limit = 30): any {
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
    if (Date.now() - started > 1000) break;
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

export function reconcileCompletedTournamentProgression(nk: nkruntime.Nakama, logger: nkruntime.Logger): number {
  var candidates = rows(nk.sqlQuery(`SELECT DISTINCT t.id FROM tournaments t
    JOIN progression_sources s ON s.facts->>'tournamentId'=t.id::text AND s.source_kind='match_completed'
    WHERE t.status='completed' AND t.progression_eligible=true
      AND NOT EXISTS(SELECT 1 FROM progression_sources completion WHERE completion.user_id=s.user_id
        AND completion.epoch_id=s.epoch_id AND completion.source_kind='tournament_completed'
        AND completion.logical_source_id='tournament:'||t.id::text)
      AND NOT EXISTS(SELECT 1 FROM progression_sources waiting WHERE waiting.user_id=s.user_id
        AND waiting.epoch_id=s.epoch_id AND waiting.facts->>'tournamentId'=t.id::text
        AND waiting.source_kind='match_completed' AND waiting.status IN ('pending','review_required'))
    ORDER BY t.id LIMIT 5`));
  for (var candidate of candidates) captureTournamentProgression(nk, logger, candidate.id);
  return candidates.length;
}

export function rpcCronProgressionReconcile(ctx: nkruntime.Context, logger: nkruntime.Logger,
  nk: nkruntime.Nakama, _payload: string): string {
  // Nakama validates its runtime HTTP key for user-less RPC calls. A signed-in
  // player's session is deliberately insufficient for this maintenance endpoint.
  if (ctx.userId || ctx.executionMode !== 'rpc') throw new Error('Service authentication required');
  var recoveredMatches = recoverMatchCompletions(nk, logger, function(state, tick, winner, reason) {
    endMatch(state, tick, { broadcastMessage: function() {} } as any, nk, logger, winner, reason);
  });
  var config = getProgressionConfig(nk);
  if (!config) return JSON.stringify({ enabled: false, recoveredMatches: recoveredMatches });
  var result: any = { recoveredMatches: recoveredMatches, enabled: config.applyEnabled, processed: null, tournamentCandidates: 0, delivery: null };
  result.tournamentReports = recoverProgressionTournamentReports(nk, logger);
  if (config.applyEnabled) {
    result.processed = reconcileProgression(nk, 50);
    result.tournamentCandidates = reconcileCompletedTournamentProgression(nk, logger);
  }
  result.delivery = deliverProgressionNotifications(nk, logger);
  nk.sqlExec(`INSERT INTO progression_runner_health(singleton,last_run_at,summary)
    VALUES(true,NOW(),$1::jsonb) ON CONFLICT(singleton)
    DO UPDATE SET last_run_at=NOW(),summary=EXCLUDED.summary`, [JSON.stringify(result)]);
  return JSON.stringify(result);
}
