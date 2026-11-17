import { seasonCosmeticById } from '../../../../server/src/shared/season-cosmetics';

export function worldCoverSource(id?: string | null, original = false) {
  const item = seasonCosmeticById(id);
  return item?.kind === 'cover' ? '/assets/worlds/' + item.id + (original ? '-original.webp' : '-1536.webp') : undefined;
}
export function worldCoverSrcSet(id?: string | null) {
  const item = seasonCosmeticById(id);
  return item?.kind === 'cover' ? `/assets/worlds/${item.id}-768.webp 768w, /assets/worlds/${item.id}-1536.webp 1536w` : undefined;
}
