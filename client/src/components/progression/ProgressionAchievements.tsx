import { useState, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { useProgressionStore } from '../../stores/progressionStore';
import type { AchievementDefinition, AchievementItem } from '../../shared/types/progression';
import { SocialDialog } from '../social/SocialUI';
import { CheckIcon, SearchIcon } from '../ui/Icons';
import { achievementLabel, achievementTier, localized, number } from './presentation';
import { AchievementMedal, RewardArtwork } from './ProgressionUI';
import { AwardStage } from './AwardStage';
import { AwardRevealDialog } from './AwardReveal';
import { presentAchievement } from './awardPresentation';
import '../../styles/progression-achievements.css';

function achievementGoal(item: AchievementDefinition, language: string, t: TFunction) {
  return t('progression.collectionGoals.' + item.family, { count: item.threshold, defaultValue: localized(item.description, language) });
}

function AchievementCollectionStatus() {
  const { t } = useTranslation();
  const store = useProgressionStore();
  return <div className="xp-awards-status">
    {store.collectionErrors.achievements && <p className="progression-notice" data-feedback="notice" role="alert">{t('progression.loadError')} <button className="duel-text-button" onClick={() => void store.loadCollection('achievements')}>{t('common.retry')}</button></p>}
    {store.collectionLoading.achievements && <p role="status" className="progression-muted">{t('common.loading')}</p>}
    {store.cursors.achievements && <button className="duel-text-button" disabled={store.collectionLoading.achievements} onClick={() => void store.loadCollection('achievements', true)}>{t('social.loadMore')}</button>}
  </div>;
}

export function AchievementDetail({ item, owner = false, onClose, onSelect }: { item: AchievementItem; owner?: boolean; onClose: () => void; onSelect?: (id: string) => void }) {
  const { t, i18n } = useTranslation();
  const store = useProgressionStore();
  const definitions = store.catalogue?.achievements.filter(definition => definition.family === item.family);
  const [replayingId, setReplayingId] = useState<string | null>(null);
  const tiers = (definitions?.length ? definitions : [item]).slice().sort((a, b) => a.threshold - b.threshold);
  const selected = store.snapshot?.selections.showcaseIds || [];
  const featured = selected.includes(item.id);
  const tierIndex = achievementTier(item, tiers);
  const progress = Math.min(item.progress, item.threshold);
  const ratio = Math.min(100, Math.max(0, progress / Math.max(1, item.threshold) * 100));
  const label = achievementLabel(item, i18n.language);

  return <SocialDialog title={label} onClose={onClose} busy={owner && store.saving} footer={owner && item.earned && <button className="duel-button duel-button--wide progression-primary" disabled={store.saving || (!featured && selected.length >= 3)} onClick={() => {
    if (!store.snapshot) return;
    void store.save({ selections: { ...store.snapshot.selections, showcaseIds: featured ? selected.filter(id => id !== item.id) : [...selected, item.id] } });
  }}>{t(featured ? 'progression.unfeature' : selected.length >= 3 ? 'progression.showcaseFull' : 'progression.feature')}</button>}>
    <div className={'xp-award-detail' + (item.earned ? ' is-earned' : '')}>
      <div className="xp-award-detail__stage">
        <span className="xp-award-detail__family">{t('progression.families.' + item.family)}</span>
        <AwardStage><AchievementMedal family={item.family} tier={tierIndex} earned={item.earned} size="detail" /></AwardStage>
        <span className="xp-award-detail__tier">{t('progression.collectionTier', { tier: tierIndex })}</span>
      </div>
      <p className="xp-award-detail__description">{achievementGoal(item, i18n.language, t)}</p>
      {item.earned ? <div className="xp-award-detail__earned"><CheckIcon size={17} /><strong>{t('progression.earned')}</strong>{item.earnedAt && <span>{t('progression.earnedOn', { date: new Date(item.earnedAt).toLocaleDateString(i18n.language, { day: 'numeric', month: i18n.language.startsWith('uz') ? 'numeric' : 'short', year: 'numeric' }) })}</span>}</div> : <div className="xp-award-detail__progress">
        <div><span>{t('progression.filters.progress')}</span><strong>{t('progression.progressCount', { progress: number(progress, i18n.language), total: number(item.threshold, i18n.language) })}</strong></div>
        <div className="xp-awards-meter" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={item.threshold} aria-valuenow={progress}><span style={{ width: ratio + '%' }} /></div>
      </div>}
      {owner && featured && <p className="xp-award-detail__featured">{t('progression.collectionFeatured')}</p>}
      {item.earned && <button className="award-replay xp-award-detail__replay" type="button" onClick={() => setReplayingId(item.id)}>{t('progression.reveal.replay')}</button>}
    </div>

    <section className="xp-award-requirements"><h3>{t('progression.exactRequirements')}</h3><p>{t('progression.criteria.' + item.family)}</p></section>
    <section className="xp-award-tiers"><h3>{t('progression.allTiers')}</h3><ol>{tiers.map((tier, index) => {
      const earned = owner ? store.achievements.find(value => value.id === tier.id)?.earned : tier.id === item.id ? item.earned : undefined;
      const current = tier.id === item.id;
      const contents = <><AchievementMedal family={item.family} tier={index + 1} earned={earned === true} size="browse" /><span className="xp-award-tiers__copy"><span className="xp-award-tiers__number">{t('progression.collectionTier', { tier: index + 1 })}</span><strong>{achievementLabel(tier, i18n.language)}</strong><small>{achievementGoal(tier, i18n.language, t)}</small></span>{earned && <span className="xp-award-tiers__check" aria-label={t('progression.earned')}><CheckIcon size={18} /></span>}</>;
      return <li className={current ? 'is-current' : ''} key={tier.id}>{onSelect ? <button type="button" aria-current={current ? 'true' : undefined} onClick={() => onSelect(tier.id)}>{contents}</button> : <div>{contents}</div>}</li>;
    })}</ol></section>

    {!!item.rewardIds.length && <section className="xp-award-rewards"><h3>{t('progression.rewards')}</h3>{item.rewardIds.map(id => {
      const reward = store.catalogue?.rewards.find(value => value.id === id);
      return reward ? <div className={'xp-award-rewards__item xp-award-rewards__item--' + reward.kind} key={id}><RewardArtwork reward={reward} size="browse" /><span><small>{t('progression.rewardKinds.' + reward.kind)}</small><strong>{localized(reward.name, i18n.language)}</strong></span></div> : null;
    })}</section>}
    {owner && <p className="xp-award-disclosure">{t('progression.showcaseDisclosure')}</p>}
    {store.saveError && owner && <p className="progression-notice" data-feedback="notice" role="alert">{t('progression.saveErrors.' + store.saveError)}</p>}
    {item.earned && replayingId === item.id && <AwardRevealDialog awards={[presentAchievement(item, store.catalogue)]} owner={owner} onClose={() => setReplayingId(null)} />}
  </SocialDialog>;
}

export function Achievements() {
  const { t, i18n } = useTranslation();
  const store = useProgressionStore();
  const [filter, setFilter] = useState<'all' | 'earned' | 'progress'>('all');
  const [search, setSearch] = useState('');
  const [family, setFamily] = useState('');
  const [detailId, setDetailId] = useState<string | null>(null);
  const families = [...new Set(store.catalogue?.achievements.map(item => item.family))];
  const earned = store.achievements.filter(item => item.earned).length;
  const total = store.catalogue?.achievements.length || 0;
  const normalizedSearch = search.trim().toLocaleLowerCase(i18n.language);
  const groups = families.map(id => ({ id, allTiers: store.achievements.filter(item => item.family === id).sort((a, b) => a.threshold - b.threshold) }))
    .filter(group => (!family || group.id === family) && (!normalizedSearch || [t('progression.families.' + group.id), ...group.allTiers.map(item => achievementLabel(item, i18n.language) + ' ' + achievementGoal(item, i18n.language, t) + ' ' + localized(item.description, i18n.language))].some(value => value.toLocaleLowerCase(i18n.language).includes(normalizedSearch))))
    .map(group => ({ ...group, tiers: group.allTiers.filter(item => filter === 'all' || (filter === 'earned' ? item.earned : !item.earned)) }))
    .filter(group => group.tiers.length);
  const detail = store.achievements.find(item => item.id === detailId);
  const clearFilters = () => { setSearch(''); setFamily(''); setFilter('all'); };

  return <section className="xp-awards" aria-label={t('progression.achievements')}>
    <header className="xp-awards-summary">
      <div className="xp-awards-summary__copy"><h2>{t('progression.collectionTitle')}</h2><p>{t('progression.collectionHint')}</p></div>
      <div className="xp-awards-summary__count" aria-hidden="true"><strong>{number(earned, i18n.language)}</strong><span>/ {number(total, i18n.language)}</span></div>
      <div className="xp-awards-summary__track" aria-hidden="true">{Array.from({ length: total }, (_, index) => <span key={index} className={index < earned ? 'is-earned' : ''} />)}</div>
      <p className="xp-awards-summary__caption" role="status">{t('progression.awardCount', { earned, total })}{earned === total && total > 0 && <span><CheckIcon size={14} />{t('progression.collectionComplete')}</span>}</p>
    </header>

    <div className="xp-awards-tools">
      <div className="xp-awards-filters" role="group" aria-label={t('progression.filterAchievements')}>{(['all', 'earned', 'progress'] as const).map(value => <button key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}>{t('progression.filters.' + value)}{value === 'earned' && <span aria-hidden="true">{earned}</span>}</button>)}</div>
      <div className="xp-awards-search"><SearchIcon size={18} /><label className="xp-awards-sr-only" htmlFor="progression-achievement-search">{t('progression.searchAchievements')}</label><input id="progression-achievement-search" type="search" placeholder={t('progression.searchAchievements')} value={search} onChange={event => setSearch(event.target.value)} /></div>
      <label className="xp-awards-family"><span className="xp-awards-sr-only">{t('progression.family')}</span><select value={family} onChange={event => setFamily(event.target.value)}><option value="">{t('progression.allFamilies')}</option>{families.map(id => <option key={id} value={id}>{t('progression.families.' + id)}</option>)}</select></label>
    </div>

    <div className="xp-awards-grid">{groups.map((group, index) => {
      const next = group.tiers.find(item => !item.earned) || group.tiers[group.tiers.length - 1];
      const tierIndex = group.allTiers.findIndex(item => item.id === next.id) + 1;
      const earnedTiers = group.allTiers.filter(item => item.earned).length;
      const featured = group.allTiers.some(item => store.snapshot?.selections.showcaseIds.includes(item.id));
      const progress = Math.min(next.progress, next.threshold);
      return <button key={group.id} className={'progression-achievement-card xp-medal-card' + (next.earned ? ' is-earned' : '') + (earnedTiers > 0 ? ' has-earned' : '')} style={{ '--award-delay': Math.min(index, 7) * 35 + 'ms' } as CSSProperties} onClick={() => setDetailId(next.id)}>
        <span className="xp-medal-card__stage" data-family={group.id}><span className="xp-medal-card__edition">{String(families.indexOf(group.id) + 1).padStart(2, '0')}</span>{featured && <span className="xp-medal-card__featured" aria-label={t('progression.collectionFeatured')}><CheckIcon size={13} /></span>}<AchievementMedal family={group.id} tier={tierIndex} earned={next.earned} size="browse" /><span className="xp-medal-card__tier">{t('progression.collectionTier', { tier: tierIndex })}</span></span>
        <span className="xp-medal-card__body"><strong>{t('progression.families.' + group.id)}</strong><span className="xp-medal-card__description">{achievementGoal(next, i18n.language, t)}</span></span>
        <span className="xp-medal-card__footer"><span className="xp-medal-card__progress"><span>{t(next.earned ? 'progression.earned' : 'progression.progressCount', { progress: number(progress, i18n.language), total: number(next.threshold, i18n.language) })}</span>{next.earned && <CheckIcon size={15} />}</span><span className="xp-awards-meter" aria-hidden="true"><span style={{ width: Math.min(100, Math.max(0, progress / Math.max(1, next.threshold) * 100)) + '%' }} /></span><span className="xp-medal-card__tiers"><span aria-hidden="true">{group.allTiers.map(tier => <i key={tier.id} className={tier.earned ? 'is-earned' : ''} />)}</span><small>{t('progression.tierCount', { earned: earnedTiers, total: group.allTiers.length })}</small></span></span>
      </button>;
    })}</div>
    {!groups.length && store.loaded.achievements && <div className="xp-awards-empty"><p>{t('progression.noMatchingAchievements')}</p>{(search || family || filter !== 'all') && <button className="duel-text-button" onClick={clearFilters}>{t('progression.collectionClear')}</button>}</div>}
    <AchievementCollectionStatus />
    {detail && <AchievementDetail item={detail} owner onSelect={setDetailId} onClose={() => setDetailId(null)} />}
  </section>;
}
