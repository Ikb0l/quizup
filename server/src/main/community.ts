import { requireAdminCapability } from './admin';
import { getLeaderboardIdentities } from './leaderboard-identities';
import { publicReport, reportUuid } from './reports';
import { checkRateLimit } from '../rate-limiter';
import { validateCommunityJpeg } from './profile-policy';

const READ_KEYS = ['view', 'scope', 'topicId', 'userId', 'postId', 'rootId', 'anchorId', 'cursor', 'limit', 'search', 'language'];
const WRITE_KEYS = ['operation', 'requestId', 'expectedRevision', 'targetId', 'targetType', 'topicId', 'postId', 'replyToId', 'title', 'body', 'language', 'images', 'reaction', 'value', 'discoverable', 'publicTopicIds', 'followTopicIds', 'onboardingComplete', 'notifications', 'reasonCode', 'note'];
const ADMIN_READ_KEYS = ['view', 'status', 'topicId', 'userId', 'targetType', 'targetId', 'search', 'cursor', 'limit'];
const ADMIN_WRITE_KEYS = ['operation', 'requestId', 'reason', 'expectedRevision', 'targetType', 'targetId', 'userId', 'topicId', 'decision', 'value', 'enabled', 'writeEnabled', 'limits', 'approvalRequired', 'expiresAt', 'trustOverride'];

export function communityRequest(ctx: nkruntime.Context, payload: string, allowed: string[]): any {
  if (!ctx.userId || !reportUuid(ctx.userId)) throw new Error('Authentication required');
  if (payload && payload.length > 24000) throw new Error('COMMUNITY_INVALID');
  var value: any;
  try { value = JSON.parse(payload || '{}'); } catch (_) { throw new Error('COMMUNITY_INVALID'); }
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(function(key) { return allowed.indexOf(key) < 0; })) throw new Error('COMMUNITY_INVALID');
  var discriminator = allowed.indexOf('operation') >= 0 ? 'operation' : 'view';
  if (typeof value[discriminator] !== 'string' || !value[discriminator]) throw new Error('COMMUNITY_INVALID');
  ['requestId', 'userId', 'postId', 'rootId', 'replyToId', 'anchorId'].forEach(function(key) {
    if (value[key] != null && !reportUuid(value[key])) throw new Error('COMMUNITY_INVALID');
  });
  ['view', 'scope', 'operation', 'targetType', 'status', 'language', 'decision', 'reasonCode'].forEach(function(key) {
    if (value[key] != null && (typeof value[key] !== 'string' || value[key].length > 50)) throw new Error('COMMUNITY_INVALID');
  });
  ['topicId', 'targetId'].forEach(function(key) {
    if (value[key] != null && (typeof value[key] !== 'string' || !value[key] || value[key].length > 128)) throw new Error('COMMUNITY_INVALID');
  });
  ['body', 'title', 'note', 'reason', 'search', 'cursor', 'expiresAt'].forEach(function(key) {
    if (value[key] != null && typeof value[key] !== 'string') throw new Error('COMMUNITY_INVALID');
  });
  if (value.cursor != null && value.cursor.length > 1600 || value.search != null && value.search.length > 200
    || value.limit != null && (!Number.isSafeInteger(value.limit) || value.limit < 1 || value.limit > 50)
    || value.expectedRevision != null && (!Number.isSafeInteger(value.expectedRevision) || value.expectedRevision < 0)) throw new Error('COMMUNITY_INVALID');
  return value;
}

function queryCommunity(nk: nkruntime.Nakama, logger: nkruntime.Logger, fn: string, values: any[]): any {
  try {
    var parameters = values.map(function(_, index) { return '$' + (index + 1); }).join(',');
    var rows: any = nk.sqlQuery('SELECT ' + fn + '(' + parameters + ')::text AS result', values);
    if (!Array.isArray(rows) || !rows.length || typeof rows[0].result !== 'string') throw new Error('Invalid community database response');
    return JSON.parse(rows[0].result);
  } catch (error) {
    var message = String(error), known = message.match(/COMMUNITY_(?:IMAGE_UNAVAILABLE|IMAGE_INVALID|IMAGE_QUOTA|DISABLED|READ_ONLY|RESTRICTED|UNAVAILABLE|INVALID|STALE|PIN_LIMIT|REQUEST_CONFLICT|RATE_LIMIT:\d+)/);
    if (known) throw new Error(known[0]);
    if (/invalid input syntax|out of range|Report limit reached|Request ID already used/.test(message)) {
      throw new Error(/Report limit reached/.test(message) ? 'COMMUNITY_RATE_LIMIT:86400' : 'COMMUNITY_INVALID');
    }
    logger.error('Community database operation failed: ' + fn);
    throw new Error('COMMUNITY_UNAVAILABLE');
  }
}

// Match the profile editor's public identity in one batched lookup, including
// custom avatars. Never attach private progression, storage or admin identities.
export function enrichCommunityAuthors(nk: nkruntime.Nakama, response: any): any {
  var ids: string[] = [], authors: any[] = [];
  function visit(value: any): void {
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) { value.forEach(visit); return; }
    if (value.author && typeof value.author.userId === 'string') {
      authors.push(value.author);
      if (ids.indexOf(value.author.userId) < 0) ids.push(value.author.userId);
    }
    Object.keys(value).forEach(function(key) { if (key !== 'author' && key !== 'context') visit(value[key]); });
  }
  visit(response);
  if (!ids.length) return response;
  var identities = getLeaderboardIdentities(nk, ids);
  authors.forEach(function(author) {
    var identity = identities[author.userId];
    if (identity) { author.displayName = identity.name; author.avatarUrl = identity.avatarUrl || ''; }
  });
  return response;
}

function dispatchCommunity(nk: nkruntime.Nakama, logger: nkruntime.Logger): void {
  try { deliverCommunityInbox(nk, logger, 20); }
  catch (_) { logger.warn('Community inbox delivery retained for scheduled retry'); }
}

export function deliverCommunityInbox(nk: nkruntime.Nakama, logger: nkruntime.Logger, limit: number): any {
  var result = queryCommunity(nk, logger, 'community_dispatch', [limit]);
  var signals = queryCommunity(nk, logger, 'community_claim_signals', [limit]);
  result.signals = 0;
  for (var signal of signals) {
    try {
      // Only an invalidation crosses the socket. All display data and unread
      // counts are fetched again with the recipient's current permissions.
      nk.notificationSend(signal.userId, 'Community updated', { type: 'community', inbox: true }, 140, undefined, false);
      nk.sqlExec('UPDATE community_outbox SET signal_sent_at=NOW() WHERE id=$1', [signal.id]);
      result.signals++;
    } catch (_) { logger.warn('Community websocket invalidation will retry'); }
  }
  return result;
}

export function rpcCommunityRead(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var request = communityRequest(ctx, payload, READ_KEYS);
  checkRateLimit(ctx, logger, nk, 'community_read');
  var response = queryCommunity(nk, logger, 'community_read', [ctx.userId, JSON.stringify(request)]);
  if (request.view === 'config' && Array.isArray(response.topics)) {
    // A discussion may remain open when its category is reserved for an event.
    // Use the same public availability rule as set_topic_follow and its reader.
    var rows = nk.sqlQuery(
      'SELECT id::text, parent_id::text, category_type FROM categories WHERE is_active AND public_category_available(category_key)'
    );
    var visible: { [id: string]: any } = {};
    if (!Array.isArray(rows)) throw new Error('COMMUNITY_UNAVAILABLE');
    rows.forEach(function(row: any) { visible[row.id] = row; });
    response.topics.forEach(function(topic: any) {
      var category = visible[topic.id];
      topic.followable = !!(topic.active && topic.communityEnabled && category);
      if (topic.followable) {
        topic.categoryType = category.category_type;
        topic.parentId = category.parent_id || null;
      }
    });
  }
  return JSON.stringify(enrichCommunityAuthors(nk, response));
}

export function rpcCommunityWrite(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var request = communityRequest(ctx, payload, WRITE_KEYS);
  if (!reportUuid(request.requestId)) throw new Error('COMMUNITY_INVALID');
  if (request.images != null && request.operation !== 'post_create' && request.operation !== 'post_edit') throw new Error('COMMUNITY_INVALID');
  if (request.operation === 'preferences') {
    var ids: string[] = [];
    ['followTopicIds', 'publicTopicIds'].forEach(function(key) {
      if (request[key] === undefined) return;
      if (!Array.isArray(request[key]) || request[key].length > 10
        || request[key].some(function(id: any) { return typeof id !== 'string'; })) throw new Error('COMMUNITY_INVALID');
      ids = ids.concat(request[key]);
    });
    if (ids.length) {
      // Let community_write replay a committed receipt even if its topic was
      // subsequently retired. SQL still checks the actor and request hash.
      var check = nk.sqlQuery(
        'SELECT EXISTS(SELECT 1 FROM community_receipts WHERE actor_id=$1 AND request_id=$2) OR NOT EXISTS(' +
        'SELECT 1 FROM unnest($3::text[]) AS requested(value) LEFT JOIN community_topics t ON t.id=community_topic_id(requested.value) ' +
        'WHERE t.id IS NULL OR NOT public_category_available(t.category_key)) AS allowed',
        [ctx.userId, request.requestId, ids]
      );
      if (!Array.isArray(check) || !check[0]?.allowed) throw new Error('COMMUNITY_UNAVAILABLE');
    }
  }
  // Successful retries are handled before any business rate counters in SQL.
  var response = queryCommunity(nk, logger, 'community_write', [ctx.userId, JSON.stringify(request)]);
  if (request.operation === 'reaction' || request.operation === 'bookmark') {
    // Read current, permission-filtered counts even when replaying a write receipt.
    // This optional snapshot must never turn a committed write into a failure.
    try {
      var rows: any = nk.sqlQuery('SELECT community_content_json($1::uuid,c)::text AS result FROM community_content c WHERE c.id=$2::uuid', [ctx.userId, request.targetId]);
      if (rows.length && rows[0].result) {
        var content = JSON.parse(rows[0].result);
        response.interaction = { myReaction: content.myReaction, reactionCounts: content.reactionCounts };
        if (request.operation === 'bookmark') response.interaction.bookmarked = content.bookmarked;
      }
    } catch (_) { logger.warn('Community interaction snapshot deferred to next read'); }
  }
  if (response.report) response.report = publicReport(response.report);
  dispatchCommunity(nk, logger);
  return JSON.stringify(response);
}

function mediaRequest(ctx: nkruntime.Context, payload: string): any {
  if (!ctx.userId || !reportUuid(ctx.userId)) throw new Error('Authentication required');
  if (!payload || payload.length > 270000) throw new Error('COMMUNITY_IMAGE_INVALID');
  var request: any;
  try { request = JSON.parse(payload); } catch (_) { throw new Error('COMMUNITY_INVALID'); }
  if (!request || typeof request !== 'object' || Array.isArray(request)) throw new Error('COMMUNITY_INVALID');
  var allowed = request.operation === 'upload' ? ['operation', 'requestId', 'dataUrl'] : ['operation', 'imageId'];
  if (Object.keys(request).some(function(key) { return allowed.indexOf(key) < 0; })) throw new Error('COMMUNITY_INVALID');
  if (request.operation === 'upload' ? !reportUuid(request.requestId) : request.operation !== 'read' || !reportUuid(request.imageId)) throw new Error('COMMUNITY_INVALID');
  return request;
}

export function rpcCommunityMedia(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var request = mediaRequest(ctx, payload);
  if (request.operation === 'upload') {
    // The browser re-encodes pixels; independently check the actual JPEG markers,
    // dimensions, metadata and byte budget before accepting anything into SQL.
    var image = validateCommunityJpeg(request.dataUrl);
    return JSON.stringify(queryCommunity(nk, logger, 'community_media_upload', [ctx.userId, request.requestId,
      nk.sha256Hash(image.dataUrl), image.dataUrl.slice(23), image.width, image.height]));
  }
  checkRateLimit(ctx, logger, nk, 'community_media_read');
  return JSON.stringify(queryCommunity(nk, logger, 'community_media_read', [ctx.userId, request.imageId, false]));
}

export function rpcAdminCommunityMedia(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var request = mediaRequest(ctx, payload);
  if (request.operation !== 'read') throw new Error('COMMUNITY_INVALID');
  requireAdminCapability(ctx, nk, logger, 'community.view');
  checkRateLimit(ctx, logger, nk, 'community_media_read');
  return JSON.stringify(queryCommunity(nk, logger, 'community_media_read', [ctx.userId, request.imageId, true]));
}

function activeAdmin(nk: nkruntime.Nakama, userId: string): void {
  var rows: any = nk.sqlQuery('SELECT community_actor_active($1::uuid) AS active', [userId]);
  if (!rows.length || rows[0].active !== true) throw new Error('COMMUNITY_UNAVAILABLE');
}

export function rpcAdminCommunityRead(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var request = communityRequest(ctx, payload, ADMIN_READ_KEYS);
  requireAdminCapability(ctx, nk, logger, request.view === 'restrictions' ? 'community.restrict' : 'community.view');
  activeAdmin(nk, ctx.userId!);
  checkRateLimit(ctx, logger, nk, 'community_admin_read');
  return JSON.stringify(enrichCommunityAuthors(nk, queryCommunity(nk, logger, 'community_admin_read', [ctx.userId, JSON.stringify(request)])));
}

export function rpcAdminCommunityWrite(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var request = communityRequest(ctx, payload, ADMIN_WRITE_KEYS);
  var capability = request.operation === 'policy' || request.operation === 'topic_policy' ? 'community.configure'
    : request.operation === 'restriction' || request.operation === 'trust' ? 'community.restrict' : 'community.moderate';
  var admin = requireAdminCapability(ctx, nk, logger, capability);
  activeAdmin(nk, ctx.userId!);
  if (!reportUuid(request.requestId)) throw new Error('COMMUNITY_INVALID');
  var response = queryCommunity(nk, logger, 'community_admin_write', [ctx.userId, admin.telegramId, JSON.stringify(request)]);
  dispatchCommunity(nk, logger);
  return JSON.stringify(response);
}

export function rpcCronCommunityDispatch(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, _payload: string): string {
  if (ctx.userId || ctx.executionMode !== 'rpc') throw new Error('Service authentication required');
  nk.sqlExec('SELECT community_media_cleanup(100)', []);
  return JSON.stringify(deliverCommunityInbox(nk, logger, 50));
}
