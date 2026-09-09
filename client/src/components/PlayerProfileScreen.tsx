import { useEffect } from 'react';
import { getPlayerHandle } from '../lib/player-name';
import { useTranslation } from 'react-i18next';
import { usePlayerProfileStore } from '../stores/playerProfileStore';
import { useAuthStore } from '../stores/authStore';
import { useFriendsStore } from '../stores/friendsStore';
import { useRankStore } from '../stores/rankStore';
import { useCategoryStore } from '../stores/categoryStore';
import { DiscoveryHeader } from './discovery/DiscoveryUI';
import { PlayerPortrait, ProfileStats, SocialEmpty, TopicRecords } from './social/SocialUI';
import { PlayerActions } from './social/PlayerActions';
import { ShieldIcon } from './ui/Icons';
import { FollowCounts } from './social/FollowCounts';

export function PlayerProfileScreen({
  userId,
  onBack,
  onOpenTopic,
  onOpenSelf,
}: {
  userId: string;
  onBack: () => void;
  onOpenTopic: (id: string) => void;
  onOpenSelf: () => void;
}) {
  const { t } = useTranslation();
  const state = usePlayerProfileStore();
  const { fetch, clear } = state;
  const viewerId = useAuthStore((s) => s.user?.userId);
  const friends = useFriendsStore();
  const { fetchFriends, fetchRequests, fetchBlockedUsers } = friends;
  const { fetchRankTiers, getRankByMmr } = useRankStore();
  const fetchCategories = useCategoryStore((s) => s.fetchCategories);
  const refresh = () => {
    void fetch(userId);
    void fetchFriends();
    void fetchRequests();
    void fetchBlockedUsers();
  };
  useEffect(() => {
    void fetchRankTiers();
    void fetchCategories();
    void fetchFriends();
    void fetchRequests();
    void fetchBlockedUsers();
  }, [fetchRankTiers, fetchCategories, fetchFriends, fetchRequests, fetchBlockedUsers]);
  useEffect(() => {
    if (viewerId) void fetch(userId);
    return () => clear();
  }, [userId, viewerId, fetch, clear]);
  const player = state.userId === userId ? state.player : null;
  const details = state.userId === userId ? state.details : null;
  const rank = player ? getRankByMmr(player.mmr) : null;
  const handle = player ? getPlayerHandle(player.username, player.displayName) : null;
  return (
    <main className="discovery arena social-page content-scrollable" id="player-profile-screen">
      <div className="discovery-wrap social-wrap">
        <DiscoveryHeader title={player?.displayName || t('social.playerProfile')} onBack={onBack} />
        {state.error ? (
          <SocialEmpty
            title={t('social.profileUnavailable')}
            description={t('social.profileUnavailableHint')}
            action={t('common.retry')}
            onAction={refresh}
          />
        ) : !player ? (
          <SocialEmpty title={t('social.loading')} />
        ) : (
          <>
            <section className="profile-cover">
              <PlayerPortrait name={player.displayName} src={player.avatarUrl} />
              <h1><bdi dir="auto">{player.displayName}</bdi></h1>
              {handle && <p><bdi dir="auto">@{handle}</bdi></p>}
              <span className="profile-rank">
                <ShieldIcon size={18} />
                {rank?.name} · {player.mmr} MMR
              </span>
              <FollowCounts userId={userId} name={player.displayName} />
              {viewerId === userId ? (
                <button className="duel-button" onClick={onOpenSelf}>
                  {t('social.myProfile')}
                </button>
              ) : (
                <PlayerActions
                  referenceLayout
                  player={{ id: player.userId, displayName: player.displayName, avatarUrl: player.avatarUrl }}
                  onChanged={refresh}
                />
              )}
            </section>
            <div className="reference-paper profile-content">
              {friends.error && (
                <p className="duel-notice" role="alert">
                  {friends.error}
                </p>
              )}
              {state.detailsError && (
                <p className="duel-notice" role="alert">
                  {t('social.detailsUnavailable')}
                  <button className="duel-text-button" onClick={refresh}>
                    {t('common.retry')}
                  </button>
                </p>
              )}
              {details ? (
                <>
                  <ProfileStats profile={details} />
                  <TopicRecords records={details.categoryStats || []} onOpenTopic={onOpenTopic} />
                </>
              ) : (
                !state.loading &&
                !state.detailsError && (
                  <SocialEmpty title={t('social.friendsOnly')} description={t('social.friendsOnlyHint')} />
                )
              )}
            </div>
          </>
        )}
      </div>
    </main>
  );
}
