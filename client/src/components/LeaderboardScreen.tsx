import { useAccent, useChange } from '../hooks/useAccent';
import { searchTopics } from '../lib/topicSearch';
import { playableForBoard } from '../lib/playTopics';
import { useScreenScroll } from '../hooks/useScreenScroll';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useLeaderboardStore,
  getLeaderboardKey,
  type LeaderboardQuery,
  type LeaderboardRecord,
} from '../stores/leaderboardStore';
import { useCategoryStore } from '../stores/categoryStore';
import { useRankStore } from '../stores/rankStore';
import { useAuthStore } from '../stores/authStore';
import { DiscoveryHeader, TopicArtwork, TopicName, SectionTitle } from './discovery/DiscoveryUI';
import { SocialDialog, SocialEmpty } from './social/SocialUI';
import { Podium, StandingRow, type Standing } from './competition/CompetitionUI';
import { CalendarIcon, SearchIcon, XIcon } from './ui/Icons';
import '../styles/people-rankings.css';

function initialQuery(): LeaderboardQuery {
  const fallback = useLeaderboardStore.getState().currentQuery;
  const params = new URLSearchParams(window.location.hash.split('?')[1]);
  const scope = params.get('scope'),
    timeframe = params.get('time');
  return {
    scope: scope === 'global' || scope === 'friends' || scope === 'topic' ? scope : fallback.scope,
    timeframe:
      timeframe === 'all' || timeframe === 'daily' || timeframe === 'weekly' || timeframe === 'monthly'
        ? timeframe
        : fallback.timeframe,
    categoryId: params.has('topic') ? params.get('topic') : fallback.categoryId,
  };
}
export function LeaderboardScreen({
  onBack,
  onOpenPlayer,
  onOpenSeason,
  onOpenPlay,
}: {
  onBack: () => void;
  onOpenPlayer: (id: string) => void;
  onOpenSeason: () => void;
  onOpenPlay: (topicId?: string) => void;
}) {
  const { t } = useTranslation();
  const userId = useAuthStore((s) => s.user?.userId);
  const state = useLeaderboardStore();
  const { setQuery, fetchLeaderboard, fetchNextPage } = state;
  const {
    categories,
    fetchCategories,
    error: categoryError,
    isLoading: categoriesLoading,
  } = useCategoryStore();
  const { fetchRankTiers, tiers } = useRankStore();
  const [query, changeQuery] = useState(initialQuery);
  const [topicPicker, setTopicPicker] = useState<'all' | 'ranked' | 'children' | null>(null);
  const [topicSearch, setTopicSearch] = useState('');
  const rated = useMemo(() => {
    const eligible = playableForBoard(categories, 'ranked');
    const parents = new Set(eligible.map(topic => topic.parentId));
    return eligible.filter(topic => !parents.has(topic.id));
  }, [categories]);
  const ratedChildren = query.scope === 'topic' ? rated.filter(item => item.parentId === query.categoryId) : [];
  const canPlay = query.scope === 'topic'
    ? rated.some(item => item.id === query.categoryId)
    : rated.some(item => (item.effectiveRatingPolicy || 'global') === 'global');
  const openPicker = (scope: 'all' | 'ranked' | 'children') => {
    setTopicSearch('');
    setTopicPicker(scope);
  };
  const pickerChoices = topicPicker === 'children' ? ratedChildren : topicPicker === 'ranked' ? rated : categories;
  const visibleTopics = topicPicker ? searchTopics(pickerChoices, topicSearch) : [];
  useEffect(() => {
    void fetchCategories();
    void fetchRankTiers();
  }, [fetchCategories, fetchRankTiers]);
  useEffect(() => {
    setQuery(query);
    const params = new URLSearchParams({ scope: query.scope, time: query.timeframe });
    if (query.scope === 'topic' && query.categoryId) params.set('topic', query.categoryId);
    window.history.replaceState(window.history.state, '', '#/rankings?' + params);
  }, [query, setQuery, userId]);
  const key = getLeaderboardKey(query);
  const data = state.leaderboardsByKey[key];
  const loading = !!state.loadingByKey[key];
  const error = state.errorByKey[key];
  const topic = categories.find((c) => c.id === query.categoryId);
  const map = (record: LeaderboardRecord): Standing => ({
    id: record.ownerId,
    rank: record.rank,
    name: record.username,
    avatar: record.avatarUrl,
    score: record.score,
    tierKey: record.rankTier || undefined,
    detail: tiers.find((tier) => tier.tierKey === record.rankTier)?.name,
  });
  const entries = data?.records.map(map) || [];
  const mine = data?.userRank ? map(data.userRank) : null;
  const needsTopic = query.scope === 'topic' && !query.categoryId;
  const scrollRef = useScreenScroll(key, !!data || needsTopic || !!error);
  const refresh = () => void fetchLeaderboard(query);
  const accent = useAccent();
  const tied = !!mine && entries.some(entry => entry.id !== mine.id && entry.rank === mine.rank);
  const rank = mine?.id === userId && !tied ? mine?.rank : undefined;
  useChange(key + ':' + userId, rank, before => {
    if (!rank || !before || rank >= before || rank > 3) return;
    const root = scrollRef.current;
    accent(root?.querySelector('.competition-podium .competition-you')?.closest('button')?.querySelector('.social-portrait'), 'gold',
      root?.querySelector('.competition-personal .standing-row__score'));
  });
  return (
    <main
      ref={scrollRef}
      className="discovery arena social-page competition-page rankings-page reference-paper content-scrollable"
      id="rankings-screen"
    >
      <div className="discovery-wrap social-wrap">
        <DiscoveryHeader title={t('competition.rankings')} onBack={onBack}>
          <button
            className="discovery-icon-button"
            aria-label={t('competition.season')}
            onClick={onOpenSeason}
          >
            <CalendarIcon size={22} />
          </button>
        </DiscoveryHeader>
        <h1 className="sr-only">{t('competition.rankings')}</h1>
        <div className="social-tabs" role="group" aria-label={t('competition.scopeLabel')}>
          {(['global', 'friends', 'topic'] as const).map((scope) => (
            <button
              key={scope}
              aria-pressed={query.scope === scope}
              onClick={() => changeQuery({ ...query, scope })}
            >
              {t('competition.scope.' + scope)}
            </button>
          ))}
        </div>
        <div className="competition-periods" role="group" aria-label={t('competition.periodLabel')}>
          {(['all', 'daily', 'weekly', 'monthly'] as const).map((timeframe) => (
            <button
              key={timeframe}
              aria-pressed={query.timeframe === timeframe}
              onClick={() => changeQuery({ ...query, timeframe })}
            >
              {t('competition.period.' + timeframe)}
            </button>
          ))}
        </div>
        {query.scope === 'topic' && (
          <button className="competition-topic" onClick={() => openPicker('all')}>
            {topic && <TopicArtwork topic={topic} />}
            <span>
              <small>{t('competition.scope.topic')}</small>
              <strong>{topic?.name || t('competition.chooseTopic')}</strong>
            </span>
          </button>
        )}
        {error && (
          <div className="duel-notice" data-feedback="notice" role="alert">
            {t('competition.loadError')}
            <button className="duel-text-button" onClick={refresh}>
              {t('common.retry')}
            </button>
          </div>
        )}
        {needsTopic ? (
          <SocialEmpty
            title={t('competition.chooseTopic')}
            description={t('competition.chooseTopicHint')}
            action={t('competition.browseTopics')}
            onAction={() => openPicker('all')}
          />
        ) : (loading && !data) || (!categories.length && categoriesLoading && !entries.length) ? (
          <SocialEmpty title={t('social.loading')} />
        ) : !error && !entries.length && !canPlay ? (
          <SocialEmpty
            title={t(categoryError && !categories.length ? 'competition.topicsError' : 'competition.noStandings')}
            description={categoryError && !categories.length ? undefined : t(ratedChildren.length
              ? 'competition.subtopicRatings' : query.scope === 'topic'
                ? 'competition.unratedTopic' : 'competition.noGlobalTopics')}
            action={t(rated.length ? 'competition.browseRated' : 'common.retry')}
            onAction={() => rated.length
              ? openPicker(ratedChildren.length ? 'children' : 'ranked')
              : void fetchCategories({ force: true })}
          />
        ) : !error && entries.length === 0 ? (
          <SocialEmpty
            title={t('competition.empty')}
            description={t('competition.emptyHint')}
            action={t('competition.playRanked')}
            onAction={() => onOpenPlay(query.scope === 'topic' ? query.categoryId || undefined : undefined)}
          />
        ) : (
          <div className="rankings-content" key={key}>
            <div className="rankings-stage">
              <div className="rankings-stage__heading">
                <h2>{t('competition.leadingPlayers')}</h2>
                <span>{t('competition.period.' + query.timeframe)}</span>
              </div>
              {entries.length > 0 && <Podium entries={entries} userId={userId} onOpen={onOpenPlayer} />}
              {!!data && (
                <section className="competition-personal">
                  <h2>{t('competition.yourPosition')}</h2>
                  {mine ? (
                    <StandingRow entry={mine} self onOpen={onOpenPlayer} />
                  ) : (
                    <p>{t('competition.unrankedHint')}</p>
                  )}
                </section>
              )}
            </div>
            <section className="competition-standings reference-paper" aria-busy={loading}>
              <SectionTitle
                title={t('competition.standings')}
                action={t(loading ? 'social.loading' : 'competition.refresh')}
                onAction={loading ? undefined : refresh}
              />
              <p className="competition-caption">
                {typeof data?.total === 'number' && data.total >= entries.length + (data.hasMore ? 1 : 0)
                  ? t('competition.players', { count: data.total })
                  : t('competition.loadedPlayers', { count: entries.length })}
              </p>
              <div className="standing-list">
                {entries.map((entry) => (
                  <StandingRow
                    key={entry.id}
                    entry={entry}
                    self={entry.id === userId}
                    onOpen={onOpenPlayer}
                  />
                ))}
              </div>
              {data?.hasMore && (
                <button
                  className="duel-button duel-button--secondary social-load-more"
                  disabled={loading}
                  onClick={() => void fetchNextPage(query)}
                >
                  {t(loading ? 'social.loading' : 'social.loadMore')}
                </button>
              )}
            </section>
          </div>
        )}
        <button className="competition-link" onClick={onOpenSeason}>
          <CalendarIcon size={23} />
          <span>
            <strong>{t('competition.season')}</strong>
          </span>
        </button>
        {topicPicker && (
          <SocialDialog title={t('competition.chooseTopic')} onClose={() => setTopicPicker(null)}>
            <label className="social-search">
              <SearchIcon size={19} />
              <span className="sr-only">{t('competition.searchTopics')}</span>
              <input
                type="search"
                value={topicSearch}
                onChange={(e) => setTopicSearch(e.target.value)}
                placeholder={t('competition.searchTopics')}
              />
              {topicSearch && (
                <button aria-label={t('discovery.clearSearch')} onClick={() => setTopicSearch('')}>
                  <XIcon size={19} />
                </button>
              )}
            </label>
            {categoryError && !categories.length ? (
              <SocialEmpty
                title={t('competition.topicsError')}
                action={t('common.retry')}
                onAction={() => void fetchCategories({ force: true })}
              />
            ) : categoriesLoading ? (
              <SocialEmpty title={t('social.loading')} />
            ) : (
              <div className="social-challenge-topics">
                {visibleTopics
                  .map((c) => (
                    <button
                      key={c.id}
                      aria-pressed={query.categoryId === c.id}
                      onClick={() => {
                        changeQuery({ ...query, scope: 'topic', categoryId: c.id });
                        setTopicPicker(null);
                      }}
                    >
                      <TopicArtwork topic={c} />
                      <span><TopicName name={c.name} highlight={topicSearch} /></span>
                    </button>
                  ))}
                {!visibleTopics.length && (
                  <SocialEmpty title={t('competition.noTopics')} />
                )}
              </div>
            )}
          </SocialDialog>
        )}
      </div>
    </main>
  );
}
export default LeaderboardScreen;
