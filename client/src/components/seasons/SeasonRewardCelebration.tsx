import { useEffect, useState } from 'react';
import { useAuthStore } from '../../stores/authStore';
import { useGameStore } from '../../stores/gameStore';
import { useProgressionStore } from '../../stores/progressionStore';
import { useSeasonRewardRevealStore } from '../../stores/seasonRewardRevealStore';
import nakama from '../../shared/lib/nakama';
import { AwardRevealDialog } from '../progression/AwardReveal';
import { presentSeasonReward } from '../progression/awardPresentation';
import { soundManager } from '../../lib/audio/SoundManager';

/** One confirmed batch at a safe break. Never competes with gameplay or a dialog. */
export function SeasonRewardCelebration() {
  const owner = useAuthStore(state => state.user?.userId || null);
  const phase = useGameStore(state => state.phase);
  const progressionOwner = useProgressionStore(state => state.ownerId);
  const snapshot = useProgressionStore(state => state.snapshot);
  const { ownerId, generation, items, error, loading, setOwner, refresh, dismiss } = useSeasonRewardRevealStore();
  const [presenting, setPresenting] = useState<{ owner: string; generation: number; receipts: string[] } | null>(null);
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    setOwner(owner);
    if (!owner) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const wake = () => { if (!document.hidden && navigator.onLine !== false) { clearTimeout(timer); timer = setTimeout(() => void refresh(), 150); } };
    const connection = nakama.onConnectionStateChange(state => { if (state === 'connected') wake(); });
    const interval = setInterval(wake, 30000);
    window.addEventListener('season:changed', wake); window.addEventListener('online', wake); window.addEventListener('focus', wake); document.addEventListener('visibilitychange', wake);
    wake();
    return () => { clearTimeout(timer); clearInterval(interval); connection(); window.removeEventListener('season:changed', wake); window.removeEventListener('online', wake); window.removeEventListener('focus', wake); document.removeEventListener('visibilitychange', wake); setOwner(null); };
  }, [owner, setOwner, refresh]);
  useEffect(() => {
    const check = () => {
      const otherDialog = [...document.querySelectorAll('[aria-modal="true"], dialog[open]')].some(dialog => !dialog.querySelector('[data-award-origin="season"]'));
      setAvailable(!document.hidden && !otherDialog);
    };
    const observer = new MutationObserver(check); observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['open', 'aria-modal'] });
    document.addEventListener('visibilitychange', check); check();
    return () => { observer.disconnect(); document.removeEventListener('visibilitychange', check); };
  }, []);
  const permitted = !!owner && ownerId === owner && progressionOwner === owner && snapshot?.preferences.celebrationsEnabled === true && phase === 'idle' && available;
  const validPresentation = presenting?.owner === owner && presenting.generation === generation && items.some(item => presenting.receipts.includes(item.receiptId));
  useEffect(() => {
    if (!permitted) return;
    if (validPresentation || loading || error || !items.length) return;
    const timer = setTimeout(() => setPresenting({ owner: owner!, generation, receipts: items.map(item => item.receiptId) }), 800);
    return () => clearTimeout(timer);
  }, [permitted, validPresentation, loading, error, items, owner, generation, presenting]);
  const current = validPresentation ? items.filter(item => presenting.receipts.includes(item.receiptId)) : [];
  const key = current.map(item => item.receiptId).join(':');
  useEffect(() => { if (permitted && key) soundManager.playOnce('achievement', 'season-rewards:' + key); }, [permitted, key]);
  if (!permitted || !current.length) return null;
  const awards = current.flatMap(item => { const award = presentSeasonReward(item); return award ? [award] : []; });
  if (!awards.length) return null;
  const close = () => { setPresenting(null); void dismiss(current.map(item => item.receiptId)); };
  return <AwardRevealDialog key={key} awards={awards} fresh owner origin="season" onClose={close} onExploreRewards={() => { window.location.hash = '#/progression/rewards'; }} />;
}
