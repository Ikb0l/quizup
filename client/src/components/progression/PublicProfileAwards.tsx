import { createContext, useContext, useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuthStore } from '../../stores/authStore';
import { useProgressionStore } from '../../stores/progressionStore';
import type { AchievementItem } from '../../shared/types/progression';
import { AchievementDetail } from './ProgressionAchievements';
import { AchievementMedal } from './ProgressionUI';
import { achievementLabel } from './presentation';
import '../../styles/public-profile-awards.css';

interface AwardContext {
  items: AchievementItem[];
  selected: AchievementItem | undefined;
  ribbonId: string;
  select: (id: string) => void;
  open: () => void;
  tier: (item: AchievementItem) => number;
}
const PublicAwardsContext = createContext<AwardContext | null>(null);

/** Uses only the server's visible, earned showcase; private collection data is never consulted. */
export function PublicProfileAwardsProvider({ userId, children }: { userId: string; children: ReactNode }) {
  const viewerId = useAuthStore(state => state.user?.userId);
  const store = useProgressionStore();
  const identity = store.publicPlayers[userId + ':identity'];
  const ribbonId = useId();
  const [selection, setSelection] = useState<{ id: string; userId: string; generation: number } | null>(null);
  const [opened, setOpened] = useState<{ id: string; userId: string; generation: number; revision: number } | null>(null);
  const visible = !!viewerId && store.ownerId === viewerId && identity?.userId === userId && identity.enabled && identity.visible;
  const items = visible ? [...new Map(identity.featured.filter(item => item.earned).map(item => [item.id, item])).values()].slice(0, 3) : [];
  const selected = (selection?.userId === userId && selection.generation === store.generation ? items.find(item => item.id === selection.id) : undefined) || items[0];
  const detail = opened?.userId === userId && opened.generation === store.generation && opened.revision === store.publicRevision ? items.find(item => item.id === opened.id) : undefined;
  const tier = (item: AchievementItem) => Math.max(1, (store.catalogue?.achievements.filter(value => value.family === item.family).sort((a, b) => a.threshold - b.threshold).findIndex(value => value.id === item.id) ?? 0) + 1);
  return <PublicAwardsContext.Provider value={{ items, selected, ribbonId, tier,
    select: id => setSelection({ id, userId, generation: store.generation }),
    open: () => { if (selected) setOpened({ id: selected.id, userId, generation: store.generation, revision: store.publicRevision }); },
  }}>
    {children}
    {detail && <AchievementDetail item={detail} onClose={() => setOpened(null)} />}
  </PublicAwardsContext.Provider>;
}

/** Two presentation slots share one selected earned award without changing the saved showcase. */
export function PublicProfileAwards({ variant }: { variant: 'portrait' | 'ribbons' }) {
  const { t, i18n } = useTranslation();
  const awards = useContext(PublicAwardsContext);
  if (!awards?.selected) return null;
  if (variant === 'portrait') return <span className="public-profile-awards public-profile-awards--portrait" role="group" aria-label={t('progression.featured')}>
    {awards.items.map((item, index) => <button type="button" className="public-profile-awards__pin" data-slot={index + 1} key={item.id} aria-label={achievementLabel(item, i18n.language)} aria-pressed={awards.selected?.id === item.id} aria-controls={awards.ribbonId} onClick={() => awards.select(item.id)}>
      <AchievementMedal family={item.family} tier={awards.tier(item)} earned size={54} compact />
    </button>)}
  </span>;
  const item = awards.selected;
  return <div className="public-profile-awards public-profile-awards--ribbons" id={awards.ribbonId}>
    <button type="button" className="public-profile-awards__ribbon" onClick={awards.open} aria-label={achievementLabel(item, i18n.language)}>
      <span className="public-profile-awards__ribbon-name"><bdi dir="auto">{achievementLabel(item, i18n.language)}</bdi></span>
      <span className="public-profile-awards__ribbon-date">{item.earnedAt ? t('progression.earnedOn', { date: new Date(item.earnedAt).toLocaleDateString(i18n.language, { day: 'numeric', month: i18n.language.startsWith('uz') ? 'numeric' : 'short', year: 'numeric' }) }) : t('progression.earned')}</span>
    </button>
  </div>;
}
