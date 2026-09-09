import { getLeaderboardIdentities } from './leaderboard-identities';

function followRequest(ctx: nkruntime.Context, payload: string): any {
  if (!ctx.userId) throw new Error('Authentication required');
  if (payload.length > 4000) throw new Error('Invalid follow request');
  var request = JSON.parse(payload || '{}');
  if (!request || typeof request !== 'object' || Array.isArray(request)) throw new Error('Invalid follow request');
  return request;
}

function followUserId(value: any): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) {
    throw new Error('Invalid follow target');
  }
  return value.toLowerCase();
}

// The same visibility boundary as public profiles. Counts include only connections visible to this viewer.
var VISIBLE_FOLLOW_PLAYER = `(u.disable_time IS NULL OR u.disable_time <= '1970-01-02 00:00:00 UTC')
  AND NOT EXISTS (SELECT 1 FROM blocked_users b WHERE
    (b.user_id=$1 AND b.blocked_user_id=u.id) OR (b.user_id=u.id AND b.blocked_user_id=$1))`;
var FOLLOW_CONNECTIONS = `WITH visible_owner AS (SELECT u.id FROM users u WHERE u.id=$2 AND ` + VISIBLE_FOLLOW_PLAYER + `),
  connections AS (
    SELECT follower_id AS user_id, 'followers' AS direction, created_at FROM player_follows WHERE followed_id=$2
    UNION ALL
    SELECT followed_id AS user_id, 'following' AS direction, created_at FROM player_follows WHERE follower_id=$2
  ), visible_connections AS (
    SELECT c.*, u.username FROM connections c JOIN users u ON u.id=c.user_id WHERE ` + VISIBLE_FOLLOW_PLAYER + `
  ) `;

export function rpcGetPlayerFollows(ctx: nkruntime.Context, _logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var request = followRequest(ctx, payload);
  var userId = followUserId(request.userId || ctx.userId);
  var rows: any = nk.sqlQuery(FOLLOW_CONNECTIONS + `SELECT id::text AS "userId",
    (SELECT COUNT(*)::int FROM visible_connections WHERE direction='followers') AS "followerCount",
    (SELECT COUNT(*)::int FROM visible_connections WHERE direction='following') AS "followingCount",
    EXISTS(SELECT 1 FROM visible_connections WHERE direction='followers' AND user_id=$1) AS following,
    EXISTS(SELECT 1 FROM visible_connections WHERE direction='following' AND user_id=$1) AS "followsYou"
    FROM visible_owner`, [ctx.userId, userId]);
  if (!rows.length) throw new Error('Player unavailable');
  return JSON.stringify(rows[0]);
}

export function rpcSetPlayerFollow(ctx: nkruntime.Context, _logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var request = followRequest(ctx, payload);
  var userId = followUserId(request.targetUserId);
  if (userId === ctx.userId || typeof request.following !== 'boolean') throw new Error('Invalid follow target');
  var rows: any = nk.sqlQuery('SELECT set_player_follow($1::uuid,$2::uuid,$3::boolean) AS following', [ctx.userId, userId, request.following]);
  return JSON.stringify({ userId: userId, following: rows[0].following });
}

export function rpcListPlayerFollows(ctx: nkruntime.Context, _logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var request = followRequest(ctx, payload);
  var userId = followUserId(request.userId || ctx.userId);
  var direction = request.direction;
  if (direction !== 'followers' && direction !== 'following') throw new Error('Invalid follow direction');
  var limit = Number.isFinite(request.limit) ? Math.max(1, Math.min(50, Math.floor(request.limit))) : 20;
  var cursor: any = null;
  if (request.cursor != null) {
    try {
      if (typeof request.cursor !== 'string' || request.cursor.length > 1000) throw new Error();
      cursor = JSON.parse(request.cursor);
      if (cursor.userId !== userId || cursor.direction !== direction || followUserId(cursor.id) !== cursor.id
        || typeof cursor.createdAt !== 'string' || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{6}\+00$/.test(cursor.createdAt)) throw new Error();
    } catch (_) { throw new Error('Invalid follow cursor'); }
  }
  var rows: any = nk.sqlQuery(FOLLOW_CONNECTIONS + `, selected AS (
      SELECT * FROM visible_connections WHERE direction=$3
    ), page AS (
      SELECT * FROM selected WHERE $4::timestamptz IS NULL OR (created_at,user_id)<($4::timestamptz,$5::uuid)
      ORDER BY created_at DESC,user_id DESC LIMIT $6
    ) SELECT (SELECT COUNT(*)::int FROM selected) AS total, p.user_id::text, p.username,
      to_char(p.created_at AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS.US') || '+00' AS created_at,
      EXISTS(SELECT 1 FROM player_follows f WHERE f.follower_id=$1 AND f.followed_id=p.user_id) AS following,
      EXISTS(SELECT 1 FROM player_follows f WHERE f.follower_id=p.user_id AND f.followed_id=$1) AS follows_you
    FROM visible_owner LEFT JOIN page p ON true ORDER BY p.created_at DESC,p.user_id DESC`,
  [ctx.userId, userId, direction, cursor ? cursor.createdAt : null, cursor ? cursor.id : null, limit + 1]);
  if (!rows.length) throw new Error('Player unavailable');
  var total = rows[0].total;
  rows = rows.filter(function(row: any) { return !!row.user_id; });
  var hasMore = rows.length > limit;
  rows = rows.slice(0, limit);
  var identities = getLeaderboardIdentities(nk, rows.map(function(row: any) { return row.user_id; }));
  var last = rows[rows.length - 1];
  return JSON.stringify({ userId: userId, direction: direction, total: total,
    nextCursor: hasMore && last ? JSON.stringify({ userId: userId, direction: direction, id: last.user_id, createdAt: last.created_at }) : null,
    players: rows.map(function(row: any) {
      var identity = identities[row.user_id];
      return { userId: row.user_id, username: row.username,
        displayName: identity ? identity.name : row.username, avatarUrl: identity ? identity.avatarUrl : '',
        following: row.following, followsYou: row.follows_you };
    }) });
}
