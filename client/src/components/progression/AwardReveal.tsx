import { SEASON_EMBLEM_TIERS, seasonCosmeticById } from '../../../../server/src/shared/season-cosmetics';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuthStore } from '../../stores/authStore';
import { useProgressionStore } from '../../stores/progressionStore';
import type { Receipt } from '../../shared/types/progression';
import { SocialDialog } from '../social/SocialUI';
import { CheckIcon } from '../ui/Icons';
import { AchievementMedal, RewardArtwork } from './ProgressionUI';
import { AwardStage } from './AwardStage';
import { achievementLabel, achievementTier, localized } from './presentation';
import { presentReceiptAwards, presentedAwardLabel, type PresentedAward } from './awardPresentation';
import { soundManager } from '../../lib/audio/SoundManager';
import { useMotionEnabled } from '../../hooks/useMotionEnabled';
import '../../styles/award-reveal.css';

function ReplayIcon() {
  return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 10a8 8 0 1 1 1 8M4 4v6h6" /></svg>;
}

function AwardVisual({ award, size = 196 }: { award: PresentedAward; size?: number }) {
  const { t, i18n } = useTranslation();
  const user = useAuthStore(state => state.user);
  if (award.achievement) return <AchievementMedal family={award.achievement.family} tier={award.tier} size={size} earned />;
  if (award.kind === 'title' && seasonCosmeticById(award.reward?.id)) return <RewardArtwork reward={award.reward} size={size} frameMotion={size < 56 ? 'off' : 'reveal'} />;
  if (award.kind === 'title') return <div className="award-title-object"><svg viewBox="0 0 240 38" fill="none" aria-hidden="true"><path d="M15 24h70m70 0h70M29 18h48m86 0h48" stroke="currentColor" strokeWidth=".8" /><path d="m120 4 5 14 15 6-15 5-5 8-5-8-15-5 15-6Z" fill="currentColor" /><circle cx="91" cy="24" r="2" fill="currentColor" /><circle cx="149" cy="24" r="2" fill="currentColor" /></svg><small>{t('progression.reveal.titleInscription')}</small><strong><bdi dir="auto">{presentedAwardLabel(award, i18n.language)}</bdi></strong><span aria-hidden="true">✦</span></div>;
  return <RewardArtwork reward={award.reward} name={user?.displayName || user?.username || 'BK'} avatar={user?.photoUrl} size={size} frameMotion={size < 56 ? 'off' : 'reveal'} />;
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
  if (!viewer || ownerId !== viewer || !snapshot || (!snapshot.enabled && !(snapshot.collectionEnabled && award.id.startsWith('season:')))) return null;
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
  if (store.collectionErrors[collection] && !owned && !selected) return <div className="award-actions"><p data-feedback="notice" role="alert">{t('progression.reveal.ownershipUnavailable')}</p><button type="button" className="award-action-secondary" onClick={() => void loadCollection(collection)}>{t('common.retry')}</button></div>;
  if (!owned && !selected && (!loaded || loading || (!entry && cursor))) return <p className="award-actions__hint" role="status">{t('common.loading')}</p>;
  if (!owned && !selected) return <div className="award-actions">{onExploreRewards
    ? <button type="button" className="award-action-secondary" onClick={() => { onInteract?.(); onExploreRewards(); }}>{t('progression.design.exploreRewards')}</button>
    : <a className="award-action-secondary" href="#/progression/rewards" onClick={onInteract}>{t('progression.design.exploreRewards')}</a>}</div>;
  return <div className="award-actions">
    {selected ? <div className={'award-equipped' + (saved ? ' is-new' : '')} role="status"><CheckIcon size={19} /><span>{t(award.kind === 'achievement' ? 'progression.collectionFeatured' : 'progression.equipped')}</span></div> : <button className="award-action-primary" type="button" disabled={store.saving} onClick={() => { onInteract?.(); if (full) setChoosing(value => !value); else void apply(); }}>{t(store.saving ? 'settings.saving' : full ? 'progression.reveal.chooseSlot' : award.kind === 'achievement' ? 'progression.feature' : 'progression.reveal.equip')}</button>}
    {choosing && !selected && <div className="award-slot-picker"><p>{t('progression.reveal.replaceHint')}</p>{selection.showcaseIds.map(id => {
      const item = store.achievements.find(value => value.id === id);
      if (!item) return null;
      return <button key={id} type="button" disabled={store.saving} onClick={() => void apply(id)}><AchievementMedal family={item.family} tier={achievementTier(item, store.catalogue?.achievements)} size={44} compact /><span>{achievementLabel(item, i18n.language)}</span></button>;
    })}</div>}
    {attempted && store.saveError && <p className="award-actions__error" data-feedback="notice" role="alert">{t('progression.saveErrors.' + store.saveError)}</p>}
    {award.kind === 'achievement' && !selected && <p className="award-actions__hint">{t('progression.reveal.featureHint')}</p>}
  </div>;
}

function AwardStory({ award, personal = true }: { award: PresentedAward; personal?: boolean }) {
  const { t, i18n } = useTranslation();
  return <p className="award-story">{award.achievement ? personal ? t('progression.reveal.stories.' + award.achievement.family, { count: award.achievement.threshold, defaultValue: localized(award.achievement.description, i18n.language) }) : localized(award.achievement.description, i18n.language) : localized(award.reward?.requirement, i18n.language, award.topicName)}</p>;
}

export function AwardRevealDialog({ awards, onClose, owner = false, onInteract, onExploreRewards, initialId, fresh = false, origin }: { awards: PresentedAward[]; onClose: () => void; owner?: boolean; onInteract?: () => void; onExploreRewards?: () => void; initialId?: string; fresh?: boolean; origin?: 'season' }) {
  const { t, i18n } = useTranslation();
  const store = useProgressionStore();
  const [activeId, setActiveId] = useState(initialId || awards[0]?.id);
  const motion = useMotionEnabled();
  const [replay, setReplay] = useState(0);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const focusAfterSwitch = useRef(false);
  const award = awards.find(item => item.id === activeId) || awards[0];
  const index = awards.indexOf(award);
  const changeAward = (id: string) => {
    focusAfterSwitch.current = true; setActiveId(id); setReplay(0);
    if (fresh && store.snapshot?.preferences.celebrationsEnabled) soundManager.play('achievement');
  };
  useEffect(() => {
    if (!focusAfterSwitch.current) return;
    focusAfterSwitch.current = false;
    titleRef.current?.focus({ preventScroll: true });
    titleRef.current?.closest('.duel-dialog__body')?.scrollTo({ top: 0 });
  }, [award?.id]);
  if (!award) return null;
  const title = presentedAwardLabel(award, i18n.language);
  const seasonal = seasonCosmeticById(award.reward?.id), tier = SEASON_EMBLEM_TIERS.find(item => item.id === seasonal?.tier);
  return <SocialDialog title={t(fresh ? 'progression.reveal.newReward' : owner ? 'progression.reveal.yourAward' : 'progression.reveal.award')} onClose={onClose} variant="award" footer={<>
    {index < awards.length - 1 && <button type="button" className="award-action-primary award-next" data-sound="off" onClick={() => changeAward(awards[index + 1].id)}>{t('progression.reveal.next')}</button>}
    <button type="button" className="award-action-secondary award-continue" onClick={onClose}>{t('progression.reveal.continue')}</button>
  </>}>
    <div className="award-reveal" data-award-origin={origin} data-emblem={award.kind === 'title' && !!seasonal ? 'true' : undefined} data-kind={award.kind} data-motion={motion ? 'allowed' : 'reduced'}>
      {awards.length > 1 && <p className="award-reveal__position" aria-live="polite">{t('progression.reveal.position', { current: index + 1, total: awards.length })}</p>}
      <div className="award-reveal__stage-wrap"><AwardStage key={award.id + ':' + replay} family={award.achievement?.family} animate cinematic className="award-stage--night"><AwardVisual award={award} size={268} /></AwardStage><span className="award-reveal__edition">{award.achievement ? t('progression.collectionTier', { tier: award.tier }) : tier ? localized(tier.name, i18n.language) + ' · ' + t('progression.rewardKinds.' + award.kind) : t('progression.rewardKinds.' + award.kind)}</span></div>
      <h3 ref={titleRef} tabIndex={-1} className="award-reveal__name"><bdi dir="auto">{title}</bdi></h3>
      <AwardStory award={award} personal={owner} />
      {award.earnedAt && <p className="award-reveal__date">{t('progression.earnedOn', { date: new Date(award.earnedAt).toLocaleDateString(i18n.language, { year: 'numeric', month: 'short', day: 'numeric' }) })}</p>}
      <button type="button" className="award-replay" data-sound="off" onClick={() => { setReplay(value => value + 1); if (store.snapshot?.preferences.celebrationsEnabled) soundManager.play('achievement'); }}><ReplayIcon />{t('progression.reveal.replay')}</button>
      {awards.length > 1 && <div className="award-reveal__companions" role="group" aria-label={t('progression.unlocked')}><p className="award-companions-label">{t('progression.reveal.alsoEarned')}</p>{awards.filter(item => item.id !== award.id).map(item => <button type="button" className="award-companion" data-sound="off" key={item.kind + item.id} onClick={() => changeAward(item.id)}><span className="award-companion__visual">{item.kind === 'title' && !seasonCosmeticById(item.reward?.id) ? <span className="award-companion__type" aria-hidden="true">Aa</span> : <AwardVisual award={item} size={44} />}</span><span>{presentedAwardLabel(item, i18n.language)}</span></button>)}</div>}
      {owner && <AwardActions key={award.id} award={award} onInteract={onInteract} onExploreRewards={() => {
        onClose();
        if (onExploreRewards) onExploreRewards();
        else window.location.hash = '#/progression/rewards';
      }} />}
    </div>
  </SocialDialog>;
}

/** Wait for the result entrance, then reveal above the viewport. A confirmed unlock
 * holds matchmaking immediately; pending credit and history never interrupt play. */
export function RewardCelebration({ receipt, onDismiss, onInteract, onExploreRewards }: { receipt: Receipt; onDismiss: () => void; onInteract?: () => void; onExploreRewards?: () => void }) {
  const store = useProgressionStore();
  const [ready, setReady] = useState(false);
  const motion = useMotionEnabled();
  const interactRef = useRef(onInteract);
  useEffect(() => { interactRef.current = onInteract; }, [onInteract]);
  const awards = presentReceiptAwards(receipt, store.catalogue);
  const award = awards[0];
  const valid = !!award && !receipt.correctionSourceId;
  useEffect(() => {
    if (!valid) return;
    interactRef.current?.();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      if (timer) clearTimeout(timer);
      if (!document.hidden) timer = setTimeout(() => setReady(true), motion ? 1500 : 0);
    };
    schedule();
    document.addEventListener('visibilitychange', schedule);
    return () => { if (timer) clearTimeout(timer); document.removeEventListener('visibilitychange', schedule); };
  }, [valid, motion]);
  useEffect(() => {
    // The visible unlock uses its supplied achievement cue even when the same
    // receipt also advances a level. Plain XP receipts keep their own cues.
    if (ready && valid) soundManager.playOnce('achievement', `receipt:${receipt.sourceId || receipt.matchId}`);
  }, [ready, valid, receipt]);
  if (!valid || !ready) return null;
  return <AwardRevealDialog awards={awards} fresh owner onInteract={onInteract} onExploreRewards={onExploreRewards} onClose={onDismiss} />;
}
