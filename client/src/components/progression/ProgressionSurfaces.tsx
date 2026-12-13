import { SeasonTitleEmblem } from '../seasons/SeasonCosmeticArtwork';
import { hasPermanentSelections } from '../../hooks/useRewardRenderer';
import nakama from '../../shared/lib/nakama';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProgressionStore } from '../../stores/progressionStore';
import { useCategoryStore } from '../../stores/categoryStore';
import type { AchievementItem, ProgressionPreferences, TopicProgress } from '../../shared/types/progression';
import { achievementLabel, localized, number, resolveTopicProgress } from './presentation';
import { AchievementMedal, LevelBar, ProgressionIcon } from './ProgressionUI';
import { SocialDialog } from '../social/SocialUI';
import { AchievementDetail } from './ProgressionAchievements';
import '../../styles/progression-surfaces.css';
import '../../styles/profile-awards.css';

export function OwnerProgressionIdentity({ showLevel = true }: { showLevel?: boolean }) {
  const { t, i18n } = useTranslation();
  const snapshot = useProgressionStore(state => state.snapshot);
  const catalogue = useProgressionStore(state => state.catalogue);
  const rewards = useProgressionStore(state => state.rewards);
  const load = useProgressionStore(state => state.loadCollection);
  const ownerId = useProgressionStore(state => state.ownerId);
  const publicRevision = useProgressionStore(state => state.publicRevision);
  const ownIdentity = useProgressionStore(state => ownerId ? state.publicPlayers[ownerId + ':identity'] : null);
  const fetchIdentity = useProgressionStore(state => state.publicPlayer);
  const missingTitle = !!snapshot?.selections.titleId && !rewards.some(item => item.instanceId === snapshot.selections.titleId) && !catalogue?.rewards.some(item => item.id === snapshot.selections.titleId);
  useEffect(() => { if ((snapshot?.enabled || snapshot?.collectionEnabled) && ownerId && missingTitle) void fetchIdentity(ownerId); }, [snapshot?.enabled, snapshot?.collectionEnabled, ownerId, missingTitle, publicRevision, fetchIdentity]);
  useEffect(() => { if ((snapshot?.enabled || snapshot?.collectionEnabled) && snapshot.selections.titleId?.includes(':')) void load('rewards'); }, [snapshot?.enabled, snapshot?.collectionEnabled, snapshot?.selections.titleId, load]);
  if (!snapshot || !snapshot.enabled && !snapshot.collectionEnabled && !hasPermanentSelections(snapshot.selections)) return null;
  const owned = rewards.find(item => item.instanceId === snapshot.selections.titleId) || (ownIdentity?.title?.instanceId === snapshot.selections.titleId ? ownIdentity.title : undefined);
  const definition = owned || catalogue?.rewards.find(item => item.id === snapshot.selections.titleId);
  return <div className="progression-identity">{showLevel && snapshot.enabled && <span className="progression-level-chip">{t('progression.level', { level: snapshot.overall.level })}</span>}{definition && <span className="progression-title"><SeasonTitleEmblem id={definition.id} asset={definition.asset} /><bdi dir="auto">{localized(definition.name, i18n.language, owned?.topicName)}</bdi></span>}{snapshot.selections.titleId && !definition && <span className="progression-muted">{t('progression.titleLoading')}</span>}</div>;
}
export function ProgressionTopics({ onOpenTopic, onExploreTopics, items: provided }: { onOpenTopic: (id: string) => void; onExploreTopics?: () => void; items?: TopicProgress[] }) {
  const { t, i18n } = useTranslation();
  const store = useProgressionStore();
  const { loadCollection } = store;
  const [archived, setArchived] = useState(false);
  const [sort, setSort] = useState<'level' | 'name' | 'recent'>('level');
  useEffect(() => { if (!provided && store.snapshot?.enabled) void loadCollection('topics'); }, [provided, store.snapshot?.enabled, loadCollection]);
  if (!provided && !store.snapshot?.enabled) return null;
  const all = provided || store.topics;
  const archivedCount = all.filter(topic => topic.archived).length;
  const items = all.filter(topic => archived || !topic.archived).slice().sort((a, b) => sort === 'name' ? a.name.localeCompare(b.name, i18n.language) : sort === 'recent' ? Date.parse(b.lastActivityAt || '1970-01-01') - Date.parse(a.lastActivityAt || '1970-01-01') : b.progress.level - a.progress.level || b.progress.xp - a.progress.xp);
  const loaded = provided !== undefined || store.loaded.topics;
  return <section className="progression-topic-list progression-topic-tracks">
    <div className="progression-track-heading"><h2>{t('progression.topicProgress')}</h2>
      {all.length > 1 && <label className="progression-track-sort"><span className="sr-only">{t('progression.sortTopics')}</span><select value={sort} onChange={event => setSort(event.target.value as typeof sort)}><option value="level">{t('progression.sort.level')}</option><option value="recent">{t('progression.sort.recent')}</option><option value="name">{t('progression.sort.name')}</option></select></label>}
    </div>
    {archivedCount > 0 && <button className="progression-track-archive" aria-pressed={archived} onClick={() => setArchived(value => !value)}>{t(archived ? 'progression.surface.hideArchived' : 'progression.surface.showArchived', { count: archivedCount })}</button>}
    <ol className="progression-track-list">{items.map(topic => <li key={topic.topicId}>
      <div className="progression-track-name"><h3>{!topic.archived && topic.categoryKey ? <button onClick={() => onOpenTopic(topic.categoryKey!)}><bdi dir="auto">{topic.name}</bdi></button> : <bdi dir="auto">{topic.name}</bdi>}</h3><strong>{t('progression.level', { level: topic.progress.level })}</strong></div>
      <LevelBar progress={topic.progress} topic compact />
      {topic.archived && <small className="progression-muted">{t('progression.archivedTopic')}</small>}
    </li>)}</ol>
    {!items.length && loaded && (provided !== undefined || !store.collectionErrors.topics) && <div className="progression-topics-start"><p>{t(provided ? 'progression.surface.noPublicTopics' : 'progression.surface.startTopics')}</p>{!provided && <><small>{t('progression.surface.startTopicsHint')}</small>{onExploreTopics && <button className="duel-text-button" onClick={onExploreTopics}>{t('discovery.exploreTopics')}</button>}</>}</div>}
    {!provided && store.collectionErrors.topics && <p className="progression-notice" data-feedback="notice" role="alert">{t('progression.loadError')} <button className="duel-text-button" onClick={() => void loadCollection('topics')}>{t('common.retry')}</button></p>}
    {!provided && store.collectionLoading.topics && <p role="status">{t('common.loading')}</p>}
    {!provided && store.cursors.topics && <button className="duel-text-button" disabled={store.collectionLoading.topics} onClick={() => void loadCollection('topics', true)}>{t('social.loadMore')}</button>}
  </section>;
}
export function TopicProgressionCard({ topicId, childIds = [], onOpenTopic }: { topicId: string; childIds?: string[]; onOpenTopic?: (id: string) => void }) {
  const { t, i18n } = useTranslation();
  const store = useProgressionStore();
  const { loadTopicIds } = store;
  const categories = useCategoryStore(state => state.categories);
  const [milestones, setMilestones] = useState(false);
  const lookupIds = (childIds.length ? childIds : [topicId]).map(id => categories.find(category => category.id === id)?.databaseId || id).join(',');
  useEffect(() => { if (store.snapshot?.enabled) void loadTopicIds(lookupIds.split(',')); }, [store.snapshot?.enabled, lookupIds, loadTopicIds]);
  if (!store.snapshot?.enabled) return null;
  const topic = resolveTopicProgress(store.topics, topicId, categories.find(category => category.id === topicId)?.databaseId);
  const childSet = new Set(lookupIds.split(','));
  const children = store.topics.filter(item => !item.archived && (childSet.has(item.categoryKey || '') || childSet.has(item.topicId)));
  const next = topic && store.catalogue?.milestones.find(item => item.scope === 'topic' && item.level > topic.progress.level);
  const reward = store.catalogue?.rewards.find(item => item.id === next?.rewardIds[0]);
  return <section className="progression-card progression-topic-card"><h2>{t(childIds.length ? 'progression.childProgress' : 'progression.yourTopicProgress')}</h2>
    {store.collectionErrors.topics ? <p className="progression-notice" data-feedback="notice" role="alert">{t('progression.loadError')} <button className="duel-text-button" onClick={() => void loadTopicIds(lookupIds.split(','))}>{t('common.retry')}</button></p> : !store.loaded.topics ? <p role="status">{t('common.loading')}</p> : childIds.length ? <><p className="progression-muted">{t('progression.childProgressHint')}</p><ul className="progression-topic-deltas">{children.map(item => <li key={item.topicId}><button className="duel-text-button" onClick={() => item.categoryKey && onOpenTopic?.(item.categoryKey)}>{item.name}</button><span>{t('progression.topicLevel', { level: item.progress.level })}</span></li>)}</ul>{!children.length && <p>{t('progression.startTopic')}</p>}</> : topic ? <><LevelBar progress={topic.progress} topic />{reward && next && <p className="progression-muted">{t('progression.nextReward', { name: localized(reward.name, i18n.language, topic.name), level: next.level })}</p>}</> : <p>{t('progression.startTopic')}</p>}
    {!childIds.length && <button className="duel-text-button" onClick={() => setMilestones(true)}>{t('progression.browseMilestones')}</button>}
    {milestones && <SocialDialog title={t('progression.topicMilestones')} onClose={() => setMilestones(false)}><p>{t('progression.topicMilestoneHint')}</p><ol className="progression-tier-list">{store.catalogue?.milestones.filter(item => item.scope === 'topic').map(item => <li key={item.level}><ProgressionIcon size={28} /><span><strong>{t('progression.topicLevel', { level: item.level })}</strong><small>{item.rewardIds.map(id => localized(store.catalogue?.rewards.find(value => value.id === id)?.name, i18n.language, topic?.name || categories.find(value => value.id === topicId)?.name)).join(', ')}</small></span>{topic && topic.progress.level >= item.level && <span>{t('progression.earned')}</span>}</li>)}</ol></SocialDialog>}
  </section>;
}
export function PublicProgressionPanel({ userId, onOpenTopic }: { userId: string; onOpenTopic: (id: string) => void }) {
  const { t, i18n } = useTranslation();
  const store = useProgressionStore();
  const { publicPlayer } = store;
  const [section, setSection] = useState<'topics' | 'achievements' | null>(null);
  const [detailState, setDetailState] = useState<{ item: AchievementItem; revision: number; userId: string; viewerId: string | null } | null>(null);
  const identity = store.publicPlayers[userId + ':identity'];
  const collection = store.publicPlayers[userId + ':achievements'];
  const openSection = (next: 'topics' | 'achievements') => {
    // The summary may have been open while the owner changed privacy.
    void publicPlayer(userId, next, true);
    setSection(next);
  };
  const allowedCollection = !!identity?.visible && identity.canViewAchievements && collection?.visible && collection.canViewAchievements;
  const featured = identity?.visible ? identity.featured.filter(item => item.earned) : [];
  const detailItems = [...featured, ...(allowedCollection ? collection.achievements || [] : [])];
  const detail = detailState?.revision === store.publicRevision && detailState?.userId === userId && detailState.viewerId === store.ownerId ? detailItems.find(item => item.id === detailState.item.id) : null;
  const setDetail = (item: AchievementItem | null) => setDetailState(item ? { item, revision: store.publicRevision, userId, viewerId: store.ownerId } : null);
  useEffect(() => {
    const state = useProgressionStore.getState();
    if (!state.publicPlayers[userId + ':identity'] && !state.publicErrors[userId + ':identity']) void publicPlayer(userId);
    if (section && !state.publicPlayers[userId + ':' + section] && !state.publicErrors[userId + ':' + section]) void publicPlayer(userId, section);
  }, [userId, section, store.publicRevision, publicPlayer]);
  useEffect(() => {
    const state = useProgressionStore.getState();
    if (identity?.visible && identity.canViewAchievements && !state.publicPlayers[userId + ':achievements'] && !state.publicErrors[userId + ':achievements']) void publicPlayer(userId, 'achievements');
  }, [userId, identity?.visible, identity?.canViewAchievements, store.publicRevision, publicPlayer]);
  const data = section ? store.publicPlayers[userId + ':' + section] : identity;
  if (!identity || !identity.enabled) return store.publicErrors[userId + ':identity'] ? <p className="progression-muted">{t('progression.publicUnavailable')} <button className="duel-text-button" onClick={() => void publicPlayer(userId)}>{t('common.retry')}</button></p> : null;
  if (!identity.visible) return <p className="progression-muted">{t('progression.privateProgression')}</p>;
  const sectionAllowed = section === 'topics' ? identity.canViewTopics : identity.canViewAchievements;
  const privateSection = t(section === 'topics' ? 'progression.privateTopics' : 'progression.privateAchievements');
  const earned = allowedCollection ? (collection.achievements || []).filter(item => item.earned) : [];
  const featuredIds = new Set(featured.map(item => item.id));
  const recent = earned.filter(item => !featuredIds.has(item.id)).sort((a, b) => Date.parse(b.earnedAt || '1970-01-01') - Date.parse(a.earnedAt || '1970-01-01')).slice(0, Math.max(3, 6 - featured.length));
  const preview = [...featured, ...recent];
  const tier = (item: AchievementItem) => Math.max(1, (store.catalogue?.achievements.filter(value => value.family === item.family).sort((a, b) => a.threshold - b.threshold).findIndex(value => value.id === item.id) ?? 0) + 1);
  return <section className="progression-public-panel progression-public-achievements">
    <div className="progression-public-heading"><div><h2>{t('progression.achievements')}</h2>{allowedCollection && <span className="progression-public-heading__count">{t('progression.publicAwardCount', { count: earned.length })}</span>}</div>{identity.canViewAchievements && <button className="duel-text-button" onClick={() => openSection('achievements')}>{t('progression.profileCollection')}</button>}</div>
    {!!preview.length && <div className="progression-public-medals">{preview.map(item => <button type="button" className="profile-award" data-featured={featuredIds.has(item.id) || undefined} key={item.id} onClick={() => setDetail(item)}><AchievementMedal family={item.family} tier={tier(item)} earned size={94} /><span><strong>{achievementLabel(item, i18n.language)}</strong>{featuredIds.has(item.id) ? <small className="profile-awards-featured">{t('progression.profileGallery.featured')}</small> : item.earnedAt && <small>{new Date(item.earnedAt).toLocaleDateString(i18n.language, { day: 'numeric', month: i18n.language.startsWith('uz') ? 'numeric' : 'short' })}</small>}</span></button>)}</div>}
    {!preview.length && <div className="profile-awards-empty"><p data-feedback="notice" role={store.publicErrors[userId + ':achievements'] ? 'alert' : identity.canViewAchievements && !allowedCollection ? 'status' : undefined}>{t(!identity.canViewAchievements ? 'progression.privateAchievements' : store.publicErrors[userId + ':achievements'] ? 'progression.publicUnavailable' : !allowedCollection ? 'common.loading' : 'progression.surface.noPublicAchievements')}</p>{identity.canViewAchievements && store.publicErrors[userId + ':achievements'] && <button type="button" className="duel-text-button" onClick={() => void publicPlayer(userId, 'achievements')}>{t('common.retry')}</button>}</div>}
    {!!preview.length && identity.canViewAchievements && !allowedCollection && <p className="profile-awards-private-note" data-feedback="notice" role={store.publicErrors[userId + ':achievements'] ? 'alert' : 'status'}>{t(store.publicErrors[userId + ':achievements'] ? 'progression.publicUnavailable' : 'common.loading')}{store.publicErrors[userId + ':achievements'] && <button type="button" className="duel-text-button" onClick={() => void publicPlayer(userId, 'achievements')}>{t('common.retry')}</button>}</p>}
    {!!preview.length && !identity.canViewAchievements && <p className="profile-awards-private-note">{t('progression.privateAchievements')}</p>}
    {identity.canViewTopics && <div className="progression-public-links"><button className="duel-text-button" onClick={() => openSection('topics')}>{t('progression.topicProgress')}</button></div>}
    {section && <SocialDialog title={t(section === 'topics' ? 'progression.topicProgress' : 'progression.achievements')} onClose={() => setSection(null)}>
      {!sectionAllowed ? <p>{privateSection}</p>
        : store.publicErrors[userId + ':' + section] ? <p className="progression-notice" data-feedback="notice" role="alert">{t('progression.publicUnavailable')} <button className="duel-text-button" onClick={() => void publicPlayer(userId, section)}>{t('common.retry')}</button></p> : !data ? <p role="status">{t('common.loading')}</p> : !data.visible || (section === 'topics' ? !data.canViewTopics : !data.canViewAchievements) ? <p>{privateSection}</p> : section === 'topics' ? <ProgressionTopics items={data.topics || []} onOpenTopic={id => { setSection(null); onOpenTopic(id); }} /> : <><p>{t('progression.publicAwardCount', { count: data.achievements?.filter(item => item.earned).length || 0 })}</p><div className="progression-public-collection">{data.achievements?.map(item => <button className="progression-achievement-card" key={item.id} onClick={() => setDetail(item)}><AchievementMedal family={item.family} tier={tier(item)} earned={item.earned} size="browse" /><strong>{achievementLabel(item, i18n.language)}</strong><span>{t(item.earned ? 'progression.earned' : 'progression.locked')}</span></button>)}</div></>}
    </SocialDialog>}
    {detail && <AchievementDetail item={detail} onClose={() => setDetail(null)} />}
  </section>;
}
export function ProgressionPreferencesPanel() {
  const { t } = useTranslation();
  const store = useProgressionStore();
  const snapshot = store.snapshot;
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState(false);
  const exportData = async () => {
    if (exporting) return;
    const owner = useProgressionStore.getState().ownerId;
    setExporting(true); setExportError(false);
    try {
      const data = await nakama.rpc('export_my_progression', {});
      if (useProgressionStore.getState().ownerId !== owner) return;
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
      const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'progression-' + new Date().toISOString().slice(0, 10) + '.json';
      document.body.appendChild(anchor); anchor.click(); anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch { setExportError(true); } finally { setExporting(false); }
  };
  if (!snapshot || (!snapshot.enabled && !snapshot.collectionEnabled)) return null;
  const preferences = snapshot.preferences;
  const update = (preferences: Partial<ProgressionPreferences>) => void store.save({ preferences });
  return <section className="settings-section progression-settings"><h2>{t('progression.privacyAndPresentation')}</h2><div className="settings-section__body">
    {(['showPublicProgression', 'celebrationsEnabled', 'achievementNotifications'] as const).map(key => <label className="progression-preference" key={key}><span><strong>{t('progression.preferences.' + key)}</strong><small>{t('progression.preferenceHints.' + key)}</small></span><input type="checkbox" role="switch" className="settings-switch" checked={preferences[key]} disabled={store.saving} onChange={event => update({ [key]: event.target.checked })} /></label>)}
    {(['topicProgressVisibility', 'achievementCollectionVisibility'] as const).map(key => <label className="progression-preference" key={key}><span><strong>{t('progression.preferences.' + key)}</strong></span><select value={preferences[key]} disabled={store.saving} onChange={event => update({ [key]: event.target.value })}>{(['private', 'friends', 'public'] as const).map(value => <option value={value} key={value}>{t('progression.visibility.' + value)}</option>)}</select></label>)}
    <p className="progression-muted">{t('progression.privacyHint')}</p><button className="duel-text-button" disabled={exporting} onClick={() => void exportData()}>{t(exporting ? 'common.loading' : 'progression.downloadData')}</button>{exportError && <p data-feedback="notice" role="alert" className="progression-notice">{t('progression.exportError')}</p>}{store.saveError && <p className="progression-notice" data-feedback="notice" role="alert">{t('progression.saveErrors.' + store.saveError)}</p>}{store.saving && <p role="status">{t('settings.saving')}</p>}
  </div></section>;
}
export function ProgressionHistoryLabel({ matchId, timestamp }: { matchId: string; timestamp: number }) {
  const { t, i18n } = useTranslation();
  const snapshot = useProgressionStore(state => state.snapshot);
  const receipts = useProgressionStore(state => state.history);
  if (!snapshot?.enabled) return null;
  if (snapshot.startedAt && timestamp < Date.parse(snapshot.startedAt)) return <small>{t('progression.beforeStart')}</small>;
  const receipt = receipts.find(item => item.matchId === matchId);
  return receipt ? <small>{receipt.status === 'applied' && receipt.overall ? (receipt.overall.delta > 0 ? '+' : '') + number(receipt.overall.delta, i18n.language) + ' XP' : t('progression.receiptStates.' + receipt.status)}</small> : <small>{t('progression.viewProgress')}</small>;
}
