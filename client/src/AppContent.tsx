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
const PlayerProfileScreen = lazy(() =>
  import('./components/PlayerProfileScreen').then((module) => ({ default: module.PlayerProfileScreen }))
);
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
    const refresh = () => { if (!document.hidden) void fetchChallenges({ background: true }); };
    const timer = window.setInterval(refresh, 30000);
    window.addEventListener('online', refresh); document.addEventListener('visibilitychange', refresh);
    return () => { clearInterval(timer); window.removeEventListener('online', refresh); document.removeEventListener('visibilitychange', refresh); setChallengeOwner(null); };
  }, [user?.userId, setChallengeOwner, fetchChallenges]);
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
    queueMode,
    startSearching,
    startPractice,
    setQueueMode,
    selectCategory,
  } = useGameStore(useShallow(state => ({
    phase: state.phase,
    queueParentCategory: state.queueParentCategory,
    queueSubcategories: state.queueSubcategories,
    queueAllInCategory: state.queueAllInCategory,
    queueMode: state.queueMode,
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
  const [playModalOpen, setPlayModalOpen] = useState(false);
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

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    const pingOnline = async () => {
      if (cancelled) return;
      try {
        await nakama.rpc('online_ping', {});
      } catch {
        // Ignore ping failures
      }
    };
    pingOnline();
    const interval = setInterval(pingOnline, 30000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [user]);

  useEffect(() => {
    if (phase !== 'idle' && phase !== 'selecting') return;
    if (categories.length === 0) return;

    if (queueParentCategory && !categories.some((category) => category.id === queueParentCategory)) {
      const fallbackParent = categories.find((category) => category.parentId == null)?.id || categories[0].id;
      selectCategory(fallbackParent, [], true);
      return;
    }

    if (queueParentCategory && !queueAllInCategory) {
      const validSubIds = queueSubcategories.filter((subId) =>
        categories.some((category) => category.id === subId && category.parentId === queueParentCategory)
      );
      if (validSubIds.length !== queueSubcategories.length || validSubIds.length === 0) {
        selectCategory(queueParentCategory, validSubIds, validSubIds.length === 0);
      }
    }
  }, [categories, queueParentCategory, queueSubcategories, queueAllInCategory, phase, selectCategory]);

  useEffect(() => {
    if (!user) return;
    const startParam = telegram.startParam.trim();
    if (!startParam || handledStartParamRef.current === startParam) return;
    // Restored matches keep their screen. Open a season invitation when play
    // finishes instead of consuming the link behind the active match.
    if (seasonStartParam(startParam) && !['idle', 'selecting'].includes(phase)) return;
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

    if (startParam === 'o_live' || startParam === 'online:live') {
      setActiveTab('play');
      setActiveFeatureScreen('none');
      setPlayModalOpen(true);
      telegram.clearStartParamFromUrl();
    }
  }, [user, phase, openTopic, openTournament, openChallenge, setActiveTab, setActiveFeatureScreen]);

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

  useEffect(() => {
    const warmGameScreens = () => {
      void import('./components/game/SearchingScreen').catch(() => undefined);
      void import('./screens/game/GameScreens').catch(() => undefined);
    };
    if (playModalOpen) {
      // Let the picker paint before starting optional audio and chunk loading.
      // Cancel on close so a quick dismissal does not start more work.
      let frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          gameSounds.prepareMatch();
          warmGameScreens();
        });
      });
      return () => cancelAnimationFrame(frame);
    }
    if (phase === 'searching' || phase === 'matched' || phase === 'countdown') {
      warmGameScreens();
    }
  }, [phase, playModalOpen]);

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
      setPlayModalOpen(false);
      if (selection.mode === 'practice') {
        void startPractice();
      } else {
        void startSearching();
      }
    },
    [selectCategory, setQueueMode, startSearching, startPractice]
  );

  const openPlayModal = useCallback(() => {
    setPlayModalOpen(true);
    void fetchCategories();
  }, [fetchCategories]);

  const openTopicPlay = (topicId: string, mode: 'ranked' | 'practice') => {
    const topic = categories.find((category) => category.id === topicId);
    if (!topic) return;
    selectCategory(topic.parentId || topic.id, topic.parentId ? [topic.id] : [], !topic.parentId);
    setQueueMode(mode);
    void openPlayModal();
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
    else if (playModalOpen) telegram.showBackButton(() => setPlayModalOpen(false));
    else if (activeFeatureScreen === 'challenges' && selectedChallengeId) telegram.showBackButton(() => window.dispatchEvent(new Event('saved-challenge-back')));
    else if (activeFeatureScreen !== 'none') telegram.showBackButton(() => setActiveFeatureScreen('none'));
    else if (activeTab !== 'play' || selectedTopicId) telegram.showBackButton(navigateBack);
    else telegram.hideBackButton();
    return () => telegram.hideBackButton();
  }, [
    isInGamePhase,
    playModalOpen,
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
      useFriendsStore.getState().handleIncomingChallenge(destination.challenge);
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
        return <Suspense fallback={<AppLoadingScreen label={t('common.loading')} />}><ProgressionScreen section={progressionSection} sourceId={progressionSourceId} onBack={navigateBack} onNavigate={openProgression} onOpenTopics={() => setActiveTab('topics')} onOpenTopic={openTopic} onPlay={() => { setActiveTab('play'); void openPlayModal(); }} /></Suspense>;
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
                setQueueMode('ranked');
                setActiveTab('play');
                if (topicKey) openTopicPlay(topicKey, 'ranked');
                else void openPlayModal();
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

  const mainNavigation = isTabBarVisible && (
    <TabBar
      activeTab={activeTab}
      onTabChange={setActiveTab}
      playButtonEnabled
      onPlayPress={() => {
        setActiveTab('play');
        void openPlayModal();
      }}
      showFloatingPlay
    />
  );

  // Render feature screens with global overlays
  if (activeFeatureScreen !== 'none' && !isInGamePhase) {
    return (
      <>
        {renderFeatureScreen()}
        {mainNavigation}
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

  if (isInGame) {
    return (
      <>
        <AnimatePresence mode="wait">
          {phase === 'searching' || phase === 'matched' ? (
            <Suspense key="searching" fallback={<AppLoadingScreen label={t('loading.match')} />}>
              <SearchingScreen />
            </Suspense>
          ) : (
            <Suspense key="game" fallback={<AppLoadingScreen label={t('loading.match')} />}>
              <GameScreen onOpenTopic={openTopic} onOpenTournament={handleOpenTournamentDetail} onOpenRewards={() => openProgression('rewards')} onOpenSeason={id => openSeasonRoute(id)} />
            </Suspense>
          )}
        </AnimatePresence>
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
        return (
          <>
            <div hidden={!!selectedTopicId}>
              <TopicsScreen onOpenTopic={openTopic} />
            </div>
            {selectedTopicId && (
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
            )}
          </>
        );
      case 'leaderboard':
        return (
          <Suspense key="leaderboard" fallback={<AppLoadingScreen label={t('loading.leaderboard')} />}>
            <LeaderboardScreen
              onBack={navigateBack}
              onOpenPlayer={openPlayer}
              onOpenSeason={() => openFeature('season')}
              onOpenPlay={(topicId) => {
                if (topicId) openTopicPlay(topicId, 'ranked');
                else {
                  setQueueMode('ranked');
                  void openPlayModal();
                }
              }}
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
              <FriendsScreen onBack={navigateBack} onOpenPlayer={openPlayer} />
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
      <PlayMatchModal
        open={playModalOpen}
        categories={categories}
        isLoadingCategories={isCategoriesLoading}
        categoriesError={categoriesError}
        selectedParentCategoryId={queueParentCategory}
        selectedSubcategoryIds={queueSubcategories}
        selectedAllInCategory={queueAllInCategory}
        selectedMode={queueMode}
        onRetryLoad={retryLoadCategories}
        onClose={() => setPlayModalOpen(false)}
        onConfirm={handlePlayConfirm}
      />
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
