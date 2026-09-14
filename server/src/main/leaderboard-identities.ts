import { resolveAvatarUrl, resolveDisplayName } from './utils';
import { profilePublicFields } from './profile-policy';

// Share the profile's public identity resolution; never return private storage metadata.
export function getLeaderboardIdentities(
  nk: nkruntime.Nakama,
  userIds: string[]
): { [id: string]: { name: string; avatarUrl: string; customCoverUrl?: string; countryCode?: string | null } } {
  var result: { [id: string]: { name: string; avatarUrl: string; customCoverUrl?: string; countryCode?: string | null } } = {};
  for (var start = 0; start < userIds.length; start += 50) {
    var ids = userIds.slice(start, start + 50);
    var users = nk.usersGetId(ids);
    var reads: nkruntime.StorageReadRequest[] = [];
    ids.forEach(function (id) {
      reads.push({ collection: 'player_data', key: 'telegram', userId: id });
      reads.push({ collection: 'player_data', key: 'profile_overrides', userId: id });
    });
    var values = nk.storageRead(reads);
    users.forEach(function (user) {
      var id = user.userId || user.id || '';
      var telegram: any = {},
        overrides: any = {};
      values.forEach(function (value) {
        if (value.userId !== id) return;
        if (value.key === 'telegram') telegram = value.value || {};
        if (value.key === 'profile_overrides') overrides = value.value || {};
      });
      result[id] = {
        name: resolveDisplayName(user, telegram, overrides),
        avatarUrl: resolveAvatarUrl(user, telegram, overrides),
        customCoverUrl: profilePublicFields(overrides).customCoverUrl,
        countryCode: profilePublicFields(overrides).countryCode,
      };
    });
  }
  return result;
}
