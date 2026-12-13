import { RuntimeLeaseLock, tryAcquireRuntimeLock, releaseRuntimeLock } from './runtime-locks';
import { canSendPushNotification, getBotToken, getUserLocale, getUserTelegramId, sendPushNotification, TelegramDeliveryResult } from '../telegram-bot';
import { shouldSendRealtimeNotification } from '../features/notifications';

// Each provider is claimed before the external call. An ambiguous outcome stays
// visible for review; retries are restricted to explicit provider rejection/backoff.
export function dispatchTournamentOperationsNotices(nk: nkruntime.Nakama, logger: nkruntime.Logger): void {
  var lease: RuntimeLeaseLock | null = null;
  var retainBackoff = false;
  try {
    lease = tryAcquireRuntimeLock(nk, logger, 'tournament_operations_delivery', 30000);
    if (!lease) return;
    var started = Date.now();
    var hasBot = !!getBotToken(nk, logger);
    var candidates = nk.sqlQuery(`SELECT o.*,n.title,n.body AS notification_body,n.data::text AS notification_data,n.action_url,t.name
      FROM tournament_operations_outbox o JOIN notifications n ON n.id=o.id JOIN tournaments t ON t.id=o.tournament_id
      WHERE o.delivered_at IS NOT NULL AND o.cancelled_at IS NULL AND (n.expires_at IS NULL OR n.expires_at>now())
        AND(o.realtime_status='pending' OR ($1 AND o.telegram_status='pending' AND o.telegram_attempts<5 AND o.telegram_next_attempt_at<=now()))
      ORDER BY o.due_at,o.id LIMIT 20`, [hasBot]);
    var rows = Array.isArray(candidates) ? candidates : [];
    for (var i = 0; i < rows.length && Date.now() - started < 4000; i++) {
      var row = rows[i];
      var locale = getUserLocale(nk, row.user_id);
      const copy = (locale: string) => {
        var title = row.title, body = row.notification_body;
        if (locale === 'uz') {
          var titles: { [key: string]: string } = { checkin: 'Turnirga kelishni tasdiqlang', window_open: 'Turnir o‘yin vaqti boshlandi', pairing: 'Turnir o‘yini rejalashtirildi', replay: 'Turnir qayta o‘yini', publication: 'Turnir natijalari', outage: 'Turnir vaqtincha to‘xtatildi', cancel: 'Turnir bekor qilindi' };
          title = titles[row.kind] || 'Turnir yangiligi';
          if (!JSON.parse(row.notification_data).message && !JSON.parse(row.notification_data).reason) body = String(row.name) + ': jadval va tafsilotlarni turnir sahifasida ko‘ring.';
        }
        return { title, body };
      };
      if (row.realtime_status === 'pending') {
        var realtimeAllowed = shouldSendRealtimeNotification(nk, row.user_id, 'tournament_match_ready');
        var realtimeClaim = nk.sqlQuery(`UPDATE tournament_operations_outbox SET realtime_status=$2
          WHERE id=$1 AND realtime_status='pending' AND cancelled_at IS NULL RETURNING id`, [row.id, realtimeAllowed ? 'uncertain' : 'skipped']);
        if (realtimeAllowed && Array.isArray(realtimeClaim) && realtimeClaim.length) {
          try {
            const {title, body} = copy(getUserLocale(nk, row.user_id, false));
            var data = JSON.parse(row.notification_data);
            data.type = 'admin_message'; data.title = title; data.body = body; data.inbox = true;
            data.id = row.id; data.actionUrl = row.action_url; data.createdAt = new Date().toISOString();
            nk.notificationSend(row.user_id, title, data, 1, undefined, false);
            nk.sqlExec("UPDATE tournament_operations_outbox SET realtime_status='sent' WHERE id=$1", [row.id]);
          } catch (_) { logger.warn('Tournament realtime notice outcome uncertain: ' + row.id); }
        }
      }
      if (!hasBot || row.telegram_status !== 'pending' || Number(row.telegram_attempts) >= 5 || Date.parse(row.telegram_next_attempt_at) > Date.now()) continue;
      if (!getUserTelegramId(nk, row.user_id) || !canSendPushNotification(nk, row.user_id, 'tournamentNotification')) {
        nk.sqlExec("UPDATE tournament_operations_outbox SET telegram_status='skipped' WHERE id=$1 AND telegram_status='pending'", [row.id]);
        continue;
      }
      const botCopy = copy(locale);
      var claim = nk.uuidv4();
      var claimed = nk.sqlQuery(`UPDATE tournament_operations_outbox SET telegram_status='uncertain',telegram_claim=$2,
        telegram_attempts=telegram_attempts+1,telegram_error='Delivery outcome not yet confirmed'
        WHERE id=$1 AND telegram_status='pending' AND cancelled_at IS NULL AND telegram_next_attempt_at<=now() RETURNING id`, [row.id, claim]);
      if (!Array.isArray(claimed) || !claimed.length) continue;
      var outcome: TelegramDeliveryResult = { status: 'uncertain' };
      try { sendPushNotification(nk, logger, row.user_id, botCopy.title, botCopy.body, false, 'tournamentNotification', 't_' + row.tournament_id, locale, function(result) { outcome = result; }); }
      catch (_) { logger.warn('Tournament notice provider outcome uncertain: ' + row.id); }
      if (outcome.status === 'retry') {
        var seconds = Math.max(1, Math.min(3600, Number(outcome.retryAfterSeconds) || 1));
        nk.sqlExec("UPDATE runtime_locks SET expires_at=now()+$3::integer*interval '1 second' WHERE lock_key=$1 AND owner=$2", [lease.key, lease.owner, seconds]);
        retainBackoff = true;
        nk.sqlExec(`UPDATE tournament_operations_outbox SET telegram_status=CASE WHEN telegram_attempts>=5 THEN 'skipped' ELSE 'pending' END,
          telegram_error='telegram_rate_limited',telegram_next_attempt_at=now()+$3::integer*interval '1 second'
          WHERE id=$1 AND telegram_claim=$2 AND telegram_status='uncertain'`, [row.id, claim, seconds]);
        break;
      }
      if (outcome.status === 'sent' || outcome.status === 'rejected') nk.sqlExec(`UPDATE tournament_operations_outbox SET telegram_status=$3,telegram_error=$4
        WHERE id=$1 AND telegram_claim=$2 AND telegram_status='uncertain'`, [row.id, claim, outcome.status === 'sent' ? 'sent' : 'skipped', outcome.status === 'sent' ? null : 'telegram_rejected']);
    }
  } catch (error) { logger.warn('Tournament operations delivery will retry: ' + error); }
  finally { if (!retainBackoff) releaseRuntimeLock(nk, logger, lease); }
}
