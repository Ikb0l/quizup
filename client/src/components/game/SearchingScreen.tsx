import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { useMatchIdentity } from '../../hooks/useMatchPresentation';
import { useGameStore } from '../../stores/gameStore';
import { useSettingsStore } from '../../stores/settingsStore';
import { MatchAvatar } from './MatchUI';
import { MatchIntroduction } from './MatchIntroduction';
import { VectorMotion } from '../ui/VectorMotion';
import '../../styles/search-motion.css';

// Natural Earth city coordinates projected into the decorative map's 1000 × 680 viewBox.
const searchCities = [
  { name: 'Nukus', x: 263.89, y: 269.96, labelX: 249.89, labelY: 247.96, anchor: 'end', delay: 0 },
  { name: 'Buxoro', x: 493.97, y: 440.27, labelX: 451.97, labelY: 424.27, anchor: 'end', delay: 1.5 },
  { name: 'Samarqand', x: 614.14, y: 447.24, labelX: 630.14, labelY: 481.24, anchor: 'start', delay: 3 },
  { name: 'Toshkent', x: 725.17, y: 343.8, labelX: 711.17, labelY: 317.8, anchor: 'end', delay: 0.8 },
  { name: 'Andijon', x: 871.92, y: 376.33, labelX: 857.92, labelY: 410.33, anchor: 'end', delay: 2.3 },
] as const;

export function SearchingScreen() {
  const { t } = useTranslation();
  const { phase, cancelSearching, openLeavePrompt, searchStartTime, queueRatingMode, startBotFromSearch, matchJoinInProgress, error } =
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

  if (phase === 'matched' || practice) return <MatchIntroduction />;

  const elapsed = searchStartTime ? Math.max(0, Math.floor((now - searchStartTime) / 1000)) : 0;
  return (
    <main
      className="duel arena opponent-search"
      aria-labelledby="opponent-search-title"
      data-motion={reduceMotion ? 'reduced' : !visible ? 'paused' : 'running'}
    >
      <div className="opponent-search__world" aria-hidden="true">
        <div className="opponent-search__atlas">
          <div className="opponent-search__camera">
            <img src="/art/search-uzbekistan-map.svg" alt="" width="1000" height="680" />
            <svg className="opponent-search__cities" viewBox="0 0 1000 680" fill="none">
              <path className="opponent-search__route" d="M264 270Q395 300 494 440T725 344L872 376" />
              {searchCities.map((city, index) => (
                <g key={city.name} style={{ '--pin-color': ['#ff5a60', '#00bbd7', '#a477ed', '#00c894', '#ffb43d'][index] } as CSSProperties}>
                  <circle
                    className="opponent-search__city-pulse"
                    cx={city.x}
                    cy={city.y}
                    r="20"
                    style={
                      {
                        '--city-delay': `${city.delay}s`,
                        transformOrigin: `${city.x}px ${city.y}px`,
                      } as CSSProperties
                    }
                  />
                  <circle className="opponent-search__city-dot" cx={city.x} cy={city.y} r="5" />
                  <g transform={`translate(${city.x} ${city.y - 54})`}>
                    <g className="opponent-search__player-signal" style={{ '--city-delay': `${city.delay}s` } as CSSProperties}>
                      <path className="opponent-search__signal-tip" d="m-9 27 9 12 9-12z" />
                      <circle r="31" className="opponent-search__signal-face" />
                      <circle cy="-8" r="8" className="opponent-search__signal-person" />
                      <path d="M-15 16c0-18 30-18 30 0" className="opponent-search__signal-person" />
                    </g>
                  </g>
                  <text
                    className="opponent-search__city-label"
                    x={city.labelX}
                    y={city.labelY}
                    textAnchor={city.anchor}
                  >
                    {city.name}
                  </text>
                </g>
              ))}
            </svg>
            <span className="opponent-search__scan" />
          </div>
        </div>
      </div>
      <div className="opponent-search__layout">
        <header className="opponent-search__topic">
          <span>{topic?.name || t('search.modeRanked')}</span>
        </header>
        <div className="opponent-search__field" aria-hidden="true">
          {/* The portrait is a search identity, separate from decorative city hotspots. */}
          <div className="opponent-search__signal">
            <span className="opponent-search__radar" /><span className="opponent-search__radar opponent-search__radar--second" />
            <span className="opponent-search__radar-sweep" />
            <span className="opponent-search__pin">
              <MatchAvatar name={user?.displayName || t('countdown.you')} src={user?.photoUrl} />
            </span>
            <span className="opponent-search__you">
              {t('searchMap.yourSearch', { defaultValue: 'Your search' })}
            </span>
          </div>
        </div>
        <footer className="opponent-search__footer">
          <div role="status">
            <h1 id="opponent-search-title">{t(cancelling ? 'matchUi.cancelling' : 'matchUi.searching')}</h1>
          </div>
          <span className="opponent-search__searching-dots" aria-hidden="true"><VectorMotion kind="connect" size={28} active={!cancelling} /></span>
          <span className="opponent-search__elapsed" role="timer" aria-label={t('matchUi.searchElapsed')}>
            {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')}
          </span>
          <p className="opponent-search__notice">{t(`matchmaking.rating.${queueRatingMode || 'global'}`)}</p>
          {elapsed >= 60 && <button className="opponent-search__cancel" disabled={cancelling || matchJoinInProgress}
            onClick={() => void startBotFromSearch()}>{t('matchmaking.playBot')}</button>}
          {cancelFailed && (
            <p className="opponent-search__notice" role="alert">
              {error || t('matchUi.cancelFailed')}
            </p>
          )}
          <button className="opponent-search__cancel" disabled={cancelling} onClick={() => void cancel()}>
            {t('common.cancel')}
          </button>
        </footer>
      </div>
    </main>
  );
}

export default SearchingScreen;
