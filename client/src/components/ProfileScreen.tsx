import { CommunityEntry } from './community/CommunityUI';
import { OwnerProgressionIdentity, ProgressionTopics } from './progression/ProgressionSurfaces';
import { ProfileProgression } from './progression/ProfileProgression';
import type { ProgressionSection } from '../shared/types/progression';
import { useProgressionStore } from '../stores/progressionStore';
import { lazy, Suspense, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProfileStore } from '../stores/profileStore';
import { useAuthStore } from '../stores/authStore';
import { useRankStore } from '../stores/rankStore';
import { useCategoryStore } from '../stores/categoryStore';
import { useTopicFollowStore } from '../stores/topicFollowStore';
import { ProfileHero } from './profile/ProfileHero';
import { ProfileHeroAwards } from './profile/ProfileHeroAwards';
import { ProfileMatchStatistics } from './profile/ProfileMatchStatistics';
const ProfileEditor = lazy(() => import('./profile/ProfileEditor').then(module => ({ default: module.ProfileEditor })));
import { DiscoveryHeader, SectionTitle, TopicCard } from './discovery/DiscoveryUI';
import {
  SocialEmpty,
  TopicRecords,
} from './social/SocialUI';
import { SearchIcon, SettingsIcon, PlayIcon } from './ui/Icons';
import { MatchHistoryPanel } from './social/MatchHistoryPanel';
import { getPlayerHandle } from '../lib/player-name';

interface ProfileScreenProps {
  onBack: () => void;
  onOpenSettings?: () => void;
  onOpenPlay?: () => void;
  onOpenTopic: (id: string) => void;
  onOpenTopics: () => void;
  onOpenPlayer: (id: string) => void;
  onOpenProgression?: (section: ProgressionSection) => void;
  onEditProfile?: () => void;
}
export function ProfileScreen({
  onBack,
  onOpenSettings,
  onOpenPlay,
  onOpenTopic,
  onOpenTopics,
  onOpenPlayer,
  onOpenProgression,
  onEditProfile,
}: ProfileScreenProps) {
  const { t, i18n } = useTranslation();
  const state = useProfileStore();
  const { fetchProfile, clearProfile } = state;
  const user = useAuthStore((s) => s.user);
  const { fetchRankTiers, getRankByMmr, getNextRank, getMmrToNextRank, getRankProgress } = useRankStore();
  const { categories, fetchCategories } = useCategoryStore();
  const follows = useTopicFollowStore();
  const fetchFollows = follows.fetch;
  const progressionSnapshot = useProgressionStore(state => state.snapshot);
  const progressionOwner = useProgressionStore(state => state.ownerId);
  const progression = progressionOwner === user?.userId ? progressionSnapshot : null;
  const [topicView, setTopicView] = useState<'followed' | 'progress'>('followed');
  const [tab, setTab] = useState<'overview' | 'topics' | 'history'>('topics');
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    void fetchRankTiers();
    void fetchCategories();
    void fetchFollows(true);
  }, [fetchRankTiers, fetchCategories, fetchFollows]);
  useEffect(() => {
    clearProfile();
    if (user?.userId) void fetchProfile(user.userId);
    return () => clearProfile();
  }, [user?.userId, clearProfile, fetchProfile]);
  const profile = state.profile?.userId === user?.userId ? state.profile : null;
  const name = profile?.displayName || user?.displayName || user?.username || t('profile.defaultPlayerName');
  const handle = getPlayerHandle(user?.username, name);
  const avatar = profile?.avatarUrl ?? user?.photoUrl;
  const mmr = profile?.globalStats.mmr;
  const rank = mmr != null ? getRankByMmr(mmr) : null;
  const next = mmr != null ? getNextRank(mmr) : null;
  const followed = categories.filter((c) => follows.topicIds.includes(c.id));
  const bio = profile?.bio ?? user?.bio;
  const country = profile?.countryCode !== undefined ? profile.countryCode : user?.countryCode;
  if (editing) return <Suspense fallback={<p role="status">{t('common.loading')}</p>}><ProfileEditor onClose={() => setEditing(false)} onOpenProgression={onOpenProgression} /></Suspense>;
  return (
    <main className="discovery arena social-page profile-layout-screen content-scrollable" id="my-profile-screen">
      <div className="discovery-wrap social-wrap profile-layout-wrap">
        <DiscoveryHeader
          title={t('social.myProfile')}
          onBack={onOpenSettings ? undefined : onBack}
          leading={
            onOpenSettings ? (
              <button
                className="discovery-icon-button"
                aria-label={t('settings.title')}
                onClick={onOpenSettings}
              >
                <SettingsIcon size={22} />
              </button>
            ) : undefined
          }
        >
          <button
            className="discovery-icon-button"
            aria-label={t('discovery.searchTopics')}
            onClick={onOpenTopics}
          >
            <SearchIcon size={22} />
          </button>
        </DiscoveryHeader>
        {user?.userId && <ProfileHero
          userId={user.userId}
          name={name}
          avatar={avatar}
          frameId={progression?.enabled ? progression.selections.frameId : null}
          earnedCoverId={progression?.enabled ? progression.selections.coverId : null}
          customCoverUrl={profile?.customCoverUrl ?? user.customCoverUrl}
          identity={progression?.enabled ? <OwnerProgressionIdentity showLevel={false} /> : null}
          progress={progression?.enabled ? progression.overall : undefined}
          awards={<ProfileHeroAwards />}
          rank={rank}
          mmr={mmr}
          handle={handle}
          countryCode={country}
          bio={bio}
          stats={profile?.globalStats}
          actions={<>
            <button className="profile-hero__action" onClick={() => onEditProfile ? onEditProfile() : setEditing(true)}>
              {t(/^Player [A-Z0-9]{5}$/.test(name) ? 'profile.chooseGameName' : 'social.editProfile')}
            </button>
            {onOpenPlay && <button className="profile-hero__action profile-hero__action--primary" onClick={onOpenPlay}><PlayIcon size={17} />{t('social.play')}</button>}
          </>}
        />}
        <div className="reference-paper profile-content">
          {profile && <ProfileMatchStatistics key={profile.userId} stats={profile.globalStats} />}
          <ProfileProgression onOpen={onOpenProgression} onOpenPlay={onOpenPlay} />
          <CommunityEntry path="mine" label="myPosts" />
          <div className="social-tabs" role="group" aria-label={t('social.profileSections')}>
            {(['topics', 'overview', 'history'] as const).map((value) => (
              <button key={value} aria-pressed={tab === value} onClick={() => setTab(value)}>
                {t('social.profileTab.' + value)}
              </button>
            ))}
          </div>
          {state.error && (
            <div className="duel-notice" role="alert">
              {t('social.profileError')}
              <button className="duel-text-button" onClick={() => void fetchProfile(user?.userId)}>
                {t('common.retry')}
              </button>
            </div>
          )}
          {!profile ? (
            <SocialEmpty title={t(state.isLoading ? 'social.loading' : 'social.profileUnavailable')} />
          ) : (
            <>
              {tab === 'overview' && (
                <>
                  <section className="social-section">
                    <SectionTitle title={t('social.ratingProgress')} />
                    <div className="profile-rating">
                      <div>
                        <strong>{rank?.name}</strong>
                        <span>{profile.globalStats.mmr} MMR</span>
                      </div>
                      {next ? (
                        <>
                          <progress
                            max={100}
                            value={getRankProgress(profile.globalStats.mmr)}
                            aria-label={t('social.ratingProgress')}
                          />
                          <p>
                            {t('social.toNextRank', {
                              count: getMmrToNextRank(profile.globalStats.mmr) ?? 0,
                              name: next.name,
                            })}
                          </p>
                        </>
                      ) : (
                        <p>{t('social.highestRank')}</p>
                      )}
                      <small>
                        {t('social.peakRating')}: {profile.globalStats.peakMmr ?? profile.globalStats.mmr} MMR
                      </small>
                    </div>
                  </section>
                  <section className="social-section">
                    <SectionTitle title={t('social.performance')} />
                    <div className="profile-performance">
                      <div>
                        <strong>
                          {profile.performance.totalQuestions > 0
                            ? Math.round(profile.performance.accuracy) + '%'
                            : '—'}
                        </strong>
                        <span>{t('results.accuracy')}</span>
                      </div>
                      <div>
                        <strong>
                          {profile.performance.averageResponseTime > 0
                            ? (profile.performance.averageResponseTime / 1000).toFixed(1) + 's'
                            : '—'}
                        </strong>
                        <span>{t('results.avgTime')}</span>
                      </div>
                      <div>
                        <strong>{profile.performance.longestStreak || 0}</strong>
                        <span>{t('social.bestStreak')}</span>
                      </div>
                      <div>
                        <strong>{profile.performance.perfectGames || 0}</strong>
                        <span>{t('social.perfectMatches')}</span>
                      </div>
                    </div>
                  </section>
                  <TopicRecords
                    records={profile.categoryStats
                      .slice()
                      .filter((c) => c.gamesPlayed > 0)
                      .slice(0, 3)}
                    onOpenTopic={onOpenTopic}
                  />
                  {profile.createdAt > 0 && (
                    <p className="social-member-since">
                      {t('social.memberSince', {
                        date: new Date(
                          profile.createdAt < 1e11 ? profile.createdAt * 1000 : profile.createdAt
                        ).toLocaleDateString(i18n.language, { month: 'long', year: 'numeric' }),
                      })}
                    </p>
                  )}
                </>
              )}
              {tab === 'topics' && (
                <>
                  {progression?.enabled && <div className="progression-pills progression-topic-toggle" role="group" aria-label={t('progression.topicProgress')}>{(['followed', 'progress'] as const).map(value => <button key={value} aria-pressed={topicView === value} onClick={() => setTopicView(value)}>{t(value === 'followed' ? 'progression.topicFilterFollowed' : 'progression.topicFilterProgress')}</button>)}</div>}
                  {topicView === 'progress' && progression?.enabled ? <ProgressionTopics onOpenTopic={onOpenTopic} onExploreTopics={onOpenTopics} /> : <>
                  <section className="social-section">
                    <SectionTitle
                      title={t('reference.followedTopics')}
                      action={t('discovery.exploreTopics')}
                      onAction={onOpenTopics}
                    />
                    {followed.length ? (
                      <div className="topic-grid">
                        {followed.map((topic) => (
                          <TopicCard key={topic.id} topic={topic} onOpen={onOpenTopic} following />
                        ))}
                      </div>
                    ) : (
                      <div className="profile-followed-empty"><p>{t('discovery.noFollowing')}</p><p>{t('discovery.followHint')}</p><button type="button" className="profile-progress-link" onClick={onOpenTopics}>{t('discovery.exploreTopics')}</button></div>
                    )}
                    {follows.error && (
                      <p className="duel-notice" role="alert">
                        {t('discovery.followError')}
                        <button className="duel-text-button" onClick={() => void fetchFollows(true)}>
                          {t('common.retry')}
                        </button>
                      </p>
                    )}
                  </section>
                  <TopicRecords records={profile.categoryStats} onOpenTopic={onOpenTopic} />
                  </>}
                </>
              )}
              {tab === 'history' && (
                <MatchHistoryPanel
                  userId={profile.userId}
                  onOpenPlayer={onOpenPlayer}
                />
              )}
            </>
          )}
        </div>

      </div>
    </main>
  );
}
