import { screenIntent } from '../lib/screen-loaders';
import { useEffect, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useTranslation } from 'react-i18next';
import { useAuthStore } from '../stores/authStore';
import { useCategoryStore } from '../stores/categoryStore';
import { useHomeStore, type HomeBanner } from '../stores/homeStore';
import { useTopicFollowStore } from '../stores/topicFollowStore';
import { NotificationsButton } from '../components/activity/NotificationsButton';
import { useTournamentStore } from '../stores/tournamentStore';
import { useGameStore } from '../stores/gameStore';
import { MessagesButton } from '../components/chat/MessagesButton';
import {
  SearchIcon,
  SettingsIcon,
  PlayIcon,
  TrophyIcon,
  FlagIcon,
  BookIcon,
} from '../components/ui/Icons';
import {
  DiscoveryHeader,
  DiscoveryState,
  SectionTitle,
  TopicCard,
} from '../components/discovery/DiscoveryUI';
import { PlayerPortrait } from '../components/social/SocialUI';
import { AnimatedNumber } from '../components/ui/AnimatedNumber';
import { getTournamentCurrentActionLabel } from '../components/tournament/currentActionCopy';
import { getTournamentJoinErrorMessage } from '../components/tournament/joinErrors';
import '../styles/home-lobby.css';
import { SeasonHomeEntry } from '../components/seasons/SeasonEntry';
import { SavedChallengeEntry } from '../components/challenges/SavedChallengeEntry';

interface HomeScreenProps {
  onOpenSettings: () => void;
  onOpenTournaments: () => void;
  onOpenTournamentDetail: (id: string) => void;
  onOpenNotifications: () => void;
  onOpenTopics: () => void;
  onOpenTopic: (id: string) => void;
  onOpenPlay: () => void;
  onOpenRankings: () => void;
  onOpenSeason: () => void;
  onOpenFriends: () => void;
  onOpenProfile: () => void;
  onOpenChallenges?: (id?: string) => void;
}
export function HomeScreen(props: HomeScreenProps) {
  const { t } = useTranslation();
  const user = useAuthStore((state) => state.user);
  const { categories, fetchCategories } = useCategoryStore(useShallow(state => ({ categories: state.categories, fetchCategories: state.fetchCategories })));
  const home = useHomeStore(useShallow(state => ({ config: state.config, error: state.error, isLoading: state.isLoading, fetchHomeConfig: state.fetchHomeConfig })));
  const follows = useTopicFollowStore(useShallow(state => ({ topicIds: state.topicIds, error: state.error, loaded: state.loaded, loading: state.loading, fetch: state.fetch })));
  const fetchFollows = follows.fetch;
  const fetchHomeConfig = home.fetchHomeConfig;
  const { currentTournamentAction, fetchCurrentTournamentAction, initiateReadyCheck } = useTournamentStore(useShallow(state => ({ currentTournamentAction: state.currentTournamentAction, fetchCurrentTournamentAction: state.fetchCurrentTournamentAction, initiateReadyCheck: state.initiateReadyCheck })));
  const joinDirectMatch = useGameStore((state) => state.joinDirectMatch);
  const [actionError, setActionError] = useState<string | null>(null);
  useEffect(() => {
    void fetchCategories();
    void fetchFollows(true);
    void fetchHomeConfig();
    void fetchCurrentTournamentAction({ background: true });
    const refresh = () => {
      if (!document.hidden) {
        void fetchHomeConfig(true);
        void fetchCategories();
        void fetchCurrentTournamentAction({ background: true });
      }
    };
    const timer = window.setInterval(refresh, 30_000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [fetchCategories, fetchFollows, fetchHomeConfig, fetchCurrentTournamentAction]);
  if (!user) return null;
  const followed = categories.filter((c) => follows.topicIds.includes(c.id));
  const action =
    currentTournamentAction && !['none', 'view_results'].includes(currentTournamentAction.kind)
      ? currentTournamentAction
      : null;
  const openCurrentTournament = async () => {
    if (!action) return;
    setActionError(null);
    if (['ready_up', 'play_match', 'rejoin_match'].includes(action.kind) && action.nakamaMatchId) {
      try {
        await joinDirectMatch(action.nakamaMatchId, undefined, { tournamentId: action.tournamentId });
      } catch (error) {
        setActionError(
          getTournamentJoinErrorMessage(error, t, 'play', {
            participantStatus: action.participantStatus,
            finalPlacement: action.finalPlacement,
            roundNumber: action.roundNumber,
          })
        );
      }
    } else if (action.kind === 'ready_up' && action.tournamentId && action.matchId) {
      initiateReadyCheck(
        action.tournamentId,
        action.matchId,
        action.opponentName || t('tournaments.opponent')
      );
    } else if (action.tournamentId) props.onOpenTournamentDetail(action.tournamentId);
  };
  const featured = (home.config?.featuredCategories || []).flatMap((item) => {
    const category = categories.find((c) => c.id === item.categoryKey);
    return category ? [category] : [];
  });
  const bannerAction = (banner: HomeBanner): (() => void) | undefined => {
    const data = banner.actionData || {};
    if (banner.actionType === 'category') {
      const id = String(data.categoryKey || data.categoryId || data.category || banner.actionUrl || '');
      const topic = categories.find((c) => c.id === id || c.databaseId === id);
      return topic ? () => props.onOpenTopic(topic.id) : undefined;
    }
    if (banner.actionType === 'tournament' && (data.tournamentId || banner.actionUrl))
      return () => props.onOpenTournamentDetail(String(data.tournamentId || banner.actionUrl));
    if (banner.actionType === 'screen') {
      const screens: Record<string, () => void> = {
        topics: props.onOpenTopics,
        play: props.onOpenPlay,
        tournaments: props.onOpenTournaments,
        leaderboard: props.onOpenRankings,
        friends: props.onOpenFriends,
        profile: props.onOpenProfile,
        season: props.onOpenSeason,
        settings: props.onOpenSettings,
        notifications: props.onOpenNotifications,
      };
      return screens[String(data.screen || banner.actionUrl || '').replace(/^#?\//, '')];
    }
    return undefined;
  };
  const renderSection = (key: string) => {
    if (key === 'quick_match')
      return (
        <>
        <button className="home-lobby__action-row" onClick={props.onOpenPlay}>
          <span className="home-lobby__action-icon" aria-hidden="true">
            <PlayIcon size={22} />
          </span>
          <strong>{t('homeLobby.play', { defaultValue: 'Play' })}</strong>
        </button>
        <SavedChallengeEntry onOpen={props.onOpenChallenges} />
        </>
      );
    if (key === 'featured_categories' && featured.length)
      return (
        <section className="discovery-section">
          <SectionTitle
            title={t('discovery.handpicked')}
            action={t('discovery.seeAll')}
            onAction={props.onOpenTopics}
          />
          <div className="topic-grid">
            {featured.map((topic) => (
              <TopicCard
                key={topic.id}
                topic={topic}
                onOpen={props.onOpenTopic}
                following={follows.topicIds.includes(topic.id)}
              />
            ))}
          </div>
        </section>
      );
    if (key === 'featured_tournaments' && home.config?.featuredTournaments.length)
      return (
        <section className="discovery-section">
          <SectionTitle
            title={t('discovery.tournaments')}
            action={t('discovery.seeAll')}
            onAction={props.onOpenTournaments}
          />
          <div className="discovery-event-list">
            {home.config.featuredTournaments.map((event) => (
              <button key={event.id} onClick={() => props.onOpenTournamentDetail(event.id)}>
                <span className="topic-option-icon">
                  <FlagIcon size={23} />
                </span>
                <span>
                  <strong>{event.name}</strong>
                  <small>
                    {t('discovery.tournamentStatus.' + event.status, {
                      defaultValue: t('discovery.viewEvent'),
                    })}
                  </small>
                </span>
              </button>
            ))}
          </div>
        </section>
      );
    if (key === 'leaderboard_preview')
      return (
        <button className="home-lobby__action-row" {...screenIntent('leaderboard')} onClick={props.onOpenRankings}>
          <span className="home-lobby__action-icon" aria-hidden="true">
            <TrophyIcon size={22} />
          </span>
          <strong>{t('homeLobby.rankings', { defaultValue: 'Rankings' })}</strong>
        </button>
      );
    if (key === 'banners')
      return (
        <div className="discovery-banner-list">
          {home.config?.banners.map((banner) => {
            const onAction = bannerAction(banner);
            const safeUrl =
              banner.actionType === 'url' && /^https?:\/\//i.test(banner.actionUrl || '')
                ? banner.actionUrl
                : undefined;
            return (
              <article className="discovery-banner" key={banner.id}>
                {banner.imageUrl && (
                  <img
                    src={banner.imageUrl}
                    alt=""
                    loading="lazy"
                    onError={(event) => {
                      event.currentTarget.hidden = true;
                    }}
                  />
                )}
                <div>
                  <h2>{banner.title}</h2>
                  {banner.body && <p>{banner.body}</p>}
                  {onAction && (
                    <button className="discovery-text-button" onClick={onAction}>
                      {t('discovery.learnMore')}
                    </button>
                  )}
                  {safeUrl && (
                    <a
                      className="discovery-text-button"
                      href={safeUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {t('discovery.learnMore')} ↗
                    </a>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      );
    // Unsupported campaign types do not get a pretend daily challenge.
    return null;
  };
  return (
    <main className="discovery content-scrollable" id="home-screen">
      <div className="discovery-wrap">
        <DiscoveryHeader
          title={t('discovery.brand')}
          leading={
            <button
              className="discovery-icon-button"
              aria-label={t('settings.title')}
              {...screenIntent('settings')} onClick={props.onOpenSettings}
            >
              <SettingsIcon size={32} />
            </button>
          }
        >
          <button
            className="discovery-icon-button"
            aria-label={t('discovery.searchTopics')}
            onClick={props.onOpenTopics}
          >
            <SearchIcon size={21} />
          </button>
          <MessagesButton />
          <NotificationsButton onClick={props.onOpenNotifications} />
        </DiscoveryHeader>
        <div className="home-lobby__stage arena">
          <section className="home-identity">
            <button className="home-identity__profile" {...screenIntent('profile')} onClick={props.onOpenProfile}>
              <PlayerPortrait name={user.displayName || user.username} src={user.photoUrl} />
              <span className="home-lobby__profile-copy">
                <h1>{user.displayName || user.username}</h1>
                <small>@{user.username}</small>
              </span>
            </button>
            <div className="social-stats home-stats">
              <div>
                <span>{t('discovery.matches')}</span>
                <strong><AnimatedNumber value={user.profile?.gamesPlayed ?? 0} duration={280} /></strong>
              </div>
              <div>
                <span>{t('discovery.wins')}</span>
                <strong><AnimatedNumber value={user.profile?.wins ?? 0} duration={300} /></strong>
              </div>
              <div>
                <span>{t('reference.followedTopics')}</span>
                <strong>{follows.loaded ? <AnimatedNumber value={followed.length} duration={320} /> : '—'}</strong>
              </div>
            </div>
          </section>
          {action && (
            <div className="discovery-live-card">
              <span className="discovery-live-dot" />
              <div>
                <strong>{action.tournamentName}</strong>
                <span>{getTournamentCurrentActionLabel(action, t)}</span>
              </div>
              <button className="discovery-button" onClick={() => void openCurrentTournament()}>
                {getTournamentCurrentActionLabel(action, t)}
              </button>
            </div>
          )}
          {actionError && (
            <p role="alert" className="discovery-notice">
              {actionError}
            </p>
          )}
          <button className="home-lobby__tournament" {...screenIntent('tournaments')} onClick={props.onOpenTournaments}>
            <span className="home-lobby__tournament-copy">
              <strong>{t('homeLobby.tournaments', { defaultValue: 'Tournaments' })}</strong>
              <span className="home-lobby__tournament-action">
                {t('homeLobby.exploreTournaments', { defaultValue: 'Explore tournaments' })}
              </span>
            </span>
            <img
              src="/art/championship-trophy.webp"
              alt=""
              width="640"
              height="640"
              className="home-lobby__trophy"
              fetchPriority="high"
            />
          </button>
        </div>
        {home.isLoading && !home.config && <DiscoveryState loading title={t('discovery.loadingHome')} />}
        {home.error && (
          <p className="discovery-notice" role="alert">
            {t('discovery.homeError')}{' '}
            <button onClick={() => void home.fetchHomeConfig(true)}>{t('common.retry')}</button>
          </p>
        )}
        <section className="discovery-section home-followed">
          <SectionTitle
            title={t('reference.followedTopics')}
            action={t('homeLobby.explore', { defaultValue: 'Explore' })}
            onAction={followed.length > 0 ? props.onOpenTopics : undefined}
          />
          {follows.loading && !follows.loaded ? (
            <DiscoveryState loading title={t('discovery.loadingTopics')} />
          ) : followed.length > 0 ? (
            <div className="topic-grid">
              {followed.map((topic) => (
                <TopicCard key={topic.id} topic={topic} onOpen={props.onOpenTopic} following />
              ))}
            </div>
          ) : (
            <div className="home-lobby__follow-empty">
              <span className="home-lobby__action-icon" aria-hidden="true">
                <BookIcon size={22} />
              </span>
              <p>{t('homeLobby.followHint', { defaultValue: 'Follow topics for quick access.' })}</p>
              <button className="discovery-text-button" onClick={props.onOpenTopics}>
                {t('homeLobby.explore', { defaultValue: 'Explore' })}
              </button>
            </div>
          )}
          {follows.error && (
            <p className="discovery-notice" role="alert">
              {t('discovery.followError')}{' '}
              <button onClick={() => void follows.fetch(true)}>{t('common.retry')}</button>
            </p>
          )}
        </section>
        {home.config?.sections.map((section) => (
          <div className="home-lobby__configured-section" key={section.sectionKey}>
            {renderSection(section.sectionKey)}
          </div>
        ))}
        <nav className="home-lobby__shortcuts" aria-label={t('discovery.moreToExplore')}>
          <SeasonHomeEntry onOpen={props.onOpenSeason} />
        </nav>
      </div>
    </main>
  );
}
