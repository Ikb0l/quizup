import { getUserNotificationPreferences, normalizeQuietHour } from '../features/notifications';
import { requireServiceRpcAuth } from './service-rpc-auth';

const chatLanguages = 'telegram_chat_language';
function languageKey(chatId: number): nkruntime.StorageReadRequest {
  return { collection: chatLanguages, key: String(chatId), userId: '00000000-0000-0000-0000-000000000000' };
}

export function telegramLanguage(nk: nkruntime.Nakama, chatId: number, fallback: string): string {
  const choice = nk.storageRead([languageKey(chatId)])[0]?.value?.language;
  return choice === 'uz' || choice === 'en' ? choice : fallback;
}

const switches = [
  'pushNotifications',
  'quietHoursEnabled',
  'matchFoundNotification',
  'tournamentNotification',
  'friendRequestNotification',
  'challengeNotification',
  'categoryNotification',
  'onlineThresholdNotification',
];

// The worker supplies the private chat sender ID. Never resolve a player from
// a nickname, profile field, forwarded message, or callback-supplied player ID.
export function rpcTelegramPreferences(
  ctx: nkruntime.Context,
  _logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string,
): string {
  requireServiceRpcAuth(ctx);
  const request = JSON.parse(payload);
  const chatId = request.chatId;
  if (!Number.isSafeInteger(chatId) || chatId <= 0) throw new Error('Invalid private chat');
  const fallback = request.language === 'en' ? 'en' : 'uz';
  const action = request.action || 'read';
  if (typeof action !== 'string' || action.length > 64) throw new Error('Invalid setting');
  if (action === 'lang:en' || action === 'lang:uz') {
    nk.storageWrite([
      { ...languageKey(chatId), value: { language: action.slice(5) }, permissionRead: 0, permissionWrite: 0 },
    ]);
  }
  const lang = telegramLanguage(nk, chatId, fallback);
  const users = nk.sqlQuery(
    `SELECT v.user_id::text AS id FROM verified_auth_identities v
    JOIN users u ON u.id=v.user_id AND u.custom_id=v.custom_id
    WHERE v.telegram_id=$1::bigint AND v.custom_id=$2
      AND v.provider IN ('telegram','admin_token') LIMIT 2`,
    [chatId, 'telegram_' + chatId],
  );
  if (!Array.isArray(users) || users.length !== 1) return JSON.stringify({ linked: false, lang });
  const userId = String(users[0].id);
  let conflict = false;
  if (action !== 'read' && action !== 'lang:en' && action !== 'lang:uz') {
    const address = { collection: 'settings', key: 'preferences', userId };
    for (let attempt = 0; attempt < 3; attempt++) {
      const current = nk.storageRead([address])[0];
      const prefs = { ...(current?.value || {}) };
      const toggle = /^set:([a-zA-Z]+):([01])$/.exec(action);
      const hour = /^hour:(quietHoursStart|quietHoursEnd):([0-9]|1[0-9]|2[0-3])$/.exec(action);
      if (toggle && switches.indexOf(toggle[1]) !== -1) {
        if (toggle[1] === 'matchFoundNotification' && prefs.tournamentNotification === undefined) {
          prefs.tournamentNotification = prefs.matchFoundNotification !== false;
        }
        prefs[toggle[1]] = toggle[2] === '1';
        if (toggle[1] === 'pushNotifications') prefs.telegramSnoozedUntil = 0;
      } else if (action === 'pause' || action === 'resume') {
        prefs.telegramSnoozedUntil = action === 'pause' ? Date.now() + 3600000 : 0;
      } else if (hour) {
        prefs[hour[1]] = Number(hour[2]);
      } else throw new Error('Invalid setting');
      if (hour || (toggle && toggle[1] === 'quietHoursEnabled' && prefs.quietHoursEnabled)) {
        // Tashkent 22:00–07:00. Storage and existing delivery jobs use UTC.
        prefs.quietHoursStart = normalizeQuietHour(prefs.quietHoursStart) ?? 17;
        prefs.quietHoursEnd = normalizeQuietHour(prefs.quietHoursEnd) ?? 2;
        if (prefs.quietHoursStart === prefs.quietHoursEnd) {
          conflict = true;
          break;
        }
      }
      try {
        nk.storageWrite([
          {
            ...address,
            value: prefs,
            version: current?.version || '*',
            permissionRead: 1,
            permissionWrite: 0,
          },
        ]);
        break;
      } catch (error) {
        if (attempt === 2) throw error;
      }
    }
  }
  const settings = getUserNotificationPreferences(nk, userId);
  const result: Record<string, unknown> = {
    linked: true,
    lang,
    conflict,
    quietHoursStart: normalizeQuietHour(settings.quietHoursStart) ?? 17,
    quietHoursEnd: normalizeQuietHour(settings.quietHoursEnd) ?? 2,
    snoozedUntil: Number(settings.telegramSnoozedUntil) || 0,
  };
  switches.forEach((key) => {
    result[key] = settings[key] === true;
  });
  return JSON.stringify(result);
}
