import type { MmrChange, RankTierInfo } from '../../shared/types/game';

/** Only an accepted global rating change can announce a global rank promotion. */
export function confirmedRankPromotion(change: MmrChange | undefined, tiers: RankTierInfo[]): RankTierInfo | null {
  if (!change || change.updateFailed || !Number.isFinite(change.globalOldMmr) || !Number.isFinite(change.globalNewMmr)) return null;
  const before = change.globalOldMmr!, after = change.globalNewMmr!;
  if (after <= before || change.globalChange != null && change.globalChange !== after - before) return null;
  const previous = tiers.find(tier => before >= tier.minMmr && before <= tier.maxMmr);
  const next = tiers.find(tier => after >= tier.minMmr && after <= tier.maxMmr);
  return previous && next && next.minMmr > previous.minMmr && next.tierKey === change.newRankTier ? next : null;
}
