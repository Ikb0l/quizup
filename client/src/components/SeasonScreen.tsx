import { useScreenScroll } from '../hooks/useScreenScroll';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AnimatedNumber } from './ui/AnimatedNumber';
import { useSeasonStore } from '../stores/seasonStore';
import { useAuthStore } from '../stores/authStore';
import { useRankStore } from '../stores/rankStore';
import { DiscoveryHeader, SectionTitle } from './discovery/DiscoveryUI';
import { SocialEmpty, SocialDialog } from './social/SocialUI';
import { RankEmblem, StandingRow } from './competition/CompetitionUI';
import { TrophyIcon, ChevronRightIcon } from './ui/Icons';

export function SeasonScreen({
  onBack,
  onOpenPlayer,
  onOpenRankings,
  onOpenPlay,
}: {
  onBack: () => void;
  onOpenPlayer: (id: string) => void;
  onOpenRankings: () => void;
  onOpenPlay: () => void;
}) {
  const { t, i18n } = useTranslation();
  const userId = useAuthStore((s) => s.user?.userId);
  const state = useSeasonStore();
  const { fetchCurrentSeason, fetchLeaderboard, reset } = state;
  const {
    tiers,
    fetchRankTiers,
    getRankByMmr,
    getNextRank,
    getRankProgress,
    getMmrToNextRank,
    error: rankError,
    lastFetched,
  } = useRankStore();
  const [now, setNow] = useState(Date.now);
  const [showRanks, setShowRanks] = useState(false);
  useEffect(() => {
    void fetchRankTiers();
  }, [fetchRankTiers]);
  useEffect(() => {
    void fetchCurrentSeason();
    return () => reset();
  }, [userId, fetchCurrentSeason, reset]);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);
  const scrollRef = useScreenScroll('season', !state.isLoading && !state.loadingMore);
  const season = state.currentSeason,
    ranking = state.userRanking;
  const start = season ? Date.parse(season.startDate) : NaN,
    end = season ? Date.parse(season.endDate) : NaN;
  const validDates = Number.isFinite(start) && Number.isFinite(end) && end > start;
  const days = validDates ? Math.max(0, Math.ceil((end - now) / 86400000)) : null;
  const progress = validDates ? Math.max(0, Math.min(100, ((now - start) / (end - start)) * 100)) : 0;
  const tier = ranking && lastFetched && !rankError ? getRankByMmr(ranking.mmr) : null;
  const next = ranking && tier ? getNextRank(ranking.mmr) : null;
  const date = (value: string) =>
    Number.isFinite(Date.parse(value))
      ? new Date(value).toLocaleDateString(i18n.language, { day: 'numeric', month: i18n.language.startsWith('uz') ? '2-digit' : 'short', year: 'numeric' })
      : '—';
  return (
    <main ref={scrollRef} className="discovery arena social-page competition-page content-scrollable" id="season-screen">
      <div className="discovery-wrap social-wrap">
        <DiscoveryHeader title={t('competition.season')} onBack={onBack}>
          <button
            className="discovery-icon-button"
            aria-label={t('competition.rankings')}
            onClick={onOpenRankings}
          >
            <TrophyIcon size={22} />
          </button>
        </DiscoveryHeader>
        {state.isLoading ? (
          <>
            <h1 className="sr-only">{t('competition.season')}</h1>
            <SocialEmpty title={t('social.loading')} />
          </>
        ) : state.error ? (
          <>
            <h1 className="sr-only">{t('competition.season')}</h1>
            <SocialEmpty
              title={t('competition.seasonError')}
              action={t('common.retry')}
              onAction={() => void fetchCurrentSeason()}
            />
          </>
        ) : !season ? (
          <>
            <div className="competition-heading">
              <span className="duel-eyebrow">{t('competition.newSeason')}</span>
              <h1>{state.available ? t('competition.noSeason') : t('competition.seasonUnavailable', { defaultValue: 'Seasons are not available yet' })}</h1>
              <p>{state.available ? t('competition.noSeasonHint') : t('competition.seasonUnavailableHint', { defaultValue: 'You can still play ranked matches and explore the regular rankings.' })}</p>
            </div>
          </>
        ) : (
          <>
            <section className="season-hero">
              <span className="season-hero__number" aria-hidden="true">
                {String(season.seasonNumber).padStart(2, '0')}
              </span>
              <span className="duel-eyebrow">
                {t('competition.seasonNumber', { number: season.seasonNumber })}
              </span>
              <h1>{season.name}</h1>
              <p>
                {date(season.startDate)} — {date(season.endDate)}
              </p>
              {validDates && (
                <div className="season-clock">
                  <span>
                    {t(days === 0 ? 'competition.seasonEnded' : 'competition.daysLeft', { count: days ?? 0 })}
                  </span>
                  <progress max={100} value={progress} aria-label={t('competition.seasonElapsed')} />
                </div>
              )}
            </section>
            <section className="season-rating">
              <RankEmblem tier={tier} />
              <div>
                <span className="duel-eyebrow">{t('competition.yourSeason')}</span>
                <h2>{tier?.name || t(ranking ? 'competition.seasonRating' : 'competition.notPlaced')}</h2>
                {ranking ? (
                  <p>
                    <strong><AnimatedNumber value={ranking.mmr} /></strong> MMR
                  </p>
                ) : (
                  <p>{t('competition.notPlacedHint')}</p>
                )}
              </div>
              {ranking && tier && (
                <div className="season-rating__progress">
                  <progress
                    max={100}
                    value={getRankProgress(ranking.mmr)}
                    aria-label={t('competition.rankProgress')}
                  />
                  <p>
                    {next
                      ? t('competition.nextRank', {
                          count: getMmrToNextRank(ranking.mmr) ?? 0,
                          rank: next.name,
                        })
                      : t('competition.highestRank')}
                  </p>
                </div>
              )}
              <div className="season-rating__actions">
                <button className="duel-button" onClick={onOpenPlay}>
                  {t('competition.playRanked')}
                </button>
                {lastFetched && !rankError && (
                  <button className="duel-button duel-button--secondary" onClick={() => setShowRanks(true)}>
                    {t('competition.rankGuide')}
                  </button>
                )}
              </div>
            </section>
            {ranking && (
              <dl className="season-stats">
                {[
                  [t('competition.position'), ranking.rank ? '#' + ranking.rank : '—'],
                  [t('social.peakRating'), ranking.peakMmr],
                  [t('discovery.matches'), ranking.gamesPlayed],
                  [t('discovery.wins'), ranking.wins],
                ].map(([label, value]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{typeof value === 'number' ? <AnimatedNumber value={value} /> : value}</dd>
                  </div>
                ))}
              </dl>
            )}
            <section className="competition-standings" aria-busy={state.loadingMore}>
              <SectionTitle
                title={t('competition.seasonStandings')}
                action={t('competition.refresh')}
                onAction={state.loadingMore ? undefined : () => void fetchCurrentSeason()}
              />
              <p className="competition-caption">{t('competition.players', { count: state.total })}</p>
              {state.leaderboardError && (
                <p className="duel-notice" role="alert">
                  {t('competition.loadError')}
                  <button
                    className="duel-text-button"
                    onClick={() => void fetchLeaderboard(state.leaderboard.length > 0)}
                  >
                    {t('common.retry')}
                  </button>
                </p>
              )}
              <div className="standing-list">
                {state.leaderboard.map((entry) => (
                  <StandingRow
                    key={entry.userId}
                    entry={{
                      id: entry.userId,
                      name: entry.displayName,
                      avatar: entry.avatarUrl,
                      rank: entry.rank,
                      score: entry.mmr,
                      detail: t('social.recordSummary', { count: entry.gamesPlayed, wins: entry.wins }),
                    }}
                    self={entry.userId === userId}
                    onOpen={onOpenPlayer}
                  />
                ))}
              </div>
              {!state.loadingMore && !state.leaderboardError && !state.leaderboard.length && (
                <SocialEmpty title={t('competition.empty')} description={t('competition.seasonEmptyHint')} />
              )}
              {state.loadingMore && !state.leaderboard.length && (
                <p role="status" className="competition-caption">
                  {t('social.loading')}
                </p>
              )}
              {state.nextOffset < state.total && (
                <button
                  className="duel-button duel-button--secondary social-load-more"
                  disabled={state.loadingMore}
                  onClick={() => void fetchLeaderboard(true)}
                >
                  {t(state.loadingMore ? 'social.loading' : 'social.loadMore')}
                </button>
              )}
            </section>
          </>
        )}
        <button className="competition-link" onClick={onOpenRankings}>
          <TrophyIcon size={23} />
          <span>
            <strong>{t('competition.viewRankings')}</strong>
            <small>{t('competition.allStandingsHint')}</small>
          </span>
          <ChevronRightIcon size={20} />
        </button>
        {showRanks && (
          <SocialDialog title={t('competition.rankGuide')} onClose={() => setShowRanks(false)}>
            <p className="social-muted">{t('competition.rankGuideHint')}</p>
            <ol className="rank-guide">
              {tiers.map((rank) => (
                <li key={rank.tierKey} aria-current={tier?.tierKey === rank.tierKey ? 'step' : undefined}>
                  <RankEmblem tier={rank} />
                  <div>
                    <strong>{rank.name}</strong>
                    <span>
                      {rank.minMmr.toLocaleString(i18n.language)}–{rank.maxMmr.toLocaleString(i18n.language)}{' '}
                      MMR
                    </span>
                  </div>
                  {tier?.tierKey === rank.tierKey && (
                    <small className="competition-you">{t('competition.you')}</small>
                  )}
                </li>
              ))}
            </ol>
          </SocialDialog>
        )}
      </div>
    </main>
  );
}
export default SeasonScreen;
