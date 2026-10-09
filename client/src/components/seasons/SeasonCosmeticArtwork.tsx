import type { ComponentProps } from 'react';
import { seasonCosmeticByAsset, seasonCosmeticById } from '../../../../server/src/shared/season-cosmetics';
import { useMotionEnabled } from '../../hooks/useMotionEnabled';
import { SeasonCosmeticImage } from './SeasonCosmeticImage';

export function SeasonCosmeticArtwork(props: ComponentProps<typeof SeasonCosmeticImage>) {
  const enabled = useMotionEnabled();
  return <SeasonCosmeticImage {...props} motionAllowed={enabled} />;
}

export function SeasonTitleEmblem({ id, asset }: { id?: string; asset?: string | null }) {
  const item = seasonCosmeticById(id) || seasonCosmeticByAsset(asset);
  return item?.kind === 'title' ? <SeasonCosmeticArtwork id={item.id} className="season-title-emblem" motion="off" size={28} /> : null;
}
