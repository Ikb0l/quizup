import { useCallback, useEffect, useState } from 'react';
import type { TabId } from '../components/ui/TabBar';

type Feature = 'settings' | 'season' | 'reports' | 'messages';
type Location = {
  tab: TabId;
  topicId: string | null;
  playerId: string | null;
  tournamentId: string | null;
  feature: Feature | null;
};
const paths: Record<TabId, string> = {
  play: 'home',
  topics: 'topics',
  leaderboard: 'rankings',
  tournaments: 'tournaments',
  friends: 'people',
  profile: 'profile',
  activity: 'activity',
};
function readLocation(): Location {
  const parts = window.location.hash.replace(/^#\/?/, '').split('?')[0].split('/');
  const feature = parts[0] === 'settings' || parts[0] === 'season' || parts[0] === 'reports' || parts[0] === 'messages' ? parts[0] : null;
  const parentTab = window.history.state?.parentTab;
  const tab =
    parts[0] === 'players'
      ? 'friends'
      : (Object.keys(paths) as TabId[]).find((id) => paths[id] === parts[0]) || 'play';
  try {
    return {
      tab: feature
        ? (Object.keys(paths) as string[]).includes(parentTab)
          ? parentTab
          : feature === 'messages' ? 'friends' : feature === 'settings' || feature === 'reports'
            ? 'profile'
            : 'leaderboard'
        : tab,
      feature,
      tournamentId: tab === 'tournaments' && parts[1] ? decodeURIComponent(parts.slice(1).join('/')) : null,
      playerId: parts[0] === 'players' && parts[1] ? decodeURIComponent(parts.slice(1).join('/')) : null,
      topicId: tab === 'topics' && parts[1] ? decodeURIComponent(parts.slice(1).join('/')) : null,
    };
  } catch {
    return { tab: 'play', topicId: null, playerId: null, tournamentId: null, feature: null };
  }
}
export function useAppNavigation() {
  const [location, setLocation] = useState(readLocation);
  useEffect(() => {
    const sync = () => setLocation(readLocation());
    window.addEventListener('popstate', sync);
    window.addEventListener('hashchange', sync);
    return () => {
      window.removeEventListener('popstate', sync);
      window.removeEventListener('hashchange', sync);
    };
  }, []);
  const navigate = useCallback(
    (
      tab: TabId,
      topicId: string | null = null,
      playerId: string | null = null,
      tournamentId: string | null = null
    ) => {
      const hash = playerId
        ? '#/players/' + encodeURIComponent(playerId)
        : '#/' +
          paths[tab] +
          (topicId || tournamentId ? '/' + encodeURIComponent((topicId || tournamentId)!) : '');
      if (window.location.hash !== hash) {
        window.history.pushState({ ...window.history.state, discoveryNavigation: true }, '', hash);
      }
      setLocation({ tab, topicId, playerId, tournamentId, feature: null });
    },
    []
  );
  const back = useCallback(() => {
    if (window.history.state?.discoveryNavigation) window.history.back();
    else if (location.feature === 'reports') {
      window.history.replaceState(null, '', '#/settings');
      setLocation({ tab: 'profile', topicId: null, playerId: null, tournamentId: null, feature: 'settings' });
    }
    else {
      const fallback =
        location.feature === 'messages' ? 'friends' : location.feature === 'settings'
          ? 'profile'
          : location.feature === 'season'
            ? 'leaderboard'
            : location.playerId
              ? 'friends'
              : location.tournamentId
                ? 'tournaments'
                : location.topicId
                  ? 'topics'
                  : 'play';
      window.history.replaceState(null, '', '#/' + paths[fallback]);
      setLocation({ tab: fallback, topicId: null, playerId: null, tournamentId: null, feature: null });
    }
  }, [location.playerId, location.topicId, location.tournamentId, location.feature]);
  const openFeature = useCallback(
    (feature: Feature) => {
      window.history.pushState(
        { ...window.history.state, discoveryNavigation: true, parentTab: location.tab },
        '',
        '#/' + feature
      );
      setLocation({ tab: location.tab, topicId: null, playerId: null, tournamentId: null, feature });
    },
    [location.tab]
  );
  const setActiveTab = useCallback((tab: TabId) => navigate(tab), [navigate]);
  const openTopic = useCallback((id: string) => navigate('topics', id), [navigate]);
  const openPlayer = useCallback((id: string) => navigate('friends', null, id), [navigate]);
  const openTournament = useCallback((id: string) => navigate('tournaments', null, null, id), [navigate]);
  return {
    selectedTournamentId: location.tournamentId,
    openTournament,
    feature: location.feature,
    openFeature,
    selectedPlayerId: location.playerId,
    openPlayer,
    activeTab: location.tab,
    selectedTopicId: location.topicId,
    setActiveTab,
    openTopic,
    back,
  };
}
