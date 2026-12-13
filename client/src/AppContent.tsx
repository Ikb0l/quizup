import { flushSync } from 'react-dom';
import { screens, prefetchScreen } from './lib/screen-loaders';
import type { AnnouncementAction } from '../../lib/announcements';
import './styles/app-styles.css';
import { openSeasonRoute, seasonStartParam } from './lib/seasons/presentation';
import { useCommunitySync } from './hooks/useCommunity';
import { openCommunity, communityPostPath } from './lib/community-navigation';
import type { NotificationDestination } from './components/activity/notificationDestination';
import { Suspense, lazy, memo, useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig } from 'framer-motion';
import { useShallow } from 'zustand/react/shallow';
import { useTranslation } from 'react-i18next';
import { ChallengeModal } from './components/ChallengeModal';
import { PlayMatchModal } from './components/PlayMatchModal';
import { TabBar } from './components/ui';
import { HomeScreen } from './screens/HomeScreen';
import { TopicsScreen } from './screens/TopicsScreen';
import { TopicDetailScreen } from './screens/TopicDetailScreen';
import { useAppNavigation } from './hooks/useAppNavigation';
import { usePlayEntry, type PlayEntry } from './hooks/usePlayEntry';
import { useTopicFollowStore } from './stores/topicFollowStore';
import { useLeaderboardStore } from './stores/leaderboardStore';
import {
  ActiveMatchPopup,
  ReadyCheckOverlay,
  ReconnectLeaveOverlay,
  ResumeMatchPopup,
  ToastContainer,
} from './overlays/GameOverlays';
import { useAuthStore } from './stores/authStore';
import { useCategoryStore } from './stores/categoryStore';
import { useFriendsStore } from './stores/friendsStore';
import { useGameStore } from './stores/gameStore';
import { useNotificationStore } from './stores/notificationStore';
import { useSettingsStore } from './stores/settingsStore';
import { useAppAudio } from './lib/audio/useAppAudio';
import { gameSounds } from './lib/audio/useSoundEffects';
import nakama from './shared/lib/nakama';
import { telegram } from './shared/lib/telegram';
import { useReportStore } from './stores/reportStore';
import { usePlayerFollowStore } from './stores/playerFollowStore';
import { FollowListModal } from './components/social/FollowListModal';
import { ReportDialog } from './components/reports/ReportDialog';
import { useProgressionSync } from './hooks/useProgressionSync';
import { useChatSync } from './hooks/useChatSync';
import { useBackgroundRefresh } from './hooks/useBackgroundRefresh';
import { ScreenLoading as AppLoadingScreen } from './components/ui/ScreenLoading';
import { useSavedChallengeStore } from './stores/savedChallengeStore';
import { savedChallengeStartParam } from './lib/saved-challenges';

type FeatureScreen = 'profile-edit' | 'none' | 'settings' | 'season' | 'reports' | 'messages' | 'notifications' | 'donate' | 'progression' | 'community' | 'challenges' | 'announcements';

const CommunityScreen = lazy(screens.activity.load);
const ProgressionScreen = lazy(() => import('./components/progression/ProgressionScreen').then(module => ({ default: module.ProgressionScreen })));
const DonateScreen = lazy(() => import('./components/DonateScreen'));
const FriendsScreen = lazy(screens.friends.load);
const LeaderboardScreen = lazy(screens.leaderboard.load);
const NotificationsScreen = lazy(() => import('./components/NotificationsScreen'));
const AnnouncementScreen = lazy(() => import('./screens/AnnouncementScreen').then(module => ({ default: module.AnnouncementScreen })));
const PlayerProfileScreen = lazy(screens.player.load);
const ProfileScreen = lazy(screens.profile.load);
const SeasonRewardCelebration = lazy(() => import('./components/seasons/SeasonRewardCelebration').then(module => ({ default: module.SeasonRewardCelebration })));
const SeasonScreen = lazy(() => import('./components/SeasonScreen'));
const SettingsScreen = lazy(screens.settings.load);
const MyReportsScreen = lazy(() => import('./components/reports/MyReportsScreen'));
const MessagesScreen = lazy(() => import('./components/chat/MessagesScreen'));
const TournamentDetailScreen = lazy(() => import('./components/TournamentDetailScreen'));
const TournamentsScreen = lazy(screens.tournaments.load);
const SearchingScreen = lazy(() => import('./components/game/SearchingScreen'));
const SavedChallengesScreen = lazy(() => import('./components/challenges/SavedChallengesScreen'));

const ProfileEditor = lazy(() => import('./components/profile/ProfileEditor').then(module => ({ default: module.ProfileEditor })));
const GameScreen = lazy(() =>
  import('./screens/game/GameScreens').then((module) => ({ default: module.GameScreen }))
);

const AppContent = memo(function AppContent() {
  const { t } = useTranslation();
  const user = useAuthStore(state => state.user);
  useChatSync(user?.userId || null);
  useCommunitySync();
  useProgressionSync(user?.userId || null);
  const setChallengeOwner = useSavedChallengeStore(state => state.setOwner);
  const fetchChallenges = useSavedChallengeStore(state => state.fetchList);
  useEffect(() => {
    setChallengeOwner(user?.userId || null);
    if (!user?.userId) return;
    void fetchChallenges();
    return () => setChallengeOwner(null);
  }, [user?.userId, setChallengeOwner, fetchChallenges]);
  useBackgroundRefresh(
    () => fetchChallenges({ background: true }),
    { intervalMs: 30_000, enabled: Boolean(user?.userId) }
  );
  const setReportOwner = useReportStore(state => state.setOwner);
  const setFollowOwner = usePlayerFollowStore(state => state.setOwner);
  useEffect(() => {
    setReportOwner(user?.userId || null);
    return () => setReportOwner(null);
  }, [user?.userId, setReportOwner]);
  useEffect(() => {
    setFollowOwner(user?.userId || null);
    return () => setFollowOwner(null);
  }, [user?.userId, setFollowOwner]);
  const {
    phase,
    queueParentCategory,
    queueSubcategories,
    queueAllInCategory,
    queueRatingMode,
    queueMode,
    matchMode,
    startSearching,
    startPractice,
    setQueueMode,
    selectCategory,
  } = useGameStore(useShallow(state => ({
    phase: state.phase,
    queueParentCategory: state.queueParentCategory,
    queueSubcategories: state.queueSubcategories,
    queueAllInCategory: state.queueAllInCategory,
    queueRatingMode: state.queueRatingMode,
    queueMode: state.queueMode,
    matchMode: state.matchMode,
    startSearching: state.startSearching,
    startPractice: state.startPractice,
    setQueueMode: state.setQueueMode,
    selectCategory: state.selectCategory,
  })));
  const fetchCategories = useCategoryStore((state) => state.fetchCategories);
  const categories = useCategoryStore((state) => state.categories);
  const isCategoriesLoading = useCategoryStore((state) => state.isLoading);
  const categoriesError = useCategoryStore((state) => state.error);
  const {
    pendingChallenge,
    fetchFriends,
    subscribeToPresence,
    unsubscribeFromPresence,
    cleanup: cleanupFriendsStore,
  } = useFriendsStore(useShallow(state => ({
    pendingChallenge: state.pendingChallenge,
    fetchFriends: state.fetchFriends,
    subscribeToPresence: state.subscribeToPresence,
    unsubscribeFromPresence: state.unsubscribeFromPresence,
    cleanup: state.cleanup,
  })));
  const {
    selectedAnnouncementId, openAnnouncement,
    selectedChallengeId, openChallenge,
    progressionSection, progressionSourceId, openProgression,
    activeTab,
    selectedTopicId,
    selectedPlayerId,
    selectedTournamentId,
    openTournament,
    feature,
    openFeature,
    openPlayer,
    setActiveTab,
    openTopic,
    back: navigateBack,
  } = useAppNavigation();
  const [localFeatureScreen, setLocalFeatureScreen] = useState<FeatureScreen>('none');
  const activeFeatureScreen = feature || localFeatureScreen;
  const setActiveFeatureScreen = useCallback(
    (screen: FeatureScreen) => {
      if (screen === 'profile-edit' || screen === 'settings' || screen === 'season' || screen === 'reports' || screen === 'messages' || screen === 'notifications' || screen === 'progression' || screen === 'community' || screen === 'challenges' || screen === 'announcements') {
        setLocalFeatureScreen('none');
        openFeature(screen);
      } else {
        setLocalFeatureScreen(screen);
        if (feature) navigateBack();
      }
    },
    [feature, openFeature, navigateBack]
  );
  const { entry: playEntry, open: openPlay, close: closePlay, navigate: navigateFromPlay } = usePlayEntry();
  const playModalOpen = !!playEntry;
  const openPlayModal = useCallback((entry?: PlayEntry) => {
    openPlay(entry);
    void fetchCategories({ force: true });
  }, [fetchCategories, openPlay]);
  const openTopicSearch = () => {
    // Commit the input while the explicit tap is still a user gesture.
    flushSync(() => setActiveTab('topics'));
    document.querySelector<HTMLInputElement>('#topics-screen input[type="search"]')?.focus();
  };
  const handledStartParamRef = useRef<string>('');
  const syncNotificationPreferences = useSettingsStore(state => state.syncNotificationPreferences);
  const setNotificationOwner = useSettingsStore(state => state.setNotificationOwner);
  const isInGamePhase = !['idle', 'selecting'].includes(phase);
  useEffect(() => {
    if (isInGamePhase || !user) return;
    // Only one likely destination is warmed in idle time; other screens use intent.
    const prepare = () => prefetchScreen('friends');
    if ('requestIdleCallback' in window) {
      const id = window.requestIdleCallback(prepare, { timeout: 2500 });
      return () => window.cancelIdleCallback(id);
    }
    const id = globalThis.setTimeout(prepare, 1200);
    return () => globalThis.clearTimeout(id);
  }, [isInGamePhase, user]);

  const isTabBarVisible = (activeFeatureScreen === 'none' || activeFeatureScreen === 'progression' || activeFeatureScreen === 'community') && !isInGamePhase && !selectedTournamentId;

  const socialUserId = user?.userId;
  useEffect(() => {
    if (!socialUserId) return;
    let cancelled = false;

    const initializePresence = async () => {
      try {
        await fetchFriends();
      } finally {
        if (!cancelled) {
          subscribeToPresence();
        }
      }
    };

    void initializePresence();

    return () => {
      cancelled = true;
      unsubscribeFromPresence();
      cleanupFriendsStore();
    };
  }, [socialUserId, fetchFriends, subscribeToPresence, unsubscribeFromPresence, cleanupFriendsStore]);

  useEffect(() => {
    if (!user) return;
    void fetchCategories();
  }, [user, fetchCategories]);

  useBackgroundRefresh(async () => {
    try {
      await nakama.rpc('online_ping', {});
    } catch {
      // Presence is best-effort; reconnect/foreground retries it.
    }
  }, { intervalMs: 30_000, immediate: true, enabled: Boolean(user) });

  useBackgroundRefresh(() => useTopicFollowStore.getState().fetch(true), {
    intervalMs: 60_000, enabled: !!user && !isInGamePhase,
  });

  useEffect(() => {
    if (!user) return;
    const startParam = telegram.startParam.trim();
    if (!startParam || handledStartParamRef.current === startParam) return;
    // Defer Telegram links while a restored game owns the screen.
    if (!['idle', 'selecting'].includes(phase)) return;
    handledStartParamRef.current = startParam;

    const extractPayload = (value: string, prefix: string): string =>
      value.indexOf(prefix) === 0 ? value.substring(prefix.length).trim() : '';

    const challengeId = savedChallengeStartParam(startParam);
    if (challengeId) { setLocalFeatureScreen('none'); openChallenge(challengeId); telegram.clearStartParamFromUrl(); return; }

    const seasonId = seasonStartParam(startParam);
    if (seasonId) {
      setLocalFeatureScreen('none');
      openSeasonRoute(seasonId);
      telegram.clearStartParamFromUrl();
      return;
    }

    const tournamentId = extractPayload(startParam, 't_') || extractPayload(startParam, 'tournament:');
    if (tournamentId) {
      setLocalFeatureScreen('none');
      openTournament(tournamentId);
      telegram.clearStartParamFromUrl();
      return;
    }

    const categoryId = extractPayload(startParam, 'c_') || extractPayload(startParam, 'category:');
    if (categoryId) {
      setActiveFeatureScreen('none');
      openTopic(categoryId);
      telegram.clearStartParamFromUrl();
      return;
    }

    const routes: Record<string, () => void> = {
      o_live: () => { setActiveTab('play'); openPlayModal(); },
      'online:live': () => { setActiveTab('play'); openPlayModal(); },
      bot_home: () => setActiveTab('play'),
      bot_tournaments: () => setActiveTab('tournaments'),
      bot_rankings: () => setActiveTab('leaderboard'),
      bot_challenges: () => openFeature('challenges'),
      bot_settings: () => openFeature('settings'),
      bot_people: () => { useFriendsStore.getState().setTab('requests'); setActiveTab('friends'); },
      bot_season: () => openFeature('season'),
      bot_topics: () => setActiveTab('topics'),
      bot_practice: () => { setActiveTab('play'); openPlayModal({mode:'practice'}); },
    };
    if (Object.prototype.hasOwnProperty.call(routes, startParam)) {
      telegram.clearStartParamFromUrl();
      setLocalFeatureScreen('none');
      routes[startParam]();
    }
  }, [user, phase, openFeature, openTopic, openTournament, openChallenge, setActiveTab, setActiveFeatureScreen, openPlayModal]);

  // Subscribe to real-time notifications
  const subscribeToNotifications = useNotificationStore(state => state.subscribeToNotifications);
  const fetchNotifications = useNotificationStore(state => state.fetchNotifications);
  const resetNotifications = useNotificationStore(state => state.reset);
  const notificationUserId = user?.userId;
  useEffect(() => {
    resetNotifications();
    if (!notificationUserId) return;
    const unsubscribe = subscribeToNotifications();
    void fetchNotifications();
    return () => { unsubscribe(); resetNotifications(); };
  }, [notificationUserId, subscribeToNotifications, fetchNotifications, resetNotifications]);

  useEffect(() => {
    setNotificationOwner(notificationUserId || null);
    if (!notificationUserId) return;
    void syncNotificationPreferences();
  }, [notificationUserId, syncNotificationPreferences, setNotificationOwner]);

  const warmGameScreens = useCallback(() => {
    void import('./components/game/SearchingScreen').catch(() => undefined);
    void import('./screens/game/GameScreens').catch(() => undefined);
  }, []);
  const preparePlay = useCallback(() => {
    gameSounds.prepareMatch();
    warmGameScreens();
  }, [warmGameScreens]);
  useEffect(() => {
    if (!playModalOpen && (phase === 'searching' || phase === 'matched' || phase === 'countdown')) {
      warmGameScreens();
    }
  }, [phase, playModalOpen, warmGameScreens]);

  const handlePlayConfirm = useCallback(
    (selection: {
      parentCategory: string;
      subcategories: string[];
      allInCategory: boolean;
      mode: 'ranked' | 'practice';
      ratingMode?: 'learning' | 'topic' | 'global';
    }) => {
      selectCategory(selection.parentCategory, selection.subcategories, selection.allInCategory, selection.ratingMode);
      setQueueMode(selection.mode);
      closePlay();
      if (selection.mode === 'practice') {
        void startPractice();
      } else {
        void startSearching();
      }
    },
    [selectCategory, setQueueMode, startSearching, startPractice, closePlay]
  );

  const openTopicPlay = (topicId: string, mode: 'ranked' | 'practice') => {
    // Opening and dismissing a topic preview must not change the next queue.
    openPlayModal({ topicId, mode });
  };

  const retryLoadCategories = useCallback(() => {
    void fetchCategories({ force: true });
  }, [fetchCategories]);

  useEffect(() => {
    const isMatchActive = ['matched', 'countdown', 'round_intro', 'question', 'reveal'].includes(phase);
    if (isMatchActive && activeFeatureScreen !== 'none' && activeFeatureScreen !== 'challenges') {
      setActiveFeatureScreen('none');
    }
  }, [phase, activeFeatureScreen, setActiveFeatureScreen]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (isTabBarVisible) {
      document.documentElement.style.removeProperty('--tabbar-offset');
      return;
    }
    document.documentElement.style.setProperty('--tabbar-offset', '0px');
  }, [isTabBarVisible]);

  useEffect(() => {
    if (isInGamePhase) telegram.hideBackButton();
    else if (playModalOpen) telegram.showBackButton(closePlay);
    else if (activeFeatureScreen === 'challenges' && selectedChallengeId) telegram.showBackButton(() => window.dispatchEvent(new Event('saved-challenge-back')));
    else if (activeFeatureScreen !== 'none') telegram.showBackButton(() => setActiveFeatureScreen('none'));
    else if (activeTab !== 'play' || selectedTopicId) telegram.showBackButton(navigateBack);
    else telegram.hideBackButton();
    return () => telegram.hideBackButton();
  }, [
    isInGamePhase,
    playModalOpen,
    closePlay,
    activeFeatureScreen,
    activeTab,
    selectedTopicId,
    selectedChallengeId,
    navigateBack,
    setActiveFeatureScreen,
  ]);

  // Handle challenge acceptance - join the match
  const handleChallengeAccepted = async (matchId: string): Promise<void> => {
    const gameStore = useGameStore.getState();

    // Prevent double-join race condition
    if (gameStore.matchJoinInProgress || gameStore.matchId === matchId) {
      console.warn('Challenge join already in progress or already in match');
      return;
    }
    try {
      await gameStore.joinDirectMatch(matchId);
    } catch (error) {
      console.error('Error joining challenge match:', error);
      throw error;
    }
  };

  if (!user) {
    return <AppLoadingScreen label={t('common.loading')} />;
  }

  // Handle feature screen navigation
  const handleOpenTournamentDetail = (tournamentId: string) => {
    setLocalFeatureScreen('none');
    openTournament(tournamentId);
  };

  const handleNotificationDestination = (destination: NotificationDestination) => {
    const fromInbox = window.location.hash === '#/notifications';
    setLocalFeatureScreen('none');
    if (destination.kind === 'community') openCommunity(communityPostPath(destination.id, destination.commentId));
    else if (destination.kind === 'challenge') openChallenge(destination.id);
    else if (destination.kind === 'progression') openProgression(destination.id ? 'receipt' : 'journey', destination.id);
    else if (destination.kind === 'tournament') openTournament(destination.id, destination.tab);
    else if (destination.kind === 'announcement') openAnnouncement(destination.id);
    else if (destination.kind === 'player') openPlayer(destination.id);
    else if (destination.kind === 'topic') openTopic(destination.id);
    else if (destination.kind === 'season') { if (destination.id || destination.tab) openSeasonRoute(destination.id, false, destination.tab); else openFeature('season'); }
    else if (destination.kind === 'message') {
      openFeature('messages');
      window.history.replaceState(window.history.state, '', '#/messages/' + encodeURIComponent(destination.id));
      window.dispatchEvent(new Event('hashchange'));
    }
    else if (destination.kind === 'liveChallenge') {
      openPlayer(destination.challenge.fromUserId);
      useFriendsStore.getState().handleIncomingChallenge(destination.challenge, 'review');
    }
    else if (destination.kind === 'people') {
      useFriendsStore.getState().setTab(destination.tab || 'friends');
      setActiveTab('friends');
    }
    else if (destination.kind === 'match') {
      setActiveTab('profile');
      window.history.replaceState(window.history.state, '', '#/profile' + (destination.id ? '/matches/' + encodeURIComponent(destination.id) : '?tab=history'));
      window.dispatchEvent(new Event('hashchange'));
    }
    else if (destination.kind === 'play') { setActiveTab('play'); void openPlayModal(); }
    else setActiveTab(destination.kind === 'rankings' ? 'leaderboard' : 'profile');
    if (fromInbox) window.history.replaceState({ ...window.history.state, notificationOrigin: '#/notifications' }, '');
  };

  const handleAnnouncementAction = (action: AnnouncementAction) => {
    setLocalFeatureScreen('none');
    if (action.kind === 'tournament') openTournament(action.target);
    else if (action.kind === 'season') openSeasonRoute(action.target);
    else if (action.kind === 'topic') openTopic(action.target);
    else if (action.kind === 'screen') {
      switch (action.target) {
        case 'play': setActiveTab('play'); void openPlayModal(); break;
        case 'topics': setActiveTab('topics'); break;
        case 'tournaments': setActiveTab('tournaments'); break;
        case 'leaderboard': setActiveTab('leaderboard'); break;
        case 'friends': setActiveTab('friends'); break;
        case 'profile': setActiveTab('profile'); break;
        case 'season': openFeature('season'); break;
        case 'notifications': openFeature('notifications'); break;
        case 'challenges': openChallenge(); break;
      }
    }
  };

  const renderFeatureScreen = () => {
    switch (activeFeatureScreen) {
      case 'announcements':
        return <Suspense fallback={<AppLoadingScreen label={t('common.loading')} />}><AnnouncementScreen
          initialId={selectedAnnouncementId || undefined} onBack={navigateBack} onOpen={openAnnouncement} onAction={handleAnnouncementAction} /></Suspense>;
      case 'challenges':
        return <Suspense fallback={<AppLoadingScreen label={t('common.loading')} />}><SavedChallengesScreen key={selectedChallengeId || 'hub'} challengeId={selectedChallengeId} onBack={navigateBack} onOpen={openChallenge} onFindFriends={() => setActiveTab('friends')} /></Suspense>;
      case 'community':
        return <Suspense fallback={<AppLoadingScreen label={t('common.loading')} />}><CommunityScreen onBack={navigateBack} onOpenPlayer={openPlayer} onOpenTopic={openTopic} onOpenNotifications={() => openFeature('notifications')} onOpenAnnouncements={() => openAnnouncement()} /></Suspense>;
      case 'profile-edit':
        return <Suspense fallback={<AppLoadingScreen label={t('common.loading')} />}><ProfileEditor onClose={navigateBack} onOpenProgression={openProgression} /></Suspense>;
      case 'progression':
        return <Suspense fallback={<AppLoadingScreen label={t('common.loading')} />}><ProgressionScreen section={progressionSection} sourceId={progressionSourceId} onBack={navigateBack} onNavigate={openProgression} onOpenTopics={() => setActiveTab('topics')} onOpenTopic={openTopic} onPlay={() => openPlayModal()} /></Suspense>;
      case 'messages':
        return <Suspense fallback={<AppLoadingScreen label={t('common.loading')} />}><MessagesScreen
          peerId={window.location.hash.replace(/^#\/messages\/?/, '').split('?')[0] || null}
          onBack={navigateBack} onOpenPlayer={openPlayer} onFindFriends={() => {
            useFriendsStore.getState().setTab('friends'); setActiveTab('friends');
          }} /></Suspense>;
      case 'settings':
        return (
          <Suspense fallback={<AppLoadingScreen label={t('loading.settings')} />}>
            <SettingsScreen onBack={navigateBack} onOpenProfile={() => setActiveTab('profile')} onOpenReports={() => setActiveFeatureScreen('reports')} />
          </Suspense>
        );
      case 'reports':
        return <Suspense fallback={<AppLoadingScreen label={t('common.loading')} />}><MyReportsScreen onBack={navigateBack} /></Suspense>;
      case 'season':
        return (
          <Suspense fallback={<AppLoadingScreen label={t('loading.season')} />}>
            <SeasonScreen
              onOpenTournament={handleOpenTournamentDetail}
              onBack={navigateBack}
              onOpenPlayer={openPlayer}
              onOpenRankings={() => setActiveTab('leaderboard')}
              onOpenCollection={() => openProgression('rewards')}
              onOpenJourney={() => openProgression('journey')}
              onOpenPlay={(topicKey) => {
                openPlayModal({ topicId: topicKey, mode: 'ranked', scope: 'ranked' });
              }}
            />
          </Suspense>
        );
      case 'notifications':
        return (
          <Suspense fallback={<AppLoadingScreen label={t('loading.notifications')} />}>
            <NotificationsScreen
              onBack={navigateBack}
              onNavigate={handleNotificationDestination}
              onOpenSettings={() => setActiveFeatureScreen('settings')}
              onOpenAnnouncements={() => openAnnouncement()}
            />
          </Suspense>
        );
      case 'donate':
        return (
          <Suspense fallback={<AppLoadingScreen label={t('common.loading')} />}>
            <DonateScreen onBack={() => setActiveFeatureScreen('none')} />
          </Suspense>
        );
      default:
        return null;
    }
  };

  // Ordinary Play opens the recent list. Keep an explicitly mixed queue
  // available because a match history row only records one actual topic.
  const restoreMix = !playEntry?.scope && !playEntry?.topicId && !queueAllInCategory && queueSubcategories.length > 1;
  const playDialog = (
    <PlayMatchModal
      key={user.userId}
      open={playModalOpen}
      onVisible={preparePlay}
      categories={categories}
      isLoadingCategories={isCategoriesLoading}
      categoriesError={categoriesError}
      requestedTopicId={playEntry?.topicId}
      scope={playEntry?.scope}
      selectedParentCategoryId={restoreMix ? queueParentCategory : null}
      selectedRatingMode={restoreMix ? queueRatingMode : null}
      selectedSubcategoryIds={queueSubcategories}
      selectedAllInCategory={queueAllInCategory}
      selectedMode={playEntry?.mode || (restoreMix ? queueMode : 'ranked')}
      onRetryLoad={retryLoadCategories}
      onClose={closePlay}
      onNavigate={destination => {
        if (!navigateFromPlay(destination)) return;
        setLocalFeatureScreen('none');
        if (destination.type === 'people') useFriendsStore.getState().setTab('add');
      }}
      onConfirm={handlePlayConfirm}
    />
  );

  const mainNavigation = isTabBarVisible && (
    <TabBar
      activeTab={activeTab}
      onTabChange={setActiveTab}
      playButtonEnabled
      onPlayPress={() => openPlayModal()}
      showFloatingPlay
    />
  );

  // Render feature screens with global overlays
  if (activeFeatureScreen !== 'none' && !isInGamePhase) {
    return (
      <>
        {renderFeatureScreen()}
        {mainNavigation}
        {playDialog}
        <ReportDialog onOpenReports={() => setActiveFeatureScreen('reports')} />
        <ReconnectLeaveOverlay />
        <ReadyCheckOverlay />
        <ActiveMatchPopup />
        <ResumeMatchPopup />
        <ToastContainer onNavigate={handleNotificationDestination} />

        {/* Challenge Modal - shows when friend sends a challenge */}
        {pendingChallenge && <ChallengeModal onAccept={handleChallengeAccepted} />}
      </>
    );
  }

  const isInGame = isInGamePhase;
  const practiceEntry = queueMode === 'practice' || matchMode === 'practice';

  if (isInGame) {
    return (
      <>
        <AnimatePresence mode="wait">
          {phase === 'searching' || (phase === 'matched' && !practiceEntry) ? (
            <Suspense key="searching" fallback={<AppLoadingScreen label={t('loading.match')} />}>
              <SearchingScreen />
            </Suspense>
          ) : (
            <Suspense key="game" fallback={<AppLoadingScreen label={t('loading.match')} />}>
              <GameScreen onOpenTopic={openTopic} onOpenTournament={handleOpenTournamentDetail}
                onOpenRewards={() => openProgression('rewards')} onOpenSeason={id => openSeasonRoute(id)}
                onChooseOpponent={(topicId, mode) => {
                  setLocalFeatureScreen('none');
                  setActiveTab('play');
                  openPlayModal({ topicId, mode });
                }} />
            </Suspense>
          )}
        </AnimatePresence>
        {phase === 'ended' && <ReportDialog onOpenReports={() => {
          useGameStore.getState().returnToHome();
          setActiveFeatureScreen('reports');
        }} />}
        <ReconnectLeaveOverlay />
        <ReadyCheckOverlay />
        <ActiveMatchPopup />
        <ResumeMatchPopup />
        <ToastContainer onNavigate={handleNotificationDestination} />
      </>
    );
  }

  const renderTabContent = () => {
    switch (activeTab) {
      case 'play':
        return (
          <HomeScreen
            key="home"
            allowAnnouncementPopup={phase === 'idle' && !playModalOpen && !pendingChallenge}
            onOpenAnnouncements={() => openAnnouncement()}
            onAnnouncementAction={handleAnnouncementAction}
            onOpenSettings={() => setActiveFeatureScreen('settings')}
            onOpenTournaments={() => setActiveTab('tournaments')}
            onOpenTournamentDetail={handleOpenTournamentDetail}
            onOpenNotifications={() => openFeature('notifications')}
            onSearchTopics={openTopicSearch}
            onOpenTopics={() => setActiveTab('topics')}
            onOpenTopic={openTopic}
            onOpenPlay={() => void openPlayModal()}
            onOpenRankings={() => {
              useLeaderboardStore.getState().setQuery({ scope: 'global', categoryId: null });
              setActiveTab('leaderboard');
            }}
            onOpenSeason={() => setActiveFeatureScreen('season')}
            onOpenFriends={() => setActiveTab('friends')}
              onOpenProfile={() => setActiveTab('profile')}
              onOpenChallenges={openChallenge}
          />
        );
      case 'topics':
        if (!selectedTopicId) return <TopicsScreen key={user.userId} onOpenTopic={openTopic} />;
        return (
          <TopicDetailScreen
            key={selectedTopicId}
            topicId={selectedTopicId}
            onBack={navigateBack}
            onPlay={openTopicPlay}
            onOpenTopic={openTopic}
            onFriends={() => setActiveTab('friends')}
            onOpenPlayer={openPlayer}
            onRankings={(id) => {
              useLeaderboardStore.getState().setQuery({ scope: 'topic', categoryId: id });
              setActiveTab('leaderboard');
            }}
          />
        );
      case 'leaderboard':
        return (
          <Suspense key="leaderboard" fallback={<AppLoadingScreen label={t('loading.leaderboard')} />}>
            <LeaderboardScreen
              key={window.history.state?.fromPlay}
              onBack={navigateBack}
              onOpenPlayer={openPlayer}
              onOpenSeason={() => openFeature('season')}
              onOpenPlay={(topicId) => openPlayModal({ topicId, mode: 'ranked', scope: topicId ? 'ranked' : 'global' })}
            />
          </Suspense>
        );
      case 'tournaments':
        return (
          <Suspense key="tournaments" fallback={<AppLoadingScreen label={t('loading.tournaments')} />}>
            {selectedTournamentId ? (
              <TournamentDetailScreen
                key={selectedTournamentId}
                tournamentId={selectedTournamentId}
                onBack={navigateBack}
                onOpenPlayer={openPlayer}
              />
            ) : (
              <TournamentsScreen
                onBack={navigateBack}
                onViewTournament={handleOpenTournamentDetail}
              />
            )}
          </Suspense>
        );
      case 'profile':
        return (
          <Suspense key="profile" fallback={<AppLoadingScreen label={t('loading.profile')} />}>
            <ProfileScreen onEditProfile={() => openFeature('profile-edit')}
              onOpenProgression={openProgression}
              onOpenTopic={openTopic}
              onSearchTopics={openTopicSearch}
              onOpenTopics={() => setActiveTab('topics')}
              onOpenPlayer={openPlayer}
              onBack={navigateBack}
              onOpenSettings={() => setActiveFeatureScreen('settings')}
              onOpenPlay={() => {
                setActiveTab('play');
                void openPlayModal();
              }}
            />
          </Suspense>
        );
      case 'activity':
        return (
          <Suspense fallback={<AppLoadingScreen label={t('common.loading')} />}>
            <CommunityScreen onBack={navigateBack} onOpenPlayer={openPlayer} onOpenTopic={openTopic} onOpenNotifications={() => openFeature('notifications')} onOpenAnnouncements={() => openAnnouncement()} />
          </Suspense>
        );
      case 'friends':
        return (
          <Suspense key="friends" fallback={<AppLoadingScreen label={t('loading.friends')} />}>
            {selectedPlayerId ? (
              <PlayerProfileScreen
                key={selectedPlayerId}
                userId={selectedPlayerId}
                onBack={navigateBack}
                onOpenTopic={openTopic}
                onOpenSelf={() => setActiveTab('profile')}
              />
            ) : (
              <FriendsScreen key={window.history.state?.fromPlay} onBack={navigateBack} onOpenPlayer={openPlayer} />
            )}
          </Suspense>
        );
      default:
        return (
          <HomeScreen
            key="home"
            allowAnnouncementPopup={phase === 'idle' && !playModalOpen && !pendingChallenge}
            onOpenAnnouncements={() => openAnnouncement()}
            onAnnouncementAction={handleAnnouncementAction}
            onOpenSettings={() => setActiveFeatureScreen('settings')}
            onOpenTournaments={() => setActiveTab('tournaments')}
            onOpenTournamentDetail={handleOpenTournamentDetail}
            onOpenNotifications={() => openFeature('notifications')}
            onSearchTopics={openTopicSearch}
            onOpenTopics={() => setActiveTab('topics')}
            onOpenTopic={openTopic}
            onOpenPlay={() => void openPlayModal()}
            onOpenRankings={() => {
              useLeaderboardStore.getState().setQuery({ scope: 'global', categoryId: null });
              setActiveTab('leaderboard');
            }}
            onOpenSeason={() => setActiveFeatureScreen('season')}
            onOpenFriends={() => setActiveTab('friends')}
            onOpenProfile={() => setActiveTab('profile')}
          />
        );
    }
  };

  return (
    <>
      <div className="app-container no-x-overflow">{renderTabContent()}</div>
      {mainNavigation}
      {playDialog}
      <ReconnectLeaveOverlay />
      <ReadyCheckOverlay />
      <ActiveMatchPopup />
      <ResumeMatchPopup />
      <ToastContainer onNavigate={handleNotificationDestination} />
      <ReportDialog onOpenReports={() => setActiveFeatureScreen('reports')} />
      <FollowListModal onOpenPlayer={id => id === user?.userId ? setActiveTab('profile') : openPlayer(id)} />

      {/* Challenge Modal - shows when friend sends a challenge */}
      {pendingChallenge && <ChallengeModal onAccept={handleChallengeAccepted} />}
    </>
  );
});

export default function AppShell() {
  const reducedMotion = useSettingsStore(state => state.settings.reducedMotion);
  useAppAudio();

  return (
    <MotionConfig reducedMotion={reducedMotion ? 'always' : 'user'}>
      <AppContent />
      <Suspense fallback={null}><SeasonRewardCelebration /></Suspense>
    </MotionConfig>
  );
}
