import { preloadProfileImages } from '../hooks/useProfileImage';
import { progressionCoverSource } from '../components/progression/assets';
import { worldCoverSource } from '../components/progression/worldCoverAssets';
import { seasonRewardSource } from '../components/progression/seasonRewardAssets';
import { frameArtworkSource } from '../components/progression/frameArtworkAssets';
import { useProgressionStore } from '../stores/progressionStore';
import { usePlayerProfileStore } from '../stores/playerProfileStore';
import { prefetchScreen } from './screen-loaders';
import { canPrefetch } from './preload';

/** One selected player, with account-scoped requests shared by the destination. */
export function prefetchPlayerProfile(userId: string) {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (document.hidden || !canPrefetch(connection)) return;
  const progression = useProgressionStore.getState();
  if (!progression.ownerId) return;
  prefetchScreen('player');
  const profileRequest = usePlayerProfileStore.getState().fetch(userId);
  const identityRequest = !progression.publicPlayers[userId + ':identity'] ? progression.publicPlayer(userId) : Promise.resolve();
  void Promise.all([profileRequest, identityRequest]).then(() => {
    const state = usePlayerProfileStore.getState(), current = useProgressionStore.getState();
    if (state.userId !== userId || state.ownerId !== progression.ownerId || current.ownerId !== progression.ownerId
      || current.publicRevision !== progression.publicRevision || !state.player || document.hidden) return;
    const identity = current.publicPlayers[userId + ':identity'];
    const cover = identity?.visible ? identity.cover?.id : null;
    const frame = identity?.visible ? identity.frame?.id : null;
    const title = identity?.visible ? identity.title?.id : null;
    // Match the destination's actual image variants; do not queue hidden fallbacks.
    preloadProfileImages([
      state.player.avatarUrl,
      cover ? worldCoverSource(cover, true) || progressionCoverSource(cover) : state.player.customCoverUrl,
      frame ? seasonRewardSource(frame) || frameArtworkSource('/assets/progression/' + frame + '.svg') : undefined,
      seasonRewardSource(title, true),
    ]);
  });
}

export function playerProfileIntent(userId: string) {
  const prepare = () => prefetchPlayerProfile(userId);
  return { onPointerEnter: prepare, onPointerDown: prepare, onFocus: prepare };
}
