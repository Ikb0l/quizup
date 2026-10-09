import { seasonCosmeticByAsset } from '../../shared/season-cosmetics';
import { ProgressionPreferences, ProgressionSelections, RewardItem } from './contracts';

export interface PermanentSeasonIdentity {
  rewards: RewardItem[];
  selections: Partial<ProgressionSelections>;
  preferences: ProgressionPreferences | null;
}

/** Read permanent ownership independently of the current XP epoch and UI switch. */
export function getPermanentSeasonIdentity(nk: nkruntime.Nakama, userId: string): PermanentSeasonIdentity {
  var empty: PermanentSeasonIdentity = { rewards: [], selections: {}, preferences: null };
  var ready: any = nk.sqlQuery("SELECT to_regprocedure('get_season_identity(uuid)') IS NOT NULL AS ready");
  if (!Array.isArray(ready) || !ready.length || ready[0].ready !== true) return empty;
  var rows: any = nk.sqlQuery('SELECT get_season_identity($1::uuid)::text AS result', [userId]);
  if (!Array.isArray(rows) || !rows.length || !rows[0].result) throw new Error('SEASON_IDENTITY_UNAVAILABLE');
  var value = typeof rows[0].result === 'string' ? JSON.parse(rows[0].result) : rows[0].result;
  if (!value || !Array.isArray(value.rewards) || !value.selections || typeof value.selections !== 'object') {
    throw new Error('INVALID_SEASON_IDENTITY');
  }
  return { rewards: value.rewards.map(function(row: any): RewardItem {
    var definition = row.definition;
    if (!definition || ['title', 'frame', 'cover'].indexOf(definition.kind) < 0
      || typeof row.instanceId !== 'string' || typeof row.seasonId !== 'string') {
      throw new Error('INVALID_SEASON_COSMETIC');
    }
    // Frame and cover renderers use the installed artwork identity. Ownership
    // uses the immutable namespaced instance, never this shared artwork ID.
    var rendererId = definition.id;
    var installed = seasonCosmeticByAsset(definition.asset);
    if (installed) {
      if (installed.kind !== definition.kind) throw new Error('INVALID_SEASON_COSMETIC_ASSET');
      rendererId = installed.id;
    } else if (definition.kind !== 'title') {
      var asset = typeof definition.asset === 'string'
        ? /^\/assets\/progression\/([a-z0-9_]+)\.svg$/.exec(definition.asset) : null;
      if (!asset) throw new Error('INVALID_SEASON_COSMETIC_ASSET');
      rendererId = asset[1];
    }
    return { id: rendererId, instanceId: row.instanceId, kind: definition.kind,
      name: definition.name, description: definition.description, asset: definition.asset,
      requirement: { en: 'Season ' + row.seasonNumber + ' reward', uz: row.seasonNumber + '-mavsum mukofoti' },
      owned: true, equipped: value.selections[definition.kind + 'Id'] === row.instanceId,
      topicId: null, topicName: null, permanent: true,
      origin: { type: 'season', seasonId: row.seasonId, seasonNumber: Number(row.seasonNumber) } };
  }), selections: value.selections, preferences: value.preferences || null };
}
