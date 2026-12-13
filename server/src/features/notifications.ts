// ============================================================================
// NOTIFICATIONS RPCs
// ============================================================================

export function parseRpcPayload(payload: string): any {
  if (!payload || payload === '<nil>') {
    return {};
  }
  var request = JSON.parse(payload);
  if (!request || typeof request !== 'object' || Array.isArray(request)) throw new Error('Invalid notification request');
  return request;
}

export function normalizeLimit(value: any, defaultValue: number, maxValue: number): number {
  var num = Number(value);
  if (!Number.isFinite(num) || num <= 0) {
    return defaultValue;
  }
  return Math.min(Math.floor(num), maxValue);
}

export function rpcGetNotifications(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  if (!ctx.userId) {
    throw new Error('Authentication required');
  }

  try {
    var request: any = parseRpcPayload(payload);
    var unreadOnly = request.unreadOnly === true;
    var limit = normalizeLimit(request.limit, 20, 50);

    var cursor: { createdAt: string; id: string } | null = null;
    if (request.cursor !== undefined && request.cursor !== null) {
      if (typeof request.cursor !== 'string' || request.cursor.length > 256) throw new Error('Invalid notification cursor');
      try { cursor = JSON.parse(request.cursor); } catch (_invalidCursor) { throw new Error('Invalid notification cursor'); }
      if (!cursor || typeof cursor.createdAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(cursor.createdAt)
          || !Number.isFinite(Date.parse(cursor.createdAt)) || typeof cursor.id !== 'string'
          || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(cursor.id)) {
        throw new Error('Invalid notification cursor');
      }
    }
    // Keep microseconds in the cursor: millisecond rounding can omit rows.
    // Cast JSONB/timestamps to text so Nakama's Goja values are serializable.
    var query = `SELECT id, type, title, body, data::text AS data, action_url, is_read,
                   to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at
                 FROM notifications WHERE user_id = $1 AND (type<>'community' OR community_notification_visible(user_id,data))`;
    var params: any[] = [ctx.userId, limit + 1];
    if (unreadOnly) query += ' AND is_read = false';
    query += ' AND (expires_at IS NULL OR expires_at > NOW())';
    if (cursor) {
      query += ' AND (created_at, id) < ($3::timestamptz, $4::uuid)';
      params.push(cursor.createdAt, cursor.id);
    }
    query += ' ORDER BY notifications.created_at DESC, id DESC LIMIT $2';
    var result = nk.sqlQuery(query, params);
    var allRows = Array.isArray(result) ? result : [];
    var hasMore = allRows.length > limit;
    var rows = allRows.slice(0, limit);

    var notifications = rows.map(function(row: any) {
      var parsedData = null;
      if (row.data) {
        if (typeof row.data === 'string') {
          if (row.data !== '<nil>' && row.data.trim().length > 0) {
            try {
              parsedData = JSON.parse(row.data);
            } catch (dataError) {
              logger.warn('Invalid notification data JSON for ' + row.id + ': ' + dataError);
            }
          }
        } else {
          parsedData = row.data;
        }
      }
      // Season inbox rows use the legacy SQL "system" type. Normalize their
      // known subtypes on read so existing deliveries get the same client contract.
      var type = row.type;
      if (type === 'system' && parsedData) {
        if (['season_start','season_result','season_results','season_reward','season_championship_invitation',
          'season_championship_reminder'].indexOf(parsedData.type) >= 0) {
          type = parsedData.type;
        } else if (parsedData.championshipId) {
          // The original online final rows carry language keys without data.type.
          switch (parsedData.titleKey) {
            case 'championship.online.readyNotificationTitle': type = 'season_championship_ready'; break;
            case 'championship.online.resultsNotificationTitle': type = 'season_championship_results'; break;
            case 'championship.online.cancelledNotificationTitle': type = 'season_championship_cancelled'; break;
          }
        }
      }
      var actionUrl = row.action_url;
      if (['season_championship_invitation','season_championship_reminder','season_championship_results',
          'season_championship_cancelled'].indexOf(type) >= 0 && parsedData && typeof parsedData.seasonId === 'string'
          && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(parsedData.seasonId)) {
        actionUrl = '/season/' + parsedData.seasonId + '?tab=championship';
      }
      return {
        id: row.id,
        type: type,
        title: row.title,
        body: row.body,
        data: parsedData,
        actionUrl: actionUrl,
        isRead: row.is_read,
        createdAt: row.created_at,
      };
    });

    // Get unread count
    var countResult = nk.sqlQuery(
      `SELECT COUNT(*) as count FROM notifications
       WHERE user_id = $1 AND is_read = false
         AND (expires_at IS NULL OR expires_at > NOW())
         AND (type<>'community' OR community_notification_visible(user_id,data))`,
      [ctx.userId]
    );
    var countRows = Array.isArray(countResult) ? countResult : [];
    var unreadCount = countRows.length > 0 ? parseInt(countRows[0].count) : 0;

    return JSON.stringify({
      notifications: notifications,
      unreadCount: unreadCount,
      nextCursor: hasMore && rows.length ? JSON.stringify({createdAt: rows[rows.length - 1].created_at, id: rows[rows.length - 1].id}) : null,
    });
  } catch (error) {
    logger.error('Error getting notifications: ' + error);
    throw error;
  }
}

export function rpcMarkNotificationRead(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  if (!ctx.userId) {
    throw new Error('Authentication required');
  }

  try {
    var request = parseRpcPayload(payload || '{}');

    if (request.all === true) {
      nk.sqlExec(
        `UPDATE notifications SET is_read = true, read_at = NOW()
         WHERE user_id = $1 AND is_read = false`,
        [ctx.userId]
      );
    } else if (typeof request.notificationId === 'string' && request.notificationId.length > 0) {
      nk.sqlExec(
        `UPDATE notifications SET is_read = true, read_at = NOW()
         WHERE user_id = $1 AND id = $2 AND is_read = false`,
        [ctx.userId, request.notificationId]
      );
    } else {
      throw new Error('notificationId or all:true is required');
    }

    var countResult = nk.sqlQuery(`SELECT COUNT(*) as count FROM notifications
      WHERE user_id = $1 AND is_read = false AND (expires_at IS NULL OR expires_at > NOW())
      AND (type<>'community' OR community_notification_visible(user_id,data))`, [ctx.userId]);
    var countRows = Array.isArray(countResult) ? countResult : [];

    return JSON.stringify({
      success: true,
      unreadCount: countRows.length ? Number(countRows[0].count) : 0,
    });
  } catch (error) {
    logger.error('Error marking notification read: ' + error);
    throw error;
  }
}

// Helper function to clean up old notifications
// Call this periodically (e.g., from rate limiter cleanup or daily job)
export function cleanupOldNotifications(nk: nkruntime.Nakama, logger: nkruntime.Logger): void {
  try {
    // Delete expired notifications older than 1 day
    nk.sqlExec(
      `DELETE FROM notifications
       WHERE expires_at IS NOT NULL AND expires_at < NOW() - INTERVAL '1 day'`
    );

    // Delete read notifications older than 30 days
    nk.sqlExec(
      `DELETE FROM notifications
       WHERE is_read = true AND created_at < NOW() - INTERVAL '30 days'`
    );

    // Delete unread notifications older than 90 days (prevent unbounded growth)
    nk.sqlExec(
      `DELETE FROM notifications
       WHERE created_at < NOW() - INTERVAL '90 days'`
    );

    logger.debug('Notification cleanup completed');
  } catch (error) {
    logger.warn('Error cleaning up old notifications: ' + error);
  }
}

export function rpcRegisterPushToken(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  if (!ctx.userId) {
    throw new Error('Authentication required');
  }

  throw new Error('Device push delivery is not supported. Use in-app or Telegram notifications.');
}

// Notification preferences RPCs
export var DEFAULT_NOTIFICATION_PREFERENCES = {
  pushNotifications: true,
  quietHoursEnabled: false,
  quietHoursStart: null,
  quietHoursEnd: null,
  matchFoundNotification: true,
  tournamentNotification: true,
  friendRequestNotification: true,
  challengeNotification: true,
  categoryNotification: true,
  onlineThresholdNotification: true,
};

function getNotificationPreferenceKey(type: string): string | null {
  if (!type) return null;
  switch (type) {
    case 'tournament_reminder':
    case 'tournament_start':
    case 'tournament_starting':
    case 'tournament_match_ready':
    case 'tournament_result':
    case 'match_result':
    case 'tournament_reminder_1h':
    case 'tournament_reminder_15m':
    case 'tournament_ready_check':
    case 'tournament_match_forfeit_win':
    case 'tournament_match_forfeit_loss':
    case 'tournament_eliminated':
    case 'tournament_victory':
    case 'tournament_complete':
    case 'tournament_new':
      return 'tournamentNotification';
    case 'friend_request':
    case 'friend_accepted':
      return 'friendRequestNotification';
    case 'friend_challenge':
    case 'challenge_accepted':
    case 'challenge_declined':
    case 'challenge_expired':
    case 'saved_challenge_invitation':
    case 'saved_challenge_reminder':
    case 'saved_challenge_completed':
      return 'challengeNotification';
    case 'rank_up':
    case 'rank_down':
      return null;
    case 'category_new':
      return 'categoryNotification';
    case 'online_threshold':
      return 'onlineThresholdNotification';
    default:
      return null;
  }
}

export function getUserNotificationPreferences(
  nk: nkruntime.Nakama,
  userId: string
): any {
  var read = nk.storageRead([
    { collection: 'settings', key: 'preferences', userId: userId },
  ]);
  var stored = read.length > 0 && read[0].value ? read[0].value : {};
  var tournamentPreference = stored.tournamentNotification;
  if (tournamentPreference === undefined) {
    if (stored.matchFoundNotification !== undefined) {
      tournamentPreference = stored.matchFoundNotification;
    } else {
      tournamentPreference = DEFAULT_NOTIFICATION_PREFERENCES.tournamentNotification;
    }
  }
  return {
    telegramSnoozedUntil: Number(stored.telegramSnoozedUntil) || 0,
    pushNotifications: stored.pushNotifications !== undefined ? stored.pushNotifications : stored.push_enabled !== undefined ? stored.push_enabled : DEFAULT_NOTIFICATION_PREFERENCES.pushNotifications,
    quietHoursEnabled: stored.quietHoursEnabled !== undefined ? stored.quietHoursEnabled : DEFAULT_NOTIFICATION_PREFERENCES.quietHoursEnabled,
    quietHoursStart: stored.quietHoursStart !== undefined ? stored.quietHoursStart : DEFAULT_NOTIFICATION_PREFERENCES.quietHoursStart,
    quietHoursEnd: stored.quietHoursEnd !== undefined ? stored.quietHoursEnd : DEFAULT_NOTIFICATION_PREFERENCES.quietHoursEnd,
    matchFoundNotification: stored.matchFoundNotification !== undefined ? stored.matchFoundNotification : DEFAULT_NOTIFICATION_PREFERENCES.matchFoundNotification,
    tournamentNotification: tournamentPreference,
    friendRequestNotification: stored.friendRequestNotification !== undefined ? stored.friendRequestNotification : DEFAULT_NOTIFICATION_PREFERENCES.friendRequestNotification,
    challengeNotification: stored.challengeNotification !== undefined ? stored.challengeNotification : DEFAULT_NOTIFICATION_PREFERENCES.challengeNotification,
    categoryNotification: stored.categoryNotification !== undefined ? stored.categoryNotification : DEFAULT_NOTIFICATION_PREFERENCES.categoryNotification,
    onlineThresholdNotification: stored.onlineThresholdNotification !== undefined ? stored.onlineThresholdNotification : DEFAULT_NOTIFICATION_PREFERENCES.onlineThresholdNotification,
  };
}

export function shouldStoreNotification(
  nk: nkruntime.Nakama,
  userId: string,
  type: string
): boolean {
  var prefs: any;
  try { prefs = getUserNotificationPreferences(nk, userId); } catch (_error) { return false; }
  var preferenceKey = getNotificationPreferenceKey(type);
  if (preferenceKey && prefs[preferenceKey] === false) {
    return false;
  }
  return true;
}

export function shouldSendRealtimeNotification(
  nk: nkruntime.Nakama,
  userId: string,
  type: string
): boolean {
  var prefs: any;
  try { prefs = getUserNotificationPreferences(nk, userId); } catch (_error) { return false; }

  if (prefs.pushNotifications === false) {
    return false;
  }

  var preferenceKey = getNotificationPreferenceKey(type);
  if (preferenceKey && prefs[preferenceKey] === false) {
    return false;
  }

  if (isWithinQuietHours(prefs)) return false;

  return true;
}

// API contract: quiet-hours numbers are UTC; equal boundaries disable the window.
// This runtime does not promise IANA timezone/DST conversion.
export function isWithinQuietHours(prefs: any, now: Date = new Date()): boolean {
  if (prefs.quietHoursEnabled !== true) return false;
  var start = normalizeQuietHour(prefs.quietHoursStart);
  var end = normalizeQuietHour(prefs.quietHoursEnd);
  if (start === null || end === null || start === end) return false;
  var hour = now.getUTCHours();
  return start < end ? hour >= start && hour < end : hour >= start || hour < end;
}

export function normalizeQuietHour(value: any): number | null {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  var num = Number(value);
  if (!Number.isFinite(num)) {
    return null;
  }
  var hour = Math.floor(num);
  if (hour < 0 || hour > 23) {
    return null;
  }
  return hour;
}

export function rpcGetNotificationPreferences(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  _payload: string
): string {
  if (!ctx.userId) {
    throw new Error('Authentication required');
  }

  try {
    var read = nk.storageRead([
      { collection: 'settings', key: 'preferences', userId: ctx.userId },
    ]);
    var hasStored = read.length > 0 && read[0].value;
    var stored = hasStored ? read[0].value : {};
    var tournamentPreference = stored.tournamentNotification;
    if (tournamentPreference === undefined) {
      if (stored.matchFoundNotification !== undefined) {
        tournamentPreference = stored.matchFoundNotification;
      } else {
        tournamentPreference = DEFAULT_NOTIFICATION_PREFERENCES.tournamentNotification;
      }
    }
    var prefs = {
      pushNotifications: stored.pushNotifications !== undefined ? stored.pushNotifications : stored.push_enabled !== undefined ? stored.push_enabled : DEFAULT_NOTIFICATION_PREFERENCES.pushNotifications,
      quietHoursEnabled: stored.quietHoursEnabled !== undefined ? stored.quietHoursEnabled : DEFAULT_NOTIFICATION_PREFERENCES.quietHoursEnabled,
      quietHoursStart: stored.quietHoursStart !== undefined ? stored.quietHoursStart : DEFAULT_NOTIFICATION_PREFERENCES.quietHoursStart,
      quietHoursEnd: stored.quietHoursEnd !== undefined ? stored.quietHoursEnd : DEFAULT_NOTIFICATION_PREFERENCES.quietHoursEnd,
      matchFoundNotification: stored.matchFoundNotification !== undefined ? stored.matchFoundNotification : DEFAULT_NOTIFICATION_PREFERENCES.matchFoundNotification,
      tournamentNotification: tournamentPreference,
      friendRequestNotification: stored.friendRequestNotification !== undefined ? stored.friendRequestNotification : DEFAULT_NOTIFICATION_PREFERENCES.friendRequestNotification,
      challengeNotification: stored.challengeNotification !== undefined ? stored.challengeNotification : DEFAULT_NOTIFICATION_PREFERENCES.challengeNotification,
      categoryNotification: stored.categoryNotification !== undefined ? stored.categoryNotification : DEFAULT_NOTIFICATION_PREFERENCES.categoryNotification,
      onlineThresholdNotification: stored.onlineThresholdNotification !== undefined ? stored.onlineThresholdNotification : DEFAULT_NOTIFICATION_PREFERENCES.onlineThresholdNotification,
    };

    return JSON.stringify({ preferences: { ...prefs, quietHoursTimezone: 'UTC' }, stored: !!hasStored });
  } catch (error) {
    logger.error('Error getting notification preferences: ' + error);
    throw error;
  }
}

export function rpcUpdateNotificationPreferences(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  if (!ctx.userId) {
    throw new Error('Authentication required');
  }

  try {
    var request = parseRpcPayload(payload || '{}');
    if (request.quietHoursTimezone !== undefined && request.quietHoursTimezone !== 'UTC') {
      throw new Error('Quiet hours currently support UTC only');
    }
    for (var attempt = 0; attempt < 3; attempt++) {

      var read = nk.storageRead([
        { collection: 'settings', key: 'preferences', userId: ctx.userId },
      ]);
      var stored = read.length > 0 && read[0].value ? read[0].value : {};

      var prefs: any = {
        ...DEFAULT_NOTIFICATION_PREFERENCES,
        ...stored,
      };
      if (stored.tournamentNotification === undefined) {
        if (stored.matchFoundNotification !== undefined) {
          prefs.tournamentNotification = stored.matchFoundNotification;
        }
      }

      var boolKeys = [
        'pushNotifications',
        'quietHoursEnabled',
        'matchFoundNotification',
        'tournamentNotification',
        'friendRequestNotification',
        'challengeNotification',
        'categoryNotification',
        'onlineThresholdNotification',
      ];

      for (var i = 0; i < boolKeys.length; i++) {
        var key = boolKeys[i];
        if (typeof request[key] === 'boolean') {
          prefs[key] = request[key];
        }
      }

      if (request.quietHoursStart !== undefined) {
        prefs.quietHoursStart = normalizeQuietHour(request.quietHoursStart);
      }
      if (request.quietHoursEnd !== undefined) {
        prefs.quietHoursEnd = normalizeQuietHour(request.quietHoursEnd);
      }

      try {
        nk.storageWrite([{
          collection: 'settings',
          key: 'preferences',
          userId: ctx.userId,
          value: prefs,
          version: read[0]?.version || '*',
          permissionRead: 1,
          permissionWrite: 0,
        }]);

        return JSON.stringify({ success: true, preferences: { ...prefs, quietHoursTimezone: 'UTC' } });
      } catch (writeError) {
        if (attempt === 2) throw writeError;
      }
    }
    throw new Error('Preference update conflict. Please retry');
  } catch (error) {
    logger.error('Error updating notification preferences: ' + error);
    throw error;
  }
}
