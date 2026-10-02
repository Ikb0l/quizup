import { useEffect, useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuthStore } from '../../stores/authStore';
import { useProgressionStore } from '../../stores/progressionStore';
import type { AchievementDefinition, AchievementItem, ProgressionSection } from '../../shared/types/progression';
import { SocialDialog } from '../social/SocialUI';
import { AchievementMedal, LevelBar } from './ProgressionUI';
import { achievementLabel, localized } from './presentation';
import { ProgressionPreferencesPanel } from './ProgressionSurfaces';
import { AwardRevealDialog } from './AwardReveal';
import { presentAchievement } from './awardPresentation';
import { AwardStage } from './AwardStage';
import '../../styles/profile-progression.css';
import '../../styles/profile-awards.css';

function ProfileProgressionLink({ section, onOpen, children }: { section: ProgressionSection; onOpen?: (section: ProgressionSection) => void; children: ReactNode }) {
  return onOpen ? <button className="profile-progress-link" type="button" onClick={() => onOpen(section)}>{children}</button>
    : <a className="profile-progress-link" href={section === 'journey' ? '#/progression' : '#/progression/' + section}>{children}</a>;
}

function medalTier(item: AchievementDefinition, definitions: AchievementDefinition[]) {
  return Math.max(1, definitions.filter(definition => definition.family === item.family).sort((a, b) => a.threshold - b.threshold).findIndex(definition => definition.id === item.id) + 1);
}

/** Owned profile only: presentation never equips a medal or changes visibility. */
export function ProfileProgression({ onOpen, onOpenPlay }: { onOpen?: (section: ProgressionSection) => void; onOpenPlay?: () => void }) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const viewerId = useAuthStore(state => state.user?.userId);
  const store = useProgressionStore();
  const { ownerId, snapshot, loadCollection } = store;
  const ownerMatches = !!viewerId && ownerId === viewerId;
  const enabled = ownerMatches && snapshot?.enabled;
  const [detailState, setDetailState] = useState<{ id: string; generation: number } | null>(null);
  const [preferencesGeneration, setPreferencesGeneration] = useState<number | null>(null);
  const [replayingId, setReplayingId] = useState<string | null>(null);

  useEffect(() => { if (enabled) void loadCollection('achievements'); }, [enabled, ownerId, loadCollection]);

  if (!ownerMatches) return null;
  if (!snapshot) return store.error ? <section className="profile-progression profile-progression--status"><p role="alert">{t('progression.loadError')}</p><button type="button" className="profile-progress-link" onClick={() => void store.refresh()}>{t('common.retry')}</button></section>
    : store.loading ? <section className="profile-progression profile-progression--status"><p role="status">{t('common.loading')}</p></section> : null;
  if (!snapshot.enabled) return null;

  const definitions = store.catalogue?.achievements || [];
  const byId = new Map([...store.achievements, ...snapshot.featured].map(item => [item.id, item]));
  const earned = [...byId.values()].filter(item => item.earned);
  const featured = snapshot.selections.showcaseIds.map(key => byId.get(key)).filter((item): item is AchievementItem => !!item?.earned);
  const selectedIds = new Set(featured.map(item => item.id));
  const recent = earned.filter(item => !selectedIds.has(item.id)).sort((a, b) => Date.parse(b.earnedAt || '1970-01-01') - Date.parse(a.earnedAt || '1970-01-01')).slice(0, Math.max(3, 6 - featured.length));
  const firstDefinition = definitions.find(item => item.family === 'first_completion') || definitions[0];
  const first = firstDefinition && (byId.get(firstDefinition.id) || { ...firstDefinition, progress: 0, earned: false, earnedAt: null, featured: false });
  const detailId = detailState?.generation === store.generation ? detailState.id : null;
  const detail = detailId ? byId.get(detailId) || (first?.id === detailId ? first : undefined) : null;
  const showcaseAudience = snapshot.preferences.showPublicProgression ? 'public' : 'friends';
  const collectionAudience = snapshot.preferences.achievementCollectionVisibility === 'private' ? 'private'
    : snapshot.preferences.showPublicProgression ? snapshot.preferences.achievementCollectionVisibility : 'friends';
  const openDetail = (item: AchievementItem) => setDetailState({ id: item.id, generation: store.generation });
  const renderMedal = (item: AchievementItem) => <button className="profile-achievement" data-featured={selectedIds.has(item.id) || undefined} type="button" key={item.id} onClick={() => openDetail(item)}>
    <AchievementMedal family={item.family} tier={medalTier(item, definitions)} size={94} earned />
    <span><strong>{achievementLabel(item, i18n.language)}</strong>{selectedIds.has(item.id) ? <small className="profile-awards-featured">{t('progression.profileGallery.featured')}</small> : item.earnedAt && <small>{new Date(item.earnedAt).toLocaleDateString(i18n.language, { day: 'numeric', month: i18n.language.startsWith('uz') ? 'numeric' : 'short' })}</small>}</span>
  </button>;

  return <section className="profile-progression" aria-labelledby={id}>
    <div className="profile-achievements">
      <header className="profile-achievements-heading"><div><h2 id={id}>{t('progression.achievements')}</h2>{store.loaded.achievements && !store.cursors.achievements && <span>{t('progression.profileEarnedCount', { count: earned.length })}</span>}</div><ProfileProgressionLink section="achievements" onOpen={onOpen}>{t('progression.profileCollection')}</ProfileProgressionLink></header>

      {(featured.length > 0 || recent.length > 0) && <div className="profile-achievement-display profile-awards-gallery">{[...featured, ...recent].map(renderMedal)}</div>}
      {!featured.length && earned.length > 0 && <p className="profile-showcase-hint">{t('progression.profileShowcaseHint')} <ProfileProgressionLink section="rewards" onOpen={onOpen}>{t('progression.profileManageShowcase')}</ProfileProgressionLink></p>}

      {store.loaded.achievements && !store.collectionErrors.achievements && !store.cursors.achievements && !earned.length && first && <div className="profile-first-achievement">
        <button type="button" className="profile-first-achievement__medal" aria-label={achievementLabel(first, i18n.language)} onClick={() => openDetail(first)}><AchievementMedal family={first.family} tier={medalTier(first, definitions)} size={78} earned={false} /></button>
        <div><span className="profile-first-achievement__caption">{t('progression.profileFirst')}</span><h3>{localized(first.name, i18n.language)}</h3><p>{t('progression.collectionGoals.' + first.family, { count: first.threshold, defaultValue: localized(first.description, i18n.language) })}</p><div className="profile-first-achievement__actions">{onOpenPlay && <button type="button" className="profile-progress-link" onClick={onOpenPlay}>{t('progression.profileBegin')}</button>}<button type="button" className="profile-progress-link" onClick={() => openDetail(first)}>{t('progression.exactRequirements')}</button></div></div>
      </div>}

      {store.collectionLoading.achievements && <p className="profile-progress-status" role="status">{t('common.loading')}</p>}
      {store.collectionErrors.achievements && <p className="profile-progress-status" role="alert">{t('progression.loadError')} <button type="button" className="profile-progress-link" onClick={() => void loadCollection('achievements')}>{t('common.retry')}</button></p>}
      {store.cursors.achievements && <button type="button" className="profile-progress-link" disabled={store.collectionLoading.achievements} onClick={() => void loadCollection('achievements', true)}>{t('social.loadMore')}</button>}
      <div className="profile-awards-visibility">
        <div><p>{t('progression.profileGallery.featured')} <span>{t('progression.visibility.' + showcaseAudience)}</span></p><p>{t('progression.profileGallery.collection')} <span>{t('progression.visibility.' + collectionAudience)}</span></p></div>
        <button type="button" className="profile-progress-link" onClick={() => setPreferencesGeneration(store.generation)}>{t('progression.profileGallery.changeVisibility')}</button>
      </div>
    </div>

    <div className="profile-progress-rail">
      <LevelBar progress={snapshot.overall} compact />
      <nav className="profile-progress-actions" aria-label={t('progression.yourProgress')}>
        <ProfileProgressionLink section="journey" onOpen={onOpen}>{t('progression.profileJourney')}</ProfileProgressionLink>
        <ProfileProgressionLink section="rewards" onOpen={onOpen}>{t('progression.profileCustomize')}</ProfileProgressionLink>
      </nav>
      {snapshot.status !== 'ready' && <p className="profile-progress-status" role="status">{t(snapshot.status === 'review_required' ? 'progression.receiptStates.review_required' : 'progression.pendingCount', { count: snapshot.pendingCount })}</p>}
      {store.error && <p className="profile-progress-status" role="alert">{t('progression.loadError')} <button type="button" className="profile-progress-link" onClick={() => void store.refresh()}>{t('common.retry')}</button></p>}
    </div>

    {preferencesGeneration === store.generation && <SocialDialog title={t('progression.privacyAndPresentation')} onClose={() => setPreferencesGeneration(null)}><ProgressionPreferencesPanel /></SocialDialog>}

    {detail && <SocialDialog title={achievementLabel(detail, i18n.language)} onClose={() => setDetailState(null)}>
      <div className="profile-award-detail"><AwardStage><AchievementMedal family={detail.family} tier={medalTier(detail, definitions)} earned={detail.earned} size={196} /></AwardStage><strong>{t(detail.earned ? 'progression.earned' : 'progression.locked')}</strong>{detail.earnedAt && <p>{t('progression.earnedOn', { date: new Date(detail.earnedAt).toLocaleDateString(i18n.language) })}</p>}{detail.earned && <button className="award-replay" type="button" onClick={() => setReplayingId(detail.id)}>{t('progression.reveal.replay')}</button>}</div>
      <div className="profile-award-requirements"><h3>{t('progression.exactRequirements')}</h3><p>{t('progression.criteria.' + detail.family, { defaultValue: localized(detail.description, i18n.language) })}</p></div>
      {detail.earned ? <div className="profile-award-detail__actions"><ProfileProgressionLink section="rewards" onOpen={onOpen ? section => { setDetailState(null); onOpen(section); } : undefined}>{t('progression.profileManageShowcase')}</ProfileProgressionLink></div> : onOpenPlay && <div className="profile-award-detail__actions"><button type="button" className="profile-progress-link" onClick={() => { setDetailState(null); onOpenPlay(); }}>{t('progression.profileBegin')}</button></div>}
    </SocialDialog>}
    {detail?.earned && replayingId === detail.id && <AwardRevealDialog awards={[presentAchievement(detail, store.catalogue)]} owner onClose={() => setReplayingId(null)} />}
  </section>;
}
