import { buildLeaderboardId } from './constants';
import { dispatchTournamentQualificationPush } from './tournament-qualification';
import { syncTournamentStatuses } from '../features/helpers';
import { cleanupOldNotifications } from '../features/notifications';
import { dispatchNotificationCampaigns, runCommunityOnlineDetector } from '../features/notification-campaigns';
import { tournamentExperienceHelpers } from '../features/tournament-experience';
import { getCategoriesFromDb } from './config';
import { cleanupExpiredChallenges } from './friends';

// RPC: Cron job for tournament no-show check
export function rpcCronTournamentNoshowCheck(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  _payload: string
): string {
  logger.debug('Running tournament no-show check job');
  // autoForfeitNoShowMatches internally handles bot-vs-bot resolution
  // and progression passes (with LIMIT 50), so a separate pre-loop is
  // redundant and doubles advisory-lock contention.
  try {
    if (tournamentExperienceHelpers.autoForfeitNoShowMatches(nk, logger) === false) {
      throw new Error('Tournament maintenance failed; inspect server logs');
    }
    nk.sqlExec('UPDATE tournament_operations_heartbeat SET last_success_at=now(),last_error=NULL WHERE id', []);
  } catch (error) {
    nk.sqlExec('UPDATE tournament_operations_heartbeat SET last_error_at=now(),last_error=$1 WHERE id', [String(error).slice(0, 1000)]);
    throw error;
  }

  // Dead-tournament auto-cancel: cancel in_progress tournaments that
  // have total_rounds = NULL (stuck from creation without bracket init)
  // and zero match activity for > 30 minutes.
  try {
    var deadResult = nk.sqlQuery(
      `UPDATE tournaments
       SET status = 'cancelled',
           completed_at = NOW(),
           updated_at = NOW()
       WHERE status = 'in_progress'
         AND total_rounds IS NULL
         AND NOT EXISTS (
           SELECT 1 FROM tournament_matches tm
           WHERE tm.tournament_id = tournaments.id
             AND tm.last_activity_at > NOW() - INTERVAL '30 minutes'
         )
       RETURNING id, name`,
      []
    );
    var deadRows = Array.isArray(deadResult) ? deadResult : [];
    for (var d = 0; d < deadRows.length; d++) {
      logger.warn(
        'Auto-cancelled dead tournament: ' + deadRows[d].name +
        ' (' + deadRows[d].id + ') - total_rounds NULL, no activity > 30 min'
      );
    }

    // Also cancel in_progress tournaments that have total_rounds set
    // but zero matches exist and no updates for > 30 minutes.
    var orphanResult = nk.sqlQuery(
      `UPDATE tournaments
       SET status = 'cancelled',
           completed_at = NOW(),
           updated_at = NOW()
       WHERE status = 'in_progress'
         AND total_rounds IS NOT NULL
         AND NOT EXISTS (
           SELECT 1 FROM tournament_matches tm
           WHERE tm.tournament_id = tournaments.id
         )
         AND updated_at < NOW() - INTERVAL '30 minutes'
       RETURNING id, name`,
      []
    );
    var orphanRows = Array.isArray(orphanResult) ? orphanResult : [];
    for (var o = 0; o < orphanRows.length; o++) {
      logger.warn(
        'Auto-cancelled orphan tournament: ' + orphanRows[o].name +
        ' (' + orphanRows[o].id + ') - zero matches, no updates > 30 min'
      );
    }

    // Logging-only watchdog: warn about in_progress tournaments that have
    // matches but zero recent activity.  These may have stalled progression
    // and need manual investigation (not safe to auto-cancel).
    var stalledResult = nk.sqlQuery(
      `SELECT t.id, t.name
       FROM tournaments t
       WHERE t.status = 'in_progress'
         AND t.total_rounds IS NOT NULL
         AND EXISTS (
           SELECT 1 FROM tournament_matches tm
           WHERE tm.tournament_id = t.id
         )
         AND NOT EXISTS (
           SELECT 1 FROM tournament_matches tm
           WHERE tm.tournament_id = t.id
             AND tm.last_activity_at > NOW() - INTERVAL '30 minutes'
         )
       LIMIT 5`,
      []
    );
    var stalledRows = Array.isArray(stalledResult) ? stalledResult : [];
    for (var s = 0; s < stalledRows.length; s++) {
      logger.warn(
        'Stalled tournament detected: ' + stalledRows[s].name +
        ' (' + stalledRows[s].id + ') has matches but no activity > 30 min'
      );
    }
  } catch (watchdogError) {
    logger.warn('Tournament dead-tournament auto-cancel failed: ' + watchdogError);
  }

  return JSON.stringify({ success: true, job: 'tournament_noshow_check' });
}

// RPC: Cron job for tournament reminders
export function rpcCronTournamentReminders(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  _payload: string
): string {
  logger.debug('Running tournament reminder check job');
  sendTournamentStartingReminders(nk, logger);
  return JSON.stringify({ success: true, job: 'tournament_reminders' });
}

// RPC: Cron job for syncing tournament statuses
export function rpcCronTournamentStatusSync(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  _payload: string
): string {
  logger.debug('Running tournament status sync job');
  syncTournamentStatuses(nk, logger);
  return JSON.stringify({ success: true, job: 'tournament_status_sync' });
}

// RPC: Cron job for notification cleanup
export function rpcCronNotificationCleanup(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  _payload: string
): string {
  logger.debug('Running notification cleanup job');
  cleanupOldNotifications(nk, logger);
  cleanupExpiredChallenges(nk, logger);
  return JSON.stringify({ success: true, job: 'notification_cleanup' });
}

// RPC: Cron job for online threshold community alerts
export function rpcCronCommunityOnlineDetector(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  _payload: string
): string {
  logger.debug('Running community online detector job');
  runCommunityOnlineDetector(nk, logger);
  return JSON.stringify({ success: true, job: 'community_online_detector' });
}

// RPC: Cron job to dispatch pending notification campaigns
export function rpcCronNotificationCampaignDispatch(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  _payload: string
): string {
  logger.debug('Running notification campaign dispatch job');
  dispatchNotificationCampaigns(nk, logger);
  return JSON.stringify({ success: true, job: 'notification_campaign_dispatch' });
}

// Helper function to send tournament starting soon reminders
export function sendTournamentStartingReminders(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger
): void {
  var deadline = Date.now() + 2000;
  // Check the urgent reminder first. The worker revisits unfinished recipients
  // in five seconds; stored inbox receipts prevent duplicate delivery.
  var reminders = [
    { type: 'tournament_reminder_15m', lower: 0, upper: 15, label: '15 minutes' },
    { type: 'tournament_reminder_1h', lower: 15, upper: 60, label: '1 hour' },
  ];
  try {
    for (var reminder of reminders) {
      if (Date.now() >= deadline) break;
      var result = nk.sqlQuery(`SELECT t.id,t.name,t.tournament_start,tp.user_id
        FROM tournaments t JOIN tournament_participants tp ON tp.tournament_id=t.id
        WHERE t.status IN ('registration','upcoming')
          AND t.tournament_start>NOW()+$1::int*INTERVAL '1 minute'
          AND t.tournament_start<=NOW()+$2::int*INTERVAL '1 minute'
          AND tp.status IN ('registered','checked_in') AND tp.user_id IS NOT NULL
          AND COALESCE(tp.is_bot,false)=false
          AND NOT EXISTS(SELECT 1 FROM notifications n WHERE n.user_id=tp.user_id
            AND n.type=$3 AND n.data->>'tournamentId'=t.id::text)
        ORDER BY t.tournament_start,tp.user_id LIMIT 100`, [reminder.lower,reminder.upper,reminder.type]);
      var recipients = Array.isArray(result) ? result : [];
      for (var recipient of recipients) {
        if (Date.now() >= deadline) break;
        tournamentExperienceHelpers.createTournamentNotification(nk,logger,recipient.user_id,reminder.type,
          recipient.name + ' starts soon!', 'The tournament begins within ' + reminder.label + '. Get ready!',
          { tournamentId: recipient.id, tournamentName: recipient.name, startTime: recipient.tournament_start },
          '/tournament/' + recipient.id);
      }
    }
  } catch (error) { logger.error('Error sending tournament reminders: ' + error); }
}

// Create all leaderboards
export function createLeaderboards(nk: nkruntime.Nakama, logger: nkruntime.Logger): void {
  var safeCreate = function(
    id: string,
    resetSchedule?: string
  ): void {
    try {
      nk.leaderboardCreate(id, true, 'desc', 'set', resetSchedule);
      logger.info('Created ' + id + ' leaderboard');
    } catch (error) {
      logger.debug('Leaderboard creation skipped for ' + id + ': ' + error);
    }
  };

  // Global MMR leaderboard (descending order, best = highest MMR)
  safeCreate('global_mmr', undefined);

  // Daily global leaderboard (resets every day at midnight)
  safeCreate('daily_mmr', '0 0 * * *');

  // Weekly leaderboard (resets every Monday at midnight)
  safeCreate('weekly_mmr', '0 0 * * 1');

  // Monthly leaderboard (resets on the 1st of each month at midnight)
  safeCreate('monthly_mmr', '0 0 1 * *');

  // Category-specific leaderboards (from database)
  var categoriesForLeaderboards = getCategoriesFromDb(nk, logger);
  for (var categoryId in categoriesForLeaderboards) {
    var leaderboardId = 'category_' + categoryId;
    safeCreate(buildLeaderboardId(categoryId, 'all'), undefined);
    safeCreate(leaderboardId + '_daily', '0 0 * * *');
    safeCreate(leaderboardId + '_weekly', '0 0 * * 1');
    safeCreate(leaderboardId + '_monthly', '0 0 1 * *');
  }
}

// Fast outbox delivery is independent of lifecycle/deadline maintenance.
export function rpcCronTournamentQualificationDispatch(
  ctx:nkruntime.Context, logger:nkruntime.Logger, nk:nkruntime.Nakama, _payload:string
):string {
  if(ctx.userId || ctx.executionMode !== 'rpc') throw new Error('Service authentication required');
  nk.sqlQuery('SELECT deliver_tournament_qualification_notifications(200)');
  dispatchTournamentQualificationPush(nk,logger);
  return JSON.stringify({success:true,job:'tournament_qualification_dispatch'});
}
