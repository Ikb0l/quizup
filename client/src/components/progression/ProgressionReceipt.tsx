import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { receiptKey, useProgressionStore } from '../../stores/progressionStore';
import type { Receipt } from '../../shared/types/progression';
import { SocialDialog } from '../social/SocialUI';
import { achievementLabel, achievementTier, localized, number } from './presentation';
import { AchievementMedal, ProgressionIcon, RewardArtwork } from './ProgressionUI';
import { VectorMotion } from '../ui/VectorMotion';
import { ProgressFill } from '../ui/ProgressFill';
import { soundManager } from '../../lib/audio/SoundManager';
import { AwardRevealDialog, RewardCelebration } from './AwardReveal';
import { presentReceiptAwards } from './awardPresentation';
import { useAuthStore } from '../../stores/authStore';

function useReceipt(query: { matchId?: string; sourceId?: string }, enabled: boolean) {
  const key = receiptKey(query);
  const receipt = useProgressionStore(state => state.receipts[key]);
  const error = useProgressionStore(state => state.receiptErrors[key]);
  const ownerId = useProgressionStore(state => state.ownerId);
  const fetch = useProgressionStore(state => state.receipt);
  const [checking, setChecking] = useState(false);
  const [slow, setSlow] = useState(false);
  const refreshRef = useRef(() => {});
  useEffect(() => {
    if (!enabled || !ownerId || (!query.matchId && !query.sourceId)) return;
    let active = true, timer: ReturnType<typeof setTimeout> | null = null, attempt = 0, fetching = false, refreshQueued = false;
    setSlow(false);
    const slowTimer = setTimeout(() => { if (active) setSlow(true); }, 30000);
    const delays = [1000, 2000, 4000, 8000, 15000];
    const poll = async () => {
      if (!active || document.hidden || navigator.onLine === false) return;
      if (fetching) { refreshQueued = true; return; }
      fetching = true;
      setChecking(true);
      const result = await fetch(query);
      fetching = false;
      if (!active) return;
      setChecking(false);
      if (refreshQueued) { refreshQueued = false; void poll(); return; }
      // Lost socket hints and transient read failures must not strand a result.
      // Keep a gentle fallback until the server confirms a terminal receipt.
      if (!result || ['pending', 'unconfirmed', 'review_required'].includes(result.status)) {
        const delay = result?.status === 'review_required' ? 30000 : delays[Math.min(attempt++, delays.length - 1)];
        timer = setTimeout(() => { timer = null; void poll(); }, delay);
      } else { clearTimeout(slowTimer); setSlow(false); }
    };
    const refresh = () => { if (timer) clearTimeout(timer); timer = null; void poll(); };
    refreshRef.current = refresh;
    window.addEventListener('progression:changed', refresh); window.addEventListener('focus', refresh); window.addEventListener('online', refresh); document.addEventListener('visibilitychange', refresh);
    void poll();
    return () => { active = false; refreshRef.current = () => {}; clearTimeout(slowTimer); if (timer) clearTimeout(timer); window.removeEventListener('progression:changed', refresh); window.removeEventListener('focus', refresh); window.removeEventListener('online', refresh); document.removeEventListener('visibilitychange', refresh); };
  // The stable key represents the complete query; do not restart polling on unrelated renders.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, ownerId, enabled, fetch]);
  return { receipt, error, checking, slow, retry: () => refreshRef.current() };
}
export function ReceiptBody({ receipt, onExploreRewards }: { receipt: Receipt; onExploreRewards?: () => void }) {
  const { t, i18n } = useTranslation();
  const catalogue = useProgressionStore(state => state.catalogue);
  const [allTopics, setAllTopics] = useState(false);
  const [revealId, setRevealId] = useState<string | null>(null);
  const awards = presentReceiptAwards(receipt, catalogue);
  if (receipt.status !== 'applied' && receipt.status !== 'ineligible') return <p role="status">{t('progression.receiptStates.' + receipt.status)}</p>;
  return <div className="progression-receipt-detail">
    {receipt.overall && <div className="progression-receipt-total" data-source={receipt.sourceId}><ProgressionIcon /><strong>{receipt.overall.delta > 0 ? '+' : ''}{number(receipt.overall.delta, i18n.language)} XP</strong><span>{t('progression.historicTotal', { before: number(receipt.overall.xpBefore, i18n.language), after: number(receipt.overall.xpAfter, i18n.language) })}</span></div>}
    {receipt.reason && <p>{t('progression.reasons.' + receipt.reason, { defaultValue: t('progression.noEligibleCredit') })}</p>}
    {!!receipt.components?.length && <dl className="progression-breakdown">{receipt.components.map(component => <div key={component.key}><dt>{t('progression.components.' + component.key, { defaultValue: t('progression.components.other') })}</dt><dd>{component.granted > 0 ? '+' : ''}{number(component.granted, i18n.language)} XP{component.granted < component.requested && <small>{t('progression.requestedXp', { xp: number(component.requested, i18n.language) })}</small>}</dd></div>)}</dl>}
    {!!receipt.topics?.length && <section><h3>{t('progression.topicProgress')}</h3><ul className="progression-topic-deltas">{receipt.topics.slice(0, allTopics ? undefined : 3).map(topic => <li key={topic.topicId}><bdi dir="auto">{topic.name}</bdi><span>{topic.delta > 0 ? '+' : ''}{number(topic.delta, i18n.language)} XP · {t('progression.level', { level: topic.levelAfter })}</span></li>)}</ul>{receipt.topics.length > 3 && <button className="duel-text-button" onClick={() => setAllTopics(value => !value)}>{t(allTopics ? 'progression.showLess' : 'progression.showAllTopics')}</button>}</section>}
    {!!receipt.limitations?.length && <ul className="progression-limitations">{receipt.limitations.map(code => <li key={code}>{t('progression.limitations.' + code, { defaultValue: t('progression.limitApplied') })}</li>)}</ul>}
    {!!receipt.unlocks?.length && <section><h3>{t('progression.unlocked')}</h3><ul className="progression-unlock-list">{receipt.unlocks.map(unlock => {
      const definition = unlock.kind === 'achievement' ? catalogue?.achievements.find(item => item.id === unlock.id) : catalogue?.rewards.find(item => item.id === unlock.id.split(':')[0]);
      const content = <>{definition && 'family' in definition ? <AchievementMedal family={definition.family} tier={achievementTier(definition, catalogue?.achievements)} size={44} compact /> : definition && 'kind' in definition ? <RewardArtwork reward={definition} size={40} /> : <ProgressionIcon size={24} />}<span>{definition && 'threshold' in definition ? achievementLabel(definition, i18n.language) : definition ? localized(definition.name, i18n.language, receipt.topics?.find(topic => topic.topicId === unlock.id.split(':')[1])?.name) : t('progression.rewardKinds.' + unlock.kind)}</span></>;
      return <li key={unlock.kind + unlock.id}>{!receipt.correctionSourceId && awards.some(award => award.id === unlock.id) ? <button className="progression-receipt-award" type="button" onClick={() => setRevealId(unlock.id)}>{content}</button> : content}</li>;
    })}</ul></section>}
    {receipt.correctionSourceId && <p className="progression-notice">{t('progression.correctedReceipt')} <a href={'#/progression/receipts/' + encodeURIComponent(receipt.correctionSourceId)}>{t('progression.viewCorrection')}</a></p>}
    <p className="progression-muted">{t('progression.receiptVersion', { rules: receipt.rulesVersion, catalogue: receipt.catalogueVersion })}{receipt.completedAt && <><br />{new Date(receipt.completedAt).toLocaleString(i18n.language)}</>}</p>
    {revealId && !receipt.correctionSourceId && awards.some(award => award.id === revealId) && <AwardRevealDialog awards={awards} initialId={revealId} owner onExploreRewards={onExploreRewards} onClose={() => setRevealId(null)} />}
  </div>;
}
export function ProgressionReceiptCard({ matchId, sourceId, onDetailsOpen, onExploreRewards, full = false, timestamp, deferCelebration = false, variant = 'default' }: { variant?: 'default' | 'match'; matchId?: string | null; sourceId?: string; onDetailsOpen?: () => void; onExploreRewards?: () => void; full?: boolean; timestamp?: number; deferCelebration?: boolean }) {
  const { t, i18n } = useTranslation();
  const snapshot = useProgressionStore(state => state.snapshot);
  const catalogue = useProgressionStore(state => state.catalogue);
  const ownerId = useProgressionStore(state => state.ownerId);
  const viewerId = useAuthStore(state => state.user?.userId);
  const enabled = snapshot?.enabled === true && !!ownerId && ownerId === viewerId;
  const beforeStart = !!timestamp && !!snapshot?.startedAt && timestamp < Date.parse(snapshot.startedAt);
  const { receipt, error, checking, slow, retry } = useReceipt(sourceId ? { sourceId } : { matchId: matchId || undefined }, enabled && !beforeStart);
  const [details, setDetails] = useState(false);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const detailsButtonRef = useRef<HTMLButtonElement>(null);
  const acknowledge = useProgressionStore(state => state.acknowledge);
  const celebrationKey = receipt?.sourceId || matchId || sourceId || '';
  const showCelebration = !full && !details && !deferCelebration && dismissed !== celebrationKey && snapshot?.preferences.celebrationsEnabled && receipt?.status === 'applied' && !receipt.acknowledged && !receipt.correctionSourceId && !!receipt.unlocks?.length;
  const dismissCelebration = () => {
    // The reveal's trigger disappears with the acknowledged celebration.
    if (document.activeElement?.closest('.reward-celebration, .social-dialog--award')) detailsButtonRef.current?.focus({ preventScroll: true });
    setDismissed(celebrationKey);
    if (receipt?.sourceId) void acknowledge([receipt.sourceId]);
  };
  useEffect(() => {
    if (full && receipt?.sourceId && receipt.status === 'applied') void acknowledge([receipt.sourceId]);
  }, [full, receipt?.sourceId, receipt?.status, acknowledge]);
  useEffect(() => {
    // History/detail views are silent. Only newly confirmed match credit earns a cue.
    if (variant !== 'match' || full || !enabled || beforeStart || deferCelebration
      || !snapshot?.preferences.celebrationsEnabled || receipt?.status !== 'applied'
      || receipt.acknowledged || receipt.correctionSourceId || !!receipt.unlocks?.length || !receipt.overall || receipt.overall.delta <= 0) return;
    const effect = receipt.overall.levelAfter > receipt.overall.levelBefore ? 'rankUp'
      : receipt.unlocks?.length ? 'achievement' : 'xpGain';
    soundManager.playOnce(effect, `receipt:${receipt.sourceId || matchId}`);
  }, [variant, full, enabled, beforeStart, deferCelebration, snapshot?.preferences.celebrationsEnabled, receipt, matchId]);
  if (!enabled) return full ? <p className="progression-notice">{t('progression.disabled')}</p> : null;
  if (beforeStart) return <p className="progression-muted">{t('progression.beforeStart')}</p>;
  if (receipt?.status === 'disabled') return full ? <p className="progression-muted">{t('progression.beforeStart')}</p> : null;
  const applied = receipt?.status === 'applied' && receipt.overall;
  const underReview = receipt?.status === 'review_required' || receipt?.reason === 'earlier_result_under_review';
  const waiting = !receipt || ['pending', 'unconfirmed'].includes(receipt.status);
  const canCheck = !underReview && (error || (waiting && slow));
  const statusKey = underReview ? 'review_required' : waiting && slow ? 'delayed' : receipt?.status || 'loading';
  const receiptStatus = (!applied && receipt?.status !== 'ineligible' || error) && <div className="progression-receipt-status" data-tone={error ? 'error' : underReview ? 'review' : 'waiting'}>
    {!error && waiting && !slow && !underReview && <VectorMotion kind="loading" size={22} />}
    <div data-feedback="notice" role={error ? 'alert' : 'status'} aria-live="polite"><strong>{t(error ? 'progression.receiptStates.unavailable' : 'progression.receiptStates.' + statusKey)}</strong>
      {(error || waiting || underReview) && <span>{t(error ? 'progression.receiptHints.unavailable' : underReview ? 'progression.receiptHints.review' : 'progression.receiptHints.waiting')}</span>}
    </div>
    {canCheck && <button type="button" className="progression-receipt-status__check" disabled={checking} onClick={retry}>{t(checking ? 'progression.checking' : 'progression.checkAgain')}</button>}
  </div>;
  const open = () => { onDetailsOpen?.(); setDetails(true); if (receipt?.sourceId) void acknowledge([receipt.sourceId]); };
  const detailsDialog = details && receipt && <SocialDialog title={t('progression.receiptTitle')} onClose={() => setDetails(false)}><ReceiptBody receipt={receipt} onExploreRewards={onExploreRewards} />{catalogue && <p className="progression-muted">{t('progression.receiptIsHistoric')}</p>}</SocialDialog>;
  if (variant === 'match' && !full) {
    const overall = receipt?.status === 'applied' ? receipt.overall : undefined;
    const ineligible = receipt?.status === 'ineligible';
    const progress = overall ? overall.nextLevelXp === null ? 100 : Math.max(0, Math.min(100, (overall.xpAfter - overall.levelStartXp) / Math.max(1, overall.nextLevelXp - overall.levelStartXp) * 100)) : 0;
    return <section className="progression-receipt match-xp" data-state={receipt?.status || 'loading'} aria-label={t('progression.matchProgress')}>
      <div className="match-xp__heading"><div><span className="match-xp__label">{t('progression.matchProgress')}</span>
        {(overall || ineligible) && <strong className="match-xp__earned">{overall && overall.delta > 0 ? '+' : ''}{number(overall?.delta || 0, i18n.language)} <span>XP</span></strong>}
      </div>{(overall || ineligible) && <button ref={detailsButtonRef} type="button" className="match-xp__details" onClick={open}>{t(ineligible ? 'progression.why' : 'progression.viewBreakdown')}</button>}</div>
      {receiptStatus}
      {ineligible && <p className="match-xp__note">{t('progression.reasons.' + receipt.reason, { defaultValue: t('progression.receiptStates.ineligible') })}</p>}
      {overall && <><div className="match-xp__level"><strong>{t(overall.levelAfter > overall.levelBefore ? 'progression.levelReached' : 'progression.level', { level: overall.levelAfter })}</strong><span>{overall.nextLevelXp === null ? t('progression.maxLevel') : t('progression.remaining', { xp: number(overall.xpRemaining, i18n.language) })}</span></div>
        <div className="match-xp__track" role="progressbar" aria-label={t('progression.level', { level: overall.levelAfter })} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress)}><ProgressFill fraction={progress / 100} initialFraction={overall.nextLevelXp === null ? 1 : (overall.xpBefore - overall.levelStartXp) / Math.max(1, overall.nextLevelXp - overall.levelStartXp)} /></div>
        {!!receipt?.limitations?.length && <p className="match-xp__note">{t('progression.limitApplied')}</p>}
      </>}
      {showCelebration && receipt && <RewardCelebration key={celebrationKey} receipt={receipt} onDismiss={dismissCelebration} onInteract={onDetailsOpen} onExploreRewards={onExploreRewards} />}
      {detailsDialog}
    </section>;
  }
  return <section className="progression-receipt progression-card" aria-label={t('progression.matchProgress')}>
    <div className="progression-card__heading"><span className="progression-eyebrow">{t('progression.matchProgress')}</span>{applied && <strong className="progression-xp">{receipt.overall!.delta > 0 ? '+' : ''}{number(receipt.overall!.delta, i18n.language)} XP</strong>}</div>
    {receiptStatus}
    {receipt?.status === 'ineligible' && !full && <p>{t('progression.receiptStates.ineligible')}</p>}
    {applied && <>
      <p>{receipt.overall!.levelAfter > receipt.overall!.levelBefore ? t('progression.levelReached', { level: receipt.overall!.levelAfter }) : t('progression.level', { level: receipt.overall!.levelAfter })}</p>
      {!!receipt.limitations?.length && <p className="progression-muted">{t('progression.limitApplied')}</p>}
      {showCelebration && <RewardCelebration key={celebrationKey} receipt={receipt} onDismiss={dismissCelebration} onInteract={onDetailsOpen} onExploreRewards={onExploreRewards} />}
      {!full && <button ref={detailsButtonRef} className="duel-text-button" onClick={open}>{t('progression.viewBreakdown')}</button>}
    </>}
    {receipt?.status === 'ineligible' && !full && <button className="duel-text-button" onClick={open}>{t('progression.why')}</button>}
    {full && receipt && ['applied', 'ineligible'].includes(receipt.status) && <ReceiptBody receipt={receipt} onExploreRewards={onExploreRewards} />}
    {detailsDialog}
  </section>;
}
