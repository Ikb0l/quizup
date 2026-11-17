import { seasonCosmeticById } from '../../../../server/src/shared/season-cosmetics';

/** Artwork versions are independent of permanent reward IDs and ownership. */
export function seasonRewardSource(id?: string | null, small = false) {
  const item = seasonCosmeticById(id);
  return item && item.kind !== 'cover' ? '/assets/season-rewards-v2/' + item.id + (small ? '-160.webp' : '-640.webp') : undefined;
}
export function seasonRewardSrcSet(id?: string | null) {
  const item = seasonCosmeticById(id);
  return item && item.kind !== 'cover' ? `/assets/season-rewards-v2/${item.id}-160.webp 160w, /assets/season-rewards-v2/${item.id}-640.webp 640w` : undefined;
}
