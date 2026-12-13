import { getLeaderboardIdentities } from './leaderboard-identities';
import { getStorageValueByKey, resolveAvatarUrl, resolveDisplayName } from './utils';
import { TelegramBot } from '../telegram-bot';
import { getDefaultCategoryKey, isValidCategoryFromDb } from './config';
import { GAME_CONFIG } from './constants';
import { buildActivityDescription } from './mmr';
import { shouldSendRealtimeNotification, shouldStoreNotification } from '../features/notifications';
import { gameOwnerIsActive } from './saved-challenge-ownership';

// FRIENDS SYSTEM RPCs
// ============================================================================

// Helper function to check if a user is blocked (either direction)
export function isUserBlocked(nk: nkruntime.Nakama, userId: string, targetUserId: string): boolean {
  try {
    var result = nk.sqlQuery(
      `SELECT 1 FROM blocked_users WHERE user_id = $1 AND blocked_user_id = $2`,
      [userId, targetUserId]
    );
    var rows = Array.isArray(result) ? result : [];
    return rows.length > 0;
  } catch (error) {
    // Table may not exist yet, treat as not blocked
    return false;
  }
}

// Helper function to get player's current game state (for challenge safety checks)
export function getPlayerGameState(nk: nkruntime.Nakama, userId: string): string | null {
  try {
    var result = nk.storageRead([
      { collection: 'player_state', key: 'game_state', userId: userId }
    ]);
    if (result.length > 0 && result[0].value) {
      if (result[0].value.search && Number(result[0].value.search.expiresAt) <= Date.now()) return null;
      if (result[0].value.matchId && typeof nk.matchGet === 'function') {
        if (!gameOwnerIsActive(nk, result[0].value)) return null;
        return result[0].value.phase || null;
      }
      // Legacy records without an owner expire after five minutes.
      var updatedAt = result[0].value.updatedAt || 0;
      if (Date.now() - updatedAt > 5 * 60 * 1000) {
        return null; // Treat stale state as idle
      }
      return result[0].value.phase || null;
    }
  } catch (e) {
    throw new Error('Player match status is temporarily unavailable');
  }
  return null;
}

// Helper function to cleanup expired challenges (called lazily when checking challenges)
export function cleanupExpiredChallenges(nk: nkruntime.Nakama, logger: nkruntime.Logger): void {
  try {
    // Update expired pending challenges to 'expired' status and notify challengers
    var expiredResult = nk.sqlQuery(
      `UPDATE pending_challenges
       SET status = 'expired'
       WHERE status = 'pending' AND expires_at < NOW()
       RETURNING id, challenger_id, challenged_id`
    );
    var expiredRows = Array.isArray(expiredResult) ? expiredResult : [];
    for (var i = 0; i < expiredRows.length; i++) {
      var row = expiredRows[i];
      var challengeId = row.id;
      var challengerId = row.challenger_id;
      if (challengerId) {
        try {
          if (shouldSendRealtimeNotification(nk, challengerId, 'challenge_expired')) {
            nk.notificationSend(
              challengerId,
              'Challenge Expired',
              {
                type: 'challenge_expired',
                title: 'Challenge Expired',
                body: 'Your challenge expired with no response.',
                challengeId: challengeId,
                inbox: false,
              },
              103,
              undefined,
              true
            );
          }
        } catch (notifyError) {
          logger.warn('Failed to send challenge expired notification: ' + notifyError);
        }
      }
    }

    // Delete very old challenges (older than 1 day) to keep table size reasonable
    nk.sqlExec(
      `DELETE FROM pending_challenges
       WHERE created_at < NOW() - INTERVAL '1 day'`
    );
  } catch (error) {
    logger.warn('Error cleaning up expired challenges: ' + error);
  }
}

// Helper function to set player's current game state
export function setPlayerGameState(nk: nkruntime.Nakama, userId: string, phase: string, matchId?: string, startupOperationId?: string): void {
  for (var attempt = 0; attempt < 3; attempt++) {
    var records = nk.storageRead([{ collection: 'player_state', key: 'game_state', userId: userId }]);
    var record = records[0], old = record?.value;
    if (old?.search && Number(old.search.expiresAt) > Date.now()
      && (old.phase === 'searching' || old.phase === 'allocating')) {
      throw new Error('A matchmaking search is already active; cancel it before starting another game');
    }
    if (old?.matchId && matchId && old.matchId !== matchId && old.phase !== 'idle') {
      if (gameOwnerIsActive(nk, old)) throw new Error('Player already owns another match');
    }
    try {
      nk.storageWrite([{ collection: 'player_state', key: 'game_state', userId: userId,
        value: { phase: phase, matchId: matchId || null,
          startupOperationId: startupOperationId || (old?.matchId === matchId ? old?.startupOperationId : null) || null, updatedAt: Date.now() },
        version: record?.version || '*', permissionRead: 0, permissionWrite: 0 }]);
      return;
    } catch (error) { if (attempt === 2) throw error; }
  }
}

export function clearPlayerGameState(nk: nkruntime.Nakama, userId: string, matchId?: string): boolean {
  // Re-read after a conflicting version or lost write acknowledgement. A
  // different owner must never be cleared by this completed match.
  for (var attempt = 0; attempt < 3; attempt++) {
    try {
      var records = nk.storageRead([{ collection: 'player_state', key: 'game_state', userId: userId }]);
      var record = records[0];
      if (!record?.value || record.value.phase === 'idle'
        || (matchId && record.value.matchId !== matchId)) return true;
      nk.storageWrite([{ collection: 'player_state', key: 'game_state', userId: userId,
        value: { phase: 'idle', matchId: null, updatedAt: Date.now() }, version: record.version || '*',
        permissionRead: 0, permissionWrite: 0 }]);
      return true;
    } catch (_) { /* Retry a version conflict; retain the owner if all attempts fail. */ }
  }
  return false;
}

export function playerOwnsAnotherLiveMatch(nk: nkruntime.Nakama, userId: string, matchId: string): boolean {
  var records = nk.storageRead([{ collection: 'player_state', key: 'game_state', userId: userId }]);
  var old = records[0]?.value;
  return !!(old?.matchId && old.matchId !== matchId && old.phase !== 'idle'
    && gameOwnerIsActive(nk, old));
}

export function getFriendsCursor(result: any): string {
  var resultAny = result as any;
  return resultAny?.cursor || resultAny?.Cursor || resultAny?.nextCursor || resultAny?.NextCursor || '';
}

export function listFriendsPaged(
  nk: nkruntime.Nakama,
  userId: string,
  state: number | undefined
): any[] {
  var allFriends: any[] = [];
  var cursor = '';
  var guard = 0;

  while (guard < 1000) {
    var result = nk.friendsList(userId, 100, state, cursor || '');
    var resultAny = result as any;
    var pageFriends = resultAny?.friends || resultAny?.Friends || [];
    if (pageFriends.length > 0) {
      allFriends = allFriends.concat(pageFriends);
    }

    var nextCursor = getFriendsCursor(result);
    if (!nextCursor || nextCursor === cursor) {
      break;
    }
    cursor = nextCursor;
    guard++;
  }

  return allFriends;
}

export function isMutualFriend(
  nk: nkruntime.Nakama,
  userId: string,
  targetUserId: string
): boolean {
  var cursor = '';
  var guard = 0;

  while (guard < 1000) {
    var result = nk.friendsList(userId, 100, 0, cursor || '');
    var resultAny = result as any;
    var pageFriends = resultAny?.friends || resultAny?.Friends || [];
    for (var i = 0; i < pageFriends.length; i++) {
      var friend = pageFriends[i] as any;
      var friendUserId = friend.user?.userId || friend.user?.id || friend.user?.Id;
      if (friendUserId === targetUserId) {
        return true;
      }
    }

    var nextCursor = getFriendsCursor(result);
    if (!nextCursor || nextCursor === cursor) {
      break;
    }
    cursor = nextCursor;
    guard++;
  }

  return false;
}

// RPC: Get friends list with online status
export function rpcGetFriends(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  if (!ctx.userId) {
    throw new Error('User ID required');
  }

  try {
    // Get friends with state 0 (mutual friends)
    // Note: Nakama limits friendsList to max 100 per call
    var blocked = blockedRelationshipIds(nk,ctx.userId);
    var friendsResult = listFriendsPaged(nk, ctx.userId, 0);
    var friends: any[] = [];

    // Collect all friend user IDs first for batch storage read
    var friendUserIds: string[] = [];
    var friendsMap: { [key: string]: any } = {};

    if (friendsResult && friendsResult.length > 0) {
      for (var i = 0; i < friendsResult.length; i++) {
        var friend = friendsResult[i] as any;
        var friendState = friend.state !== undefined ? friend.state : friend.State;
        var friendUser = friend.user || friend.User;
        // Handle both userId/id and case variants from Nakama runtime.
        var friendUserId = friendUser?.userId || friendUser?.id || friendUser?.Id || '';
        if (friendState === 0 && friendUserId && !blocked[friendUserId]) { // Mutual friend
          friendUserIds.push(friendUserId);
          friendsMap[friendUserId] = friend;
        }
      }
    }

    // Batch read MMR data and telegram data for all friends
    var storageReads: nkruntime.StorageReadRequest[] = [];
    for (var j = 0; j < friendUserIds.length; j++) {
      storageReads.push({ collection: 'player_data', key: 'global_mmr', userId: friendUserIds[j] });
      storageReads.push({ collection: 'player_data', key: 'telegram', userId: friendUserIds[j] });
      storageReads.push({ collection: 'player_data', key: 'profile_overrides', userId: friendUserIds[j] });
    }

    var storageResults: nkruntime.StorageObject[] = [];
    if (storageReads.length > 0) {
      storageResults = nk.storageRead(storageReads);
    }

    // Build lookup maps from storage results
    var mmrByUserId: { [key: string]: any } = {};
    var overridesByUserId: { [key: string]: any } = {};
    var telegramByUserId: { [key: string]: any } = {};
    for (var k = 0; k < storageResults.length; k++) {
      var result = storageResults[k];
      if (result && result.userId && result.value) {
        if (result.key === 'global_mmr') {
          mmrByUserId[result.userId] = result.value;
        } else if (result.key === 'telegram') {
          telegramByUserId[result.userId] = result.value;
        } else if (result.key === 'profile_overrides') {
          overridesByUserId[result.userId] = result.value;
        }
      }
    }

    // Build friends list with avatar URLs from telegram data
    for (var l = 0; l < friendUserIds.length; l++) {
      var fUserId = friendUserIds[l];
      var friendObj = friendsMap[fUserId];
      var friendUserObj = friendObj?.user || friendObj?.User || {};
      var mmrData = mmrByUserId[fUserId] || { mmr: GAME_CONFIG.STARTING_MMR, rankTier: 'bronze' };
      var telegramData = telegramByUserId[fUserId];

      // Get online status from user object (Nakama provides this)
      var isOnline = friendUserObj.online === true;

      var overrides = overridesByUserId[fUserId] || {};
      var avatarUrl = resolveAvatarUrl(friendUserObj, telegramData, overrides);
      var displayName = resolveDisplayName(friendUserObj, telegramData, overrides);

      friends.push({
        userId: fUserId,
        username: friendUserObj.username || friendUserObj.Username || '',
        displayName: displayName,
        avatarUrl: avatarUrl,
        online: isOnline,
        lastActiveAt: (friendUserObj.updateTime || friendUserObj.update_time || friendUserObj.UpdateTime)
          ? new Date(friendUserObj.updateTime || friendUserObj.update_time || friendUserObj.UpdateTime).getTime()
          : 0,
        mmr: mmrData.mmr,
        rankTier: mmrData.rankTier,
      });
    }

    // Sort: online first, then by MMR
    friends.sort(function(a: any, b: any) {
      if (a.online !== b.online) return a.online ? -1 : 1;
      return b.mmr - a.mmr;
    });

    return JSON.stringify({ friends: friends });
  } catch (error) {
    logger.error('Error getting friends: ' + error);
    throw error;
  }
}

// RPC: Get friend requests (incoming and outgoing)
export function rpcGetFriendRequests(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  if (!ctx.userId) {
    throw new Error('User ID required');
  }

  try {
    var blocked = blockedRelationshipIds(nk,ctx.userId);
    var friendsResult = listFriendsPaged(nk, ctx.userId, undefined);
    var incoming: any[] = [];
    var outgoing: any[] = [];

    // Handle both camelCase and snake_case property names from Nakama runtime
    var friendsList = friendsResult || [];

    // Collect all user IDs for batch telegram data lookup
    var requestUserIds: string[] = [];
    var requestDataMap: { [key: string]: { friend: any; state: number } } = {};

    if (friendsList && friendsList.length > 0) {
      for (var i = 0; i < friendsList.length; i++) {
        var friend = friendsList[i] as any;
        var friendUser = friend.user || friend.User;
        var friendUserId = friendUser?.userId || friendUser?.id || friendUser?.Id || friendUser?.user_id;
        var friendState = friend.state !== undefined ? friend.state : friend.State;

        if (friendUserId && !blocked[friendUserId] && (friendState === 1 || friendState === 2)) {
          requestUserIds.push(friendUserId);
          requestDataMap[friendUserId] = { friend: friend, state: friendState };
        }
      }
    }

    // Batch read public identity overrides with provider data for all request users
    var overridesByUserId: { [key: string]: any } = {};
    var telegramByUserId: { [key: string]: any } = {};
    if (requestUserIds.length > 0) {
      var telegramReads: nkruntime.StorageReadRequest[] = [];
      for (var j = 0; j < requestUserIds.length; j++) {
        telegramReads.push({ collection: 'player_data', key: 'telegram', userId: requestUserIds[j] });
        telegramReads.push({ collection: 'player_data', key: 'profile_overrides', userId: requestUserIds[j] });
      }
      var telegramResults = nk.storageRead(telegramReads);
      for (var k = 0; k < telegramResults.length; k++) {
        var result = telegramResults[k];
        if (result && result.userId && result.value) {
          if (result.key === 'telegram') telegramByUserId[result.userId] = result.value;
          else if (result.key === 'profile_overrides') overridesByUserId[result.userId] = result.value;
        }
      }
    }

    // Build request lists with avatar URLs from telegram data
    for (var l = 0; l < requestUserIds.length; l++) {
      var reqUserId = requestUserIds[l];
      var reqData = requestDataMap[reqUserId];
      var friendObj = reqData.friend;
      var friendUser = friendObj.user || friendObj.User;
      var telegramData = telegramByUserId[reqUserId];

      var friendUsername = friendUser?.username || friendUser?.Username;
      var friendUpdateTime = friendObj.updateTime || friendObj.update_time || friendObj.UpdateTime;

      var overrides = overridesByUserId[reqUserId] || {};
      var avatarUrl = resolveAvatarUrl(friendUser, telegramData, overrides);
      var displayName = resolveDisplayName(friendUser, telegramData, overrides);

      var friendData = {
        userId: reqUserId,
        username: friendUsername,
        displayName: displayName || friendUsername,
        avatarUrl: avatarUrl,
        sentAt: friendUpdateTime ? new Date(friendUpdateTime).getTime() : Date.now(),
      };

      if (reqData.state === 1) { // Invite sent (outgoing)
        outgoing.push(friendData);
      } else if (reqData.state === 2) { // Invite received (incoming)
        incoming.push(friendData);
      }
    }

    return JSON.stringify({ incoming: incoming, outgoing: outgoing });
  } catch (error) {
    logger.error('Error getting friend requests: ' + error);
    throw error;
  }
}

export function blockedRelationshipIds(nk: nkruntime.Nakama, userId: string): { [key: string]: boolean } {
  var rows = nk.sqlQuery(`SELECT CASE WHEN user_id=$1 THEN blocked_user_id ELSE user_id END AS other_id
    FROM blocked_users WHERE user_id=$1 OR blocked_user_id=$1`,[userId]);
  var ids: { [key: string]: boolean } = {};
  if (Array.isArray(rows)) rows.forEach(function(row: any) { ids[row.other_id]=true; });
  return ids;
}

// RPC: Get friend activity feed
export function rpcGetFriendActivity(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  if (!ctx.userId) {
    throw new Error('User ID required');
  }

  try {
    // Get friends list first
    var friendsResult = listFriendsPaged(nk, ctx.userId, 0);
    var friendIds: string[] = [];

    if (friendsResult && friendsResult.length > 0) {
      for (var i = 0; i < friendsResult.length; i++) {
        var friend = friendsResult[i] as any;
        var friendState = friend.state !== undefined ? friend.state : friend.State;
        var friendUser = friend.user || friend.User;
        // Handle both userId/id and case variants.
        var friendUserId = friendUser?.userId || friendUser?.id || friendUser?.Id || '';
        if (friendState === 0 && friendUserId) {
          friendIds.push(friendUserId);
        }
      }
    }

    // Select newest events across the entire friend graph, not an arbitrary prefix.
    var activities: any[] = [];
    if (friendIds.length) {
      var result: any = nk.sqlQuery(`SELECT s.user_id, activity::text AS activity FROM storage s
        CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(s.value->'activities')='array'
          THEN s.value->'activities' ELSE '[]'::jsonb END) activity
        WHERE s.collection='player_data' AND s.key='recent_activity'
          AND s.user_id IN (SELECT value::uuid FROM jsonb_array_elements_text($1::jsonb))
          AND NOT EXISTS(SELECT 1 FROM blocked_users b WHERE (b.user_id=$2 AND b.blocked_user_id=s.user_id)
            OR(b.user_id=s.user_id AND b.blocked_user_id=$2))
        ORDER BY CASE WHEN activity->>'timestamp' ~ '^[0-9]+$' THEN (activity->>'timestamp')::numeric ELSE 0 END DESC,
          s.user_id,activity->>'id' LIMIT 20`,[JSON.stringify(friendIds),ctx.userId]);
      // Historical activity contains the profile snapshot from the day it
      // was created. Resolve current public identities for this page in bulk.
      var identities = getLeaderboardIdentities(nk, result.map(function(row:any){ return row.user_id; })
        .filter(function(id:string,index:number,all:string[]){ return all.indexOf(id)===index; }));
      activities = result.map(function(row: any) {
        var activity = typeof row.activity === 'string' ? JSON.parse(row.activity) : row.activity;
        var identity = identities[row.user_id];
        activity.username = activity.displayName = identity?.name || 'Player';
        activity.avatarUrl = identity?.avatarUrl || '';
        if (!activity.description) activity.description=buildActivityDescription(activity.type,activity.data);
        return activity;
      });
    }

    return JSON.stringify({ activities: activities });
  } catch (error) {
    logger.error('Error getting friend activity: ' + error);
    throw error;
  }
}

// RPC: Search users by username (improved SQL-based search)
export function rpcSearchUsers(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  if (!ctx.userId) {
    throw new Error('User ID required');
  }

  try {
    var request = JSON.parse(payload || '{}');
    if (typeof request.query !== 'string' || request.query.length > 100) throw new Error('Search must be at most 100 characters');
    var query = request.query.trim().replace(/^@/, '');

    if (query.length < 2) {
      return JSON.stringify({ users: [] });
    }

    var users: any[] = [];
    var queryLower = query.toLowerCase();
    var escapedQuery = queryLower.replace(/[!%_]/g, '!$&');
    var queryPattern = '%' + escapedQuery + '%';
    var cursor = request.cursor == null ? 0 : Number(request.cursor);
    if (!Number.isSafeInteger(cursor) || cursor < 0 || cursor > 1000) throw new Error('Invalid search cursor');

    // Search users directly from users table and join with telegram data
    // This is much more efficient than iterating through storage objects
    // Excludes blocked users (both directions) from search results
    var rows: any[] = [];
      var result = nk.sqlQuery(
        `SELECT u.id, u.username, u.display_name, u.avatar_url,
                s.value->>'firstName' as telegram_first_name,
                s.value->>'lastName' as telegram_last_name,
                s.value->>'username' as telegram_username,
                s.value->>'photoUrl' as telegram_photo_url
         FROM users u
         LEFT JOIN storage s ON s.user_id = u.id
           AND s.collection = 'player_data' AND s.key = 'telegram'
         WHERE u.id != $1
           AND (u.disable_time IS NULL OR u.disable_time <= '1970-01-02 00:00:00 UTC')
           AND NOT EXISTS (
             SELECT 1 FROM blocked_users b
             WHERE (b.user_id = $1 AND b.blocked_user_id = u.id)
                OR (b.user_id = u.id AND b.blocked_user_id = $1)
           )
           AND (LOWER(u.username) LIKE $2 ESCAPE '!'
                OR LOWER(COALESCE(u.display_name, '')) LIKE $2 ESCAPE '!'
                OR LOWER(COALESCE(s.value->>'firstName', '')) LIKE $2 ESCAPE '!'
                OR LOWER(COALESCE(s.value->>'lastName', '')) LIKE $2 ESCAPE '!'
                OR LOWER(COALESCE(s.value->>'username', '')) LIKE $2 ESCAPE '!')
         ORDER BY CASE WHEN LOWER(u.username) = $3 THEN 0
                       WHEN LOWER(u.username) LIKE $4 ESCAPE '!' THEN 1 ELSE 2 END,
                  LOWER(u.username), u.id
         LIMIT 11 OFFSET $5`,
        [ctx.userId, queryPattern, queryLower, escapedQuery + '%', cursor]
      );
      rows = Array.isArray(result) ? result : [];
    var hasMore = rows.length > 10;
    rows = rows.slice(0, 10);
    var batchReads: nkruntime.StorageReadRequest[] = [];
    for (var ri=0;ri<rows.length;ri++) {
      batchReads.push({collection:'player_data',key:'global_mmr',userId:rows[ri].id});
      batchReads.push({collection:'player_data',key:'profile_overrides',userId:rows[ri].id});
    }
    var identities = batchReads.length ? nk.storageRead(batchReads) : [];
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];

      var mmrResults = identities.filter(function(record: any) { return record.userId === row.id; });
      var mmrData = getStorageValueByKey(mmrResults, 'global_mmr') || { mmr: GAME_CONFIG.STARTING_MMR, rankTier: 'bronze' };

      var overrides = getStorageValueByKey(mmrResults, 'profile_overrides') || {};
      var identity = { username: row.username, displayName: row.display_name, avatarUrl: row.avatar_url } as nkruntime.User;
      var telegram = { firstName: row.telegram_first_name, lastName: row.telegram_last_name, photoUrl: row.telegram_photo_url };
      var displayName = resolveDisplayName(identity, telegram, overrides);

      users.push({
        userId: row.id,
        id: row.id,
        username: row.username,
        displayName: displayName,
        avatarUrl: resolveAvatarUrl(identity, telegram, overrides),
        mmr: mmrData.mmr,
        rankTier: mmrData.rankTier,
      });
    }

    logger.info('User search returned ' + users.length + ' users');
    return JSON.stringify({ users: users, nextCursor: hasMore ? String(cursor + 10) : null });
  } catch (error) {
    logger.error('Error searching users: ' + error);
    throw error;
  }
}

// RPC: Send friend request
export function rpcSendFriendRequest(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  if (!ctx.userId) {
    throw new Error('User ID required');
  }

  try {
    var request = JSON.parse(payload || '{}');
    var targetUserId = request.userId;

    if (!targetUserId) {
      throw new Error('Target user ID required');
    }

    if (targetUserId === ctx.userId) {
      throw new Error('Cannot add yourself as friend');
    }

    if (isUserBlocked(nk, ctx.userId, targetUserId) || isUserBlocked(nk, targetUserId, ctx.userId)) {
      throw new Error('Cannot send friend request to this user');
    }

    // Verify target user exists before sending request
    try {
      var targetUsers = nk.usersGetId([targetUserId]);
      if (!targetUsers || targetUsers.length === 0) {
        throw new Error('User not found');
      }
    } catch (e) {
      throw new Error('User not found');
    }

    // Add friend (this sends an invite)
    // Nakama 3.42 requires an explicit metadata object.
    var targetId = String(targetUserId);
    nk.friendsAdd(ctx.userId, ctx.username || '', [targetId], [], {});
    // The incoming user_edge trigger writes one actionable record. Notify only
    // while it is still pending and only when the recipient permits alerts.
    try {
      if (shouldSendRealtimeNotification(nk, targetId, 'friend_request')) {
        var receipts = nk.sqlQuery(`SELECT id FROM notifications WHERE type='friend_request'
          AND user_id=$1 AND data->>'fromUserId'=$2 AND NOT is_read
          ORDER BY created_at DESC LIMIT 1`, [targetId, ctx.userId]);
        if (Array.isArray(receipts) && receipts.length) {
          nk.notificationSend(targetId, 'friend_request', { type: 'friend_request', inbox: true,
            fromUserId: ctx.userId, deliveryId: receipts[0].id }, 104, undefined, false);
        }
      }
    } catch (signalError) {
      logger.warn('Friend request saved but realtime delivery failed: ' + signalError);
    }

    logger.info('Friend request sent from ' + ctx.userId + ' to ' + targetUserId);
    return JSON.stringify({ success: true });
  } catch (error) {
    logger.error('Error sending friend request: ' + error);
    throw error;
  }
}

// RPC: Accept friend request
export function rpcAcceptFriendRequest(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  if (!ctx.userId) {
    throw new Error('User ID required');
  }

  try {
    var request = JSON.parse(payload || '{}');
    var targetUserId = request.userId;

    if (!targetUserId) {
      throw new Error('Target user ID required');
    }

    if (isUserBlocked(nk, ctx.userId, targetUserId) || isUserBlocked(nk, targetUserId, ctx.userId)) {
      nk.friendsDelete(ctx.userId, ctx.username || '', [targetUserId], []);
      throw new Error('Cannot accept friend request from this user');
    }

    // Verify there's actually a pending request from this user (state 2 = incoming)
    var friendsCheck = listFriendsPaged(nk, ctx.userId, undefined);
    var hasPendingRequest = false;
    if (friendsCheck && friendsCheck.length > 0) {
      for (var i = 0; i < friendsCheck.length; i++) {
        var friend = friendsCheck[i] as any;
        var friendUser = friend.user || friend.User;
        // Handle both userId/id and case variants.
        var friendUserId = friendUser?.userId || friendUser?.id || friendUser?.Id || '';
        var friendState = friend.state !== undefined ? friend.state : friend.State;
        if (friendUserId === targetUserId && friendState === 2) {
          hasPendingRequest = true;
          break;
        }
      }
    }
    if (!hasPendingRequest) {
      throw new Error('No pending friend request from this user');
    }

    // Accept by adding them as friend (mutual friendship)
    var targetId = String(targetUserId);
    nk.friendsAdd(ctx.userId, ctx.username || '', [targetId], [], {});

    logger.info('Friend request accepted: ' + ctx.userId + ' and ' + targetUserId);
    return JSON.stringify({ success: true });
  } catch (error) {
    logger.error('Error accepting friend request: ' + error);
    throw error;
  }
}

// RPC: Reject friend request
export function rpcRejectFriendRequest(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  if (!ctx.userId) {
    throw new Error('User ID required');
  }

  try {
    var request = JSON.parse(payload || '{}');
    var targetUserId = request.userId;

    if (!targetUserId) {
      throw new Error('Target user ID required');
    }

    // Cancellation must not delete a friendship accepted since the list was read.
    var cancelled = nk.sqlQuery('SELECT cancel_player_friend_request($1::uuid,$2::uuid)::text AS result', [ctx.userId, targetUserId]);
    logger.info('Friend request rejected by ' + ctx.userId + ' for ' + targetUserId);
    if (!Array.isArray(cancelled) || !cancelled[0]?.result) throw new Error('Friend request update unavailable');
    return typeof cancelled[0].result === 'string' ? cancelled[0].result : JSON.stringify(cancelled[0].result);
  } catch (error) {
    logger.error('Error rejecting friend request: ' + error);
    throw error;
  }
}

// RPC: Remove friend
export function rpcRemoveFriend(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  if (!ctx.userId) {
    throw new Error('User ID required');
  }

  try {
    var request = JSON.parse(payload || '{}');
    var targetUserId = request.userId;

    if (!targetUserId) {
      throw new Error('Target user ID required');
    }

    nk.friendsDelete(ctx.userId, ctx.username || '', [targetUserId], []);

    logger.info('Friend removed: ' + ctx.userId + ' removed ' + targetUserId);
    return JSON.stringify({ success: true });
  } catch (error) {
    logger.error('Error removing friend: ' + error);
    throw error;
  }
}

// RPC: Challenge friend to a match
export function rpcChallengeFriend(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  if (!ctx.userId) {
    throw new Error('User ID required');
  }

  try {
    // Cleanup expired challenges before processing new ones
    cleanupExpiredChallenges(nk, logger);

    var request = JSON.parse(payload || '{}');
    var targetUserId = request.userId;
    var category = typeof request.category === 'string' ? request.category : '';

    if (!targetUserId) {
      throw new Error('Target user ID required');
    }

    if (!category || !isValidCategoryFromDb(nk, logger, category)) {
      var fallbackCategory = getDefaultCategoryKey(nk, logger);
      if (!fallbackCategory) {
        throw new Error('No valid categories available');
      }
      if (category && category !== fallbackCategory) {
        logger.warn('Invalid challenge category "' + category + '" - defaulting to "' + fallbackCategory + '"');
      }
      category = fallbackCategory;
    }

    if (isUserBlocked(nk, ctx.userId, targetUserId) || isUserBlocked(nk, targetUserId, ctx.userId)) {
      throw new Error('Cannot challenge this user');
    }

    // Ensure they are mutual friends
    if (!isMutualFriend(nk, ctx.userId, targetUserId)) {
      throw new Error('Can only challenge friends');
    }

    // Safety Check 1: Check if challenger already has a pending outgoing challenge
    var existingOutgoing = nk.sqlQuery(
      `SELECT id FROM pending_challenges
       WHERE challenger_id = $1 AND status = 'pending' AND expires_at > NOW()`,
      [ctx.userId]
    );
    var outgoingRows = Array.isArray(existingOutgoing) ? existingOutgoing : [];
    if (outgoingRows.length > 0) {
      throw new Error('You already have a pending challenge');
    }

    // Safety Check 2: Check if target already has a pending incoming challenge
    var existingIncoming = nk.sqlQuery(
      `SELECT id FROM pending_challenges
       WHERE challenged_id = $1 AND status = 'pending' AND expires_at > NOW()`,
      [targetUserId]
    );
    var incomingRows = Array.isArray(existingIncoming) ? existingIncoming : [];
    if (incomingRows.length > 0) {
      throw new Error('User already has a pending challenge');
    }

    // Safety Check 3: Check 30-second cooldown between same pair after accepted challenge
    var recentMatch = nk.sqlQuery(
      `SELECT id, EXTRACT(EPOCH FROM (NOW() - created_at)) as seconds_ago FROM pending_challenges
       WHERE ((challenger_id = $1 AND challenged_id = $2) OR (challenger_id = $2 AND challenged_id = $1))
       AND status = 'accepted' AND created_at > NOW() - INTERVAL '30 seconds'
       ORDER BY created_at DESC LIMIT 1`,
      [ctx.userId, targetUserId]
    );
    var recentRows = Array.isArray(recentMatch) ? recentMatch : [];
    if (recentRows.length > 0) {
      var secondsAgo = Math.floor(Number(recentRows[0].seconds_ago) || 0);
      var remainingSeconds = Math.max(0, 30 - secondsAgo);
      throw new Error('COOLDOWN:' + remainingSeconds);
    }

    // Safety Check 4: Check if target is in a match
    var targetGameState = getPlayerGameState(nk, targetUserId);
    if (targetGameState && targetGameState !== 'idle' && targetGameState !== 'selecting') {
      throw new Error('User is currently in a match');
    }

    // Safety Check 5: Check if challenger is in a match
    var challengerGameState = getPlayerGameState(nk, ctx.userId);
    if (challengerGameState && challengerGameState !== 'idle' && challengerGameState !== 'selecting') {
      throw new Error('You cannot challenge while in a match');
    }

    // Use the same public identity policy as profiles and friend lists, including
    // explicit avatar removal. Do not fall back to stale provider identity on failure.
    var challengerUser = nk.accountGetId(ctx.userId).user;
    var identityRecords = nk.storageRead([
      { collection: 'player_data', key: 'telegram', userId: ctx.userId },
      { collection: 'player_data', key: 'profile_overrides', userId: ctx.userId },
    ]);
    var challengerTelegram = getStorageValueByKey(identityRecords, 'telegram') || {};
    var challengerOverrides = getStorageValueByKey(identityRecords, 'profile_overrides') || {};
    var challengerName = resolveDisplayName(challengerUser, challengerTelegram, challengerOverrides);
    var challengerAvatarUrl = resolveAvatarUrl(challengerUser, challengerTelegram, challengerOverrides);

    // Create challenge in pending_challenges table
    var expiresAt = new Date(Date.now() + 60000); // 60 seconds
    var challengeResult = nk.sqlQuery(
      `INSERT INTO pending_challenges (challenger_id, challenged_id, category, expires_at, status)
       VALUES ($1, $2, $3, $4, 'pending')
       RETURNING id`,
      [ctx.userId, targetUserId, category, expiresAt.toISOString()]
    );
    var challengeRows = Array.isArray(challengeResult) ? challengeResult : [];
    var challengeId = challengeRows.length > 0 ? challengeRows[0].id : nk.uuidv4();

    var categoryText = category ? ' in ' + category : '';
    var notificationTitle = 'New Challenge!';
    var notificationBody = challengerName + ' challenged you to a quiz battle' + categoryText + '.';

    if (shouldStoreNotification(nk, targetUserId, 'friend_challenge')) {
      // Persist notification for inbox/list
      try {
        nk.sqlExec(
          `INSERT INTO notifications (user_id, type, title, body, data, expires_at)
           VALUES ($1, 'friend_challenge', $2, $3, $4, $5)`,
          [
            targetUserId,
            notificationTitle,
            notificationBody,
            JSON.stringify({
              inbox: true,
              type: 'friend_challenge',
              title: notificationTitle,
              body: notificationBody,
              challengeId: challengeId,
              fromUserId: ctx.userId,
              fromUsername: ctx.username || 'Unknown',
              fromDisplayName: challengerName,
              fromAvatarUrl: challengerAvatarUrl,
              category: category,
              expiresAt: expiresAt.getTime(),
            }),
            expiresAt.toISOString(),
          ]
        );
      } catch (notifyError) {
        logger.warn('Failed to persist friend challenge notification: ' + notifyError);
      }

      // Send Nakama notification for real-time delivery
      var notification: nkruntime.NotificationRequest = {
        userId: targetUserId,
        subject: 'Friend Challenge',
        content: {
          type: 'friend_challenge',
          inbox: true,
          title: notificationTitle,
          body: notificationBody,
          challengeId: challengeId,
          fromUserId: ctx.userId,
          fromUsername: ctx.username || 'Unknown',
          fromDisplayName: challengerName,
          fromAvatarUrl: challengerAvatarUrl,
          category: category,
          expiresAt: expiresAt.getTime(),
        },
        code: 100, // Custom code for challenges
        persistent: false, // Don't persist - has expiry
      };

      if (shouldSendRealtimeNotification(nk, targetUserId, 'friend_challenge')) {
        nk.notificationsSend([notification]);
      }

      // Send push notification via Telegram Bot
      try {
        TelegramBot.sendChallengeNotification(nk, logger, targetUserId, challengerName, category);
      } catch (pushError) {
        logger.warn('Failed to send push notification: ' + pushError);
      }
    }

    logger.info('Challenge sent from ' + ctx.userId + ' to ' + targetUserId + ' (id: ' + challengeId + ')');
    return JSON.stringify({ success: true, challengeId: challengeId, expiresAt: expiresAt.getTime() });
  } catch (error) {
    logger.error('Error challenging friend: ' + error);
    throw error;
  }
}

// ============================================================================
