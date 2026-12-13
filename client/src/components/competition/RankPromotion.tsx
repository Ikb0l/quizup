import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useRankStore } from '../../stores/rankStore';
import type { MmrChange } from '../../shared/types/game';
import { confirmedRankPromotion } from '../../lib/ranks/promotion';
import { RankArtwork } from './RankArtwork';

export function RankPromotion({ change, matchId, ownerId }: { change?: MmrChange; matchId: string; ownerId: string }) {
  const { t, i18n } = useTranslation();
  const { tiers, lastFetched, fetchRankTiers } = useRankStore();
  useEffect(() => { void fetchRankTiers(); }, [fetchRankTiers]);
  const tier = lastFetched != null ? confirmedRankPromotion(change, tiers) : null;
  if (!tier) return null;
  const before = tiers.find(item => change!.globalOldMmr! >= item.minMmr && change!.globalOldMmr! <= item.maxMmr);
  return <section className="rank-promotion" role="status" aria-label={t('notifications.rankUp')}>
    <RankArtwork key={ownerId + ':' + matchId + ':' + tier.tierKey} tier={tier.tierKey} asset={tier.iconUrl} motion="reveal" />
    <div><span>{t('notifications.rankUp')}{before && <> · {before.name} →</>}</span><strong>{tier.name}</strong><small>{change!.globalNewMmr!.toLocaleString(i18n.language)} MMR</small></div>
  </section>;
}
