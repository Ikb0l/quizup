import { checkRateLimit } from '../../rate-limiter';
import { isMutualFriend } from '../friends';
import {
  ackProgressionCelebrations, getProgressionAchievements, getProgressionCatalogue,
  getProgressionRewards, getProgressionSnapshot, getProgressionTopics,
  listProgressionReceipts, readProgressionReceipt, updateProgressionProfile,
} from './service';

export function progressionUuid(value: any): boolean {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

export function progressionRequest(ctx: nkruntime.Context, nk: nkruntime.Nakama,
  logger: nkruntime.Logger, payload: string, allowed: string[], bucket = 'progression_read'): any {
  if (!ctx.userId || !progressionUuid(ctx.userId)) throw new Error('Authentication required');
  if (payload && payload.length > 16000) throw new Error('INVALID_PROGRESSION_REQUEST');
  var request: any;
  try { request = JSON.parse(payload || '{}'); } catch (_) { throw new Error('INVALID_PROGRESSION_REQUEST'); }
  if (!request || typeof request !== 'object' || Array.isArray(request)
    || Object.keys(request).some(function(key) { return allowed.indexOf(key) < 0; })) {
    throw new Error('INVALID_PROGRESSION_REQUEST');
  }
  var account: any = nk.sqlQuery(`SELECT id FROM users WHERE id=$1
    AND (disable_time IS NULL OR disable_time<='1970-01-02 00:00:00 UTC')
    AND NOT EXISTS(SELECT 1 FROM user_bans b WHERE b.user_id=users.id AND b.is_active
      AND (b.is_permanent OR b.expires_at>NOW()))`, [ctx.userId]);
  if (!Array.isArray(account) || !account.length) throw new Error('Authentication required');
  checkRateLimit(ctx, logger, nk, bucket);
  return request;
}

function validLimit(value: any, fallback: number, max: number): number {
  if (value == null) return fallback;
  if (!Number.isSafeInteger(value) || value < 1 || value > max) throw new Error('INVALID_PROGRESSION_LIMIT');
  return value;
}

export function progressionPage(items: any[], request: any, owner: string, scope: string,
  key: (item: any) => string, max = 50): any {
  var limit = validLimit(request.limit, Math.min(30, max), max), after = '';
  if (request.cursor != null) {
    try {
      if (typeof request.cursor !== 'string' || request.cursor.length > 1800) throw new Error();
      var cursor = JSON.parse(request.cursor);
      if (!cursor || cursor.owner !== owner || cursor.scope !== scope
        || typeof cursor.after !== 'string' || cursor.after.length > 500) throw new Error();
      after = cursor.after;
    } catch (_) { throw new Error('INVALID_PROGRESSION_CURSOR'); }
  }
  var sorted = items.slice().sort(function(a, b) { return key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0; });
  var remaining = sorted.filter(function(item) { return key(item) > after; }), page = remaining.slice(0, limit);
  return { items: page, nextCursor: remaining.length > limit && page.length
    ? JSON.stringify({ owner: owner, scope: scope, after: key(page[page.length - 1]) }) : null };
}

export function rpcGetProgressionCatalog(ctx: nkruntime.Context, logger: nkruntime.Logger,
  nk: nkruntime.Nakama, payload: string): string {
  progressionRequest(ctx, nk, logger, payload, []);
  return JSON.stringify(getProgressionCatalogue(nk));
}

export function rpcGetMyProgression(ctx: nkruntime.Context, logger: nkruntime.Logger,
  nk: nkruntime.Nakama, payload: string): string {
  progressionRequest(ctx, nk, logger, payload, []);
  return JSON.stringify(getProgressionSnapshot(nk, ctx.userId));
}

export function rpcExportMyProgression(ctx: nkruntime.Context, logger: nkruntime.Logger,
  nk: nkruntime.Nakama, payload: string): string {
  progressionRequest(ctx, nk, logger, payload, [], 'progression_profile');
  return JSON.stringify({ schemaVersion: 1, exportedAt: new Date().toISOString(),
    profile: getProgressionSnapshot(nk, ctx.userId), topics: getProgressionTopics(nk, ctx.userId),
    achievements: getProgressionAchievements(nk, ctx.userId), rewards: getProgressionRewards(nk, ctx.userId),
    seasons: exportSeasonProgress(nk, ctx.userId) });
}

function exportSeasonProgress(nk: nkruntime.Nakama, userId: string): any {
  var ready: any = nk.sqlQuery("SELECT to_regclass('season_entries') IS NOT NULL AS ready");
  if (!Array.isArray(ready) || !ready.length || !ready[0].ready) return null;
  // Export only the requesting player's facts; review evidence and peer IDs
  // stay in the privileged review flow.
  var rows: any = nk.sqlQuery(`SELECT jsonb_build_object(
    'entries',COALESCE((SELECT jsonb_agg(to_jsonb(e)-'user_id'-'eligibility_reason') FROM season_entries e WHERE e.user_id=$1),'[]'::jsonb),
    'outcomes',COALESCE((SELECT jsonb_agg(to_jsonb(o)-'user_id') FROM season_outcomes o WHERE o.user_id=$1),'[]'::jsonb),
    'ledger',COALESCE((SELECT jsonb_agg(to_jsonb(l)-'user_id') FROM season_rating_ledger l WHERE l.user_id=$1),'[]'::jsonb)
  )::text AS result`, [userId]);
  return rows.length ? JSON.parse(rows[0].result) : null;
}

export function rpcGetMyTopicProgression(ctx: nkruntime.Context, logger: nkruntime.Logger,
  nk: nkruntime.Nakama, payload: string): string {
  var request = progressionRequest(ctx, nk, logger, payload, ['topicIds', 'cursor', 'limit', 'includeArchived']);
  if (request.includeArchived != null && typeof request.includeArchived !== 'boolean') throw new Error('INVALID_PROGRESSION_FILTER');
  if (request.topicIds != null && (!Array.isArray(request.topicIds) || request.topicIds.length > 50
    || request.topicIds.some(function(id: any) { return typeof id !== 'string' || !id || id.length > 128; }))) {
    throw new Error('INVALID_PROGRESSION_TOPICS');
  }
  var ids = (request.topicIds || []).slice().sort(), items: any[] = getProgressionTopics(nk, ctx.userId);
  items = items.filter(function(item) {
    return (request.includeArchived || !item.archived)
      && (!ids.length || ids.indexOf(item.topicId) >= 0 || ids.indexOf(item.categoryKey) >= 0);
  });
  return JSON.stringify(progressionPage(items, request, ctx.userId,
    'topics:' + JSON.stringify(ids) + ':' + !!request.includeArchived, function(item) { return item.topicId; }));
}

export function rpcListMyAchievements(ctx: nkruntime.Context, logger: nkruntime.Logger,
  nk: nkruntime.Nakama, payload: string): string {
  var request = progressionRequest(ctx, nk, logger, payload, ['filter', 'family', 'cursor', 'limit']);
  var filter = request.filter || 'all', family = request.family || '';
  if (['all', 'earned', 'progress'].indexOf(filter) < 0 || typeof family !== 'string' || family.length > 80) {
    throw new Error('INVALID_PROGRESSION_FILTER');
  }
  var all: any[] = getProgressionAchievements(nk, ctx.userId);
  if (family && !all.some(function(item) { return item.family === family; })) throw new Error('INVALID_PROGRESSION_FILTER');
  var items = all.filter(function(item) {
    return (!family || item.family === family) && (filter === 'all' || (filter === 'earned' ? item.earned : !item.earned));
  });
  var result = progressionPage(items, request, ctx.userId, 'achievements:' + filter + ':' + family,
    function(item) { return item.id; }, 30);
  result.total = all.length;
  result.earnedCount = all.filter(function(item) { return item.earned; }).length;
  return JSON.stringify(result);
}

export function rpcListMyRewards(ctx: nkruntime.Context, logger: nkruntime.Logger,
  nk: nkruntime.Nakama, payload: string): string {
  var request = progressionRequest(ctx, nk, logger, payload, ['kind', 'ownedOnly', 'cursor', 'limit']);
  var kind = request.kind || '';
  if (['', 'title', 'frame', 'cover'].indexOf(kind) < 0
    || (request.ownedOnly != null && typeof request.ownedOnly !== 'boolean')) throw new Error('INVALID_PROGRESSION_FILTER');
  var items: any[] = getProgressionRewards(nk, ctx.userId);
  items = items.filter(function(item) { return (!kind || item.kind === kind) && (!request.ownedOnly || item.owned); });
  return JSON.stringify(progressionPage(items, request, ctx.userId, 'rewards:' + kind + ':' + !!request.ownedOnly,
    function(item) { return item.instanceId; }));
}

export function rpcGetProgressionReceipt(ctx: nkruntime.Context, logger: nkruntime.Logger,
  nk: nkruntime.Nakama, payload: string): string {
  var request = progressionRequest(ctx, nk, logger, payload, ['sourceId', 'matchId'], 'progression_receipt');
  if (!!request.sourceId === !!request.matchId || (request.sourceId && !progressionUuid(request.sourceId))
    || (request.matchId && (typeof request.matchId !== 'string' || request.matchId.length > 256))) {
    throw new Error('INVALID_PROGRESSION_RECEIPT');
  }
  return JSON.stringify(readProgressionReceipt(nk, ctx.userId, request));
}

export function rpcListProgressionReceipts(ctx: nkruntime.Context, logger: nkruntime.Logger,
  nk: nkruntime.Nakama, payload: string): string {
  var request = progressionRequest(ctx, nk, logger, payload, ['cursor', 'limit', 'mode', 'topicId']);
  request.limit = validLimit(request.limit, 20, 50);
  if (request.mode != null && ['ranked', 'practice', 'challenge', 'bot', 'tournament'].indexOf(request.mode) < 0) {
    throw new Error('INVALID_PROGRESSION_FILTER');
  }
  if (request.topicId != null && !progressionUuid(request.topicId)) throw new Error('INVALID_PROGRESSION_FILTER');
  if (request.cursor != null && (typeof request.cursor !== 'string' || request.cursor.length > 1800)) {
    throw new Error('INVALID_PROGRESSION_CURSOR');
  }
  return JSON.stringify(listProgressionReceipts(nk, ctx.userId, request));
}

export function rpcUpdateProgressionProfile(ctx: nkruntime.Context, logger: nkruntime.Logger,
  nk: nkruntime.Nakama, payload: string): string {
  var request = progressionRequest(ctx, nk, logger, payload,
    ['expectedRevision', 'requestId', 'selections', 'preferences'], 'progression_profile');
  if (!Number.isSafeInteger(request.expectedRevision) || request.expectedRevision < 0
    || !progressionUuid(request.requestId) || (!request.selections && !request.preferences)) {
    throw new Error('INVALID_PROGRESSION_SELECTION');
  }
  if (request.selections) {
    var selected = request.selections;
    if (typeof selected !== 'object' || Array.isArray(selected)
      || Object.keys(selected).some(function(key) { return ['titleId', 'frameId', 'coverId', 'showcaseIds'].indexOf(key) < 0; })
      || ['titleId', 'frameId', 'coverId'].some(function(key) {
        return selected[key] !== null && (typeof selected[key] !== 'string' || !selected[key] || selected[key].length > 180);
      }) || !Array.isArray(selected.showcaseIds) || selected.showcaseIds.length > 3
      || selected.showcaseIds.some(function(id: any, index: number) {
        return typeof id !== 'string' || !id || id.length > 180 || selected.showcaseIds.indexOf(id) !== index;
      })) throw new Error('INVALID_PROGRESSION_SELECTION');
  }
  if (request.preferences) {
    var preferences = request.preferences;
    if (typeof preferences !== 'object' || Array.isArray(preferences)
      || Object.keys(preferences).some(function(key) {
        if (['showPublicProgression', 'celebrationsEnabled', 'achievementNotifications'].indexOf(key) >= 0) return typeof preferences[key] !== 'boolean';
        if (['topicProgressVisibility', 'achievementCollectionVisibility'].indexOf(key) >= 0) return ['private', 'friends', 'public'].indexOf(preferences[key]) < 0;
        return true;
      })) throw new Error('INVALID_PROGRESSION_PREFERENCES');
  }
  var result = updateProgressionProfile(nk, ctx.userId, request);
  try { nk.notificationSend(ctx.userId, 'Progression changed', { type: 'progression_changed', revision: result.revision, sourceId: '' }, 130, undefined, false); }
  catch (_) { logger.warn('Progression profile notification deferred'); }
  return JSON.stringify(result);
}

export function rpcAckProgressionCelebrations(ctx: nkruntime.Context, logger: nkruntime.Logger,
  nk: nkruntime.Nakama, payload: string): string {
  var request = progressionRequest(ctx, nk, logger, payload, ['sourceIds']);
  if (!Array.isArray(request.sourceIds) || request.sourceIds.length > 50
    || request.sourceIds.some(function(id: any) { return !progressionUuid(id); })) throw new Error('INVALID_PROGRESSION_ACK');
  ackProgressionCelebrations(nk, ctx.userId, request.sourceIds);
  return JSON.stringify({ success: true });
}

export function publicProgression(nk: nkruntime.Nakama, viewer: string, userId: string, section = 'identity'): any {
  if (!progressionUuid(userId)) throw new Error('Player unavailable');
  var visible: any = nk.sqlQuery(`SELECT u.id FROM users u WHERE u.id=$2
    AND (u.disable_time IS NULL OR u.disable_time<='1970-01-02 00:00:00 UTC')
    AND NOT EXISTS(SELECT 1 FROM user_bans banned WHERE banned.user_id=u.id AND banned.is_active
      AND (banned.is_permanent OR banned.expires_at>NOW()))
    AND NOT EXISTS(SELECT 1 FROM blocked_users b WHERE
      (b.user_id=$1 AND b.blocked_user_id=u.id) OR (b.user_id=u.id AND b.blocked_user_id=$1))`, [viewer, userId]);
  if (!Array.isArray(visible) || !visible.length) throw new Error('Player unavailable');
  var snapshot: any = getProgressionSnapshot(nk, userId);
  var owner = viewer === userId, friend = owner || isMutualFriend(nk, viewer, userId);
  var preferences = snapshot.preferences;
  var collectionEnabled = !!snapshot.enabled || snapshot.collectionEnabled === true;
  var result: any = { enabled: collectionEnabled, visible: collectionEnabled && (friend || preferences.showPublicProgression),
    userId: userId, revision: snapshot.revision, overall: null, title: null, frame: null, cover: null,
    featured: [], canViewTopics: false, canViewAchievements: false };
  if (!result.visible) return result;
  result.overall = snapshot.enabled ? snapshot.overall : null;
  var rewards: any[] = getProgressionRewards(nk, userId);
  for (var kind of ['title', 'frame', 'cover']) {
    result[kind] = rewards.find(function(item) { return item.kind === kind && item.owned && item.equipped; }) || null;
  }
  var achievements: any[] = snapshot.enabled ? getProgressionAchievements(nk, userId) : [];
  result.featured = achievements.filter(function(item) { return item.earned && item.featured; });
  result.canViewTopics = snapshot.enabled && (owner || preferences.topicProgressVisibility === 'public'
    || (friend && preferences.topicProgressVisibility === 'friends'));
  result.canViewAchievements = snapshot.enabled && (owner || preferences.achievementCollectionVisibility === 'public'
    || (friend && preferences.achievementCollectionVisibility === 'friends'));
  if (section === 'topics' && result.canViewTopics) result.topics = getProgressionTopics(nk, userId);
  if (section === 'achievements' && result.canViewAchievements) result.achievements = achievements;
  return result;
}

export function rpcGetPlayerProgression(ctx: nkruntime.Context, logger: nkruntime.Logger,
  nk: nkruntime.Nakama, payload: string): string {
  var request = progressionRequest(ctx, nk, logger, payload, ['userId', 'section']);
  var section = request.section || 'identity';
  if (['identity', 'topics', 'achievements'].indexOf(section) < 0) throw new Error('INVALID_PROGRESSION_SECTION');
  return JSON.stringify(publicProgression(nk, ctx.userId, request.userId, section));
}
