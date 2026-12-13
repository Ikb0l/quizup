import { TopicName } from './discovery/DiscoveryUI';
import { playerHandleLabel, playerSearchTerm } from '../lib/player-name';
import { playerErrorText } from '../lib/player-feedback';
import { useEffect, useState } from 'react';
import { prefetchPlayerProfile, playerProfileIntent } from '../lib/player-profile-preload';
import { useShallow } from 'zustand/react/shallow';
import { useTranslation } from 'react-i18next';
import { useCategoryStore } from '../stores/categoryStore';
import { useFriendsStore, type BlockedUser, type ActivityItem } from '../stores/friendsStore';
import { useAuthStore } from '../stores/authStore';
import { useReportStore } from '../stores/reportStore';
import { useNotificationStore } from '../stores/notificationStore';
import { DiscoveryHeader, SectionTitle } from './discovery/DiscoveryUI';
import { PlayerPortrait, SocialDialog, SocialEmpty } from './social/SocialUI';
import { ListPortrait } from './social/ListPortrait';
import { useMotionEnabled } from '../hooks/useMotionEnabled';
import { PlayerActions } from './social/PlayerActions';
import { FollowCounts } from './social/FollowCounts';
import { PagedList } from './ui/ListPager';
import { MessagesButton } from './chat/MessagesButton';
import { ArrowLeftIcon, CheckIcon, ChevronRightIcon, SearchIcon, RefreshIcon, SparklesIcon, TrophyIcon, XIcon } from './ui/Icons';
import '../styles/people-rankings.css';

interface FriendsScreenProps {
  onBack: () => void;
  onOpenPlayer: (id: string) => void;
}

export function FriendsScreen(props: FriendsScreenProps) {
  const ownerId = useAuthStore(state => state.user?.userId);
  return <PeopleView key={ownerId} ownerId={ownerId} {...props} />;
}

function PeopleView({ onBack, onOpenPlayer, ownerId }: FriendsScreenProps & { ownerId?: string }) {
  const { t, i18n } = useTranslation();
  const motion = useMotionEnabled();
  const state = useFriendsStore(useShallow(store => ({
    activityError: store.activityError,
    activityFeed: store.activityFeed,
    activityLoading: store.activityLoading,
    blockedUsers: store.blockedUsers,
    clearError: store.clearError,
    clearSearch: store.clearSearch,
    error: store.error,
    friends: store.friends,
    incomingRequests: store.incomingRequests,
    isLoading: store.isLoading,
    isSearching: store.isSearching,
    loadMoreSearchUsers: store.loadMoreSearchUsers,
    outgoingRequests: store.outgoingRequests,
    requestView: store.requestView,
    searchNextCursor: store.searchNextCursor,
    searchError: store.searchError,
    searchQuery: store.searchQuery,
    searchResults: store.searchResults,
    setTab: store.setTab,
    unblockUser: store.unblockUser,
    fetchFriends: store.fetchFriends,
    fetchRequests: store.fetchRequests,
    fetchBlockedUsers: store.fetchBlockedUsers,
    fetchActivityFeed: store.fetchActivityFeed,
    searchUsers: store.searchUsers,
    currentTab: store.currentTab,
  })));
  const categories = useCategoryStore(store => store.categories);
  const activityDescription = (item: ActivityItem) => {
    const kind = item.type === 'streak' ? 'win_streak' : item.type;
    const key = 'social.activityEvents.' + kind;
    const topic = categories.find(category => category.id === item.metadata?.category)?.name;
    const label = t(key, { defaultValue: item.description, count: Number(item.metadata?.streak) || 0 });
    return label + (topic && ['match_win', 'perfect_game'].includes(kind) ? ' · ' + topic : '');
  };
  const {
    fetchFriends,
    fetchRequests,
    fetchBlockedUsers,
    fetchActivityFeed,
    searchUsers,
    currentTab,
    setTab,
  } = state;
  const { user, myReferralCode, fetchMyReferralCode } = useAuthStore(useShallow(store => ({ user: store.user, myReferralCode: store.myReferralCode, fetchMyReferralCode: store.fetchMyReferralCode })));
  const latestRequest = useNotificationStore(store => store.toasts.filter(toast => toast.type === 'friend_request').at(-1)?.id);
  useEffect(() => {
    if (latestRequest) void fetchRequests();
  }, [latestRequest, fetchRequests]);
  const [savedView] = useState(() => {
    const value = window.history.state?.peopleView;
    return ownerId && value?.ownerId === ownerId &&
      ['friends', 'add', 'requests', 'blocked'].includes(value.tab) &&
      typeof value.query === 'string'
      ? (value as { tab: typeof currentTab; query: string; direction?: string })
      : null;
  });
  const [query, setQuery] = useState(savedView?.query ?? '');
  const [featuredId, setFeaturedId] = useState<string | null>(null);
  const requestView = state.requestView;
  const [unblock, setUnblock] = useState<BlockedUser | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (savedView) setTab(savedView.tab, savedView.direction === 'sent' ? 'sent' : 'received');
  }, [savedView, setTab]);
  useEffect(() => {
    if (ownerId && window.location.hash === '#/people') {
      window.history.replaceState({ ...window.history.state, peopleView: { ownerId, tab: currentTab, query, direction: requestView } }, '');
    }
  }, [ownerId, currentTab, query, requestView]);
  useEffect(() => {
    void fetchFriends();
    void fetchRequests();
    void fetchBlockedUsers();
  }, [fetchFriends, fetchRequests, fetchBlockedUsers]);
  // Presence and MMR can reorder the same friends without changing the feed.
  const membership = state.friends.map(friend => friend.id).sort().join(',');
  useEffect(() => {
    if (currentTab === 'friends') void fetchActivityFeed();
  }, [currentTab, membership, fetchActivityFeed]);
  useEffect(() => {
    if (!myReferralCode) void fetchMyReferralCode();
  }, [myReferralCode, fetchMyReferralCode]);
  useEffect(() => {
    const refresh = () => {
      if (!document.hidden) {
        void fetchFriends();
        void fetchRequests();
        void fetchBlockedUsers();
      }
    };
    const timer = window.setInterval(refresh, 15000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [fetchFriends, fetchRequests, fetchBlockedUsers]);
  useEffect(() => {
    if (currentTab !== 'add') return;
    const timer = window.setTimeout(() => {
      void searchUsers(query.trim());
    }, 300);
    return () => clearTimeout(timer);
  }, [query, currentTab, searchUsers]);
  const switchTab = (tab: typeof currentTab) => {
    state.clearError();
    state.setTab(tab);
    if (tab === 'requests') void fetchRequests();
    setFeaturedId(null);
    setQuery('');
    state.clearSearch();
  };
  const term = playerSearchTerm(query);
  const results =
    currentTab === 'add'
      ? (term.length >= 2 && state.searchQuery === query.trim() ? state.searchResults : [])
      : state.friends.filter((friend) =>
          (friend.displayName + ' ' + friend.username).toLocaleLowerCase().includes(term)
        );
  const featured = results.find((person) => person.id === featuredId) || results[0];
  const featuredUserId = featured?.id;
  useEffect(() => {
    if (!featuredUserId) return;
    const timer = window.setTimeout(() => prefetchPlayerProfile(featuredUserId), 150);
    return () => window.clearTimeout(timer);
  }, [featuredUserId]);
  const position = featured ? results.indexOf(featured) : 0;
  const [acceptedId, setAcceptedId] = useState<string>();
  const accepted = state.friends.find(person => person.id === acceptedId);
  const requests = requestView === 'received' ? state.incomingRequests : state.outgoingRequests;
  const refresh = () => {
    void fetchFriends();
    void fetchRequests();
    void fetchBlockedUsers();
  };
  return (
    <main className="discovery arena social-page reference-paper content-scrollable" id="people-screen" data-motion={motion ? 'running' : 'reduced'} data-browse={currentTab === 'friends' || currentTab === 'add'}>
      <div className="discovery-wrap social-wrap">
        <DiscoveryHeader title={t('social.people')} onBack={onBack}>
          <MessagesButton />
          <button
            className="discovery-icon-button"
            aria-label={t('social.findPeople')}
            onClick={() => switchTab('add')}
          >
            <SearchIcon size={22} />
          </button>
        </DiscoveryHeader>
        <h1 className="sr-only">{t('social.people')}</h1>
        <div className="social-tabs" role="group" aria-label={t('social.peopleSections')}>
          {(['friends', 'add', 'requests', 'blocked'] as const).map((tab) => (
            <button key={tab} aria-pressed={currentTab === tab} onClick={() => switchTab(tab)}>
              {t('social.tab.' + tab)}
              {tab === 'requests' && state.incomingRequests.length > 0 && (
                <span>{state.incomingRequests.length}</span>
              )}
            </button>
          ))}
        </div>
        {user?.userId && <FollowCounts userId={user.userId} name={user.displayName || user.username || t('social.myProfile')} />}
        {state.error && (
          <div className="duel-notice" data-feedback="notice" role="alert">
            {playerErrorText(t, state.error, 'friends')}
            <button className="duel-text-button" onClick={refresh}>
              {t('common.retry')}
            </button>
          </div>
        )}
        {(currentTab === 'friends' || currentTab === 'add') && (
          <>
            <label className="social-search">
              <SearchIcon size={20} />
              <span className="sr-only">
                {t(currentTab === 'add' ? 'social.searchPlayers' : 'social.searchFriends')}
              </span>
              <input
                type="search"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setFeaturedId(null);
                  if (currentTab === 'add') state.clearSearch();
                }}
                placeholder={t(currentTab === 'add' ? 'social.searchPlayers' : 'social.searchFriends')}
              />
              {query && (
                <button
                  aria-label={t('discovery.clearSearch')}
                  onClick={() => {
                    setQuery('');
                    state.clearSearch();
                  }}
                >
                  <XIcon size={19} />
                </button>
              )}
            </label>
            {currentTab === 'add' && state.searchError && (
              <div className="duel-notice" data-feedback="notice" role="alert">
                {playerErrorText(t, state.searchError, 'friends')}{' '}
                <button className="duel-text-button" onClick={() => state.searchNextCursor
                  ? void state.loadMoreSearchUsers() : void searchUsers(query.trim())}>
                  {t('common.retry')}
                </button>
              </div>
            )}
            {currentTab === 'add' && state.searchError && !featured ? null
              : !featured && (state.isSearching || state.isLoading || (currentTab === 'add' && term.length >= 2 && state.searchQuery !== query.trim())) ? (
              <SocialEmpty title={t('social.loading')} />
            ) : featured ? (
              <>
                <section key={featured.id} className="people-feature" aria-label={t('social.selectedPlayer')}>
                  <div className="people-feature__heading">
                    {currentTab === 'friends' && (
                      <span className="duel-eyebrow">
                        {t(featured.online ? 'social.online' : 'social.offline')}
                      </span>
                    )}
                    <h2>{featured.displayName}</h2>
                    <p>
                      {[playerHandleLabel(featured.username, featured.displayName), featured.mmr + ' MMR'].filter(Boolean).join(' · ')}
                    </p>
                  </div>
                  <div className="people-feature__portrait">
                    <button
                      className="duel-icon-button"
                      disabled={position === 0}
                      onClick={() => setFeaturedId(results[position - 1].id)}
                      aria-label={t('social.previousPlayer')}
                    >
                      <ArrowLeftIcon size={21} />
                    </button>
                    <button
                      className="people-feature__open"
                      aria-label={t('social.openPlayer', { name: featured.displayName })}
                      {...playerProfileIntent(featured.id)} onClick={() => onOpenPlayer(featured.id)}
                    >
                      <PlayerPortrait name={featured.displayName} src={featured.avatarUrl} />
                    </button>
                    <button
                      className="duel-icon-button"
                      disabled={position >= results.length - 1}
                      onClick={() => setFeaturedId(results[position + 1].id)}
                      aria-label={t('social.nextPlayer')}
                    >
                      <ChevronRightIcon size={21} />
                    </button>
                  </div>
                  <span className="people-feature__position">
                    {position + 1} / {results.length}
                  </span>
                  <PlayerActions key={featured.id} player={featured} onChanged={refresh} referenceLayout />
                  <button className="duel-text-button" {...playerProfileIntent(featured.id)} onClick={() => onOpenPlayer(featured.id)}>
                    {t('social.viewProfile')}
                  </button>
                </section>
                {results.length > 1 && (
                  <section className="social-section social-list-section">
                    <SectionTitle
                      title={t(currentTab === 'friends' ? 'social.yourFriends' : 'social.searchResults')}
                    />
                    <PagedList key={currentTab + ':' + query} items={results} label={t(currentTab === 'friends' ? 'social.yourFriends' : 'social.searchResults')}>{pageItems => <div className="people-list">
                      {pageItems.map((person) => (
                        <button
                          key={person.id}
                          aria-pressed={person.id === featured.id}
                          onClick={() => {
                            setFeaturedId(person.id);
                            document
                              .querySelector('.people-feature')
                              ?.scrollIntoView({ behavior: 'instant', block: 'start' });
                          }}
                        >
                          <ListPortrait name={person.displayName} src={person.avatarUrl} active={person.id === featured.id} online={currentTab === 'friends' && person.online} />
                          <span className="social-list-copy">
                            <strong><TopicName name={person.displayName} highlight={query} /></strong>
                            <small className="social-list-meta"><span><b>{person.mmr}</b> MMR</span>{currentTab === 'friends' && person.online && <span className="social-list-online">{t('social.online')}</span>}</small>
                          </span>
                          {person.id === featured.id && <CheckIcon className="social-list-selected" size={18} />}
                        </button>
                      ))}
                    </div>}</PagedList>
                  </section>
                )}
              </>
            ) : (
              <SocialEmpty
                title={t(
                  currentTab === 'add'
                    ? term.length >= 2
                      ? 'social.noResults'
                      : 'social.findPeople'
                    : query
                      ? 'social.noResults'
                      : 'social.noFriends'
                )}
                description={t(currentTab === 'add' ? 'social.searchHint' : 'social.noFriendsHint')}
                action={currentTab === 'friends' ? t('social.findPeople') : undefined}
                onAction={currentTab === 'friends' ? () => switchTab('add') : undefined}
              />
            )}
            {currentTab === 'add' && state.searchNextCursor && !state.searchError && (
              <button className="duel-button duel-button--secondary duel-button--wide"
                disabled={state.isSearching}
                onClick={() => void state.loadMoreSearchUsers()}>
                {state.isSearching ? t('common.loading', 'Loading...') : t('common.loadMore', 'Load more')}
              </button>
            )}
            {currentTab === 'add' && myReferralCode?.code && (
              <details className="social-invite">
                <summary>{t('social.inviteCode')}</summary>
                <p>{t('social.inviteHint')}</p>
                <div>
                  <code>{myReferralCode.code}</code>
                  <button
                    className="duel-button duel-button--secondary"
                    onClick={() => {
                      void navigator.clipboard
                        .writeText(myReferralCode.code)
                        .then(() => setCopied(true))
                        .catch(() => setCopied(false));
                    }}
                  >
                    {t(copied ? 'social.copied' : 'social.copy')}
                  </button>
                </div>
              </details>
            )}
            {currentTab === 'friends' && (
              <section className="social-section social-list-section social-list-section--activity">
                <div className="discovery-section-title"><h2>{t('social.friendActivity')}</h2>
                  <button className="social-list-refresh" disabled={state.activityLoading} aria-label={t('social.refreshActivity')} onClick={() => void fetchActivityFeed()}><RefreshIcon size={18} /></button>
                </div>
                {state.activityLoading && !state.activityFeed.length && <p role="status">{t('social.loading')}</p>}
                {state.activityError && <div className="duel-notice" data-feedback="notice" role="alert">{t('social.activityError')}
                  <button className="duel-text-button" onClick={() => void fetchActivityFeed()}>{t('common.retry')}</button></div>}
                {!state.activityLoading && !state.activityError && !state.activityFeed.length && <p>{t('social.activityEmpty')}</p>}
                <PagedList items={state.activityFeed} size={5} label={t('social.friendActivity')}>{pageItems => <div className="social-activity">
                  {pageItems.map((item) => (
                    <button key={item.userId + ':' + item.id} {...playerProfileIntent(item.userId)} onClick={() => onOpenPlayer(item.userId)} aria-label={t('activity.open.player') + ': ' + item.username}>
                      <ListPortrait name={item.username} src={item.avatarUrl} />
                      <span className="social-list-copy">
                        <span className="social-list-heading"><strong>{item.username}</strong>
                          {Number.isFinite(item.timestamp) && item.timestamp > 0 && <time dateTime={new Date(item.timestamp).toISOString()} title={new Date(item.timestamp).toLocaleString(i18n.language)}>
                            {new Date(item.timestamp).toLocaleDateString(i18n.language, { month: 'short', day: 'numeric' })}
                          </time>}
                        </span>
                        <small className="social-activity-description"><span className="social-activity__mark" data-kind={item.type} aria-hidden="true">{item.type === 'match_win' ? <TrophyIcon size={14} /> : <SparklesIcon size={14} />}</span>{activityDescription(item)}</small>
                      </span>
                    </button>
                  ))}
                </div>}</PagedList>
              </section>
            )}
          </>
        )}
        {currentTab === 'requests' && (
          <section className="social-section social-list-section">
            <div className="social-segment" role="group" aria-label={t('social.requestDirection')}>
              {(['received', 'sent'] as const).map((view) => (
                <button key={view} aria-pressed={view === requestView} onClick={() => setTab('requests', view)}>
                  {t('social.' + view)} (
                  {view === 'received' ? state.incomingRequests.length : state.outgoingRequests.length})
                </button>
              ))}
            </div>
            {accepted && requestView === 'received' && <div role="status" className="social-accepted">
              <CheckIcon size={18} />
              <button className="duel-text-button" onClick={() => onOpenPlayer(accepted.id)}>
                {t('social.acceptedFriend', { name: accepted.displayName })}
              </button>
            </div>}
            {requests.length ? (
              <PagedList key={requestView} items={requests} label={t('social.tab.requests')}>{pageItems => <div className="social-requests">
                {pageItems.map((request) => (
                  <article key={request.id}>
                    <button className="social-person-link" {...playerProfileIntent(request.userId)} onClick={() => onOpenPlayer(request.userId)}>
                      <ListPortrait name={request.displayName} src={request.avatarUrl} />
                      <span>
                        <strong>{request.displayName}</strong>
                        <small>{playerHandleLabel(request.username, request.displayName)}</small>
                      </span>
                    </button>
                  <PlayerActions
                      player={{
                        id: request.userId,
                        displayName: request.displayName,
                        avatarUrl: request.avatarUrl,
                      }}
                      compact
                      onAccepted={setAcceptedId}
                      onChanged={refresh}
                    />
                  </article>
                ))}
              </div>}</PagedList>
            ) : (
              <SocialEmpty title={t('social.noRequests')} description={t('social.noRequestsHint')} />
            )}
          </section>
        )}
        {currentTab === 'blocked' && (
          <section className="social-section social-list-section">
            {state.blockedUsers.length ? (
              <PagedList items={state.blockedUsers} label={t('social.tab.blocked')}>{pageItems => <div className="social-requests">
                {pageItems.map((person) => (
                  <article key={person.id}>
                    <div className="social-person-link">
                      <ListPortrait name={person.displayName} src={person.avatarUrl} />
                      <strong>{person.displayName}</strong>
                    </div>
                    <button className="duel-text-button" onClick={() => void useReportStore.getState().open({ kind: 'player', targetUserId: person.id, subject: person.displayName })}>{t('reports.reportPlayer')}</button>
                    <button
                      className="duel-button duel-button--secondary"
                      onClick={() => {
                        state.clearError();
                        setUnblock(person);
                      }}
                    >
                      {t('social.unblock')}
                    </button>
                  </article>
                ))}
              </div>}</PagedList>
            ) : (
              <SocialEmpty title={t('social.noBlocked')} description={t('social.noBlockedHint')} />
            )}
          </section>
        )}
        {unblock && (
          <SocialDialog
            variant="confirmation"
            title={t('social.unblockTitle', { name: unblock.displayName })}
            onClose={() => setUnblock(null)}
            busy={busy}
            footer={
              <button
                className="duel-button duel-button--wide"
                disabled={busy}
                onClick={() => {
                  setBusy(true);
                  state.clearError();
                  void state
                    .unblockUser(unblock.id)
                    .then(() => {
                      if (!useFriendsStore.getState().error) {
                        setUnblock(null);
                        refresh();
                      }
                    })
                    .finally(() => setBusy(false));
                }}
              >
                {t(busy ? 'social.saving' : 'social.unblock')}
              </button>
            }
          >
            <p className="social-muted">{t('social.unblockHint')}</p>
            {state.error && (
              <p className="duel-notice" data-feedback="notice" role="alert">
                {playerErrorText(t, state.error, 'friends')}
              </p>
            )}
          </SocialDialog>
        )}
      </div>
    </main>
  );
}
