import { useCallback, useEffect, useState } from 'react';
import type { ProgressionSection } from '../shared/types/progression';
import type { TabId } from '../components/ui/TabBar';
import { openSavedChallenge } from '../lib/saved-challenges';

type Feature = 'profile-edit' | 'settings' | 'season' | 'reports' | 'messages' | 'notifications' | 'progression' | 'community' | 'challenges' | 'announcements';
type Location = {
  tab: TabId;
  topicId: string | null;
  playerId: string | null;
  tournamentId: string | null;
  feature: Feature | null;
  challengeId?: string | null;
  announcementId?: string | null;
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
const isProgressionHash = (hash: string) => /^#\/progression(?:\/|$)/.test(hash);
function progressionOrigin() {
  const state = window.history.state;
  const origin = state?.progressionOrigin;
  return typeof origin === 'string' && /^#\/(home|topics|players|profile|people|activity|community|notifications|announcements|rankings|tournaments|settings)(?:[/?]|$)/.test(origin)
    ? origin : '#/profile';
}
function readLocation(): Location {
  const parts = window.location.hash.replace(/^#\/?/, '').split('?')[0].split('/');
  const feature = parts[0] === 'activity' || parts[0] === 'community' ? 'community'
    : parts[0] === 'profile' && parts[1] === 'edit' ? 'profile-edit'
    : parts[0] === 'settings' || parts[0] === 'season' || parts[0] === 'reports' || parts[0] === 'messages' || parts[0] === 'notifications' || parts[0] === 'progression' || parts[0] === 'challenges' || parts[0] === 'announcements' ? parts[0] : null;
  const parentTab = window.history.state?.parentTab;
  const tab =
    parts[0] === 'players'
      ? 'friends'
      : (Object.keys(paths) as TabId[]).find((id) => paths[id] === parts[0]) || 'play';
  try {
    return {
      tab: feature === 'community' ? 'activity' : feature
        ? (Object.keys(paths) as string[]).includes(parentTab)
          ? parentTab
          : feature === 'challenges' ? 'play' : feature === 'notifications' || feature === 'announcements' ? 'activity' : feature === 'messages' ? 'friends' : feature === 'profile-edit' || feature === 'settings' || feature === 'reports' || feature === 'progression'
            ? 'profile'
            : 'leaderboard'
        : tab,
      feature,
      challengeId: feature === 'challenges' && parts[1] ? decodeURIComponent(parts.slice(1).join('/')) : null,
      announcementId: feature === 'announcements' && parts[1] ? decodeURIComponent(parts.slice(1).join('/')) : null,
      tournamentId: tab === 'tournaments' && parts[1] ? decodeURIComponent(parts.slice(1).join('/')) : null,
      playerId: parts[0] === 'players' && parts[1] ? decodeURIComponent(parts.slice(1).join('/')) : null,
      topicId: tab === 'topics' && parts[1] ? decodeURIComponent(parts[1]) : null,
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
        // Leaving progression is a destination change, not another layer to dismiss.
        const method = isProgressionHash(window.location.hash) ? 'replaceState' : 'pushState';
        window.history[method]({ discoveryNavigation: true }, '', hash);
      }
      setLocation(readLocation());
    },
    []
  );
  const back = useCallback(() => {
    if (location.feature === 'challenges' && !window.history.state?.discoveryNavigation) {
      window.history.replaceState(null, '', location.challengeId ? '#/challenges' : '#/home');
      setLocation(readLocation());
    }
    else if (location.feature === 'progression') {
      if (/^#\/progression\/receipts(?:\/|$)/.test(window.location.hash)) {
        window.history.replaceState(window.history.state, '', '#/progression/history');
        setLocation(readLocation());
      } else if (window.history.state?.progressionEntry) {
        window.history.back();
      } else {
        window.history.replaceState(null, '', progressionOrigin());
        setLocation(readLocation());
      }
    }
    else if (window.history.state?.discoveryNavigation) window.history.back();
    else if (location.feature === 'announcements') {
      window.history.replaceState(null, '', location.announcementId ? '#/announcements' : '#/activity');
      setLocation(readLocation());
    }
    else if (location.feature === 'community') {
      const inside = /^#\/(?:activity|community)\/[^/?]+/.test(window.location.hash);
      window.history.replaceState(null, '', inside ? '#/activity' : '#/home');
      setLocation(readLocation());
    }
    else if (location.feature === 'notifications') {
      window.history.replaceState(null, '', '#/activity');
      setLocation(readLocation());
    }
    else if (location.feature === 'reports') {
      window.history.replaceState(null, '', '#/settings');
      setLocation({ tab: 'profile', topicId: null, playerId: null, tournamentId: null, feature: 'settings' });
    }
    else {
      const fallback =
        location.feature === 'messages' ? 'friends' : location.feature === 'settings' || location.feature === 'profile-edit'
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
  }, [location.playerId, location.topicId, location.tournamentId, location.feature, location.challengeId, location.announcementId]);
  const openProgression = useCallback((section: ProgressionSection = 'journey', sourceId?: string) => {
    const suffix = section === 'journey' ? '' : section === 'receipt' ? '/receipts/' + encodeURIComponent(sourceId || '') : '/' + section;
    const hash = '#/progression' + suffix;
    if (window.location.hash !== hash) {
      const inside = isProgressionHash(window.location.hash);
      const state = inside ? window.history.state : {
        discoveryNavigation: true,
        progressionEntry: true,
        progressionOrigin: window.location.hash || '#/profile',
        parentTab: location.tab,
      };
      // Journey, rewards and collections are views of one feature, not a Back stack.
      window.history[inside ? 'replaceState' : 'pushState'](state, '', hash);
    }
    setLocation({ tab: location.tab, topicId: null, playerId: null, tournamentId: null, feature: 'progression' });
  }, [location.tab]);
  const openFeature = useCallback(
    (feature: Feature) => {
      if (feature === 'progression') { openProgression(); return; }
      if (feature === 'community') { navigate('activity'); return; }
      const hash = feature === 'profile-edit' ? '#/profile/edit' : '#/' + feature;
      if (window.location.hash === hash) return;
      window.history.pushState(
        { discoveryNavigation: true, parentTab: location.tab },
        '',
        hash
      );
      setLocation({ tab: location.tab, topicId: null, playerId: null, tournamentId: null, feature });
    },
    [location.tab, openProgression, navigate]
  );
  const setActiveTab = useCallback((tab: TabId) => navigate(tab), [navigate]);
  const openTopic = useCallback((id: string) => navigate('topics', id), [navigate]);
  const openPlayer = useCallback((id: string) => navigate('friends', null, id), [navigate]);
  const openTournament = useCallback((id: string, tab?: 'schedule') => {
    navigate('tournaments', null, null, id);
    if (tab) {
      window.history.replaceState(window.history.state, '', '#/tournaments/' + encodeURIComponent(id) + '?tab=' + tab);
      window.dispatchEvent(new Event('hashchange'));
    }
  }, [navigate]);
  const openChallenge = useCallback((id?: string) => {
    openSavedChallenge(id, location.tab);
    setLocation(readLocation());
  }, [location.tab]);
  const openAnnouncement = useCallback((id?: string) => {
    const hash = '#/announcements' + (id ? '/' + encodeURIComponent(id) : '');
    if (window.location.hash !== hash) {
      window.history.pushState({ discoveryNavigation: true, parentTab: location.tab }, '', hash);
    }
    setLocation(readLocation());
  }, [location.tab]);
  const progressionParts = window.location.hash.replace(/^#\/?/, '').split('?')[0].split('/');
  const progressionSection: ProgressionSection = progressionParts[1] === 'receipts' ? 'receipt' : ['achievements', 'rewards', 'history'].includes(progressionParts[1]) ? progressionParts[1] as ProgressionSection : 'journey';
  let progressionSourceId: string | undefined;
  try { progressionSourceId = progressionParts[1] === 'receipts' && progressionParts[2] ? decodeURIComponent(progressionParts.slice(2).join('/')) : undefined; } catch { /* Invalid receipt links render the unavailable state. */ }
  return {
    selectedAnnouncementId: location.announcementId || null, openAnnouncement,
    selectedChallengeId: location.challengeId || null, openChallenge,
    progressionSection, progressionSourceId, openProgression,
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
