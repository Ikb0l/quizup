import { cleanupBlockedRelationships } from './block';
import { getDbConfig } from '../main/config';
import { releaseRuntimeLock, refreshRuntimeLock, tryAcquireRuntimeLockWithRetry, RuntimeLeaseLock } from '../main/runtime-locks';
import {
  shouldSendRealtimeNotification,
  getUserNotificationPreferences,
  isWithinQuietHours,
  shouldStoreNotification,
} from './notifications';
import {
  getUserLocale,
  sendPushNotification,
  TelegramDeliveryResult,
} from '../telegram-bot';

type CampaignType = 'category_new' | 'online_threshold' | 'tournament_new' | 'season_start';
type CampaignStatus = 'pending' | 'in_progress' | 'completed' | 'failed';

interface CampaignRow {
  id: string;
  campaign_type: CampaignType;
  title: string;
  body: string;
  payload_json: any;
  action_url: string | null;
  status: CampaignStatus;
  cursor_user_id: string | null;
}

interface CampaignCopy {
  title: string;
  body: string;
}

interface OnlineStateRow {
  is_above_threshold: any;
  last_count: any;
  last_sent_at: any;
}

var ONLINE_PRESENCE_WINDOW_SECONDS = 120;
var ONLINE_STATE_KEY = 'online_threshold';

function parsePgBoolean(value: any): boolean {
  return value === true || value === 't' || value === 'true' || value === 1 || value === '1';
}

function toFiniteNumber(value: any, fallback: number): number {
  var parsed = typeof value === 'number' ? value : parseFloat(String(value));
  if (!Number.isFinite(parsed)) return fallback;
  return parsed;
}

function clampWhole(value: any, fallback: number, minValue: number, maxValue: number): number {
  var parsed = Math.floor(toFiniteNumber(value, fallback));
  if (parsed < minValue) return minValue;
  if (parsed > maxValue) return maxValue;
  return parsed;
}

function parseJsonObject(value: any): any {
  if (!value) return {};
  if (Array.isArray(value)) {
    var str = '';
    for (var i = 0; i < value.length; i++) {
      str += String.fromCharCode(value[i]);
    }
    try {
      return JSON.parse(str);
    } catch (_error2) {
      return {};
    }
  }
  if (typeof value === 'object') return value;
  if (typeof value === 'string') {
    try {
      return JSON.parse(value);
    } catch (_error) {
      return {};
    }
  }
  return {};
}

function parseTimestampMs(value: any): number | null {
  if (!value) return null;
  var parsed = Date.parse(String(value));
  if (!Number.isFinite(parsed)) return null;
  return parsed;
}

function formatUtcDateTime(value: any): string {
  var timestampMs = parseTimestampMs(value);
  if (!timestampMs) {
    return '';
  }
  var date = new Date(timestampMs);
  var day = String(date.getUTCDate()).padStart(2, '0');
  var month = String(date.getUTCMonth() + 1).padStart(2, '0');
  var year = String(date.getUTCFullYear());
  var hours = String(date.getUTCHours()).padStart(2, '0');
  var minutes = String(date.getUTCMinutes()).padStart(2, '0');
  return day + '.' + month + '.' + year + ' ' + hours + ':' + minutes + ' UTC';
}

function getCategoryCampaignCopy(locale: string, payload: any, fallback: CampaignCopy): CampaignCopy {
  if (locale.indexOf('uz') !== 0) return fallback;
  var categoryName = String(payload.categoryName || payload.name || '').trim();
  var safeName = categoryName || 'Yangi kategoriya';
  return {
    title: 'Yangi kategoriya ishga tushdi',
    body: safeName
      + ' kategoriyasi qo\'shildi. Ushbu bo\'lim uchun savollar bazasi yangilandi. '
      + 'Kirib, yangi savollar bilan darhol o\'yinni boshlang.',
  };
}

function getOnlineThresholdCampaignCopy(locale: string, payload: any, fallback: CampaignCopy): CampaignCopy {
  if (locale.indexOf('uz') !== 0) return fallback;
  var onlineCount = clampWhole(payload.onlineCount, 0, 0, 1000000000);
  return {
    title: 'Hamjamiyat faollashdi',
    body: 'Hozir ' + onlineCount
      + ' nafar o\'yinchi onlayn. Tezkor o\'yinga kirib, faol raqiblar bilan bahslashing.',
  };
}

function getTournamentNewCampaignCopy(_locale: string, payload: any, fallback: CampaignCopy): CampaignCopy {
  var tournamentName = String(payload.tournamentName || payload.name || '').trim();
  var safeName = tournamentName || 'Yangi turnir';
  if(payload.eligibilityMode==='mixed') {
    var publicSlots=clampWhole(payload.publicSlots,0,0,128),uz=_locale.indexOf('uz')===0;
    return {title:uz?'Yangi turnir e’lon qilindi':'New tournament announced',body:uz?
      safeName+' turnirida '+publicSlots+' ta ochiq joy mavjud. Reyting talablarini va ro‘yxatdan o‘tish jadvalini ko‘ring. Taklif joylari alohida saqlanadi.':
      safeName+' has '+publicSlots+' public places. View the rating requirements and registration schedule. Invitation places remain reserved.'};
  }

  var registrationEndText = formatUtcDateTime(payload.registrationEnd);
  var tournamentStartText = formatUtcDateTime(payload.tournamentStart);
  if (_locale.indexOf('uz') !== 0) {
    return {
      title: fallback.title,
      body: fallback.body + (registrationEndText ? ' Registration ends ' + registrationEndText + '.' : '')
        + (tournamentStartText ? ' Starts ' + tournamentStartText + '.' : ''),
    };
  }
  var details = '';
  if (registrationEndText) {
    details += ' Ro\'yxatdan o\'tish muddati: ' + registrationEndText + '.';
  }
  if (tournamentStartText) {
    details += ' Boshlanish vaqti: ' + tournamentStartText + '.';
  }
  return {
    title: 'Yangi turnir ochildi',
    body: safeName
      + ' turniri ro\'yxatdan o\'tish uchun ochildi.'
      + details
      + ' Joylar cheklangan, hozir qatnashing.',
  };
}

function getCampaignCopy(
  campaignType: CampaignType,
  locale: string,
  payload: any,
  fallbackTitle: string,
  fallbackBody: string
): CampaignCopy {
  var fallback: CampaignCopy = {
    title: fallbackTitle || 'Yangi bildirishnoma',
    body: fallbackBody || 'Siz uchun yangi bildirishnoma mavjud.',
  };
  if (campaignType === 'category_new') {
    return getCategoryCampaignCopy(locale, payload, fallback);
  }
  if (campaignType === 'online_threshold') {
    return getOnlineThresholdCampaignCopy(locale, payload, fallback);
  }
  if (campaignType === 'tournament_new') {
    return getTournamentNewCampaignCopy(locale, payload, fallback);
  }
  if (campaignType === 'season_start') {
    var uz = locale.indexOf('uz') === 0;
    var names = parseJsonObject(payload.seasonName);
    var name = String(names[uz ? 'uz' : 'en'] || names.en || names.uz || '').trim();
    return {
      title: uz ? 'Yangi mavsum boshlandi' : 'A new season has started',
      body: uz ? (name ? name + ' mavsumi boshlandi. ' : '') + 'Reyting o‘yinlarida qatnashing, mavsum jadvalida ko‘tariling va mukofotlarni qo‘lga kiriting. Qoidalarni ilovada ko‘ring.'
        : (name ? name + ' is now live. ' : '') + 'Play ranked matches, climb the season standings and earn rewards. Open the app for the rules.',
    };
  }
  return fallback;
}

function getCampaignPreferenceKey(campaignType: CampaignType): string {
  if (campaignType === 'category_new') {
    return 'categoryNotification';
  }
  if (campaignType === 'tournament_new') {
    return 'tournamentNotification';
  }
  if (campaignType === 'season_start') return 'pushNotifications';
  return 'onlineThresholdNotification';
}

function shouldReceiveCampaignNotification(
  nk: nkruntime.Nakama,
  userId: string,
  campaignType: CampaignType
): boolean {
  return shouldStoreNotification(nk, userId, campaignType);
}

function tryAcquireCampaignLock(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger,
  lockKey: string
): RuntimeLeaseLock | null {
  return tryAcquireRuntimeLockWithRetry(nk, logger, lockKey, 60000, 2, 250);
}

function createCampaign(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger,
  campaignType: CampaignType,
  dedupeKey: string,
  title: string,
  body: string,
  payload: any,
  actionUrl: string | null
): boolean {
  try {
    var campaignId = nk.uuidv4();
    var result = nk.sqlQuery(
      `INSERT INTO notification_campaigns
        (id, campaign_type, dedupe_key, title, body, payload_json, action_url, status, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, 'pending', NOW(), NOW())
       ON CONFLICT (campaign_type, dedupe_key) DO NOTHING
       RETURNING id`,
      [
        campaignId,
        campaignType,
        dedupeKey,
        title,
        body,
        JSON.stringify(payload || {}),
        actionUrl,
      ]
    );
    var rows = Array.isArray(result) ? result : [];
    return rows.length > 0;
  } catch (error) {
    logger.warn('Failed to create notification campaign: ' + error);
    return false;
  }
}

function dispatchCampaignToUser(
  nk: nkruntime.Nakama, logger: nkruntime.Logger, campaign: CampaignRow, userId: string, locale: string,
  allowTelegramSend: boolean, preferenceKey: string, lock: RuntimeLeaseLock, telegramDisabled: boolean
): { telegramAttempted: boolean; rateLimited?: boolean } {
  // Preference lookup failures propagate to a durable retry, never default-on delivery.
  var preferences=getUserNotificationPreferences(nk,userId);
  var realtimeAllowed=preferences.pushNotifications!==false && !isWithinQuietHours(preferences);
  if (campaign.campaign_type === 'season_start') {
    var eligible: any = nk.sqlQuery('SELECT season_account_eligible($1::uuid) AS eligible', [userId]);
    if (!eligible.length || !parsePgBoolean(eligible[0].eligible)) realtimeAllowed = false;
  }
  if (preferences[preferenceKey]===false) {
    nk.sqlExec(`UPDATE notification_campaign_deliveries SET inbox_status=CASE WHEN inbox_status='sent' THEN 'sent' ELSE 'skipped' END,
      telegram_status=CASE WHEN telegram_status IN('sent','uncertain') THEN telegram_status ELSE 'skipped' END,updated_at=now()
      WHERE campaign_id=$1 AND user_id=$2`,[campaign.id,userId]);
    return {telegramAttempted:false};
  }
  var payload=parseJsonObject(campaign.payload_json);
  var copy=getCampaignCopy(campaign.campaign_type,locale,payload,campaign.title,campaign.body);
  var data={...payload,campaignId:campaign.id,type:campaign.campaign_type,title:copy.title,body:copy.body,
    inbox:true,createdAt:new Date().toISOString(),actionUrl:campaign.action_url};
  var inserted: any=nk.sqlQuery(`WITH inserted AS (
    INSERT INTO notifications(user_id,type,title,body,data,action_url,is_read,created_at)
    SELECT $1,$2,$3,$4,$5::jsonb,$6,false,now()
    WHERE EXISTS(SELECT 1 FROM notification_campaign_deliveries WHERE campaign_id=$7 AND user_id=$1 AND inbox_status IN('pending','failed'))
    ON CONFLICT DO NOTHING RETURNING id
  ), delivered AS (
    UPDATE notification_campaign_deliveries SET inbox_status='sent',updated_at=now()
    WHERE campaign_id=$7 AND user_id=$1 AND inbox_status IN('pending','failed') RETURNING user_id
  ) SELECT id FROM inserted`,[userId,campaign.campaign_type,copy.title,copy.body,JSON.stringify(data),campaign.action_url,campaign.id]);
  if(inserted.length) {
    try { if(shouldSendRealtimeNotification(nk,userId,campaign.campaign_type)) nk.notificationSend(userId,copy.title,data,1,undefined,true); }
    catch(error) { logger.warn('Campaign inbox committed; realtime hint unavailable: '+error); }
  }
  var telegramRecords=nk.storageRead([{collection:'player_data',key:'telegram',userId:userId}]);
  var hasTelegram=telegramRecords.length>0 && !!telegramRecords[0].value?.id;
  // IDs may be stored under telegramId in historical profiles.
  if (!hasTelegram) hasTelegram=telegramRecords.length>0 && !!telegramRecords[0].value?.telegramId;
  if(telegramDisabled || !hasTelegram || !realtimeAllowed || preferences.telegramSnoozedUntil > Date.now()) {
    nk.sqlExec(`UPDATE notification_campaign_deliveries SET telegram_status='skipped',updated_at=now()
      WHERE campaign_id=$1 AND user_id=$2 AND telegram_status IN('pending','failed')`,[campaign.id,userId]);
    return {telegramAttempted:false};
  }
  if(!allowTelegramSend) return {telegramAttempted:false};
  var claim=nk.uuidv4();
  // Telegram offers no idempotency token: record an uncertain attempt BEFORE the
  // call. A crash/ambiguous outcome is visible and is never automatically resent.
  var claimed: any=nk.sqlQuery(`UPDATE notification_campaign_deliveries SET telegram_status='uncertain',telegram_claim=$3,
    last_error='External send outcome not yet confirmed',updated_at=now()
    WHERE campaign_id=$1 AND user_id=$2 AND telegram_status IN('pending','failed')
      AND EXISTS(SELECT 1 FROM runtime_locks WHERE lock_key=$4 AND owner=$5 AND expires_at>now()) RETURNING user_id`,
    [campaign.id,userId,claim,lock.key,lock.owner]);
  if(!claimed.length) return {telegramAttempted:false};
  var categoryId=String(payload.categoryId||''), tournamentId=String(payload.tournamentId||''), seasonId=String(payload.seasonId||'');
  var deepLink=campaign.campaign_type==='category_new' ? (categoryId ? 'c_'+categoryId : '') :
    campaign.campaign_type==='tournament_new' ? (tournamentId ? 't_'+tournamentId : '') :
    campaign.campaign_type==='season_start' ? (seasonId ? 's_'+seasonId : '') : 'o_live';
  var sent=false;
  var delivery: TelegramDeliveryResult = { status: 'uncertain' };
  var botLocale=getUserLocale(nk,userId);
  var botCopy=getCampaignCopy(campaign.campaign_type,botLocale,payload,campaign.title,campaign.body);
  try { sent=sendPushNotification(nk,logger,userId,botCopy.title,botCopy.body,false,preferenceKey,deepLink,botLocale,
    function(result) { delivery = result; }); }
  catch(error) { logger.warn('External campaign delivery outcome uncertain: '+error); }
  if(sent) nk.sqlExec(`UPDATE notification_campaign_deliveries SET telegram_status='sent',last_error=NULL,updated_at=now()
    WHERE campaign_id=$1 AND user_id=$2 AND telegram_claim=$3 AND telegram_status='uncertain'
      AND EXISTS(SELECT 1 FROM runtime_locks WHERE lock_key=$4 AND owner=$5 AND expires_at>now())`,[campaign.id,userId,claim,lock.key,lock.owner]);
  if(delivery.status==='retry') {
    // A confirmed 429 was not delivered; unlike a timeout it is safe to retry.
    nk.sqlExec(`UPDATE notification_campaign_deliveries SET telegram_status='pending',
      next_attempt_at=now()+$4::int*interval '1 second',last_error='telegram_rate_limited',updated_at=now()
      WHERE campaign_id=$1 AND user_id=$2 AND telegram_claim=$3 AND telegram_status='uncertain'`,
      [campaign.id,userId,claim,delivery.retryAfterSeconds || 1]);
    nk.sqlExec(`INSERT INTO runtime_locks(lock_key,owner,expires_at)
      VALUES('telegram_campaign_backoff','telegram',now()+$1::int*interval '1 second')
      ON CONFLICT(lock_key) DO UPDATE SET expires_at=GREATEST(runtime_locks.expires_at,EXCLUDED.expires_at)`,
      [delivery.retryAfterSeconds || 1]);
    return {telegramAttempted:true,rateLimited:true};
  }
  if(delivery.status==='rejected') nk.sqlExec(`UPDATE notification_campaign_deliveries SET telegram_status='skipped',
    last_error='telegram_rejected',updated_at=now()
    WHERE campaign_id=$1 AND user_id=$2 AND telegram_claim=$3 AND telegram_status='uncertain'`,[campaign.id,userId,claim]);
  return {telegramAttempted:true};
}

export function enqueueCategoryNotificationCampaign(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger,
  category: {
    id: string;
    categoryKey: string;
    name: string;
    isActive: boolean;
    reactivated: boolean;
  }
): void {
  if (!category.isActive) {
    return;
  }

  var dedupeKey = 'category:' + category.id;
  var payload = {
    categoryId: category.id,
    categoryKey: category.categoryKey,
    categoryName: category.name,
    reactivated: category.reactivated === true,
    createdAt: new Date().toISOString(),
  };

  var created = createCampaign(
    nk,
    logger,
    'category_new',
    dedupeKey,
    'New Category Available',
    category.name + ' is now live. Jump in and play!',
    payload,
    '/'
  );
  if (created) {
    logger.info('Queued category notification campaign for category ' + category.id);
  }
}

export function enqueueTournamentCreatedCampaign(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger,
  tournament: {
    id: string;
    name: string;
    registrationStart?: string;
    registrationEnd?: string;
    tournamentStart?: string;
    eligibilityMode?:string;
    publicSlots?:number;
  }
): void {
  if (!tournament || !tournament.id || tournament.eligibilityMode==='selected') {
    return;
  }

  var dedupeKey = 'tournament:' + String(tournament.id);
  var payload = {
    tournamentId: String(tournament.id),
    tournamentName: String(tournament.name || 'Tournament'),
    eligibilityMode:tournament.eligibilityMode || null,publicSlots:tournament.publicSlots || null,
    registrationStart: tournament.registrationStart || null,
    registrationEnd: tournament.registrationEnd || null,
    tournamentStart: tournament.tournamentStart || null,
    createdAt: new Date().toISOString(),
  };

  var actionUrl = '/tournament/' + String(tournament.id);
  var created = createCampaign(
    nk,
    logger,
    'tournament_new',
    dedupeKey,
    'New Tournament Open',
    String(tournament.name || 'Tournament') + (tournament.eligibilityMode==='mixed'?' has '+tournament.publicSlots+' public places. View the rating requirements and registration schedule.':' is now open for registration. Join now!'),
    payload,
    actionUrl
  );
  if (created) {
    logger.info('Queued tournament-created notification campaign for tournament ' + tournament.id);
  }
}

export function runCommunityOnlineDetector(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger
): void {
  var lockKey = 'community_online_detector';
  var lock = tryAcquireCampaignLock(nk, logger, lockKey);
  if (!lock) {
    return;
  }

  try {
    var alertsEnabledRaw = getDbConfig(nk, logger, 'community_alerts_enabled', true as any);
    var alertsEnabled = parsePgBoolean(alertsEnabledRaw);
    if (!alertsEnabled) {
      return;
    }

    var threshold = clampWhole(
      getDbConfig(nk, logger, 'community_online_threshold', 2 as any),
      2,
      1,
      1000000
    );
    var cooldownMinutes = clampWhole(
      getDbConfig(nk, logger, 'community_online_cooldown_minutes', 60 as any),
      60,
      1,
      1440
    );

    var onlineResult = nk.sqlQuery(
      `SELECT COUNT(*) as count
       FROM storage
       WHERE collection = 'presence'
         AND key = 'online'
         AND update_time > NOW() - INTERVAL '` + ONLINE_PRESENCE_WINDOW_SECONDS + ` seconds'`
    );
    var onlineRows = Array.isArray(onlineResult) ? onlineResult : [];
    var onlineCount = onlineRows.length > 0
      ? clampWhole(onlineRows[0].count, 0, 0, 1000000000)
      : 0;
    var aboveThreshold = onlineCount > threshold;

    var stateResult = nk.sqlQuery(
      `SELECT is_above_threshold, last_count, last_sent_at
       FROM community_alert_state
       WHERE state_key = $1`,
      [ONLINE_STATE_KEY]
    );
    var stateRows = Array.isArray(stateResult) ? stateResult : [];

    if (stateRows.length === 0) {
      nk.sqlExec(
        `INSERT INTO community_alert_state
          (state_key, is_above_threshold, last_count, updated_at)
         VALUES ($1, $2, $3, NOW())
         ON CONFLICT (state_key) DO UPDATE SET
           is_above_threshold = $2,
           last_count = $3,
           updated_at = NOW()`,
        [ONLINE_STATE_KEY, aboveThreshold, onlineCount]
      );
      return;
    }

    var state = stateRows[0] as OnlineStateRow;
    var wasAbove = parsePgBoolean(state.is_above_threshold);
    var lastSentAtMs = parseTimestampMs(state.last_sent_at);
    var nowMs = Date.now();
    var cooldownMs = cooldownMinutes * 60 * 1000;
    var cooldownReady = !lastSentAtMs || (nowMs - lastSentAtMs >= cooldownMs);
    var crossedUpward = aboveThreshold && !wasAbove;

    var sentCampaign = false;
    if (crossedUpward && cooldownReady) {
      var dedupeKey = 'online:' + new Date().toISOString();
      sentCampaign = createCampaign(
        nk,
        logger,
        'online_threshold',
        dedupeKey,
        'More Players Online',
        onlineCount + ' players are online right now. Join a match!',
        {
          onlineCount: onlineCount,
          threshold: threshold,
          triggeredAt: new Date().toISOString(),
        },
        '/'
      );
      if (sentCampaign) {
        logger.info('Queued online-threshold campaign at count=' + onlineCount + ' threshold=' + threshold);
      }
    }

    nk.sqlExec(
      `UPDATE community_alert_state
       SET is_above_threshold = $2,
           last_count = $3,
           last_sent_at = CASE WHEN $4 THEN NOW() ELSE last_sent_at END,
           updated_at = NOW()
       WHERE state_key = $1`,
      [ONLINE_STATE_KEY, aboveThreshold, onlineCount, sentCampaign]
    );
  } catch (error) {
    logger.warn('Community online detector failed: ' + error);
  } finally {
    releaseRuntimeLock(nk, logger, lock);
  }
}

export function dispatchNotificationCampaigns(nk: nkruntime.Nakama, logger: nkruntime.Logger): void {
  // Leave room for the final Telegram request (10s) within the worker's 15s
  // HTTP deadline. Unclaimed recipients remain durable for the next 1s cycle.
  var deadline = Date.now() + 2000;
  // Also finish durable social projection work on the existing maintenance schedule.
  cleanupBlockedRelationships(nk, logger);
  var lock = tryAcquireCampaignLock(nk, logger, 'notification_campaign_dispatch');
  if (!lock) return;
  try {
    var batchSize = clampWhole(getDbConfig(nk, logger, 'community_dispatch_batch_size', 200 as any),200,10,2000);
    var telegramBudget = clampWhole(getDbConfig(nk, logger, 'telegram_dispatch_per_run',25 as any),25,0,500);
    var cooldown: any = nk.sqlQuery("SELECT 1 FROM runtime_locks WHERE lock_key='telegram_campaign_backoff' AND expires_at>now()");
    var telegramPaused = cooldown.length > 0;
    var telegramAttempts = 0;
    var campaigns: any = nk.sqlQuery(`SELECT id,campaign_type,title,body,payload_json,action_url,status,cursor_user_id,enumeration_done
      FROM notification_campaigns c WHERE (status IN('pending','in_progress')
        OR (campaign_type='season_start' AND EXISTS(SELECT 1 FROM notification_campaign_deliveries d
          WHERE d.campaign_id=c.id AND d.attempts<5 AND d.telegram_status IN('pending','failed'))))
        AND (campaign_type<>'season_start' OR EXISTS(SELECT 1 FROM season_control WHERE singleton AND delivery_enabled))
      ORDER BY CASE WHEN campaign_type='tournament_new' THEN 0 ELSE 1 END, updated_at,created_at LIMIT 3`);
    for (var ci=0;ci<campaigns.length;ci++) {
      if (Date.now() >= deadline) break;
      if (!refreshRuntimeLock(nk,logger,lock,60000)) return;
      var campaign=campaigns[ci] as CampaignRow;
      if (campaign.campaign_type === 'season_start') {
        var seasonId = String(parseJsonObject(campaign.payload_json).seasonId || '');
        var season: any = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(seasonId) ? nk.sqlQuery(`SELECT s.lifecycle,ctl.delivery_enabled,
          s.end_date>clock_timestamp() AS current FROM seasons s CROSS JOIN season_control ctl
          WHERE s.id=$1::uuid AND ctl.singleton`, [seasonId]) : [];
        if (!season.length || season[0].lifecycle !== 'active' || !parsePgBoolean(season[0].current)) {
          nk.sqlExec(`UPDATE notification_campaign_deliveries SET telegram_status='skipped',last_error='season_not_active',updated_at=now()
            WHERE campaign_id=$1 AND telegram_status IN('pending','failed')`, [campaign.id]);
          nk.sqlExec(`UPDATE notification_campaigns SET status='completed',completed_at=now(),updated_at=now() WHERE id=$1`, [campaign.id]);
          continue;
        }
        if (!parsePgBoolean(season[0].delivery_enabled)) continue;
      }
      if (campaign.campaign_type==='tournament_new') {
        var tournamentId=String(parseJsonObject(campaign.payload_json).tournamentId || '');
        var tournament: any=tournamentId ? nk.sqlQuery('SELECT status,eligibility_mode FROM tournaments WHERE id=$1',[tournamentId]) : [];
        if (!tournament.length || tournament[0].eligibility_mode==='selected' || ['registration','upcoming'].indexOf(String(tournament[0].status))<0) {
          nk.sqlExec(`UPDATE notification_campaigns SET status='completed',completed_at=now(),updated_at=now()
            WHERE id=$1 AND EXISTS(SELECT 1 FROM runtime_locks WHERE lock_key=$2 AND owner=$3 AND expires_at>now())`,[campaign.id,lock.key,lock.owner]);
          continue;
        }
      }
      // Cursor advancement is atomic with durable recipient creation, not delivery.
      nk.sqlQuery(`WITH chosen AS MATERIALIZED (
          SELECT u.id FROM users u JOIN notification_campaigns c ON c.id=$1
          WHERE NOT c.enumeration_done AND u.id<>'00000000-0000-0000-0000-000000000000'::uuid
            AND(u.disable_time IS NULL OR u.disable_time<='1970-01-02 00:00:00 UTC')
            AND(c.cursor_user_id IS NULL OR u.id>c.cursor_user_id) ORDER BY u.id LIMIT $2
        ), queued AS (
          INSERT INTO notification_campaign_deliveries(campaign_id,user_id) SELECT $1,id FROM chosen
          WHERE EXISTS(SELECT 1 FROM runtime_locks WHERE lock_key=$3 AND owner=$4 AND expires_at>now())
          ON CONFLICT DO NOTHING RETURNING user_id
        ) UPDATE notification_campaigns SET status='in_progress',started_at=COALESCE(started_at,now()),
          cursor_user_id=COALESCE((SELECT id FROM chosen ORDER BY id DESC LIMIT 1),cursor_user_id),
          enumeration_done=enumeration_done OR (SELECT count(*) FROM chosen)<$2,updated_at=now()
          WHERE id=$1 AND EXISTS(SELECT 1 FROM runtime_locks WHERE lock_key=$3 AND owner=$4 AND expires_at>now()) RETURNING id`,
        [campaign.id,batchSize,lock.key,lock.owner]);
      var recipients: any=nk.sqlQuery(`SELECT user_id FROM notification_campaign_deliveries WHERE campaign_id=$1
        AND attempts<5 AND next_attempt_at<=now()
        AND(inbox_status IN('pending','failed') OR telegram_status IN('pending','failed'))
        ORDER BY next_attempt_at,user_id LIMIT $2`,[campaign.id,batchSize]);
      for(var ri=0;ri<recipients.length;ri++) {
        if (Date.now() >= deadline) break;
        if (!refreshRuntimeLock(nk,logger,lock,60000)) return;
        var userId=String(recipients[ri].user_id);
        try {
          var allowTelegram=!telegramPaused && telegramBudget>0 && telegramAttempts<telegramBudget;
          var result=dispatchCampaignToUser(nk,logger,campaign,userId,getUserLocale(nk,userId,false),allowTelegram,
            getCampaignPreferenceKey(campaign.campaign_type),lock,telegramBudget===0);
          if(result.telegramAttempted) telegramAttempts++;
          if(result.rateLimited) { deadline = 0; break; }
        } catch(error) {
          logger.warn('Campaign recipient deferred: '+error);
          nk.sqlExec(`UPDATE notification_campaign_deliveries SET attempts=attempts+1,
            inbox_status=CASE WHEN inbox_status IN('pending','failed') THEN 'failed' ELSE inbox_status END,
            telegram_status=CASE WHEN telegram_status IN('pending','failed') THEN 'failed' ELSE telegram_status END,
            next_attempt_at=now()+LEAST(3600,power(2,attempts)::integer*30)*interval '1 second',last_error=$3,updated_at=now()
            WHERE campaign_id=$1 AND user_id=$2 AND EXISTS(SELECT 1 FROM runtime_locks WHERE lock_key=$4 AND owner=$5 AND expires_at>now())`,
            [campaign.id,userId,String(error).slice(0,1000),lock.key,lock.owner]);
        }
      }
      // Counters derive from receipts, so crashes cannot double-count delivered rows.
      nk.sqlExec(`UPDATE notification_campaigns c SET
        sent_in_app_count=(SELECT count(*) FROM notification_campaign_deliveries WHERE campaign_id=c.id AND inbox_status='sent'),
        sent_telegram_count=(SELECT count(*) FROM notification_campaign_deliveries WHERE campaign_id=c.id AND telegram_status='sent'),
        error_count=(SELECT count(*) FROM notification_campaign_deliveries WHERE campaign_id=c.id AND(last_error IS NOT NULL)),
        status=CASE WHEN enumeration_done AND NOT EXISTS(SELECT 1 FROM notification_campaign_deliveries d WHERE d.campaign_id=c.id
          AND d.attempts<5 AND(d.inbox_status IN('pending','failed') OR d.telegram_status IN('pending','failed')))
          THEN CASE WHEN EXISTS(SELECT 1 FROM notification_campaign_deliveries d WHERE d.campaign_id=c.id AND d.attempts>=5
            AND(d.inbox_status='failed' OR d.telegram_status='failed')) THEN 'failed' ELSE 'completed' END ELSE 'in_progress' END,
        completed_at=CASE WHEN enumeration_done AND NOT EXISTS(SELECT 1 FROM notification_campaign_deliveries d WHERE d.campaign_id=c.id
          AND d.attempts<5 AND(d.inbox_status IN('pending','failed') OR d.telegram_status IN('pending','failed')))
          THEN COALESCE(completed_at,now()) ELSE completed_at END,
        updated_at=now()
        WHERE id=$1 AND EXISTS(SELECT 1 FROM runtime_locks WHERE lock_key=$2 AND owner=$3 AND expires_at>now())`,[campaign.id,lock.key,lock.owner]);
    }
  } catch(error) { logger.warn('Notification campaign dispatcher failed: '+error); }
  finally { releaseRuntimeLock(nk,logger,lock); }
}
