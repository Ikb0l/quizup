import { GAME_CONFIG } from './constants';
import { profilePublicFields } from './profile-policy';
import { isMutualFriend } from './friends';
import { getStorageValueByKey, resolveAvatarUrl, resolveDisplayName } from './utils';

// Public identity only. Detailed statistics and history keep their friend-only RPCs.
export function rpcGetPlayerProfile(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  if (!ctx.userId) throw new Error('Authentication required');
  var request = JSON.parse(payload || '{}');
  var userId = request.userId;
  if (typeof userId !== 'string' || !/^[0-9a-f-]{36}$/i.test(userId)) throw new Error('Player unavailable');
  // Fail closed if visibility cannot be checked. Do not disclose the blocking party.
  var visible = nk.sqlQuery(
    `SELECT u.id FROM users u WHERE u.id = $2
    AND (u.disable_time IS NULL OR u.disable_time <= '1970-01-02 00:00:00 UTC')
    AND NOT EXISTS (SELECT 1 FROM blocked_users b
      WHERE (b.user_id = $1 AND b.blocked_user_id = u.id)
         OR (b.user_id = u.id AND b.blocked_user_id = $1))`,
    [ctx.userId, userId]
  );
  if (!Array.isArray(visible) || visible.length === 0) throw new Error('Player unavailable');
  var users = nk.usersGetId([userId]);
  if (!users || !users.length) throw new Error('Player unavailable');
  var user = users[0];
  var data = nk.storageRead(
    ['telegram', 'profile_overrides', 'global_mmr'].map(function (key) {
      return { collection: 'player_data', key: key, userId: userId };
    })
  );
  var telegram = getStorageValueByKey(data, 'telegram') || {};
  var overrides = getStorageValueByKey(data, 'profile_overrides') || {};
  var rating = getStorageValueByKey(data, 'global_mmr') || {};
  return JSON.stringify({
    userId: userId,
    username: user.username,
    displayName: resolveDisplayName(user, telegram, overrides),
    avatarUrl: resolveAvatarUrl(user, telegram, overrides),
    ...profilePublicFields(overrides),
    mmr: typeof rating.mmr === 'number' ? rating.mmr : GAME_CONFIG.STARTING_MMR,
    canViewDetails: userId === ctx.userId || isMutualFriend(nk, ctx.userId, userId),
  });
}
