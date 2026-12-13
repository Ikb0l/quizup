import { telegramLanguage } from './main/telegram-preferences';
import { getUserNotificationPreferences, isWithinQuietHours } from './features/notifications';
// Telegram Bot API Helper for Push Notifications
// Used to send messages to users via Telegram

import { TELEGRAM_BOT_TOKEN } from './main/constants';

interface TelegramMessage {
  chat_id: number | string;
  text: string;
  parse_mode?: 'HTML' | 'Markdown' | 'MarkdownV2';
  disable_notification?: boolean;
  disable_web_page_preview?: boolean;
  reply_markup?: {
    inline_keyboard: Array<Array<{
      text: string;
      url?: string;
      style?: 'success' | 'primary';
      callback_data?: string;
    }>>;
  };
}

interface TelegramApiResponse {
  ok: boolean;
  result?: any;
  description?: string;
  error_code?: number;
  parameters?: { retry_after?: number };
}

export interface TelegramDeliveryResult {
  status: 'sent' | 'retry' | 'rejected' | 'uncertain';
  retryAfterSeconds?: number;
}

function parseJsonValue(raw: any): any {
  if (Array.isArray(raw)) {
    var str = '';
    for (var i = 0; i < raw.length; i++) {
      str += String.fromCharCode(raw[i]);
    }
    try {
      return JSON.parse(str);
    } catch (_e) {
      return str;
    }
  }
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw);
    } catch (_e2) {
      return raw;
    }
  }
  return raw;
}

function parseLocale(value: any): string {
  var locale = String(value || '').toLowerCase();
  if (locale.indexOf('uz') === 0) {
    return 'uz';
  }
  return 'en';
}

// Send a push notification to a user via Telegram Bot API
export function sendTelegramMessage(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger,
  botToken: string,
  message: TelegramMessage,
  onResult?: (result: TelegramDeliveryResult) => void
): boolean {
  if (!botToken) {
    logger.warn('Telegram bot token not configured');
    return false;
  }

  try {
    const apiUrl = 'https://api.telegram.org/bot' + botToken + '/sendMessage';
    const response = nk.httpRequest(apiUrl, 'post', {
      'Content-Type': 'application/json',
    }, JSON.stringify(message), 10000);

    var responseBody: TelegramApiResponse | null = null;
    try { responseBody = JSON.parse(response.body); } catch (_) { /* An invalid reply is ambiguous. */ }
    if (response.code === 200 && responseBody && responseBody.ok) {
        logger.debug('Telegram message sent');
        if (onResult) onResult({ status: 'sent' });
        return true;
    } else if (responseBody && responseBody.ok === false && responseBody.error_code === 429) {
      var retryAfter = Math.max(1, Math.ceil(Number(responseBody.parameters?.retry_after) || 1));
      if (onResult) onResult({ status: 'retry', retryAfterSeconds: retryAfter });
      logger.warn('Telegram rate limit; delivery deferred');
    } else {
      if (onResult) onResult({ status: responseBody && responseBody.ok === false
        && response.code >= 400 && response.code < 500 ? 'rejected' : 'uncertain' });
      logger.warn('Telegram delivery not confirmed; HTTP status ' + response.code);
    }
  } catch (error) {
    // HTTP exceptions may contain the request URL, including the bot token.
    logger.error('Telegram delivery outcome uncertain after a transport error');
  }

  return false;
}

// Get bot token from game config
export function getBotToken(nk: nkruntime.Nakama, logger: nkruntime.Logger): string {
  try {
    const result = nk.sqlQuery(
      `SELECT config_value FROM game_config WHERE config_key = 'telegram_bot_token'`
    );
    const rows = Array.isArray(result) ? result : [];
    if (rows.length > 0) {
      const parsed = parseJsonValue(rows[0].config_value);
      if (typeof parsed === 'string' && parsed.trim()) {
        return parsed.trim();
      }
      if (typeof parsed !== 'string' && parsed !== null && parsed !== undefined) {
        return String(parsed).trim();
      }
    }
  } catch (e) {
    logger.warn('Could not read bot token from config: ' + e);
  }
  return String(TELEGRAM_BOT_TOKEN || '').trim();
}

// Optional Mini App deep-link base. Examples:
// - https://t.me/your_bot/quizup?startapp=
// - https://t.me/your_bot/quizup?startapp={payload}
export function getMiniAppDeepLinkBase(nk: nkruntime.Nakama, logger: nkruntime.Logger): string {
  try {
    const result = nk.sqlQuery(
      `SELECT config_value FROM game_config WHERE config_key = 'telegram_miniapp_deeplink_base'`
    );
    const rows = Array.isArray(result) ? result : [];
    if (rows.length === 0) return '';
    const parsed = parseJsonValue(rows[0].config_value);
    if (typeof parsed === 'string') {
      return parsed.trim();
    }
    if (parsed !== null && parsed !== undefined) {
      return String(parsed).trim();
    }
  } catch (e) {
    logger.warn('Could not read Mini App deep-link base from config: ' + e);
  }
  return '';
}

export function buildMiniAppDeepLink(baseUrl: string, payload: string): string {
  var base = String(baseUrl || '').trim();
  var payloadEncoded = encodeURIComponent(String(payload || '').trim());
  if (!base || !payloadEncoded) {
    return '';
  }

  if (base.indexOf('{payload}') !== -1) {
    return base.replace('{payload}', payloadEncoded);
  }

  if (base.indexOf('startapp=') !== -1) {
    if (/(startapp=)$/.test(base)) {
      return base + payloadEncoded;
    }
    return base;
  }

  var separator = base.indexOf('?') === -1 ? '?' : '&';
  return base + separator + 'startapp=' + payloadEncoded;
}

export function savedChallengeDeepLinkPayload(challengeId: string): string {
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(challengeId)) {
    throw new Error('Invalid saved challenge ID');
  }
  return 'sc_' + challengeId;
}

// Get user's Telegram ID from storage
export function getUserTelegramId(nk: nkruntime.Nakama, userId: string): number | null {
  try {
    const storageRead: nkruntime.StorageReadRequest[] = [
      { collection: 'player_data', key: 'telegram', userId: userId },
    ];
    const results = nk.storageRead(storageRead);
    if (results[0]?.value?.telegramId) {
      return parseInt(results[0].value.telegramId, 10);
    }
    if (results[0]?.value?.id) {
      return parseInt(results[0].value.id, 10);
    }
  } catch (e) {
    // User may not have Telegram data
  }
  return null;
}

export function getUserLocale(nk: nkruntime.Nakama, userId: string, botLanguage = true): string {
  try {
    const storageRead: nkruntime.StorageReadRequest[] = [
      { collection: 'player_data', key: 'telegram', userId: userId },
    ];
    const results = nk.storageRead(storageRead);
    const value = results[0]?.value;
    const language = value?.languageCode || value?.language_code || '';
    const fallback = botLanguage ? (/^en/i.test(language) ? 'en' : 'uz') : parseLocale(language);
    const chatId = Number(value?.telegramId || value?.id);
    if (!botLanguage || !Number.isSafeInteger(chatId) || chatId <= 0) return fallback;
    try { return telegramLanguage(nk, chatId, fallback); } catch { return fallback; }
  } catch (_e) {
    return 'en';
  }
}

// Check if user has push notifications enabled and not in quiet hours
export function canSendPushNotification(nk: nkruntime.Nakama, userId: string, preferenceKey?: string): boolean {
  try {
    const prefs = getUserNotificationPreferences(nk, userId);
    return prefs.pushNotifications !== false && prefs.push_enabled !== false && !(prefs.telegramSnoozedUntil > Date.now()) &&
      (!preferenceKey || prefs[preferenceKey] !== false) && !isWithinQuietHours(prefs);
  } catch (_error) {
    // Unavailable preferences never imply consent for optional delivery.
    return false;
  }
}

// Send push notification to a user
export function sendPushNotification(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger,
  userId: string,
  title: string,
  body: string,
  silent: boolean = false,
  preferenceKey?: string,
  deepLinkPayload?: string,
  localeOverride?: string,
  onResult?: (result: TelegramDeliveryResult) => void
): boolean {
  // Check if user can receive notifications
  if (!canSendPushNotification(nk, userId, preferenceKey)) {
    if (onResult) onResult({ status: 'rejected' });
    return false;
  }

  // Get Telegram ID
  const telegramId = getUserTelegramId(nk, userId);
  if (!telegramId) {
    logger.debug('No Telegram ID found for user ' + userId);
    return false;
  }

  // Get bot token
  const botToken = getBotToken(nk, logger);
  if (!botToken) {
    return false;
  }

  // Format message
  const locale = parseLocale(localeOverride || getUserLocale(nk, userId));
  const deeplinkBase = getMiniAppDeepLinkBase(nk, logger);
  const deepLink = deepLinkPayload ? buildMiniAppDeepLink(deeplinkBase, deepLinkPayload) : '';
  const uz = locale === 'uz';
  const payload = deepLinkPayload || '';
  const openLabel = payload.startsWith('t_') || payload === 'bot_tournaments' ? (uz ? 'Turnirni ko‘rish' : 'View tournament')
    : payload.startsWith('sc_') || payload === 'bot_home' ? (uz ? 'Bellashuvni ochish' : 'Open challenge')
    : payload.startsWith('s_') ? (uz ? 'Mavsumni ko‘rish' : 'View season')
    : payload.startsWith('c_') ? (uz ? 'Mavzuni ochish' : 'View topic')
    : payload === 'bot_people' ? (uz ? 'So‘rovlarni ko‘rish' : 'View requests')
    : payload === 'o_live' ? (uz ? 'O‘ynash' : 'Play')
    : (uz ? 'Ilovani ochish' : 'Open app');
  const message: TelegramMessage = {
    chat_id: telegramId,
    text: '<b>' + escapeHtml(title) + '</b>\n\n' + escapeHtml(body),
    parse_mode: 'HTML',
    disable_notification: silent,
    disable_web_page_preview: true,
  };
  if (deepLink) {
    message.reply_markup = {
      inline_keyboard: [
        [{ text: openLabel, url: deepLink, style: preferenceKey === 'challengeNotification' || payload === 'o_live' ? 'success' : 'primary' }],
        [{ text: uz ? 'Bildirishnomalar' : 'Notifications', callback_data: 'bk:alert-settings' },
          { text: uz ? '1 soatga pauza' : 'Pause for 1h', callback_data: 'bk:alert-pause' }],
      ],
    };
  }

  return sendTelegramMessage(nk, logger, botToken, message, onResult);
}

// Escape HTML special characters
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function getTournamentBotCopy(
  type: string,
  locale: string,
  data: any,
  fallbackTitle: string,
  fallbackBody: string
): { title: string; body: string } {
  const uz = locale === 'uz';
  const name = String(data?.tournamentName || (uz ? 'Turnir' : 'Tournament'));
  const opponent = String(data?.opponentName || (uz ? 'Raqib' : 'Opponent'));
  const round = Number(data?.roundNumber);
  const stage = data?.bracketType === 'grand_final' ? (uz ? 'Katta final' : 'Grand final')
    : round > 0 ? (data?.bracketType === 'losers' ? (uz ? 'Quyi jadval · ' : 'Lower bracket · ') : '')
      + (uz ? round + '-raund' : 'Round ' + round) : '';
  const placement = Number(data?.placement);
  switch (type) {
    case 'tournament_match_ready':
      return { title: uz ? 'O‘yiningiz tayyor' : 'Your match is ready',
        body: [name, stage, (uz ? 'Raqib · ' : 'Opponent · ') + opponent].filter(Boolean).join('\n') };
    case 'tournament_reminder_15m':
      return { title: uz ? 'Turnirgacha 15 daqiqa qoldi' : 'Your tournament starts in 15 minutes',
        body: name + '\n' + (uz ? 'Turnir sahifasida tayyorligingizni tasdiqlang.' : 'Check in on the tournament page.') };
    case 'tournament_complete':
    case 'tournament_eliminated':
    case 'tournament_victory':
      if (type === 'tournament_victory' || data?.winner === true) {
        return { title: uz ? '🏆 Siz chempionsiz!' : '🏆 You won the tournament!',
          body: name + '\n' + (uz ? 'Yakuniy natijalarni ko‘ring.' : 'See the final standings.') };
      }
      return { title: uz ? 'Turnir natijasi' : 'Tournament result',
        body: name + '\n' + (placement > 0 ? (uz ? placement + '-o‘rinni egalladingiz.' : 'You finished #' + placement + '.')
          : (uz ? 'Natijalarni ko‘ring.' : 'See the standings.')) };
    default: return { title: fallbackTitle, body: fallbackBody };
  }
}

function shouldSendTournamentTypeToBot(type: string): boolean {
  return type === 'tournament_match_ready'
    || type === 'tournament_reminder_15m'
    || type === 'tournament_eliminated'
    || type === 'tournament_victory'
    || type === 'tournament_complete';
}

export function sendTournamentEventNotification(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger,
  userId: string,
  type: string,
  data: any,
  fallbackTitle: string,
  fallbackBody: string
): boolean {
  if (!shouldSendTournamentTypeToBot(type)) {
    return false;
  }
  var locale = getUserLocale(nk, userId);
  var copy = getTournamentBotCopy(type, locale, data || {}, fallbackTitle, fallbackBody);
  var tournamentId = data && data.tournamentId ? String(data.tournamentId) : '';
  var deepLinkPayload = tournamentId ? ('t_' + tournamentId) : 'bot_tournaments';
  return sendPushNotification(
    nk,
    logger,
    userId,
    copy.title,
    copy.body,
    false,
    'tournamentNotification',
    deepLinkPayload,
    locale
  );
}

// Notification type handlers
export const NotificationHandlers = {
  // Friend request notification
  sendFriendRequestNotification(
    nk: nkruntime.Nakama,
    logger: nkruntime.Logger,
    toUserId: string,
    fromUsername: string
  ): void {
    const locale = getUserLocale(nk, toUserId);
    const uz = locale === 'uz';
    sendPushNotification(nk, logger, toUserId, uz ? 'Do‘stlik so‘rovi' : 'Friend request',
      fromUsername + (uz ? ' sizga do‘stlik so‘rovini yubordi.' : ' sent you a friend request.'),
      false, 'friendRequestNotification', 'bot_people', locale);
  },

  // Friend challenge notification
  sendChallengeNotification(
    nk: nkruntime.Nakama,
    logger: nkruntime.Logger,
    toUserId: string,
    fromUsername: string,
    category?: string
  ): void {
    const locale = getUserLocale(nk, toUserId);
    const uz = locale === 'uz';
    sendPushNotification(nk, logger, toUserId, uz ? 'Bellashuvga taklif' : 'Live challenge',
      fromUsername + (uz ? ' sizni bellashuvga taklif qildi.' : ' challenged you to a match.')
        + (category ? '\n' + category : ''), false, 'challengeNotification', 'bot_home', locale);
  },

  // Tournament reminder
  sendTournamentReminder(
    nk: nkruntime.Nakama,
    logger: nkruntime.Logger,
    userId: string,
    tournamentName: string,
    minutesUntilStart: number
  ): void {
    const locale = getUserLocale(nk, userId);
    const uz = locale === 'uz';
    sendPushNotification(nk, logger, userId, uz ? 'Turnir boshlanmoqda' : 'Tournament starting soon',
      tournamentName + '\n' + (uz ? minutesUntilStart + ' daqiqa qoldi.' : 'Starts in ' + minutesUntilStart + ' min.'),
      false, 'tournamentNotification', 'bot_tournaments', locale);
  },

  // Match ready notification (for tournament matches)
  sendMatchReadyNotification(
    nk: nkruntime.Nakama,
    logger: nkruntime.Logger,
    userId: string,
    opponentName: string,
    tournamentName: string
  ): void {
    const locale = getUserLocale(nk, userId);
    const uz = locale === 'uz';
    const copy = getTournamentBotCopy('tournament_match_ready', locale, { tournamentName, opponentName }, '', '');
    sendPushNotification(nk, logger, userId, copy.title, copy.body, false, 'tournamentNotification', 'bot_tournaments', locale);
  },

  // Streak reminder
  sendStreakReminder(
    nk: nkruntime.Nakama,
    logger: nkruntime.Logger,
    userId: string,
    currentStreak: number
  ): void {
    const locale = getUserLocale(nk, userId);
    const uz = locale === 'uz';
    sendPushNotification(nk, logger, userId, uz ? 'Seriyani davom ettiring' : 'Keep your streak',
      uz ? 'Bugun o‘ynab, ' + currentStreak + ' kunlik seriyangizni davom ettiring.'
        : 'Play today to keep your ' + currentStreak + '-day streak.', true, undefined, 'o_live', locale);
  },
};

// Export functions for use in other modules
export var TelegramBot = {
  sendPushNotification: sendPushNotification,
  sendFriendRequestNotification: NotificationHandlers.sendFriendRequestNotification,
  sendChallengeNotification: NotificationHandlers.sendChallengeNotification,
  sendTournamentReminder: NotificationHandlers.sendTournamentReminder,
  sendMatchReadyNotification: NotificationHandlers.sendMatchReadyNotification,
  sendTournamentEventNotification: sendTournamentEventNotification,
  sendStreakReminder: NotificationHandlers.sendStreakReminder,
  getBotToken: getBotToken,
  getMiniAppDeepLinkBase: getMiniAppDeepLinkBase,
  buildMiniAppDeepLink: buildMiniAppDeepLink,
  getUserTelegramId: getUserTelegramId,
  getUserLocale: getUserLocale,
};
