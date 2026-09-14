import type { SyntheticEvent } from 'react';
import { safeCoverId } from './presentation';

const coverArtwork: Record<string, string> = {
  constellation: '/assets/progression/cover-constellation.webp',
  open_library: '/assets/progression/cover-open-library.webp',
  night_library: '/assets/progression/cover-night-library.webp',
};

/** Asset URLs stay local and allowlisted independently of catalogue copy. */
export function progressionCoverSource(id?: string | null) {
  const safeId = safeCoverId(id);
  return safeId ? coverArtwork[safeId] : undefined;
}

/** Keep an earned cover visible if an image has not reached a client cache yet. */
export function handleProgressionCoverError(event: SyntheticEvent<HTMLImageElement>, id?: string | null) {
  const image = event.currentTarget;
  const safeId = safeCoverId(id);
  if (safeId && !image.src.endsWith('/' + safeId + '.svg')) {
    image.src = '/assets/progression/' + safeId + '.svg';
  } else {
    image.hidden = true;
  }
}
