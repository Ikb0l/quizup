import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuthStore } from '../../stores/authStore';
import { useProgressionStore } from '../../stores/progressionStore';
import type { Receipt } from '../../shared/types/progression';
import { SocialDialog } from '../social/SocialUI';
import { CheckIcon, XIcon } from '../ui/Icons';
import { AchievementMedal, RewardArtwork } from './ProgressionUI';
import { AwardStage } from './AwardStage';
import { achievementLabel, achievementTier, localized } from './presentation';
import { presentReceiptAwards, presentedAwardLabel, type PresentedAward } from './awardPresentation';
import { soundManager } from '../../lib/audio/SoundManager';
import '../../styles/award-reveal.css';

function ReplayIcon() {
  return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 10a8 8 0 1 1 1 8M4 4v6h6" /></svg>;
}

function AwardVisual({ award, size = 196 }: { award: PresentedAward; size?: number }) {
  const { t, i18n } = useTranslation();
  const user = useAuthStore(state => state.user);
  if (award.achievement) return <AchievementMedal family={award.achievement.family} tier={award.tier} size={size} earned />;
  if (award.kind === 'title') return <div className="award-title-object"><svg viewBox="0 0 240 38" fill="none" aria-hidden="true"><path d="M15 24h70m70 0h70M29 18h48m86 0h48" stroke="currentColor" strokeWidth=".8" /><path d="m120 4 5 14 15 6-15 5-5 8-5-8-15-5 15-6Z" fill="currentColor" /><circle cx="91" cy="24" r="2" fill="currentColor" /><circle cx="149" cy="24" r="2" fill="currentColor" /></svg><small>{t('progression.reveal.titleInscription')}</small><strong><bdi dir="auto">{presentedAwardLabel(award, i18n.language)}</bdi></strong><span aria-hidden="true">✦</span></div>;
  return <RewardArtwork reward={award.reward} name={user?.displayName || user?.username || 'BK'} avatar={user?.photoUrl} size={size} />;
}

/** Never infers current ownership from a historical receipt or replaces a full showcase silently. */
function AwardActions({ award, onInteract, onExploreRewards }: { award: PresentedAward; onInteract?: () => void; onExploreRewards?: () => void }) {
  const { t, i18n } = useTranslation();
  const store = useProgressionStore();
  const viewer = useAuthStore(state => state.user?.userId);
  const [choosing, setChoosing] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [saved, setSaved] = useState(false);
  const collection = award.kind === 'achievement' ? 'achievements' : 'rewards';
  const { loadCollection, ownerId } = store;
  useEffect(() => { if (viewer && ownerId === viewer) void loadCollection(collection); }, [award.id, collection, loadCollection, ownerId, viewer]);
  const entry = award.kind === 'achievement' ? store.achievements.find(item => item.id === award.id) : store.rewards.find(item => item.instanceId === award.id);
  const loaded = store.loaded[collection], loading = store.collectionLoading[collection], error = store.collectionErrors[collection], cursor = store.cursors[collection];
  useEffect(() => {
    if (!viewer || ownerId !== viewer || entry || !loaded || loading || error || !cursor) return;
    // An absent row is unknown until the remaining pages have been checked. A
    // found but unowned row is authoritative and does not require more reads.
    const latest = useProgressionStore.getState();
    if (latest.ownerId === ownerId && !latest.collectionLoading[collection]) void loadCollection(collection, true);
  }, [collection, cursor, entry, error, loadCollection, loaded, loading, ownerId, viewer]);
  const snapshot = store.snapshot;
  if (!viewer || ownerId !== viewer || !snapshot?.enabled) return null;
  const selection = snapshot.selections;
  const selected = award.kind === 'achievement' ? selection.showcaseIds.includes(award.id) : selection[award.kind === 'title' ? 'titleId' : award.kind === 'frame' ? 'frameId' : 'coverId'] === award.id;
  const owned = entry && ('earned' in entry ? entry.earned : entry.owned);
  const full = award.kind === 'achievement' && selection.showcaseIds.length >= 3;
  const apply = async (replaceId?: string) => {
    if (!owned || store.saving) return;
    onInteract?.(); setAttempted(true); setSaved(false);
    let next = { ...selection };
    if (award.kind === 'achievement') {
      if (selected) return;
      if (full && (!replaceId || !selection.showcaseIds.includes(replaceId))) { setChoosing(true); return; }
      next.showcaseIds = full ? selection.showcaseIds.map(id => id === replaceId ? award.id : id) : [...selection.showcaseIds, award.id];
    } else next = { ...selection, [award.kind === 'title' ? 'titleId' : award.kind === 'frame' ? 'frameId' : 'coverId']: award.id };
    const ok = await store.save({ selections: next }, snapshot.revision);
    if (ok) { setSaved(true); setChoosing(false); }
  };
  if (store.collectionErrors[collection] && !owned && !selected) return <div className="award-actions"><p role="alert">{t('progression.reveal.ownershipUnavailable')}</p><button type="button" className="award-action-secondary" onClick={() => void loadCollection(collection)}>{t('common.retry')}</button></div>;
  if (!owned && !selected && (!loaded || loading || (!entry && cursor))) return <p className="award-actions__hint" role="status">{t('common.loading')}</p>;
  if (!owned && !selected) return <div className="award-actions">{onExploreRewards
    ? <button type="button" className="award-action-secondary" onClick={() => { onInteract?.(); onExploreRewards(); }}>{t('progression.design.exploreRewards')}</button>
    : <a className="award-action-secondary" href="#/progression/rewards" onClick={onInteract}>{t('progression.design.exploreRewards')}</a>}</div>;
  return <div className="award-actions">
    {selected ? <div className={'award-equipped' + (saved ? ' is-new' : '')} role="status"><CheckIcon size={19} /><span>{t('progression.collectionFeatured')}</span></div> : <button className="award-action-primary" type="button" disabled={store.saving} onClick={() => { onInteract?.(); if (full) setChoosing(value => !value); else void apply(); }}>{t(store.saving ? 'settings.saving' : full ? 'progression.reveal.chooseSlot' : award.kind === 'achievement' ? 'progression.feature' : 'progression.reveal.equip')}</button>}
    {choosing && !selected && <div className="award-slot-picker"><p>{t('progression.reveal.replaceHint')}</p>{selection.showcaseIds.map(id => {
      const item = store.achievements.find(value => value.id === id);
      if (!item) return null;
      return <button key={id} type="button" disabled={store.saving} onClick={() => void apply(id)}><AchievementMedal family={item.family} tier={achievementTier(item, store.catalogue?.achievements)} size={44} compact /><span>{achievementLabel(item, i18n.language)}</span></button>;
    })}</div>}
    {attempted && store.saveError && <p className="award-actions__error" role="alert">{t('progression.saveErrors.' + store.saveError)}</p>}
    {award.kind === 'achievement' && !selected && <p className="award-actions__hint">{t('progression.reveal.featureHint')}</p>}
  </div>;
}

function AwardStory({ award, personal = true }: { award: PresentedAward; personal?: boolean }) {
  const { t, i18n } = useTranslation();
  return <p className="award-story">{award.achievement ? personal ? t('progression.reveal.stories.' + award.achievement.family, { count: award.achievement.threshold, defaultValue: localized(award.achievement.description, i18n.language) }) : localized(award.achievement.description, i18n.language) : localized(award.reward?.requirement, i18n.language, award.topicName)}</p>;
}

export function AwardRevealDialog({ awards, onClose, owner = false, onInteract, onExploreRewards, initialId }: { awards: PresentedAward[]; onClose: () => void; owner?: boolean; onInteract?: () => void; onExploreRewards?: () => void; initialId?: string }) {
  const { t, i18n } = useTranslation();
  const store = useProgressionStore();
  const [activeId, setActiveId] = useState(initialId || awards[0]?.id);
  const [replay, setReplay] = useState(0);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const focusAfterSwitch = useRef(false);
  const award = awards.find(item => item.id === activeId) || awards[0];
  useEffect(() => {
    if (!focusAfterSwitch.current) return;
    focusAfterSwitch.current = false;
    titleRef.current?.focus({ preventScroll: true });
    titleRef.current?.closest('.duel-dialog__body')?.scrollTo({ top: 0 });
  }, [award?.id]);
  if (!award) return null;
  const title = presentedAwardLabel(award, i18n.language);
  return <SocialDialog title={t(owner ? 'progression.reveal.yourAward' : 'progression.reveal.award')} onClose={onClose} variant="award" footer={<button type="button" className="award-action-secondary award-continue" onClick={onClose}>{t('progression.reveal.continue')}</button>}>
    <div className="award-reveal">
      <div className="award-reveal__stage-wrap"><AwardStage key={award.id + ':' + replay} family={award.achievement?.family} animate className="award-stage--night"><AwardVisual award={award} /></AwardStage><span className="award-reveal__edition">{award.achievement ? t('progression.collectionTier', { tier: award.tier }) : t('progression.rewardKinds.' + award.kind)}</span></div>
      <h3 ref={titleRef} tabIndex={-1} className="award-reveal__name"><bdi dir="auto">{title}</bdi></h3>
      <AwardStory award={award} personal={owner} />
      {award.earnedAt && <p className="award-reveal__date">{t('progression.earnedOn', { date: new Date(award.earnedAt).toLocaleDateString(i18n.language, { year: 'numeric', month: 'short', day: 'numeric' }) })}</p>}
      <button type="button" className="award-replay" onClick={() => { setReplay(value => value + 1); if (store.snapshot?.preferences.celebrationsEnabled) soundManager.play('achievement'); }}><ReplayIcon />{t('progression.reveal.replay')}</button>
      {awards.length > 1 && <div className="award-reveal__companions" role="group" aria-label={t('progression.unlocked')}><p className="award-companions-label">{t('progression.reveal.alsoEarned')}</p>{awards.filter(item => item.id !== award.id).map(item => <button type="button" className="award-companion" key={item.kind + item.id} onClick={() => { focusAfterSwitch.current = true; setActiveId(item.id); setReplay(0); }}><span className="award-companion__visual">{item.kind === 'title' ? <span className="award-companion__type" aria-hidden="true">Aa</span> : <AwardVisual award={item} size={44} />}</span><span>{presentedAwardLabel(item, i18n.language)}</span></button>)}</div>}
      {owner && <AwardActions key={award.id} award={award} onInteract={onInteract} onExploreRewards={() => {
        onClose();
        if (onExploreRewards) onExploreRewards();
        else window.location.hash = '#/progression/rewards';
      }} />}
    </div>
  </SocialDialog>;
}

/** The automatic reveal stays inline; only a deliberate action opens a dialog or stops auto-queue. */
export function RewardCelebration({ receipt, onDismiss, onInteract, onExploreRewards }: { receipt: Receipt; onDismiss: () => void; onInteract?: () => void; onExploreRewards?: () => void }) {
  const { t, i18n } = useTranslation();
  const store = useProgressionStore();
  const [expanded, setExpanded] = useState(false);
  const awards = presentReceiptAwards(receipt, store.catalogue);
  const award = awards[0];
  if (!award || receipt.correctionSourceId) return null;
  return <div className="reward-celebration">
    <div className="reward-celebration__heading"><span role="status">{t('progression.reveal.newReward')}</span><button type="button" className="reward-celebration__close" onClick={onDismiss} aria-label={t('progression.dismissCelebration')}><XIcon size={18} /></button></div>
    <button type="button" className="reward-celebration__open" onClick={() => { onInteract?.(); setExpanded(true); }} aria-label={t('progression.reveal.viewNamed', { name: presentedAwardLabel(award, i18n.language) })}>
      <AwardStage key={receipt.sourceId || receipt.matchId} family={award.achievement?.family} animate className="award-stage--night"><AwardVisual award={award} /></AwardStage>
      <span className="reward-celebration__name"><bdi dir="auto">{presentedAwardLabel(award, i18n.language)}</bdi></span>
    </button>
    <AwardStory award={award} />
    {awards.length > 1 && <button type="button" className="reward-celebration__more" onClick={() => { onInteract?.(); setExpanded(true); }}>{t('progression.reveal.moreRewards', { count: awards.length - 1 })}</button>}
    <AwardActions award={award} onInteract={onInteract} onExploreRewards={onExploreRewards} />
    {expanded && <AwardRevealDialog awards={awards} owner onInteract={onInteract} onExploreRewards={onExploreRewards} onClose={() => { setExpanded(false); onDismiss(); }} />}
  </div>;
}
