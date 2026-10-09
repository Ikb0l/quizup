import { useTranslation } from 'react-i18next';
import type { RankTierInfo } from '../../shared/types/game';
import { RankArtwork } from './RankArtwork';
import { ChevronRightIcon } from '../ui/Icons';

export function RankGuide({ tiers, currentTier }: { tiers: RankTierInfo[]; currentTier?: string }) {
  const { t, i18n } = useTranslation();
  return <details className="rank-tier-guide">
    <summary>{t('competition.rankGuide')}<ChevronRightIcon size={17} aria-hidden="true" /></summary>
    <ol>{[...tiers].sort((a, b) => a.minMmr - b.minMmr).map(tier => <li key={tier.id} aria-current={tier.tierKey === currentTier ? 'true' : undefined}>
      <RankArtwork tier={tier.tierKey} asset={tier.iconUrl} motion="quiet" />
      <span><strong>{tier.name}</strong><small>{tier.minMmr.toLocaleString(i18n.language)}–{tier.maxMmr.toLocaleString(i18n.language)} MMR</small></span>
      {tier.tierKey === currentTier && <span className="rank-tier-guide__current">{t('season.you')}</span>}
    </li>)}</ol>
  </details>;
}
