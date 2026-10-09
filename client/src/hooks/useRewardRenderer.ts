import { useEffect } from 'react';
import { useProgressionStore } from '../stores/progressionStore';
import { safeCoverId, safeFrameId } from '../components/progression/presentation';
import type { RewardItem } from '../shared/types/progression';

/** Stable inventory identities can share an installed renderer without sharing ownership. */
export function resolveRewardRenderer(id: string | null | undefined, kind: 'frame' | 'cover', rewards: RewardItem[]) {
  const definition = rewards.find(reward => reward.kind === kind && reward.instanceId === id);
  const value = definition?.id || id;
  return kind === 'frame' ? safeFrameId(value) : safeCoverId(value);
}
export function useRewardRenderer(id: string | null | undefined, kind: 'frame' | 'cover') {
  const rewards = useProgressionStore(state => state.rewards);
  const ownerId = useProgressionStore(state => state.ownerId);
  const identity = useProgressionStore(state => state.ownerId ? state.publicPlayers[state.ownerId + ':identity'] : null);
  const fetchIdentity = useProgressionStore(state => state.publicPlayer);
  const publicRevision = useProgressionStore(state => state.publicRevision);
  const publicItem = kind === 'frame' ? identity?.frame : identity?.cover;
  const renderer = resolveRewardRenderer(id, kind, publicItem ? [...rewards, publicItem] : rewards);
  // An equipped item can be outside the first Collection page after many seasons.
  useEffect(() => { if (ownerId && id?.startsWith('season:') && !renderer) void fetchIdentity(ownerId); }, [id, ownerId, renderer, publicRevision, fetchIdentity]);
  return renderer;
}
export const hasPermanentSelections = (selections?: { titleId: string | null; frameId: string | null; coverId: string | null } | null) => !!selections && [selections.titleId, selections.frameId, selections.coverId].some(id => id?.startsWith('season:'));
