import { frameArtworkSource } from '../../components/progression/frameArtworkAssets';
const artwork = {
  bronze: { accent: '#995424', glow: '#e8aa65', prestige: 1 },
  silver: { accent: '#526985', glow: '#acc7e5', prestige: 2 },
  gold: { accent: '#9a691c', glow: '#f6cc6c', prestige: 3 },
  platinum: { accent: '#28746b', glow: '#7cdecb', prestige: 4 },
  diamond: { accent: '#3378a8', glow: '#8cddff', prestige: 5 },
  master: { accent: '#8050b1', glow: '#c999f2', prestige: 6 },
  grandmaster: { accent: '#b84838', glow: '#f6b267', prestige: 7 },
} as const;

export const RANK_ARTWORK_KEYS = Object.keys(artwork) as (keyof typeof artwork)[];
export const isBuiltInRank = (tier: string): tier is keyof typeof artwork => Object.hasOwn(artwork, tier);
export const rankArtworkDefinition = (tier: string) => isBuiltInRank(tier) ? artwork[tier] : { accent: '#52657c', glow: '#b7c6d8', prestige: 0 };

/** Custom artwork wins; old built-in SVG references use the installed replacement. */
export function rankArtworkSource(tier: string, asset?: string | null, small = false): string | null {
  const legacy = /^\/assets\/ranks\/([a-z]+)\.svg$/.exec(asset || '');
  if (legacy && isBuiltInRank(legacy[1])) return '/assets/ranks/' + legacy[1] + (small ? '-small' : '') + '.webp';
  const installed = /^\/assets\/ranks\/([a-z]+)\.webp$/.exec(asset || '');
  if (small && installed && isBuiltInRank(installed[1])) return '/assets/ranks/' + installed[1] + '-small.webp';
  if (asset) return frameArtworkSource(asset);
  return isBuiltInRank(tier) ? '/assets/ranks/' + tier + (small ? '-small' : '') + '.webp' : null;
}
