import { useAccent } from '../../hooks/useAccent';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProgressionStore } from '../../stores/progressionStore';
import type { ProgressionSection } from '../../shared/types/progression';
import { DiscoveryHeader } from '../discovery/DiscoveryUI';
import { SocialDialog } from '../social/SocialUI';
import { number } from './presentation';
import { ProgressionIcon } from './ProgressionUI';
import { ProgressionPreferencesPanel } from './ProgressionSurfaces';
import { ProgressionReceiptCard } from './ProgressionReceipt';
import { Journey } from './ProgressionJourney';
import { RewardEditor } from './ProgressionRewards';
import { Achievements } from './ProgressionAchievements';
import { CollectionStatus } from './ProgressionCollectionStatus';
export { AchievementDetail } from './ProgressionAchievements';
import '../../styles/progression-redesign.css';
import { useScreenScroll } from '../../hooks/useScreenScroll';

function XpHelp() {
  const { t, i18n } = useTranslation();
  const rules = useProgressionStore(state => state.catalogue!.rules);
  return <div className="progression-help"><p>{t('progression.xpMeaning')}</p><dl className="progression-breakdown">
    <div><dt>{t('progression.help.attempt')}</dt><dd>+{rules.attemptXp} XP</dd></div><div><dt>{t('progression.help.correct')}</dt><dd>+{rules.correctXp} XP</dd></div><div><dt>{t('progression.help.completion')}</dt><dd>{t('progression.upToXp', { xp: rules.completionPerQuestion * rules.completionQuestionCap })}</dd></div><div><dt>{t('progression.help.win')}</dt><dd>+{rules.winXp} XP</dd></div><div><dt>{t('progression.help.day')}</dt><dd>+{rules.dailyXp} XP</dd></div></dl><p>{t('progression.help.secondary', { percent: Math.round(rules.secondaryMultiplier * 100) })}</p><p>{t('progression.help.fresh')}</p><p>{t('progression.help.eligibility')}</p><p>{t('progression.help.dayDetails')}</p><p>{t('progression.help.cap', { cap: number(rules.dailyCap, i18n.language), secondary: number(rules.secondaryDailyCap, i18n.language) })}</p><p>{t('progression.help.achievements')}</p><p>{t('progression.help.tournament')}</p></div>;
}
export function ProgressionScreen({ section = 'journey', sourceId, onBack, onNavigate, onOpenTopic, onOpenTopics, onPlay }: { section?: ProgressionSection; sourceId?: string; onBack: () => void; onNavigate: (section: ProgressionSection, sourceId?: string) => void; onOpenTopic: (id: string) => void; onOpenTopics?: () => void; onPlay: () => void }) {
  const { t, i18n } = useTranslation();
  const store = useProgressionStore();
  const { refresh, loadCollection } = store;
  const [help, setHelp] = useState(false);
  const [preferences, setPreferences] = useState(false);
  const scrollRef = useScreenScroll('progression-' + section + '-' + (sourceId || ''));
  useEffect(() => { void refresh(true); }, [refresh]);
  useEffect(() => {
    if (section === 'rewards' && store.ownerId) void loadCollection('rewards');
    if (!store.snapshot?.enabled) return;
    if (section === 'journey' || section === 'achievements' || section === 'rewards') void loadCollection('achievements');
    if (section === 'rewards') void loadCollection('rewards');
    if (section === 'history') { void loadCollection('history'); void loadCollection('topics'); }
  }, [section, store.snapshot?.enabled, store.snapshot?.epochId, store.ownerId, loadCollection]);
  const accent = useAccent();
  const visited = useRef<string>();
  useEffect(() => {
    if (section !== 'history' || !store.ownerId || !store.loaded.history || !store.snapshot?.enabled) return;
    const target = store.history.find(item => item.sourceId && item.status === 'applied'
      && item.acknowledged === false && item.unlocks?.length && !item.correctionSourceId);
    if (!target?.sourceId || visited.current === store.ownerId + ':' + target.sourceId) return;
    visited.current = store.ownerId + ':' + target.sourceId;
    const row = scrollRef.current?.querySelector('[data-receipt="' + CSS.escape(target.sourceId) + '"] strong');
    accent(row, 'gold');
  }, [accent, scrollRef, section, store.history, store.ownerId, store.loaded.history, store.snapshot?.enabled]);
  const permanentCollection = store.rewards.some(item => item.permanent || item.instanceId.startsWith('season:'));
  return <main ref={scrollRef} className="discovery arena social-page progression-page content-scrollable" id="progression-screen"><div className="discovery-wrap social-wrap">
    <DiscoveryHeader title={t(store.snapshot && !store.snapshot.enabled && store.snapshot.collectionEnabled ? 'progression.rewards' : 'progression.title')} onBack={onBack}>{store.snapshot?.enabled && <button className="progression-help-button" onClick={() => setHelp(true)} aria-label={t('progression.howXpWorks')}>?</button>}</DiscoveryHeader>
    {store.error && <p className="progression-notice" data-feedback="notice" role="alert">{t('progression.loadError')} <button className="duel-text-button" onClick={() => void refresh(true)}>{t('common.retry')}</button></p>}
    {!store.snapshot || !store.catalogue ? !store.error && <p role="status">{t('common.loading')}</p> : !store.snapshot.enabled && !(section === 'rewards' && (store.snapshot.collectionEnabled || permanentCollection)) ? <section className="progression-card"><ProgressionIcon size={60} /><h1>{t('progression.title')}</h1><p>{t('progression.disabled')}</p><button className="duel-text-button" onClick={() => void refresh(true)}>{t('common.retry')}</button></section> : <>
      <nav className="progression-tabs" aria-label={t('progression.sections')}>{(['journey', 'achievements', 'rewards', 'history'] as const).filter(value => store.snapshot!.enabled || value === 'rewards').map(value => <button key={value} aria-current={section === value || (value === 'history' && section === 'receipt') ? 'page' : undefined} onClick={() => onNavigate(value)}>{t('progression.' + value)}</button>)}</nav>
      {store.snapshot.enabled && store.snapshot.status !== 'ready' && <p className="progression-notice" role="status">{t(store.snapshot.status === 'review_required' ? 'progression.receiptStates.review_required' : 'progression.pendingCount', { count: store.snapshot.pendingCount })}</p>}
      {section !== 'journey' && <header className="progression-section-heading"><div><h1>{t(section === 'receipt' ? 'progression.receiptTitle' : 'progression.' + section)}</h1></div>{store.snapshot.enabled && <span className="progression-level-chip">{t('progression.level', { level: store.snapshot.overall.level })}</span>}</header>}
      {section === 'journey' && <Journey onPreferences={() => setPreferences(true)} onExploreTopics={onOpenTopics} onHelp={() => setHelp(true)} onNavigate={onNavigate} onOpenTopic={onOpenTopic} onPlay={onPlay} />}
      {section === 'achievements' && <Achievements />}
      {section === 'rewards' && <RewardEditor key={store.ownerId} />}
      {section === 'history' && <section className="progression-history" aria-label={t('progression.history')}><p className="progression-muted">{t('progression.historyHint')}</p><div className="progression-filters"><label>{t('history.mode')}<select value={store.historyFilters.mode} onChange={event => void store.setHistoryFilters({ mode: event.target.value })}><option value="">{t('history.allModes')}</option>{['ranked', 'practice', 'challenge', 'tournament', 'bot'].map(mode => <option key={mode} value={mode}>{t('history.modes.' + mode)}</option>)}</select></label><label>{t('history.topic')}<select value={store.historyFilters.topicId} onChange={event => void store.setHistoryFilters({ topicId: event.target.value })}><option value="">{t('history.allTopics')}</option>{store.topics.map(topic => <option key={topic.topicId} value={topic.topicId}>{topic.name}</option>)}</select></label></div><ol className="progression-history-list">{store.history.map(receipt => <li key={receipt.sourceId} data-receipt={receipt.sourceId}><button onClick={() => onNavigate('receipt', receipt.sourceId || '')}><span className="progression-history-date" aria-hidden="true">{receipt.completedAt ? <><b>{new Date(receipt.completedAt).getDate()}</b><small>{new Date(receipt.completedAt).toLocaleDateString(i18n.language, { month: 'short' })}</small></> : '—'}</span><span className="progression-history-description">{receipt.topics?.length ? <bdi dir="auto">{receipt.topics.map(topic => topic.name).join(', ')}</bdi> : t('progression.matchProgress')}<small>{receipt.completedAt ? new Date(receipt.completedAt).toLocaleString(i18n.language) : t('progression.matchProgress')}</small><small>{t('progression.receiptStates.' + receipt.status)}</small></span><strong>{receipt.status === 'applied' && receipt.overall ? (receipt.overall.delta > 0 ? '+' : '') + number(receipt.overall.delta, i18n.language) + ' XP' : '…'}</strong></button></li>)}</ol>{store.loaded.history && !store.history.length && <p className="progression-empty">{t('progression.noReceipts')}</p>}<CollectionStatus kind="history" /></section>}
      {section === 'receipt' && (sourceId ? <ProgressionReceiptCard sourceId={sourceId} full /> : <p className="progression-notice">{t('progression.receiptUnavailable')}</p>)}
      {preferences && <SocialDialog title={t('progression.privacyAndPresentation')} onClose={() => setPreferences(false)}><ProgressionPreferencesPanel /></SocialDialog>}
      {help && <SocialDialog title={t('progression.howXpWorks')} onClose={() => setHelp(false)}><XpHelp /></SocialDialog>}
    </>}
  </div></main>;
}
