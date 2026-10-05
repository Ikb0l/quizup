import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useFriendsStore, type BlockedUser } from '../stores/friendsStore';
import { useAuthStore } from '../stores/authStore';
import { useReportStore } from '../stores/reportStore';
import { DiscoveryHeader, SectionTitle } from './discovery/DiscoveryUI';
import { PlayerPortrait, SocialDialog, SocialEmpty } from './social/SocialUI';
import { PlayerActions } from './social/PlayerActions';
import { FollowCounts } from './social/FollowCounts';
import { MessagesButton } from './chat/MessagesButton';
import { ArrowLeftIcon, ChevronRightIcon, SearchIcon, XIcon } from './ui/Icons';
import '../styles/people-rankings.css';
import { SavedChallengeEntry } from './challenges/SavedChallengeEntry';

export function FriendsScreen({
  onBack,
  onOpenPlayer,
  onOpenChallenges,
}: {
  onBack: () => void;
  onOpenPlayer: (id: string) => void;
  onOpenChallenges?: () => void;
}) {
  const { t } = useTranslation();
  const state = useFriendsStore();
  const {
    fetchFriends,
    fetchRequests,
    fetchBlockedUsers,
    fetchActivityFeed,
    searchUsers,
    currentTab,
    setTab,
  } = state;
  const { user, myReferralCode, fetchMyReferralCode } = useAuthStore();
  const [savedView] = useState(() => {
    const value = window.history.state?.peopleView;
    return value &&
      ['friends', 'add', 'requests', 'blocked'].includes(value.tab) &&
      typeof value.query === 'string'
      ? (value as { tab: typeof currentTab; query: string })
      : null;
  });
  const [query, setQuery] = useState(savedView?.query ?? state.searchQuery);
  const [featuredId, setFeaturedId] = useState<string | null>(null);
  const [requestView, setRequestView] = useState<'received' | 'sent'>('received');
  const [unblock, setUnblock] = useState<BlockedUser | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (savedView) setTab(savedView.tab);
  }, [savedView, setTab]);
  useEffect(() => {
    if (window.location.hash === '#/people') {
      window.history.replaceState({ ...window.history.state, peopleView: { tab: currentTab, query } }, '');
    }
  }, [currentTab, query]);
  useEffect(() => {
    void fetchFriends();
    void fetchRequests();
    void fetchBlockedUsers();
    void fetchActivityFeed();
  }, [fetchFriends, fetchRequests, fetchBlockedUsers, fetchActivityFeed]);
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
    setFeaturedId(null);
    setQuery('');
    state.clearSearch();
  };
  const results =
    currentTab === 'add'
      ? state.searchResults
      : state.friends.filter((friend) =>
          (friend.displayName + ' ' + friend.username).toLowerCase().includes(query.toLowerCase())
        );
  const featured = results.find((person) => person.id === featuredId) || results[0];
  const position = featured ? results.indexOf(featured) : 0;
  const requests = requestView === 'received' ? state.incomingRequests : state.outgoingRequests;
  const refresh = () => {
    void fetchFriends();
    void fetchRequests();
    void fetchBlockedUsers();
  };
  return (
    <main className="discovery arena social-page reference-paper content-scrollable" id="people-screen" data-browse={currentTab === 'friends' || currentTab === 'add'}>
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
        <SavedChallengeEntry onOpen={onOpenChallenges} />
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
          <div className="duel-notice" role="alert">
            {state.error}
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
            {state.isSearching || (state.isLoading && !featured) ? (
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
                      @{featured.username} · {featured.mmr} MMR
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
                      onClick={() => onOpenPlayer(featured.id)}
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
                  <button className="duel-text-button" onClick={() => onOpenPlayer(featured.id)}>
                    {t('social.viewProfile')}
                  </button>
                </section>
                {results.length > 1 && (
                  <section className="social-section">
                    <SectionTitle
                      title={t(currentTab === 'friends' ? 'social.yourFriends' : 'social.searchResults')}
                    />
                    <div className="people-list">
                      {results.map((person) => (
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
                          <PlayerPortrait name={person.displayName} src={person.avatarUrl} />
                          <span>
                            <strong>{person.displayName}</strong>
                            <small>{person.mmr} MMR</small>
                          </span>
                        </button>
                      ))}
                    </div>
                  </section>
                )}
              </>
            ) : (
              <SocialEmpty
                title={t(
                  currentTab === 'add'
                    ? query.trim().length >= 2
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
            {currentTab === 'add' && state.searchNextCursor && (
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
            {currentTab === 'friends' && state.activityFeed.length > 0 && (
              <section className="social-section">
                <SectionTitle title={t('social.friendActivity')} />
                <div className="social-activity">
                  {state.activityFeed.map((item) => (
                    <button key={item.id} onClick={() => onOpenPlayer(item.userId)}>
                      <PlayerPortrait name={item.username} src={item.avatarUrl} />
                      <span>
                        <strong>{item.username}</strong>
                        <small>{item.description}</small>
                      </span>
                    </button>
                  ))}
                </div>
              </section>
            )}
          </>
        )}
        {currentTab === 'requests' && (
          <section className="social-section">
            <div className="social-segment" role="group" aria-label={t('social.requestDirection')}>
              {(['received', 'sent'] as const).map((view) => (
                <button key={view} aria-pressed={view === requestView} onClick={() => setRequestView(view)}>
                  {t('social.' + view)} (
                  {view === 'received' ? state.incomingRequests.length : state.outgoingRequests.length})
                </button>
              ))}
            </div>
            {requests.length ? (
              <div className="social-requests">
                {requests.map((request) => (
                  <article key={request.id}>
                    <button className="social-person-link" onClick={() => onOpenPlayer(request.userId)}>
                      <PlayerPortrait name={request.displayName} src={request.avatarUrl} />
                      <span>
                        <strong>{request.displayName}</strong>
                        <small>@{request.username}</small>
                      </span>
                    </button>
                  <PlayerActions
                      player={{
                        id: request.userId,
                        displayName: request.displayName,
                        avatarUrl: request.avatarUrl,
                      }}
                      compact
                      onChanged={refresh}
                    />
                  </article>
                ))}
              </div>
            ) : (
              <SocialEmpty title={t('social.noRequests')} description={t('social.noRequestsHint')} />
            )}
          </section>
        )}
        {currentTab === 'blocked' && (
          <section className="social-section">
            {state.blockedUsers.length ? (
              <div className="social-requests">
                {state.blockedUsers.map((person) => (
                  <article key={person.id}>
                    <div className="social-person-link">
                      <PlayerPortrait name={person.displayName} src={person.avatarUrl} />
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
              </div>
            ) : (
              <SocialEmpty title={t('social.noBlocked')} description={t('social.noBlockedHint')} />
            )}
          </section>
        )}
        {unblock && (
          <SocialDialog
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
              <p className="duel-notice" role="alert">
                {state.error}
              </p>
            )}
          </SocialDialog>
        )}
      </div>
    </main>
  );
}
