import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import { useScreenScroll } from '../hooks/useScreenScroll';
import { useSeasonStore } from '../stores/seasonStore';
import { useChampionshipStore } from '../stores/championshipStore';
import { SeasonOrbit } from './seasons/SeasonOrbit';
import { SeasonProgressEmblem } from './seasons/SeasonProgressEmblem';
import { ChampionshipTeaser, ChampionshipView } from './seasons/ChampionshipView';
import { useAuthStore } from '../stores/authStore';
import { DiscoveryHeader } from './discovery/DiscoveryUI';
import { ArchiveIcon, BookIcon, ChartIcon, ChevronRightIcon } from './ui/Icons';
import { SocialEmpty, SocialDialog } from './social/SocialUI';
import { SeasonRankArt, SeasonRewardPreview, SeasonRulesContent, SeasonStandingRow } from './seasons/SeasonUI';
import { openSeasonRoute, readSeasonRoute, seasonDate, seasonHasFinalOutcome, seasonNumber, seasonRank, seasonText, seasonWasCancelled } from '../lib/seasons/presentation';
import { AwardRevealDialog } from './progression/AwardReveal';
import { presentSeasonReward } from './progression/awardPresentation';
import { useSeasonRewardRevealStore } from '../stores/seasonRewardRevealStore';
import '../styles/seasons.css';

type Tab = 'overview' | 'standings' | 'rewards' | 'championship';
const tabs: Tab[] = ['overview', 'standings', 'rewards', 'championship'];
export function SeasonScreen({ onBack, onOpenPlayer, onOpenRankings, onOpenPlay, onOpenCollection, onOpenJourney, onOpenTournament }: {
  onBack: () => void; onOpenPlayer: (id: string) => void; onOpenRankings: () => void;
  onOpenPlay: (topicKey?: string) => void; onOpenCollection?: () => void; onOpenJourney?: () => void; onOpenTournament?: (id: string) => void;
}) {
  const { t, i18n } = useTranslation(), language = i18n.language;
  const user = useAuthStore(state => state.user), state = useSeasonStore();
  const championship = useChampionshipStore(useShallow(state => ({
    overview: state.overview, bind: state.bind, fetch: state.fetch, fetchResults: state.fetchResults,
  })));
  const { bind: bindChampionship, fetch: fetchChampionship, fetchResults } = championship;
  const { setOwner, openSeason, fetchOverview, fetchCurrentSummary, fetchBoard, fetchRewards, fetchRules, fetchOutcome, fetchHistory, setBoardView } = state;
  const [route, setRoute] = useState(readSeasonRoute), [rulesOpen, setRulesOpen] = useState(false), [playOpen, setPlayOpen] = useState(false);
  const [online, setOnline] = useState(() => navigator.onLine !== false), [now, setNow] = useState(Date.now);
  const [reveal, setReveal] = useState<{ owner: string; season: string; instance: string } | null>(null);
  const revealedReward = reveal?.owner === user?.userId && reveal?.season === state.rewards?.seasonId ? state.rewards?.rewards.find(item => item.instanceId === reveal?.instance) : undefined;
  const revealedAward = revealedReward ? presentSeasonReward(revealedReward) : null;
  const closeReveal = () => {
    setReveal(null);
    if (revealedReward?.receiptId && useSeasonRewardRevealStore.getState().ownerId === user?.userId) void useSeasonRewardRevealStore.getState().dismiss([revealedReward.receiptId]);
  };
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const refresh = useCallback(async () => {
    if (document.hidden || navigator.onLine === false) return;
    if (route.history) { await fetchHistory(); return; }
    await fetchOverview();
    const latest = useSeasonStore.getState();
    if (latest.overview?.capabilities.standings && route.tab === 'standings') void fetchBoard();
    if (latest.overview?.capabilities.rewards) void fetchRewards();
    if (seasonHasFinalOutcome(latest.overview)) void fetchOutcome();
    void fetchChampionship();
    if (route.tab === 'championship' && useChampionshipStore.getState().overview?.resultsPublishedAtMs != null) void fetchResults();
  }, [route.history, route.tab, fetchOverview, fetchHistory, fetchBoard, fetchRewards, fetchOutcome, fetchChampionship, fetchResults]);
  useEffect(() => {
    const sync = () => setRoute(readSeasonRoute());
    window.addEventListener('hashchange', sync); window.addEventListener('popstate', sync);
    return () => { window.removeEventListener('hashchange', sync); window.removeEventListener('popstate', sync); };
  }, []);
  useEffect(() => {
    setOwner(user?.userId || null); openSeason(route.id);
    if (route.history) void fetchHistory(); else void fetchOverview();
    if (route.id) void fetchCurrentSummary();
  }, [user?.userId, route.id, route.history, setOwner, openSeason, fetchOverview, fetchCurrentSummary, fetchHistory]);
  useEffect(() => { setBoardView(route.view); }, [route.id, route.view, setBoardView]);
  const seasonId = state.overview?.season?.id, lifecycle = seasonWasCancelled(state.overview) ? 'cancelled' : state.overview?.state;
  const final = seasonHasFinalOutcome(state.overview);
  useEffect(() => {
    bindChampionship(user?.userId || null, route.history ? null : seasonId || null);
    if (seasonId && !route.history) void fetchChampionship();
  }, [user?.userId, seasonId, route.history, bindChampionship, fetchChampionship]);
  useEffect(() => {
    if (route.tab === 'championship' && championship.overview?.resultsPublishedAtMs != null) void fetchResults();
  }, [route.tab, championship.overview?.resultsPublishedAtMs, fetchResults]);
  useEffect(() => {
    if (!seasonId || route.history) return;
    if (route.tab === 'standings') void fetchBoard();
  }, [seasonId, lifecycle, state.overview?.season?.outcomeRevision, route.tab, route.view, route.history, fetchBoard]);
  useEffect(() => {
    if (!seasonId || route.history) return;
    // Load rewards with the season, and refresh them when their own content is
    // opened. Switching standings views should only request the chosen board.
    if (state.overview?.capabilities.rewards && (route.tab === 'overview' || route.tab === 'rewards' || !useSeasonStore.getState().rewards)) void fetchRewards();
  }, [seasonId, lifecycle, state.overview?.season?.outcomeRevision, route.tab, route.history, fetchRewards, state.overview?.capabilities.rewards]);
  useEffect(() => {
    if (!seasonId || route.history) return;
    if (final) void fetchOutcome();
  }, [seasonId, lifecycle, final, state.overview?.season?.outcomeRevision, route.history, fetchOutcome]);
  useEffect(() => {
    const wake = () => { setOnline(navigator.onLine !== false); if (!document.hidden) { setNow(Date.now()); void refresh(); } };
    const offline = () => setOnline(false);
    const timer = setInterval(() => { if (!document.hidden) { setNow(Date.now()); void refresh(); } }, 30000);
    window.addEventListener('online', wake); window.addEventListener('offline', offline); window.addEventListener('season:changed', wake); document.addEventListener('visibilitychange', wake);
    return () => { clearInterval(timer); window.removeEventListener('online', wake); window.removeEventListener('offline', offline); window.removeEventListener('season:changed', wake); document.removeEventListener('visibilitychange', wake); };
  }, [refresh]);
  const scrollRef = useScreenScroll('season-' + (route.id || 'current') + '-' + (route.history ? 'history' : route.tab), !!state.overview || !state.loading);
  const overview = state.overview, season = overview?.season, rules = state.rules;
  const board = state.boards[state.boardView];
  const own = final && state.outcome ? state.outcome.ownStanding : overview?.ownStanding;
  const qualification = overview?.qualification;
  const rank = seasonRank(rules, own?.rating), peak = seasonRank(rules, own?.earnedPeakRating);
  const nextRank = rules?.ranks.find(value => value.minimumRating > (own?.rating ?? rules.seed.base));
  const rating = own?.rating;
  const officialPlace = board.page && board.page.ownStanding?.revision === own?.revision ? board.page.ownStanding?.place : overview?.placePending ? null : own?.place;
  const games = qualification?.games ?? own?.qualifyingGames ?? 0, opponents = qualification?.opponents ?? own?.distinctOpponents ?? 0;
  const requiredGames = qualification?.requiredGames ?? rules?.qualification.games ?? 0, requiredOpponents = qualification?.requiredOpponents ?? rules?.qualification.opponents ?? 0;
  const serverNow = now + state.serverOffsetMs, delayed = lifecycle === 'scheduled' && season && serverNow >= season.scheduledStartsAtMs;
  const ended = ['settling', 'finalized', 'archived', 'cancelled'].includes(lifecycle || '');
  const paused = lifecycle === 'active' && overview?.admissionsPaused;
  const stateLabel = delayed ? 'season.delayed' : paused ? 'season.paused' : 'season.state.' + lifecycle;
  const rewardsFinal = final || lifecycle === 'cancelled';
  const previewRewards = state.rewards?.rewards.filter(reward => rewardsFinal ? ['granted', 'pending', 'review'].includes(reward.state) : reward.rule.basis !== 'placement').slice(0, 2) ?? [];
  const hasOwnedRewards = state.rewards?.rewards.some(reward => reward.state === 'granted');
  const date = (ms: number | null | undefined) => seasonDate(ms, language, season?.timezone);
  const shortDate = (ms: number) => new Intl.DateTimeFormat(language.startsWith('uz') ? 'uz-UZ' : 'en-GB', {
    day: 'numeric', month: language.startsWith('uz') ? 'numeric' : 'short', year: 'numeric', timeZone: season?.timezone,
  }).format(ms);
  const changeTab = (tab: Tab, view = state.boardView) => {
    const hash = '#/season' + (route.id ? '/' + encodeURIComponent(route.id) : '') + (tab === 'overview' ? '' : '?tab=' + tab + (view === 'nearby' && tab === 'standings' ? '&view=nearby' : ''));
    window.history.replaceState(window.history.state, '', hash); setRoute({ ...route, tab, view }); setBoardView(view);
  };
  const tabKey = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const target = event.key === 'ArrowRight' ? (index + 1) % tabs.length : event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : null;
    if (target != null) { event.preventDefault(); changeTab(tabs[target]); tabRefs.current[target]?.focus(); }
  };
  const play = () => { if (overview?.capabilities.play && lifecycle === 'active' && !overview.admissionsPaused && rules?.topics.length) { if (rules.topics.length === 1) onOpenPlay(rules.topics[0].key); else setPlayOpen(true); } else onOpenPlay(); };
  const notice = (key: string, retry?: () => void) => <p className="season-notice" data-feedback="notice" role="alert">{t(key)}{retry && <button type="button" className="duel-text-button" onClick={retry}>{t('common.retry')}</button>}</p>;
  return <main ref={scrollRef} className="discovery arena social-page competition-page season-page content-scrollable" id="season-screen"><div className="discovery-wrap social-wrap">
    <DiscoveryHeader title={t(route.history ? 'season.history' : 'season.title')} onBack={onBack}>{season && !route.history && <button type="button" className="discovery-text-button" onClick={() => { setRulesOpen(true); void fetchRules(); }}>{t('season.rules')}</button>}</DiscoveryHeader>
    <div className="season-content">
    {!online && <p className="season-notice" role="status">{t(overview || state.historyLoaded ? 'season.offline' : 'season.offlineFirst')}</p>}
    {route.history ? <section className="season-history"><div className="season-section-heading"><h1>{t('season.history')}</h1><button type="button" className="duel-text-button" onClick={() => void fetchHistory()} disabled={state.historyLoading}>{t('season.refresh')}</button></div>
      {state.historyError && notice('season.historyError', () => void fetchHistory())}
      {!state.historyLoaded && state.historyLoading && <p role="status">{t('season.loading')}</p>}
      {state.historyLoaded && !state.history.length && <SocialEmpty title={t('season.emptyHistory')} description={t('season.emptyHistoryHint')} />}
      <ol>{state.history.map(result => <li key={result.seasonId}><button type="button" onClick={() => openSeasonRoute(result.seasonId)}><span className="season-kicker">{t('season.number', { number: result.seasonNumber })}</span><strong><bdi dir="auto">{seasonText(result.name, language)}</bdi></strong><span>{result.ownStanding?.qualified && result.ownStanding.place ? t('season.finalPlace') + ' #' + seasonNumber(result.ownStanding.place, language) : t('season.notQualified')}</span><small>{t('season.confirmed', { date: seasonDate(result.publishedAtMs, language), revision: result.revision })}</small>{result.correctionNotice && <small className="season-correction">{t('season.corrected')}: {result.correctionNotice}</small>}</button></li>)}</ol>
      {state.historyCursor && <button type="button" className="duel-button duel-button--secondary" disabled={state.historyLoading} onClick={() => void fetchHistory(true)}>{t(state.historyLoading ? 'season.loading' : 'season.moreHistory')}</button>}
      <button type="button" className="duel-text-button" onClick={() => openSeasonRoute()}>{t('season.current')}</button>
    </section> : <>
      {!overview && <h1 className="sr-only">{t('season.title')}</h1>}
      {state.error && notice(overview ? 'season.refreshError' : 'season.error', () => void refresh())}
      {!overview ? !state.error && <SocialEmpty title={t('season.loading')} /> : !season ? <section className="season-empty"><h1>{t(route.id ? 'season.notFound' : overview.available ? 'season.noSeason' : 'season.unavailable')}</h1><p>{t(route.id ? 'season.notFoundHint' : overview.available ? 'season.noSeasonHint' : 'season.unavailableHint')}</p>{route.id && <button type="button" className="duel-text-button" onClick={() => openSeasonRoute()}>{t('season.current')}</button>}<button type="button" className="duel-button" onClick={() => onOpenPlay()}>{t('season.play')}</button></section> : <>
        <header className="season-heading"><SeasonOrbit /><div><div className="season-heading__meta"><span>{t('season.number', { number: season.seasonNumber })}</span><span className="season-status-dot">{t(stateLabel)}</span></div><h1><bdi dir="auto">{seasonText(season.name, language)}</bdi></h1>{rules?.topics.length ? <p className="season-heading__topic"><strong>{rules.topics.map(topic => seasonText(topic.label, language)).join(' · ')}</strong></p> : null}<p className="season-heading__date">{t(lifecycle === 'scheduled' ? 'season.starts' : ended ? 'season.ended' : 'season.ends', { date: shortDate(lifecycle === 'scheduled' ? season.scheduledStartsAtMs : season.endsAtMs) })}</p></div></header>
        {overview.notices.filter(item => item.code !== 'admissions_paused').map((item, index) => <p className="season-notice" key={item.code + index}>{seasonText(item.message, language)}</p>)}
        {lifecycle === 'active' && !overview.admissionsPaused && !overview.capabilities.play && <p className="season-notice" role="status">{t('season.admissionsClosedHint')}</p>}
        {(delayed || paused || ['scheduled', 'settling', 'cancelled'].includes(lifecycle || '')) && <section className="season-status-message" role="status"><h2>{t(stateLabel)}</h2><p>{t(delayed ? 'season.delayedHint' : paused ? 'season.pausedHint' : 'season.' + lifecycle + 'Hint')}</p>{lifecycle === 'cancelled' && season.cancellationReason && <p>{season.cancellationReason}</p>}</section>}
        {state.outcomeError && notice('season.error', () => void fetchOutcome())}
        {state.outcome?.correctionNotice && <section className="season-notice"><h2>{t('season.corrected')}</h2><p>{state.outcome.correctionNotice}</p></section>}
        {own?.eligibility && own.eligibility !== 'eligible' && <section className="season-notice" role="status"><h2>{t('season.eligibility.' + own.eligibility)}</h2><p>{t(own.eligibility === 'review' ? 'season.reviewHint' : 'season.eligibilityHint')}</p></section>}

        <div className="season-tabs" role="tablist" aria-label={t('season.sections')}>{tabs.map((tab, index) => <button type="button" ref={element => { tabRefs.current[index] = element; }} key={tab} id={'season-tab-' + tab} role="tab" aria-selected={route.tab === tab} aria-controls={'season-panel-' + tab} tabIndex={route.tab === tab ? 0 : -1} onKeyDown={event => tabKey(event, index)} onClick={() => changeTab(tab)}>{t('season.' + tab)}</button>)}</div>
        <section className="season-panel" id={'season-panel-' + route.tab} role="tabpanel" aria-labelledby={'season-tab-' + route.tab} tabIndex={0}>
          {route.tab === 'overview' && <>
            <section className={'season-personal' + (final && !own ? ' season-personal--empty' : '')} data-rank={rank?.id} aria-labelledby="season-progress-heading">
              {final && !own ? <>
                <span className="season-kicker">{t('season.yourResult')}</span>
                <h2 id="season-progress-heading">{t('season.didNotParticipate')}</h2>
              </> : <>
                <div className="season-personal__summary">
                  <div className="season-personal__rank">
                    {rating != null && <SeasonRankArt rank={rank} />}
                    <div>
                      <span className="season-kicker" id="season-progress-heading">{t(ended ? 'season.yourResult' : 'season.yourProgress')}</span>
                      <h2>{seasonText(rank?.label, language) || t(ended ? 'season.seasonRecord' : 'season.startSeason')}</h2>
                      {rating != null && <span className="season-personal__rating">{seasonNumber(rating, language)}<small>{t(final ? 'season.finalRating' : 'season.rating')}</small></span>}
                    </div>
                  </div>
                  {!ended && !own?.qualified && <SeasonProgressEmblem progress={rules ? Math.min(requiredGames > 0 ? games / requiredGames : 1, requiredOpponents > 0 ? opponents / requiredOpponents : 1) : 0} />}
                  {own?.qualified && <div className="season-personal__place"><span>{t(final ? 'season.finalPlace' : 'season.place')}</span><strong>{own.eligibility === 'eligible' && officialPlace ? '#' + seasonNumber(officialPlace, language) : '—'}</strong>{!ended && overview.placePending && <small>{t('season.placeUpdating')}</small>}</div>}
                </div>
                {ended && own ? <>
                  <dl className="season-final-stats"><div><dt>{t('season.qualifyingGames')}</dt><dd>{seasonNumber(own.qualifyingGames, language)}</dd></div><div><dt>{t('season.opponents')}</dt><dd>{seasonNumber(own.distinctOpponents, language)}</dd></div></dl>
                  {!own.qualified && <p className="season-finished-copy">{t('season.notQualified')}</p>}
                </> : rules && !ended && <div className="season-qualification">{[[t('season.games'), games, requiredGames], [t('season.opponents'), opponents, requiredOpponents]].map(([label, current, required]) => <div key={label}><div><span>{label}</span><strong>{t('season.progress', { value: seasonNumber(Number(current), language), total: seasonNumber(Number(required), language) })}</strong></div><progress value={Math.min(Number(current), Number(required))} max={Number(required) || 1} aria-label={String(label)} /></div>)}<p className="season-qualification__hint">{t(own?.qualified ? 'season.qualified' : 'season.standingsProgress')}</p></div>}
              </>}
              {final ? hasOwnedRewards && onOpenCollection ? <button type="button" className="duel-button" onClick={onOpenCollection}>{t('season.collection')}</button> : <button type="button" className="duel-button duel-button--secondary" onClick={() => changeTab('standings')}>{t('season.viewFinalStandings')}</button> : <button type="button" className="duel-button" onClick={play}>{t(lifecycle === 'active' && !paused ? 'season.play' : 'season.ordinaryPlay')}<ChevronRightIcon size={18} aria-hidden="true" /></button>}
            </section>
            {(!final || own || previewRewards.length > 0 || state.rewardsError) && <section className="season-next-goal"><div className="season-section-heading"><h2>{t(ended ? 'season.seasonRewards' : 'season.yourMilestones')}</h2><button type="button" className="duel-text-button" onClick={() => changeTab('rewards')}>{t('season.seeRewards')}</button></div>
              {!ended && rating != null && rules && <div className="season-rank-next"><span>{nextRank ? t('season.nextRank', { rating: seasonNumber(nextRank.minimumRating - rating, language), rank: seasonText(nextRank.label, language) }) : t('season.highestRank')}</span>{nextRank && <progress value={rating - (rank?.minimumRating ?? rules.seed.floor)} max={nextRank.minimumRating - (rank?.minimumRating ?? rules.seed.floor)} aria-label={t('season.rankProgress')} />}</div>}
              {state.rewardsError && notice('season.rewardsError', () => void fetchRewards())}
              <div className="season-milestones">{previewRewards.map(reward => <SeasonRewardPreview compact key={reward.instanceId + ':' + reward.rule.id} reward={reward} overview={overview} name={user?.displayName || user?.username || t('profile.defaultPlayerName')} avatar={user?.photoUrl} />)}</div>
              {ended && state.rewards && !state.rewardsError && !previewRewards.length && <p className="season-muted">{t(lifecycle === 'settling' ? 'season.rewardsSettling' : 'season.noSeasonRewards')}</p>}
            </section>}
            <ChampionshipTeaser seasonEnded={ended} onOpen={() => changeTab('championship')} />
            {onOpenJourney && <button type="button" className="season-learning-link" onClick={onOpenJourney}>
              <span className="season-learning-link__icon" aria-hidden="true"><BookIcon size={22} /></span>
              <strong>{t('season.learningProgress')}</strong>
              <ChevronRightIcon className="season-learning-link__arrow" size={18} aria-hidden="true" />
            </button>}
          </>}
          {route.tab === 'championship' && <ChampionshipView onOpenTournament={onOpenTournament} seasonEnded={['settling', 'finalized', 'archived', 'cancelled'].includes(lifecycle || '')} online={online} onOpenPlayer={onOpenPlayer} />}
          {route.tab === 'standings' && <><div className="season-section-heading"><h2>{t(final ? 'season.finalStandings' : 'season.standings')}</h2><button type="button" className="duel-text-button" disabled={board.loading} onClick={() => void fetchBoard()}>{t(board.loading ? 'season.refreshing' : 'season.refresh')}</button></div><div className="season-board-views" role="group" aria-label={t('season.boardViews')}>{(['top', 'nearby'] as const).map(view => <button type="button" key={view} aria-pressed={state.boardView === view} onClick={() => changeTab('standings', view)}>{t('season.' + view)}</button>)}</div>
            {state.boardView === 'nearby' && (!own?.qualified || own.eligibility !== 'eligible') ? <p className="season-notice">{t(own?.qualified ? 'season.nearbyUnavailable' : ended ? 'season.notQualified' : 'season.nearbyLocked')}</p> : <>
              {board.error && notice('season.boardError', () => void fetchBoard())}{board.refreshRequired && notice('season.snapshotExpired', () => void fetchBoard())}
              {board.page && <p className="season-muted">{t('season.qualifiedPlayers', { count: board.page.total })}</p>}
              {championship.overview?.available && championship.overview.state !== 'cancelled' && !championship.overview.cutoff?.sourceChanged && <div className="season-final-legend"><div><span className="is-final-top8">{t('championship.board.topGroup', { count: Math.min(8, championship.overview.config?.capacity || 8) })}</span>{(championship.overview.config?.capacity || 0) > 8 && <span className="is-final-top32">{t('championship.board.topGroup', { count: Math.min(32, championship.overview.config?.capacity || 32) })}</span>}{(championship.overview.config?.capacity || 0) > 32 && <span className="is-final-selected">{t('championship.board.eventPlaces', { count: championship.overview.config?.capacity })}</span>}</div><details className="season-cutoff-explanation"><summary>{t('championship.qualification')}</summary><p>{t(championship.overview.cutoff?.selection === 'frozen' ? 'championship.board.frozenHint' : 'championship.board.provisionalHint')}</p></details></div>}
              <p className="season-board-columns">{t('season.boardColumns')}</p><div className="season-standings" aria-busy={board.loading}>{board.page?.rows.map(entry => <SeasonStandingRow key={entry.userId} entry={entry} self={entry.userId === user?.userId} onOpen={onOpenPlayer} />)}</div>
              {!board.page && board.loading && <p role="status">{t('season.loading')}</p>}{board.page && !board.page.rows.length && !board.loading && <SocialEmpty title={t('season.emptyBoard')} description={t('season.emptyBoardHint')} />}
              {board.page && <p className="season-muted">{t('season.updated', { date: date(board.page.createdAtMs) })}</p>}{board.page?.nextCursor && !board.refreshRequired && <button type="button" className="duel-button duel-button--secondary" disabled={board.loading} onClick={() => void fetchBoard(true)}>{t(board.loading ? 'season.loading' : 'season.more')}</button>}
            </>}</>}
          {route.tab === 'rewards' && <><h2>{t('season.rewards')}</h2><details className="championship-details"><summary>{t('season.rewardDetails')}</summary><p>{t('season.rewardHint')}</p><p>{t('season.rewardFamilies')}</p></details>{state.rewardsError && notice('season.rewardsError', () => void fetchRewards())}{!state.rewards && state.rewardsLoading && <p role="status">{t('season.loading')}</p>}{state.rewards?.rewards.map(reward => <SeasonRewardPreview onReveal={() => { if (user?.userId && seasonId) setReveal({ owner: user.userId, season: seasonId, instance: reward.instanceId }); }} key={reward.instanceId + ':' + reward.rule.id} reward={reward} overview={overview} name={user?.displayName || user?.username || t('profile.defaultPlayerName')} avatar={user?.photoUrl} />)}{state.rewards && !state.rewards.rewards.length && <p>{t(lifecycle === 'settling' ? 'season.rewardsSettling' : 'season.noRewards')}</p>}{onOpenCollection && <button type="button" className="duel-button duel-button--secondary" onClick={onOpenCollection}>{t('season.collection')}</button>}</>}
        </section>
        {state.currentOverview?.season && state.currentOverview.season.id !== season.id && <button type="button" className="season-profile-link" onClick={() => openSeasonRoute(state.currentOverview!.season!.id)}><strong>{t(state.currentOverview.state === 'scheduled' ? 'season.nextSeason' : 'season.current')}: {seasonText(state.currentOverview.season.name, language)}</strong><small>{t('season.starts', { date: seasonDate(state.currentOverview.season.scheduledStartsAtMs, language, state.currentOverview.season.timezone) })}</small></button>}
      </>}
      {route.tab === 'overview' && <nav className="season-links" aria-label={t('season.title')}>
        <button type="button" className="season-links__history" onClick={() => openSeasonRoute(undefined, true)}><ArchiveIcon size={19} aria-hidden="true" /><span>{t('season.history')}</span><ChevronRightIcon size={14} aria-hidden="true" /></button>
        <button type="button" className="season-links__rankings" onClick={onOpenRankings}><ChartIcon size={19} aria-hidden="true" /><span>{t('season.allRankings')}</span><ChevronRightIcon size={14} aria-hidden="true" /></button>
      </nav>}
    </>}
    </div>
    {rulesOpen && <SocialDialog title={t('season.rules')} onClose={() => setRulesOpen(false)}>{state.rulesError && notice('season.rulesError', () => void fetchRules())}{rules ? <><SeasonRulesContent rules={rules} revision={overview?.rulesRevision ?? 1} /><div className="season-rules"><section><h3>{t('season.yourProgress')}</h3>{own && <p>{t('season.earnedPeak')}: <strong>{peak ? seasonText(peak.label, language) : t('season.noEarnedPeak')}</strong></p>}<p>{t('season.ratingSeparate')}</p>{!own?.qualified && <p>{t(ended ? 'season.notQualified' : 'season.noOfficialPlace')}</p>}</section></div></> : !state.rulesError && <p role="status">{t('season.loading')}</p>}</SocialDialog>}
    {playOpen && rules && <SocialDialog title={t('season.rule.topics')} onClose={() => setPlayOpen(false)}><p>{t('season.rule.eligibilityText')}</p><div className="season-topic-actions">{rules.topics.map(topic => <button type="button" className="duel-button duel-button--secondary" key={topic.id} onClick={() => { setPlayOpen(false); onOpenPlay(topic.key); }}>{seasonText(topic.label, language)}</button>)}</div></SocialDialog>}
    {revealedAward && <AwardRevealDialog awards={[revealedAward]} owner onClose={closeReveal} onExploreRewards={onOpenCollection} />}
  </div></main>;
}
export default SeasonScreen;
