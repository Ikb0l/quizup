import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMatchIdentity } from '../../hooks/useMatchPresentation';
import { useGameStore } from '../../stores/gameStore';
import { useSettingsStore } from '../../stores/settingsStore';
import { MatchAvatar } from './MatchUI';
import { MatchIntroduction } from './MatchIntroduction';
import { MatchRatingLabel } from './MatchRatingLabel';
import { SearchWorldMap } from './SearchWorldMap';
import { useSearchHandoff } from '../../hooks/useMatchHandoff';
import '../../styles/search-motion.css';

export function SearchingScreen() {
  const root = useRef<HTMLElement>(null);
  useSearchHandoff(root);
  const { t } = useTranslation();
  const { phase, matchMode, cancelSearching, openLeavePrompt, searchStartTime, queueRatingMode, startBotFromSearch, matchJoinInProgress, error } =
    useGameStore();
  const { user, topic, practice } = useMatchIdentity();
  const [now, setNow] = useState(Date.now);
  const [cancelling, setCancelling] = useState(false);
  const [cancelFailed, setCancelFailed] = useState(false);
  const [visible, setVisible] = useState(() => !document.hidden);
  const [osReducedMotion, setOsReducedMotion] = useState(
    () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
  const appReducedMotion = useSettingsStore((state) => state.settings.reducedMotion);
  const reduceMotion = osReducedMotion || appReducedMotion;
  const cancelPending = useRef(false);
  useEffect(() => {
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    const updateMotion = () => setOsReducedMotion(preference.matches);
    const updateVisibility = () => setVisible(!document.hidden);
    preference.addEventListener('change', updateMotion);
    document.addEventListener('visibilitychange', updateVisibility);
    return () => {
      preference.removeEventListener('change', updateMotion);
      document.removeEventListener('visibilitychange', updateVisibility);
    };
  }, []);
  useEffect(() => {
    if (phase !== 'searching') return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [phase]);

  const cancel = async () => {
    if (cancelPending.current) return;
    if (useGameStore.getState().phase !== 'searching') {
      openLeavePrompt();
      return;
    }
    cancelPending.current = true;
    setCancelling(true);
    setCancelFailed(false);
    try {
      await cancelSearching();
      setCancelFailed(useGameStore.getState().phase === 'searching');
    } catch {
      setCancelFailed(true);
    } finally {
      cancelPending.current = false;
      setCancelling(false);
    }
  };

  if (practice) return <MatchIntroduction />;

  const elapsed = searchStartTime ? Math.max(0, Math.floor((now - searchStartTime) / 1000)) : 0;
  return (
    <main
      ref={root}
      className="duel arena opponent-search"
      aria-labelledby="opponent-search-title"
      data-motion={reduceMotion ? 'reduced' : !visible ? 'paused' : 'running'}
      data-long-search={elapsed >= 30 || undefined}
    >
      <SearchWorldMap />
      <div className="opponent-search__layout">
        <header className="opponent-search__topic">
          <span>{topic?.name || t('search.modeRanked')}</span>
        </header>
        <div className="opponent-search__field" aria-hidden="true">
          <div className="opponent-search__signal">
            <span className="opponent-search__portrait">
              <span className="opponent-search__radar" />
              <span className="opponent-search__radar opponent-search__radar--second" />
              <span className="opponent-search__radar-sweep" />
              <span className="opponent-search__pin">
                <MatchAvatar name={user?.displayName || t('countdown.you')} src={user?.photoUrl} />
              </span>
            </span>
          </div>
        </div>
        <footer className="opponent-search__footer">
          <div role="status">
            <h1 id="opponent-search-title">{t(cancelling ? 'matchUi.cancelling' : matchJoinInProgress || phase === 'matched' ? 'matchUi.preparingMatch' : 'matchUi.searching')}</h1>
          </div>
          {phase === 'matched' ? <>
            <span className="opponent-search__elapsed">{t('overlay.waitingForOpponent')}</span>
            <MatchRatingLabel />
          </> : <>
            <span className="opponent-search__elapsed" role="timer" aria-label={t('matchUi.searchElapsed')}>
              {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')}
            </span>
            <p className="opponent-search__notice">{t(`matchmaking.rating.${queueRatingMode || 'global'}`)}</p>
          </>}
          {cancelFailed && (
            <p className="opponent-search__notice" data-feedback="notice" role="alert">
              {error || t('matchUi.cancelFailed')}
            </p>
          )}
          <div className="opponent-search__actions">
            <div className="opponent-search__bot-slot">
              <button className="opponent-search__cancel opponent-search__bot" hidden={elapsed < 60 || (phase === 'matched' && matchMode !== 'ranked')} disabled={cancelling || matchJoinInProgress || phase !== 'searching'}
                onClick={() => void startBotFromSearch()}>{t('matchmaking.playBot')}</button>
            </div>
            <button className="opponent-search__cancel" data-sound="dismiss" disabled={cancelling || matchJoinInProgress} onClick={() => void cancel()}>
              {t('common.cancel')}
            </button>
          </div>
        </footer>
      </div>
    </main>
  );
}

export default SearchingScreen;
