import type { ProfileOverrides } from './profile-policy';
// UTILITY FUNCTIONS
// ============================================================================

// Decode Uint8Array to string (TextDecoder is not available in Nakama JS runtime)
export function decodeData(data: ArrayBuffer | Uint8Array | string): string {
  if (typeof data === 'string') {
    return data;
  }
  var bytes = new Uint8Array(data);
  var result = '';
  for (var i = 0; i < bytes.length; i++) {
    result += '%' + ('0' + bytes[i].toString(16)).slice(-2);
  }
  return decodeURIComponent(result);
}

export function getStorageValueByKey(
  results: nkruntime.StorageObject[] | null | undefined,
  key: string
): any {
  if (!results || results.length === 0) {
    return null;
  }
  for (var i = 0; i < results.length; i++) {
    if (results[i] && results[i].key === key) {
      return results[i].value;
    }
  }
  return null;
}

export function readProfileOverrides(
  nk: nkruntime.Nakama,
  userId: string,
  logger?: nkruntime.Logger
): ProfileOverrides {
  try {
    var results = nk.storageRead([{ collection: 'player_data', key: 'profile_overrides', userId: userId }]);
    var value = results[0]?.value;
    if (value && typeof value === 'object') {
      return {
        displayName: typeof value.displayName === 'string' ? value.displayName : undefined,
        avatarUrl: typeof value.avatarUrl === 'string' ? value.avatarUrl.trim() : undefined,
        avatarMode: value.avatarMode,
        bio: typeof value.bio === 'string' ? value.bio : '',
        countryCode: typeof value.countryCode === 'string' ? value.countryCode : null,
        customCoverUrl: typeof value.customCoverUrl === 'string' ? value.customCoverUrl : '',
        revision: typeof value.revision === 'number' ? value.revision : 0,
      };
    }
  } catch (e) {
    if (logger) {
      logger.warn('Could not read profile overrides: ' + e);
    }
  }
  return {};
}

/** Keep readable Unicode names; discard layout controls without breaking joined letters or emoji. */
export function normalizeDisplayName(value: unknown): string {
  if (typeof value !== 'string') return '';
  var name = value
    .replace(/[\t\r\n\f\v\u2028\u2029]/g, ' ')
    .replace(/[\u0000-\u0008\u000e-\u001f\u007f-\u009f\u200b\u202a-\u202e\u2060\u2066-\u2069\u3164\ufeff\uffa0]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  // A name made solely of invisible shaping marks has no readable fallback initial.
  if (name.indexOf('\ufffd') !== -1 || !name.replace(/[\u0300-\u036f\u200c\u200d\ufe0e\ufe0f]/g, '').trim()) return '';
  return name;
}

export function resolveDisplayName(
  accountUser: nkruntime.User | null | undefined,
  telegramData: any,
  overrides: { displayName?: string }
): string {
  var preferredName = normalizeDisplayName(overrides?.displayName) || normalizeDisplayName(accountUser?.displayName);
  if (preferredName) return preferredName;
  var telegramName = [normalizeDisplayName(telegramData?.firstName), normalizeDisplayName(telegramData?.lastName)].filter(Boolean).join(' ');
  var telegramHandle = normalizeDisplayName(telegramData?.username);
  if (telegramName || telegramHandle) return telegramName || telegramHandle;
  var username = normalizeDisplayName(accountUser?.username);
  // Generated Telegram login names end with a numeric account ID. They are not public nicknames.
  if (username && !/_[0-9]{5,20}$/.test(username)) return username;
  var identity = accountUser as (nkruntime.User & { id?: string }) | null | undefined;
  var seed = identity?.userId || identity?.id || username;
  if (!seed) return 'Player';
  var hash = 0;
  for (var i = 0; i < seed.length; i++) hash = ((hash << 5) - hash + seed.charCodeAt(i)) | 0;
  return 'Player ' + (hash >>> 0).toString(36).toUpperCase().padStart(5, '0').slice(-5);
}

export function resolveAvatarUrl(
  accountUser: nkruntime.User | null | undefined,
  telegramData: any,
  overrides: { avatarUrl?: string; avatarMode?: string }
): string {
  if (overrides?.avatarMode === 'telegram') return telegramData?.photoUrl || telegramData?.photo_url || '';
  if (overrides && typeof overrides.avatarUrl === 'string') {
    return overrides.avatarUrl.trim();
  }
  if (accountUser && accountUser.avatarUrl) {
    return accountUser.avatarUrl;
  }
  if (telegramData) {
    if (telegramData.photoUrl) return telegramData.photoUrl;
    if (telegramData.photo_url) return telegramData.photo_url;
  }
  return '';
}

export function getOwnerRecordFromList(
  list: nkruntime.LeaderboardRecordList | null,
  ownerId: string
): nkruntime.LeaderboardRecord | null {
  if (!list) {
    return null;
  }

  var ownerRecords = (list as any).ownerRecords || (list as any).oderRecords || [];
  if (ownerRecords && ownerRecords.length > 0) {
    return ownerRecords[0];
  }

  var records = list.records || [];
  for (var i = 0; i < records.length; i++) {
    if (records[i].ownerId === ownerId) {
      return records[i];
    }
  }

  return null;
}

// ============================================================================
