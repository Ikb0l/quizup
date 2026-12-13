import { resolveAvatarUrl, resolveDisplayName } from '../main/utils';

// BLOCK SYSTEM RPCs
// ============================================================================

export function rpcGetBlockedUsers(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  if (!ctx.userId) {
    throw new Error('Authentication required');
  }

  try {
    var result = nk.sqlQuery(
      `SELECT b.blocked_user_id, b.blocked_at,
              u.username, u.display_name, u.avatar_url,
              s.value::text AS telegram, overrides.value::text AS overrides
       FROM blocked_users b
       LEFT JOIN users u ON u.id = b.blocked_user_id
       LEFT JOIN storage s ON s.user_id = b.blocked_user_id
         AND s.collection = 'player_data' AND s.key = 'telegram'
       LEFT JOIN storage overrides ON overrides.user_id = b.blocked_user_id
         AND overrides.collection = 'player_data' AND overrides.key = 'profile_overrides'
       WHERE b.user_id = $1
       ORDER BY b.blocked_at DESC`,
      [ctx.userId]
    );
    var rows = Array.isArray(result) ? result : [];

    var blockedUsers = rows.map(function(row: any) {
      var identity = { userId: row.blocked_user_id, username: row.username,
        displayName: row.display_name, avatarUrl: row.avatar_url } as nkruntime.User;
      var telegram = row.telegram ? JSON.parse(row.telegram) : {};
      var overrides = row.overrides ? JSON.parse(row.overrides) : {};
      var displayName = resolveDisplayName(identity, telegram, overrides);

      return {
        userId: row.blocked_user_id,
        username: row.username || 'Unknown',
        displayName: displayName,
        avatarUrl: resolveAvatarUrl(identity, telegram, overrides),
        blockedAt: new Date(row.blocked_at).getTime(),
      };
    });

    return JSON.stringify({
      blockedUsers: blockedUsers,
    });
  } catch (error) {
    // Handle case where blocked_users table doesn't exist yet
    var errorStr = String(error);
    if (errorStr.includes('does not exist') || errorStr.includes('relation')) {
      logger.warn('Blocked users table may not exist yet: ' + error);
      return JSON.stringify({ blockedUsers: [] });
    }
    logger.error('Error getting blocked users: ' + error);
    throw error;
  }
}

export function rpcBlockUser(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  if (!ctx.userId) {
    throw new Error('Authentication required');
  }

  try {
    var request = JSON.parse(payload || '{}');
    var targetUserId = request.userId;

    if (!targetUserId) {
      throw new Error('userId is required');
    }

    if (targetUserId === ctx.userId) {
      throw new Error('Cannot block yourself');
    }

    // Commit the block and its cleanup obligation together. Projection failures
    // cannot undo the block or report the protective action as unsuccessful.
    nk.sqlQuery('SELECT record_user_block($1::uuid,$2::uuid,$3::text)', [ctx.userId,targetUserId,request.reason || null]);
    cleanupBlockedRelationships(nk,logger,ctx.userId,targetUserId);

    logger.info('User ' + ctx.userId + ' blocked ' + targetUserId);

    return JSON.stringify({
      success: true,
      blockedUserId: targetUserId,
    });
  } catch (error) {
    logger.error('Error blocking user: ' + error);
    throw error;
  }
}

export function rpcUnblockUser(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  if (!ctx.userId) {
    throw new Error('Authentication required');
  }

  try {
    var request = JSON.parse(payload || '{}');
    var targetUserId = request.userId;

    if (!targetUserId) {
      throw new Error('userId is required');
    }

    // Retry failed cleanup now, even if the scheduled retry is not yet due.
    // Do not expose an old friendship or invitation while the block is lifted.
    cleanupBlockedRelationships(nk, logger, ctx.userId, targetUserId);
    var released = nk.sqlQuery(
      `WITH removed AS (
         DELETE FROM blocked_users WHERE user_id=$1 AND blocked_user_id=$2
           AND NOT EXISTS (SELECT 1 FROM blocked_relationship_cleanup WHERE user_id=$1 AND blocked_user_id=$2)
           AND NOT EXISTS (SELECT 1 FROM user_edge WHERE state IN (0,1,2) AND
             ((source_id=$1 AND destination_id=$2) OR (source_id=$2 AND destination_id=$1)))
           AND NOT EXISTS (SELECT 1 FROM pending_challenges WHERE status='pending' AND
             ((challenger_id=$1 AND challenged_id=$2) OR (challenger_id=$2 AND challenged_id=$1)))
         RETURNING user_id
       ) SELECT EXISTS(SELECT 1 FROM removed) OR NOT EXISTS(
         SELECT 1 FROM blocked_users WHERE user_id=$1 AND blocked_user_id=$2
       ) AS released`,
      [ctx.userId, targetUserId]
    );
    if (!Array.isArray(released) || !released[0]?.released) throw new Error('Block cleanup pending');

    logger.info('User ' + ctx.userId + ' unblocked ' + targetUserId);

    return JSON.stringify({
      success: true,
      unblockedUserId: targetUserId,
    });
  } catch (error) {
    logger.error('Error unblocking user: ' + error);
    throw error;
  }
}

// Note: isUserBlocked function is defined in main.ts and available via bundling

// ============================================================================

export function cleanupBlockedRelationships(nk: nkruntime.Nakama, logger: nkruntime.Logger, userId?: string, targetId?: string): void {
  var rows: any;
  try {
    rows = nk.sqlQuery(`SELECT c.user_id,c.blocked_user_id,u.username FROM blocked_relationship_cleanup c
      JOIN users u ON u.id=c.user_id
      JOIN blocked_users b ON b.user_id=c.user_id AND b.blocked_user_id=c.blocked_user_id
      WHERE (c.next_attempt_at<=now() OR ($1::uuid IS NOT NULL AND $2::uuid IS NOT NULL))
        AND ($1::uuid IS NULL OR c.user_id=$1) AND ($2::uuid IS NULL OR c.blocked_user_id=$2)
      ORDER BY c.next_attempt_at LIMIT 100`,[userId || null,targetId || null]);
  } catch(error) { logger.warn('Block cleanup lookup failed: '+error); return; }
  for(var i=0;i<rows.length;i++) {
    var row=rows[i];
    try {
      nk.friendsDelete(row.user_id, row.username, [row.blocked_user_id], []);
      nk.sqlExec(`WITH cancelled AS (UPDATE pending_challenges SET status='auto_declined' WHERE status='pending'
        AND ((challenger_id=$1 AND challenged_id=$2) OR(challenger_id=$2 AND challenged_id=$1)) RETURNING id)
        DELETE FROM blocked_relationship_cleanup WHERE user_id=$1 AND blocked_user_id=$2`,[row.user_id,row.blocked_user_id]);
    } catch(error) {
      logger.warn('Block relationship cleanup deferred: '+error);
      try { nk.sqlExec(`UPDATE blocked_relationship_cleanup SET attempts=attempts+1,last_error=$3,
        next_attempt_at=now()+interval '30 seconds' WHERE user_id=$1 AND blocked_user_id=$2`,[row.user_id,row.blocked_user_id,String(error)]); }
      catch(retryError) { logger.warn('Block cleanup retry remains pending: '+retryError); }
    }
  }
}
