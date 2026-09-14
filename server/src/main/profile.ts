import { normalizeDisplayName, resolveAvatarUrl, resolveDisplayName, getStorageValueByKey } from './utils';
import { checkRateLimit } from '../rate-limiter';
import { PROFILE_COUNTRIES, PROFILE_PRESETS, ProfileOverrides, parseProfileMediaRef, profilePublicFields, validateProfileJpeg } from './profile-policy';

type AtomicProfileNakama = nkruntime.Nakama & { multiUpdate: (accounts: object[], writes: nkruntime.StorageWriteRequest[], deletes: nkruntime.StorageDeleteRequest[], wallets: object[], ledger: boolean) => unknown };

function parseProfileRequest(ctx: nkruntime.Context, payload: string, maxLength: number) {
  if (!ctx.userId) throw new Error('Authentication required');
  if (!payload || payload.length > maxLength) throw new Error('PROFILE_INVALID_REQUEST');
  var request;
  try { request = JSON.parse(payload); } catch { throw new Error('PROFILE_INVALID_REQUEST'); }
  if (!request || typeof request !== 'object' || Array.isArray(request)) throw new Error('PROFILE_INVALID_REQUEST');
  return request;
}

function editorProjection(nk: nkruntime.Nakama, userId: string, overrides: ProfileOverrides) {
  var account = nk.accountGetId(userId);
  var telegram = getStorageValueByKey(nk.storageRead([{ collection: 'player_data', key: 'telegram', userId: userId }]), 'telegram') || {};
  var avatar = resolveAvatarUrl(account.user, telegram, overrides);
  return { userId: userId, revision: overrides.revision || 0, displayName: resolveDisplayName(account.user, telegram, overrides), avatarUrl: avatar,
    bio: profilePublicFields(overrides).bio, countryCode: profilePublicFields(overrides).countryCode, customCoverUrl: profilePublicFields(overrides).customCoverUrl,
    avatarMode: overrides.avatarMode || (Object.prototype.hasOwnProperty.call(overrides, 'avatarUrl') ? avatar ? 'custom' : 'none' : 'telegram'),
    telegramAvatarUrl: typeof telegram.photoUrl === 'string' ? telegram.photoUrl : '', presets: PROFILE_PRESETS };
}

export function rpcGetProfileEditor(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  parseProfileRequest(ctx, payload || '{}', 256);
  checkRateLimit(ctx, logger, nk, 'profile_read');
  // An editable snapshot must fail on an unavailable read, never suggest empty defaults.
  var stored = nk.storageRead([{ collection: 'player_data', key: 'profile_overrides', userId: ctx.userId }])[0];
  return JSON.stringify(editorProjection(nk, ctx.userId, stored?.value || {}));
}

export function rpcGetProfileMedia(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var request = parseProfileRequest(ctx, payload, 512);
  var ref = parseProfileMediaRef(request.ref);
  if (!ref) throw new Error('PROFILE_MEDIA_UNAVAILABLE');
  checkRateLimit(ctx, logger, nk, 'profile_media');
  // Media is public identity, subject to the same account and block rules as public profiles.
  var visible = nk.sqlQuery(`SELECT u.id FROM users u WHERE u.id=$2::uuid
    AND (u.disable_time IS NULL OR u.disable_time <= '1970-01-02 00:00:00 UTC')
    AND NOT EXISTS (SELECT 1 FROM blocked_users b WHERE (b.user_id=$1::uuid AND b.blocked_user_id=u.id) OR (b.user_id=u.id AND b.blocked_user_id=$1::uuid))`, [ctx.userId, ref.userId]);
  if (!Array.isArray(visible) || !visible.length) throw new Error('PROFILE_MEDIA_UNAVAILABLE');
  var objects = nk.storageRead([{ collection: 'profile_media', key: ref.slot, userId: ref.userId }]);
  var value = objects[0]?.value;
  if (!value || value.revision !== ref.revision || value.slot !== ref.slot || typeof value.dataUrl !== 'string') throw new Error('PROFILE_MEDIA_UNAVAILABLE');
  return JSON.stringify({ ref: request.ref, dataUrl: value.dataUrl, width: value.width, height: value.height });
}

export function rpcUpdateProfile(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var request = parseProfileRequest(ctx, payload, 180000);
  var allowed = ['displayName', 'avatarUrl', 'avatar', 'cover', 'bio', 'countryCode', 'expectedRevision', 'requestId'];
  if (Object.keys(request).some(key => allowed.indexOf(key) < 0)) throw new Error('PROFILE_INVALID_REQUEST');
  checkRateLimit(ctx, logger, nk, 'profile_edit');
  var stored = nk.storageRead([{ collection: 'player_data', key: 'profile_overrides', userId: ctx.userId }])[0];
  var previous: ProfileOverrides = stored?.value || {};
  var revision = typeof previous.revision === 'number' ? previous.revision : 0;
  var requestId = request.requestId;
  var requestHash = nk.sha256Hash(payload);
  if (requestId !== undefined && (typeof requestId !== 'string' || !/^[a-zA-Z0-9_-]{16,80}$/.test(requestId))) throw new Error('PROFILE_INVALID_REQUEST');
  if (requestId && previous.lastRequestId === requestId) {
    if (previous.lastRequestHash !== requestHash) throw new Error('PROFILE_REQUEST_REUSED');
    return JSON.stringify({ success: true, ...editorProjection(nk, ctx.userId, previous) });
  }
  var modern = request.avatar !== undefined || request.cover !== undefined || request.bio !== undefined || request.countryCode !== undefined;
  if ((modern && (!requestId || request.expectedRevision === undefined)) || (request.expectedRevision !== undefined && (!Number.isSafeInteger(request.expectedRevision) || request.expectedRevision !== revision))) throw new Error('PROFILE_STALE');
  var next: ProfileOverrides = { ...previous, revision: revision + 1 };
  var account: { userId: string; displayName?: string; avatarUrl?: string } = { userId: ctx.userId };
  var writes: nkruntime.StorageWriteRequest[] = [];
  var deletes: nkruntime.StorageDeleteRequest[] = [];
  var owns = function (key: string) { return Object.prototype.hasOwnProperty.call(request, key); };
  if (owns('displayName')) {
    var name = normalizeDisplayName(request.displayName);
    if (name.length < 2 || name.length > 50) throw new Error('Display name must be between 2 and 50 characters');
    next.displayName = name; account.displayName = name;
  }
  if (owns('bio')) {
    if (typeof request.bio !== 'string') throw new Error('PROFILE_BIO_INVALID');
    var bio = request.bio.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '').replace(/\r/g, '').trim();
    if (bio.length > 160 || bio.split('\n').length > 3) throw new Error('PROFILE_BIO_INVALID');
    next.bio = bio;
  }
  if (owns('countryCode')) {
    if (request.countryCode !== null && (typeof request.countryCode !== 'string' || PROFILE_COUNTRIES.indexOf(request.countryCode) < 0)) throw new Error('PROFILE_COUNTRY_INVALID');
    next.countryCode = request.countryCode;
  }
  if (owns('avatar') && owns('avatarUrl')) throw new Error('PROFILE_INVALID_REQUEST');
  if (owns('avatarUrl')) {
    if (typeof request.avatarUrl !== 'string') throw new Error('PROFILE_AVATAR_INVALID');
    var legacyUrl = request.avatarUrl.trim();
    if (legacyUrl && (legacyUrl.length > 2048 || !/^https:\/\//i.test(legacyUrl))) throw new Error('PROFILE_AVATAR_INVALID');
    next.avatarUrl = legacyUrl; next.avatarMode = legacyUrl ? 'custom' : 'none'; account.avatarUrl = legacyUrl;
    deletes.push({ collection: 'profile_media', key: 'avatar', userId: ctx.userId });
  }
  for (var slot of ['avatar', 'cover'] as const) {
    if (!owns(slot)) continue;
    var change = request[slot];
    if (!change || typeof change !== 'object' || Array.isArray(change)) throw new Error('PROFILE_IMAGE_INVALID');
    var url = '';
    if (change.kind === 'upload') {
      if (Object.keys(change).some(key => ['kind', 'dataUrl'].indexOf(key) < 0)) throw new Error('PROFILE_IMAGE_INVALID');
      var image = validateProfileJpeg(change.dataUrl, slot);
      var mediaRevision = nk.uuidv4();
      url = 'profile-media:' + ctx.userId + ':' + slot + ':' + mediaRevision;
      writes.push({ collection: 'profile_media', key: slot, userId: ctx.userId, value: { ...image, slot: slot, revision: mediaRevision }, permissionRead: 0, permissionWrite: 0 });
      if (slot === 'avatar') next.avatarMode = 'custom';
    } else if (change.kind === 'none') {
      if (Object.keys(change).some(key => key !== 'kind')) throw new Error('PROFILE_IMAGE_INVALID');
      deletes.push({ collection: 'profile_media', key: slot, userId: ctx.userId });
      if (slot === 'avatar') next.avatarMode = 'none';
    } else if (slot === 'avatar' && change.kind === 'preset' && PROFILE_PRESETS.indexOf(change.id) >= 0 && Object.keys(change).every(key => key === 'kind' || key === 'id')) {
      url = '/art/avatars/' + change.id + '.svg'; next.avatarMode = 'preset';
      deletes.push({ collection: 'profile_media', key: slot, userId: ctx.userId });
    } else if (slot === 'avatar' && change.kind === 'telegram' && Object.keys(change).every(key => key === 'kind')) {
      var telegram = getStorageValueByKey(nk.storageRead([{ collection: 'player_data', key: 'telegram', userId: ctx.userId }]), 'telegram') || {};
      url = typeof telegram.photoUrl === 'string' ? telegram.photoUrl : ''; next.avatarMode = 'telegram';
      delete next.avatarUrl;
      deletes.push({ collection: 'profile_media', key: slot, userId: ctx.userId });
    } else throw new Error('PROFILE_IMAGE_INVALID');
    if (slot === 'avatar') { if (next.avatarMode !== 'telegram') next.avatarUrl = url; account.avatarUrl = url; }
    else next.customCoverUrl = url;
  }
  if (requestId) { next.lastRequestId = requestId; next.lastRequestHash = requestHash; }
  else { delete next.lastRequestId; delete next.lastRequestHash; }
  writes.unshift({ collection: 'player_data', key: 'profile_overrides', userId: ctx.userId, value: next, version: stored?.version || '*', permissionRead: 1, permissionWrite: 0 });
  try { (nk as AtomicProfileNakama).multiUpdate([account], writes, deletes, [], false); }
  catch (error) { if (/version|conditional|rejected/i.test(String(error))) throw new Error('PROFILE_STALE'); throw new Error('PROFILE_SAVE_FAILED'); }
  logger.info('Profile saved for user %s revision %s', ctx.userId, next.revision);
  return JSON.stringify({ success: true, ...editorProjection(nk, ctx.userId, next) });
}

// Helper function to record activity for friends feed
export function recordUserActivity(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger,
  userId: string,
  username: string,
  avatarUrl: string,
  activityType: string,
  description: string,
  metadata?: any
): void {
  try {
    // Read current activities
    var storageRead: nkruntime.StorageReadRequest[] = [
      { collection: 'player_data', key: 'recent_activity', userId: userId },
    ];
    var results = nk.storageRead(storageRead);
    var activities = results[0]?.value?.activities || [];

    // Add new activity
    var newActivity = {
      id: nk.uuidv4(),
      userId: userId,
      username: username,
      avatarUrl: avatarUrl,
      type: activityType,
      description: description,
      timestamp: Date.now(),
      metadata: metadata,
    };

    activities.unshift(newActivity);

    // Keep only last 10 activities
    activities = activities.slice(0, 10);

    // Save
    var writes: nkruntime.StorageWriteRequest[] = [
      {
        collection: 'player_data',
        key: 'recent_activity',
        userId: userId,
        value: { activities: activities },
        permissionRead: 2,
        permissionWrite: 0,
      },
    ];
    nk.storageWrite(writes);
  } catch (error) {
    logger.error('Error recording activity: ' + error);
  }
}

// ============================================================================
