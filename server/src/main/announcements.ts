import { requireAdminCapability } from './admin';
import { validateQuestionJpeg } from './profile-policy';
import { checkRateLimit } from '../rate-limiter';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PURPOSES = ['update', 'tournament', 'season', 'content', 'tip', 'maintenance', 'achievement'];
const SCREENS = ['play', 'topics', 'tournaments', 'leaderboard', 'season', 'friends', 'profile', 'notifications', 'challenges'];

function object(value: any): boolean { return !!value && typeof value === 'object' && !Array.isArray(value); }
function text(value: any, limit: number, required: boolean = true): string {
  if (typeof value !== 'string' || value.length > limit || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value) || required && !value.trim()) throw new Error('ANNOUNCEMENT_INVALID');
  return value.trim();
}
function uuid(value: any): string {
  if (typeof value !== 'string' || !UUID.test(value)) throw new Error('ANNOUNCEMENT_INVALID');
  return value.toLowerCase();
}
function translated(value: any, limit: number, required: boolean = true): any {
  if (!object(value)) throw new Error('ANNOUNCEMENT_INVALID');
  return { en: text(value.en, limit, required), uz: text(value.uz, limit, required) };
}
function date(value: any): string | null {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || value.length > 40 || !/^\d{4}-\d{2}-\d{2}T/.test(value) || !isFinite(Date.parse(value))) throw new Error('ANNOUNCEMENT_INVALID');
  return new Date(value).toISOString();
}

/** No HTML or executable URLs: formatting is rendered as text nodes by both UIs. */
export function validateAnnouncement(value: any, publishing: boolean = true): any {
  if (!object(value) || PURPOSES.indexOf(value.purpose) < 0 || typeof value.popup !== 'boolean') throw new Error('ANNOUNCEMENT_INVALID');
  if (!Array.isArray(value.images) || value.images.length > 4 || !Array.isArray(value.actions) || value.actions.length > 2) throw new Error('ANNOUNCEMENT_INVALID');
  var images = value.images.map(function(image: any) {
    if (!object(image)) throw new Error('ANNOUNCEMENT_INVALID');
    return { id: uuid(image.id), alt: translated(image.alt, 300, publishing) };
  });
  if (images.some(function(image: any, index: number) { return images.some(function(other: any, otherIndex: number) { return index !== otherIndex && other.id === image.id; }); })) throw new Error('ANNOUNCEMENT_INVALID');
  var actions = value.actions.map(function(action: any) {
    if (!object(action) || ['screen', 'topic', 'tournament', 'season'].indexOf(action.kind) < 0) throw new Error('ANNOUNCEMENT_INVALID');
    var target = text(action.target, 128, publishing);
    if (target && action.kind === 'screen' && SCREENS.indexOf(target) < 0) throw new Error('ANNOUNCEMENT_INVALID');
    if (target && (action.kind === 'tournament' || action.kind === 'season')) target = uuid(target);
    return { label: translated(action.label, 48, publishing), kind: action.kind, target: target };
  });
  if (!object(value.audience) || ['everyone', 'users', 'tournament', 'season'].indexOf(value.audience.kind) < 0) throw new Error('ANNOUNCEMENT_INVALID');
  var audience: any = { kind: value.audience.kind };
  if (audience.kind === 'users') {
    if (!Array.isArray(value.audience.userIds) || publishing && value.audience.userIds.length < 1 || value.audience.userIds.length > 500) throw new Error('ANNOUNCEMENT_INVALID');
    audience.userIds = value.audience.userIds.map(uuid).filter(function(id: string, index: number, ids: string[]) { return ids.indexOf(id) === index; });
  } else if (audience.kind !== 'everyone') audience.id = !publishing && !value.audience.id ? '' : uuid(value.audience.id);
  var startsAt = date(value.startsAt), endsAt = date(value.endsAt);
  if (startsAt && endsAt && startsAt >= endsAt) throw new Error('ANNOUNCEMENT_INVALID');
  return { purpose: value.purpose, title: translated(value.title, 100, publishing), body: translated(value.body, 6000, publishing), images: images,
    actions: actions, audience: audience, startsAt: startsAt, endsAt: endsAt, popup: value.popup };
}

function request(ctx: nkruntime.Context, payload: string, max: number = 70000): any {
  if (!ctx.userId) throw new Error('Authentication required');
  if (!payload || payload.length > max) throw new Error('ANNOUNCEMENT_INVALID');
  var result = JSON.parse(payload);
  if (!object(result)) throw new Error('ANNOUNCEMENT_INVALID');
  return result;
}
function sql(nk: nkruntime.Nakama, fn: string, args: any[]): any {
  var rows: any = nk.sqlQuery('SELECT ' + fn + '(' + args.map(function(_, i) { return '$' + (i + 1); }).join(',') + ')::text AS result', args);
  return JSON.parse(rows[0].result);
}

export function rpcAnnouncementsRead(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var p = request(ctx, payload); checkRateLimit(ctx, logger, nk, 'announcements_read');
  if (p.view === 'activity_refresh') {
    if (!Array.isArray(p.ids) || p.ids.length < 1 || p.ids.length > 60) throw new Error('ANNOUNCEMENT_INVALID');
    var ids = p.ids.map(uuid);
    var refreshed: any = nk.sqlQuery(`SELECT a.id,a.published_revision AS revision,(a.published-'audience')::text AS document,
      a.published_at AS "publishedAt",s.viewed_at AS "viewedAt",s.dismissed_at AS "dismissedAt",s.popup_at AS "popupAt",
      (a.published->>'endsAt' IS NOT NULL AND (a.published->>'endsAt')::timestamptz<=now()) AS expired
      FROM announcements a LEFT JOIN announcement_states s ON s.announcement_id=a.id AND s.user_id=$1
      WHERE a.id IN(SELECT value::uuid FROM jsonb_array_elements_text($2::jsonb)) AND announcement_available(a,$1,true)
      ORDER BY a.published_at DESC,a.id DESC`, [ctx.userId, JSON.stringify(ids)]);
    return JSON.stringify({ items: refreshed.map(function(row: any) { row.document = JSON.parse(row.document); return row; }) });
  }
  if (p.view !== 'home' && p.view !== 'activity' && p.view !== 'detail') throw new Error('ANNOUNCEMENT_INVALID');
  var id = p.view === 'detail' ? uuid(p.id) : null;
  var offset = p.offset == null ? 0 : p.offset;
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 100000) throw new Error('ANNOUNCEMENT_INVALID');
  var cursorAt: string | null = null, cursorId: string | null = null;
  if (p.cursor != null) {
    if (typeof p.cursor !== 'string' || p.cursor.length > 90 || p.cursor.split('|').length !== 2) throw new Error('ANNOUNCEMENT_INVALID');
    var parts = p.cursor.split('|'); cursorAt = date(parts[0]); cursorId = uuid(parts[1]);
    if (!cursorAt) throw new Error('ANNOUNCEMENT_INVALID');
    offset = 0;
  }
  var rows: any = nk.sqlQuery(`SELECT a.id,a.published_revision AS revision,(a.published-'audience')::text AS document,
    a.published_at AS "publishedAt",s.viewed_at AS "viewedAt",s.dismissed_at AS "dismissedAt",s.popup_at AS "popupAt",
    (a.published->>'endsAt' IS NOT NULL AND (a.published->>'endsAt')::timestamptz<=now()) AS expired
    FROM announcements a LEFT JOIN announcement_states s ON s.announcement_id=a.id AND s.user_id=$1
    WHERE announcement_available(a,$1,$2) AND ($3::uuid IS NULL OR a.id=$3)
    AND ($4<>'home' OR s.dismissed_at IS NULL)
    AND ($7::timestamptz IS NULL OR (a.published_at,a.id)<($7::timestamptz,$8::uuid))
    ORDER BY a.published_at DESC,a.id DESC LIMIT $5 OFFSET $6`, [ctx.userId, p.view !== 'home', id, p.view, p.view === 'home' ? 5 : 31, offset, cursorAt, cursorId]);
  if (p.view === 'detail' && !rows.length) throw new Error('ANNOUNCEMENT_UNAVAILABLE');
  return JSON.stringify({ items: rows.slice(0, p.view === 'home' ? 5 : 30).map(function(row: any) { row.document = JSON.parse(row.document); return row; }), hasMore: rows.length > 30,
    nextCursor: rows.length > 30 ? new Date(rows[29].publishedAt).toISOString() + '|' + rows[29].id : null });
}

export function rpcAnnouncementsInteract(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var p = request(ctx, payload); checkRateLimit(ctx, logger, nk, 'announcements_interact');
  if (['view', 'dismiss', 'popup', 'click'].indexOf(p.operation) < 0 || p.operation === 'click' && (!Number.isInteger(p.actionIndex) || p.actionIndex < 0 || p.actionIndex > 1)) throw new Error('ANNOUNCEMENT_INVALID');
  return JSON.stringify(sql(nk, 'announcement_interact', [ctx.userId, uuid(p.id), p.operation, p.actionIndex == null ? null : p.actionIndex]));
}

export function rpcAdminAnnouncementsRead(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  requireAdminCapability(ctx, nk, logger, 'home_control.view');
  var p = request(ctx, payload); checkRateLimit(ctx, logger, nk, 'admin_announcements_read');
  if (p.view === 'users') {
    if (p.ids !== undefined) {
      if (!Array.isArray(p.ids) || p.ids.length > 500) throw new Error('ANNOUNCEMENT_INVALID');
      var ids = p.ids.map(uuid);
      return JSON.stringify({ users: nk.sqlQuery('SELECT id,username,display_name AS "displayName" FROM users WHERE id IN(SELECT value::uuid FROM jsonb_array_elements_text($1::jsonb))', [JSON.stringify(ids)]) });
    }
    var search = text(p.search || '', 100, false);
    if (search.length < 2) return JSON.stringify({ users: [] });
    var users: any = nk.sqlQuery(`SELECT id,username,display_name AS "displayName" FROM users WHERE id<>'00000000-0000-0000-0000-000000000000' AND (strpos(lower(username),lower($1))>0 OR strpos(lower(display_name),lower($1))>0 OR id::text=$1) ORDER BY display_name,username LIMIT 20`, [search]);
    return JSON.stringify({ users: users });
  }
  if (p.view === 'options') {
    return JSON.stringify({
      tournaments: nk.sqlQuery('SELECT id,name,status FROM tournaments ORDER BY created_at DESC LIMIT 200'),
      seasons: nk.sqlQuery('SELECT id,name,lifecycle AS state FROM seasons WHERE removed_from_app_at IS NULL ORDER BY created_at DESC LIMIT 200'),
      topics: nk.sqlQuery('SELECT category_key AS id,name FROM categories WHERE public_category_available(category_key) ORDER BY name'),
    });
  }
  if (p.view === 'history') {
    var revisions: any = nk.sqlQuery('SELECT revision,operation,content::text AS content,created_at AS "createdAt" FROM announcement_revisions WHERE announcement_id=$1 ORDER BY revision DESC LIMIT 50', [uuid(p.id)]);
    return JSON.stringify({ revisions: revisions.map(function(row: any) { row.content = JSON.parse(row.content); return row; }) });
  }
  if (p.view !== 'list' && p.view !== 'detail') throw new Error('ANNOUNCEMENT_INVALID');
  var offset = p.offset == null ? 0 : p.offset;
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 100000) throw new Error('ANNOUNCEMENT_INVALID');
  var rows: any = nk.sqlQuery(`SELECT a.id,a.revision,a.published_revision AS "publishedRevision",a.draft::text AS document,
    a.published::text AS published,a.withdrawn,a.updated_at AS "updatedAt",a.published_at AS "publishedAt",
    (SELECT count(*)::integer FROM announcement_states s WHERE s.announcement_id=a.id AND viewed_at IS NOT NULL) AS views,
    (SELECT count(*)::integer FROM announcement_states s WHERE s.announcement_id=a.id AND clicked_at IS NOT NULL) AS clicks
    FROM announcements a WHERE $1::uuid IS NULL OR a.id=$1 ORDER BY a.updated_at DESC,a.id DESC LIMIT 31 OFFSET $2`, [p.view === 'detail' ? uuid(p.id) : null, offset]);
  return JSON.stringify({ items: rows.slice(0, 30).map(function(row: any) { row.document = JSON.parse(row.document); row.published = row.published ? JSON.parse(row.published) : null; return row; }), hasMore: rows.length > 30 });
}

export function rpcAdminAnnouncementsWrite(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  requireAdminCapability(ctx, nk, logger, 'home_control.view');
  var p = request(ctx, payload); checkRateLimit(ctx, logger, nk, 'admin_announcements_write');
  if (['save', 'publish', 'withdraw'].indexOf(p.operation) < 0 || !Number.isSafeInteger(p.expectedRevision) || p.expectedRevision < 0) throw new Error('ANNOUNCEMENT_INVALID');
  var normalized = { id: uuid(p.id), operation: p.operation, expectedRevision: p.expectedRevision,
    document: p.operation === 'withdraw' ? null : validateAnnouncement(p.document, p.operation === 'publish') };
  if (p.operation === 'publish' && normalized.document.endsAt && Date.parse(normalized.document.endsAt) <= Date.now()) throw new Error('ANNOUNCEMENT_EXPIRED');
  return JSON.stringify(sql(nk, 'announcement_save', [ctx.userId, uuid(p.requestId), JSON.stringify(normalized)]));
}

export function rpcAnnouncementMedia(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var p = request(ctx, payload, 140000);
  if (p.operation === 'upload') {
    requireAdminCapability(ctx, nk, logger, 'home_control.view');
    checkRateLimit(ctx, logger, nk, 'announcement_image_upload');
    var image = validateQuestionJpeg(p.dataUrl);
    var result: any = nk.sqlQuery(`INSERT INTO announcement_images(id,content_hash,jpeg,width,height,created_by)
      VALUES($1,$2,decode($3,'base64'),$4,$5,$6) ON CONFLICT(content_hash) DO UPDATE SET content_hash=EXCLUDED.content_hash RETURNING id,width,height`,
    [nk.uuidv4(), nk.sha256Hash(image.dataUrl), image.dataUrl.slice(23), image.width, image.height, ctx.userId]);
    return JSON.stringify({ image: result[0] });
  }
  if (p.operation !== 'read' && p.operation !== 'admin_read') throw new Error('ANNOUNCEMENT_INVALID');
  checkRateLimit(ctx, logger, nk, 'announcement_image_read');
  if (p.operation === 'admin_read') requireAdminCapability(ctx, nk, logger, 'home_control.view');
  var rows: any = nk.sqlQuery(`SELECT replace(encode(i.jpeg,'base64'), E'\\n', '') AS data FROM announcement_images i WHERE i.id=$1
    AND ($2 OR EXISTS(SELECT 1 FROM announcements a WHERE announcement_available(a,$3,true) AND a.published->'images' @> jsonb_build_array(jsonb_build_object('id',i.id::text))))`, [uuid(p.id), p.operation === 'admin_read', ctx.userId]);
  if (!rows.length) throw new Error('ANNOUNCEMENT_IMAGE_UNAVAILABLE');
  return JSON.stringify({ dataUrl: 'data:image/jpeg;base64,' + rows[0].data });
}
