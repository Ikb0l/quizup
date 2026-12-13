import { playerErrorText } from '../lib/player-feedback';
import { seasonCosmeticById } from '../../../server/src/shared/season-cosmetics';
import { SeasonCosmeticArtwork, SeasonTitleEmblem } from './seasons/SeasonCosmeticArtwork';
import { CommunityEntry } from './community/CommunityUI';
import { PublicProfileAwardsProvider, PublicProfileAwards } from './progression/PublicProfileAwards';
import { useProfileImage } from '../hooks/useProfileImage';
import { ProgressionPortrait } from './progression/ProgressionUI';
import { safeCoverId } from './progression/presentation';
import { progressionCoverSource } from './progression/assets';
import { countryName } from './profile/countries';
import { RankEmblem } from './competition/CompetitionUI';
import { FollowCounts } from './social/FollowCounts';
import '../styles/profile-public-hero.css';
import { PublicProgressionPanel } from './progression/ProgressionSurfaces';
import { localized } from './progression/presentation';
import { useProgressionStore } from '../stores/progressionStore';
import { useEffect } from 'react';
import { getPlayerHandle } from '../lib/player-name';
import { useTranslation } from 'react-i18next';
import { usePlayerProfileStore } from '../stores/playerProfileStore';
import { useAuthStore } from '../stores/authStore';
import { useFriendsStore } from '../stores/friendsStore';
import { useRankStore } from '../stores/rankStore';
import { useCategoryStore } from '../stores/categoryStore';
import { DiscoveryHeader } from './discovery/DiscoveryUI';
import { ProfileStats, SocialEmpty, TopicRecords } from './social/SocialUI';
import { PlayerActions } from './social/PlayerActions';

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
  const { t, i18n } = useTranslation();
  const progression = useProgressionStore(state => state.publicPlayers[userId + ':identity']);
  const progressionError = useProgressionStore(state => state.publicErrors[userId + ':identity']);
  const publicRevision = useProgressionStore(state => state.publicRevision);
  const publicPlayer = useProgressionStore(state => state.publicPlayer);
  const invalidatePublic = useProgressionStore(state => state.invalidatePublic);
  const state = usePlayerProfileStore();
  const { fetch, clear } = state;
  const viewerId = useAuthStore((s) => s.user?.userId);
  const friends = useFriendsStore();
  const { fetchFriends, fetchRequests, fetchBlockedUsers } = friends;
  const { fetchRankTiers, getRankByMmr } = useRankStore();
  const fetchCategories = useCategoryStore((s) => s.fetchCategories);
  const refresh = () => {
    invalidatePublic();
    void fetch(userId, true);
    void publicPlayer(userId);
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
  }, [userId, viewerId, publicRevision, fetch]);
  useEffect(() => () => {
    clear();
    // Permissions can change while this screen is closed. Retire the whole
    // visibility generation so late section reads cannot refill the next visit.
    invalidatePublic();
  }, [userId, viewerId, clear, invalidatePublic]);
  useEffect(() => {
    if (!viewerId) return;
    const state = useProgressionStore.getState();
    if (!state.publicPlayers[userId + ':identity'] && !state.publicErrors[userId + ':identity']) void publicPlayer(userId);
  }, [userId, viewerId, publicRevision, publicPlayer]);
  const isCurrent = state.userId === userId && state.ownerId === viewerId && state.visibilityRevision === publicRevision;
  const player = isCurrent ? state.player : null;
  const details = isCurrent ? state.details : null;
  const identitySettled = !!player && (!!progression || !!progressionError);
  const rank = player ? getRankByMmr(player.mmr) : null;
  const handle = player ? getPlayerHandle(player.username, player.displayName) : null;
  const earnedCover = progression?.visible ? safeCoverId(progression.cover?.id) : null;
  const fallback = '/art/library-cover.webp';
  const seasonalCover = seasonCosmeticById(earnedCover);
  const earnedCoverSource = progressionCoverSource(earnedCover);
  const earnedVectorFallback = earnedCover && !seasonalCover ? '/assets/progression/' + earnedCover + '.svg' : undefined;
  const primaryCoverSource = identitySettled && !seasonalCover ? earnedCoverSource || player?.customCoverUrl : undefined;
  const primaryCover = useProfileImage(primaryCoverSource);
  const vectorCover = useProfileImage(primaryCover.status === 'error' ? earnedVectorFallback : undefined);
  const libraryCover = useProfileImage(identitySettled && !seasonalCover && (!primaryCoverSource || primaryCover.status === 'error') ? fallback : undefined);
  const frameId = progression?.visible ? progression.frame?.id : null;
  let coverCandidate: string | undefined;
  let coverSource: string | undefined;
  if (player && identitySettled) {
    if (!primaryCoverSource) {
      coverCandidate = fallback;
      coverSource = libraryCover.src;
    } else if (primaryCover.status === 'ready') {
      coverCandidate = primaryCoverSource;
      coverSource = primaryCover.src;
    } else if (primaryCover.status === 'error') {
      if (earnedVectorFallback) {
        coverCandidate = vectorCover.src ? earnedVectorFallback : undefined;
        coverSource = vectorCover.src;
        if (vectorCover.status === 'error') {
          coverCandidate = fallback;
          coverSource = libraryCover.src;
        }
      } else {
        coverCandidate = fallback;
        coverSource = libraryCover.src;
      }
    }
  }
  const coverUsesFallback = !coverCandidate || coverCandidate === fallback;
  const coverState = !identitySettled || (!seasonalCover && !coverSource) ? 'loading' : seasonalCover || !coverUsesFallback ? 'ready' : 'fallback';
  return (
    <main className="discovery arena social-page public-profile-screen content-scrollable" id="player-profile-screen">
      <div className="discovery-wrap social-wrap public-profile-wrap">
        <DiscoveryHeader title={player?.displayName || t('social.playerProfile')} onBack={onBack} />
        {isCurrent && state.error ? (
          <SocialEmpty
            title={t('social.profileUnavailable')}
            description={t('social.profileUnavailableHint')}
            action={t('common.retry')}
            onAction={refresh}
          />
        ) : !player ? (
          <section className="profile-public-loading" role="status" aria-live="polite" aria-busy="true">
            <span className="sr-only">{t('social.loading')}</span>
            <div className="profile-public-loading__portrait" aria-hidden="true" />
            <div className="profile-public-loading__name" aria-hidden="true" />
            <div className="profile-public-loading__line" aria-hidden="true" />
          </section>
        ) : (
          <>
            <PublicProfileAwardsProvider userId={userId}><section className="profile-cover profile-public-hero" data-cover-state={coverState}>
              {identitySettled && seasonalCover ? <SeasonCosmeticArtwork key={earnedCover} id={earnedCover!} motion="reveal" loading="eager" originalCover className="profile-public-hero__background" /> : coverSource && <img className="profile-public-hero__background" sizes="(max-width: 700px) 100vw, 900px" decoding="async" src={coverSource} alt="" onError={event => { event.currentTarget.hidden = true; }} />}
              <div className="profile-public-hero__portrait"><ProgressionPortrait hero name={player.displayName} src={player.avatarUrl} frameId={frameId} /><PublicProfileAwards variant="portrait" /></div>
              <h1><bdi dir="auto">{player.displayName}</bdi></h1>
              {progression?.visible && (progression.overall || progression.title) && <div className="progression-identity">{progression.title && <span className="progression-title"><SeasonTitleEmblem id={progression.title.id} asset={progression.title.asset} /><bdi dir="auto">{localized(progression.title.name, i18n.language, progression.title.topicName)}</bdi></span>}{progression.overall && <span className="progression-level-chip">{t('progression.level', { level: progression.overall.level })}</span>}</div>}
              <PublicProfileAwards variant="ribbons" />
              <span className="profile-rank"><RankEmblem tier={rank} motion="quiet" />{rank?.name} · {player.mmr.toLocaleString(i18n.language)} MMR</span>
              {(handle || player.countryCode) && <div className="profile-public-hero__metadata">{handle && <span><bdi dir="auto">@{handle}</bdi></span>}{player.countryCode && <span>{countryName(player.countryCode, i18n.language)}</span>}</div>}
              {player.bio && <p className="profile-public-hero__bio"><bdi dir="auto">{player.bio}</bdi></p>}
              <FollowCounts userId={userId} name={player.displayName} />
              {viewerId === userId ? <button className="duel-button" onClick={onOpenSelf}>{t('social.myProfile')}</button> : <PlayerActions referenceLayout player={{ id: player.userId, displayName: player.displayName, avatarUrl: player.avatarUrl }} onChanged={refresh} />}
            </section></PublicProfileAwardsProvider>
            <PublicProgressionPanel userId={userId} onOpenTopic={onOpenTopic} />
            <div className="reference-paper profile-content">
              <CommunityEntry path={'profile/' + encodeURIComponent(userId)} label="posts" />
              {friends.error && (
                <p className="duel-notice" data-feedback="notice" role="alert">
                  {playerErrorText(t, friends.error, 'friends')}
                </p>
              )}
              {state.detailsError && (
                <p className="duel-notice" data-feedback="notice" role="alert">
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
