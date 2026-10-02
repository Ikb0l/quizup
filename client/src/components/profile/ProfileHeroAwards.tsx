import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuthStore } from '../../stores/authStore';
import { useProgressionStore } from '../../stores/progressionStore';
import { AchievementDetail } from '../progression/ProgressionAchievements';
import { ChevronRightIcon } from '../ui/Icons';
import { ProfileRibbon } from './ProfileRibbon';

/** The owner's ribbon browses earned awards; browsing never changes the saved showcase. */
export function ProfileHeroAwards({ animate = true }: { animate?: boolean }) {
  const { t, i18n } = useTranslation();
  const viewer = useAuthStore(state => state.user?.userId);
  const store = useProgressionStore();
  const id = useId();
  const [selection, setSelection] = useState<{ id: string; generation: number } | null>(null);
  const [opened, setOpened] = useState<{ id: string; generation: number } | null>(null);
  const allowed = !!viewer && store.ownerId === viewer && store.snapshot?.enabled;
  const snapshot = allowed ? store.snapshot : null;
  const featuredOrder = snapshot?.selections.showcaseIds || [];
  const items = snapshot ? [...new Map([...store.achievements, ...snapshot.featured].map(item => [item.id, item])).values()]
    .filter(item => item.earned)
    .sort((a, b) => {
      const aOrder = featuredOrder.indexOf(a.id), bOrder = featuredOrder.indexOf(b.id);
      return (aOrder < 0 ? featuredOrder.length : aOrder) - (bOrder < 0 ? featuredOrder.length : bOrder)
        || (b.earnedAt || '').localeCompare(a.earnedAt || '') || a.id.localeCompare(b.id);
    }) : [];
  const selected = (selection?.generation === store.generation ? items.find(item => item.id === selection.id) : null) || items[0];
  const detail = opened?.generation === store.generation ? items.find(item => item.id === opened.id) : null;
  if (!selected) return null;
  const index = items.indexOf(selected);
  const move = (direction: number) => setSelection({ id: items[(index + direction + items.length) % items.length].id, generation: store.generation });
  const partial = !store.loaded.achievements || !!store.cursors.achievements || store.collectionErrors.achievements;
  return <div className="profile-hero-awards" aria-label={t('progression.achievements')}>
    <div id={id}><ProfileRibbon item={selected} animate={animate} motionKey={store.ownerId + ':' + store.generation + ':' + selected.id} onOpen={() => setOpened({ id: selected.id, generation: store.generation })} /></div>
    <div className="profile-hero-awards__navigation">
      {items.length > 1 && <button type="button" className="profile-hero-awards__previous" aria-label={t('profileExperience.previousAward')} aria-controls={id} onClick={() => move(-1)}><ChevronRightIcon size={19} /></button>}
      <span className="profile-hero-awards__position" role="status" aria-label={t(partial ? 'profileExperience.loadedAwardPosition' : 'profileExperience.awardPosition', { index: index + 1, count: items.length })}>{(index + 1).toLocaleString(i18n.language)}<span aria-hidden="true"> / </span>{items.length.toLocaleString(i18n.language)}{partial && <span aria-hidden="true">+</span>}</span>
      {items.length > 1 && <button type="button" aria-label={t('profileExperience.nextAward')} aria-controls={id} onClick={() => move(1)}><ChevronRightIcon size={19} /></button>}
    </div>
    {detail && <AchievementDetail item={detail} owner onClose={() => setOpened(null)} />}
  </div>;
}
