import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProfileStore } from '../stores/profileStore';
import { useAuthStore } from '../stores/authStore';
import { useRankStore } from '../stores/rankStore';
import { useCategoryStore } from '../stores/categoryStore';
import { useTopicFollowStore } from '../stores/topicFollowStore';
import nakama from '../shared/lib/nakama';
import { DiscoveryHeader, SectionTitle, TopicCard } from './discovery/DiscoveryUI';
import {
  PlayerPortrait,
  ProfileStats,
  SocialDialog,
  SocialEmpty,
  TopicRecords,
} from './social/SocialUI';
import { SearchIcon, SettingsIcon, ShieldIcon } from './ui/Icons';
import { MatchHistoryPanel } from './social/MatchHistoryPanel';
import { FollowCounts } from './social/FollowCounts';
import { getPlayerHandle } from '../lib/player-name';

interface ProfileScreenProps {
  onBack: () => void;
  onOpenSettings?: () => void;
  onOpenPlay?: () => void;
  onOpenTopic: (id: string) => void;
  onOpenTopics: () => void;
  onOpenPlayer: (id: string) => void;
}
export function ProfileScreen({
  onBack,
  onOpenSettings,
  onOpenPlay,
  onOpenTopic,
  onOpenTopics,
  onOpenPlayer,
}: ProfileScreenProps) {
  const { t, i18n } = useTranslation();
  const state = useProfileStore();
  const { fetchProfile, clearProfile } = state;
  const user = useAuthStore((s) => s.user);
  const { fetchRankTiers, getRankByMmr, getNextRank, getMmrToNextRank, getRankProgress } = useRankStore();
  const { categories, fetchCategories } = useCategoryStore();
  const follows = useTopicFollowStore();
  const fetchFollows = follows.fetch;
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
  return (
    <main className="discovery arena social-page content-scrollable" id="my-profile-screen">
      <div className="discovery-wrap social-wrap">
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
        <section className="profile-home-identity">
          <div className="profile-home-identity__row">
            <PlayerPortrait name={name} src={avatar} />
            <div className="profile-home-identity__name">
              <h1><bdi dir="auto">{name}</bdi></h1>
              {rank && (
                <span className="profile-rank">
                  <ShieldIcon size={18} />
                  {rank.name} · {mmr} MMR
                </span>
              )}
              {handle && <p><bdi dir="auto">@{handle}</bdi></p>}
            </div>
          </div>
          <div className="profile-home-identity__actions">
            <button className="duel-text-button" onClick={() => setEditing(true)}>
              {t(/^Player [A-Z0-9]{5}$/.test(name) ? 'profile.chooseGameName' : 'social.editProfile')}
            </button>
            {onOpenPlay && (
              <button className="duel-text-button" onClick={onOpenPlay}>
                {t('social.play')} <span aria-hidden="true">↗</span>
              </button>
            )}
          </div>
          {user?.userId && <FollowCounts userId={user.userId} name={name} />}
          {profile && <ProfileStats profile={profile} />}
        </section>
        <div className="reference-paper profile-content">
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
                      <SocialEmpty
                        title={t('discovery.noFollowing')}
                        description={t('discovery.followHint')}
                        action={t('discovery.exploreTopics')}
                        onAction={onOpenTopics}
                      />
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
        {editing && (
          <EditProfile
            name={name}
            avatar={avatar || ''}
            onClose={() => setEditing(false)}
            onSaved={() => {
              setEditing(false);
              void fetchProfile(user?.userId);
            }}
          />
        )}
      </div>
    </main>
  );
}
function EditProfile({
  name,
  avatar,
  onClose,
  onSaved,
}: {
  name: string;
  avatar: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const [displayName, setDisplayName] = useState(name);
  const [avatarUrl, setAvatarUrl] = useState(avatar);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<'name' | 'save' | null>(null);
  const previewName = displayName.replace(/\s+/g, ' ').trim() || t('profile.defaultPlayerName');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await nakama.rpc('update_profile', { displayName: displayName.trim(), avatarUrl: avatarUrl.trim() });
      await useAuthStore.getState().refreshProfile();
      onSaved();
    } catch (error) {
      setError(/display name/i.test(error instanceof Error ? error.message : String(error)) ? 'name' : 'save');
    } finally {
      setBusy(false);
    }
  };
  return (
    <SocialDialog title={t('social.editProfile')} onClose={onClose} busy={busy}>
      <form className="social-edit" onSubmit={(e) => void submit(e)}>
        <div className="social-name-preview" role="group" aria-label={t('profile.matchNamePreview')}>
          <PlayerPortrait name={previewName} src={avatarUrl} />
          <div>
            <small>{t('profile.matchNamePreview')}</small>
            <bdi dir="auto" title={previewName}>{previewName}</bdi>
          </div>
        </div>
        <label>
          {t('profile.displayName')}
          <input
            value={displayName}
            onChange={(e) => { setDisplayName(e.target.value); setError(null); }}
            minLength={2}
            maxLength={50}
            required
            autoComplete="nickname"
            aria-describedby={error === 'name' ? 'profile-display-name-help profile-display-name-error' : 'profile-display-name-help'}
            aria-invalid={error === 'name' || undefined}
          />
          <small className="social-muted" id="profile-display-name-help">{t('profile.shortNameHint')}</small>
          {error === 'name' && <span className="duel-notice" id="profile-display-name-error" role="alert">{t('profile.invalidName')}</span>}
        </label>
        <label>
          {t('social.photoUrl')}
          <input
            type="url"
            value={avatarUrl}
            onChange={(e) => setAvatarUrl(e.target.value)}
            maxLength={2048}
            placeholder="https://"
          />
        </label>
        <p className="social-muted">{t('social.photoHint')}</p>
        {error === 'save' && (
          <p className="duel-notice" role="alert">
            {t('social.saveError')}
          </p>
        )}
        <button className="duel-button duel-button--wide" disabled={busy || displayName.trim().length < 2}>
          {t(busy ? 'social.saving' : 'social.save')}
        </button>
      </form>
    </SocialDialog>
  );
}
