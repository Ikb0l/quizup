import { seasonCosmeticById } from '../../../../server/src/shared/season-cosmetics';
import type { SyntheticEvent } from 'react';
import { safeCoverId } from './presentation';
import { EXTRA_COVER_IDS } from './cosmeticAssets';
import originalCoverWidths from './originalCoverWidths.json';

const coverArtwork: Record<string, string> = {
  ...Object.fromEntries(EXTRA_COVER_IDS.map(id => [id, `/assets/progression/cover-${id}-1536.webp`])),
  constellation: '/assets/progression/cover-constellation.webp',
  open_library: '/assets/progression/cover-open-library.webp',
  night_library: '/assets/progression/cover-night-library.webp',
};

export function progressionCoverSrcSet(id?: string | null) {
  return id && (EXTRA_COVER_IDS as readonly string[]).includes(id)
    ? `/assets/progression/cover-${id}-768.webp 768w, /assets/progression/cover-${id}-1536.webp 1536w`
    : undefined;
}

/** Asset URLs stay local and allowlisted independently of catalogue copy. */
export function progressionCoverSource(id?: string | null, originalQuality = false) {
  const safeId = safeCoverId(id);
  if (originalQuality && safeId && safeId in originalCoverWidths) return `/assets/progression/cover-${safeId}-original.webp`;
  return safeId ? seasonCosmeticById(safeId)?.asset || coverArtwork[safeId] || '/assets/progression/' + safeId + '.svg' : undefined;
}

/** Keep an earned cover visible if an image has not reached a client cache yet. */
export function handleProgressionCoverError(event: SyntheticEvent<HTMLImageElement>, id?: string | null) {
  const image = event.currentTarget;
  const safeId = safeCoverId(id);
  if (seasonCosmeticById(safeId)) { image.hidden = true; return; }
  if (safeId && !image.src.endsWith('/' + safeId + '.svg')) {
    image.removeAttribute('srcset');
    image.src = '/assets/progression/' + safeId + '.svg';
  } else {
    image.hidden = true;
  }
}
