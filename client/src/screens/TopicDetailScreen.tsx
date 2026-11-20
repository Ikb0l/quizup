import type { Category } from '../shared/types/game';
import { useScreenScroll } from '../hooks/useScreenScroll';
import { CommunityFeed } from '../components/community/CommunityFeed';
import { CommunityError } from '../components/community/CommunityUI';
import { useCommunityRead } from '../hooks/useCommunity';
import type { CommunityConfig } from '../shared/types/community';
import '../styles/community.css';
import '../styles/topic-actions.css';
import { TopicProgressionCard } from '../components/progression/ProgressionSurfaces';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import nakama from '../shared/lib/nakama';
import { useCategoryStore } from '../stores/categoryStore';
import { useTopicFollowStore } from '../stores/topicFollowStore';
import {
  DiscoveryHeader,
  DiscoveryState,
  SectionTitle,
  TopicArtwork,
  TopicCard,
} from '../components/discovery/DiscoveryUI';
import { CheckIcon, BoltIcon, TrophyIcon, BookIcon, UsersIcon } from '../components/ui/Icons';
import { AnimatedNumber } from '../components/ui/AnimatedNumber';

type TopicStats = { gamesPlayed: number; wins: number; losses: number; mmr: number };
export function TopicDetailScreen({
  topicId,
  onBack,
  onPlay,
  onRankings,
  onOpenTopic,
  onFriends,
  onOpenPlayer,
}: {
  topicId: string;
  onBack: () => void;
  onPlay: (id: string, mode: 'ranked' | 'practice') => void;
  onRankings: (id: string) => void;
  onOpenTopic: (id: string) => void;
  onFriends: () => void;
  onOpenPlayer: (id: string) => void;
}) {
  const { t } = useTranslation();
  const community = useCommunityRead<CommunityConfig>({ view: 'config' });
  const [section, setSection] = useState(() => window.location.hash.split('?')[0].endsWith('/community') ? 'community' : 'overview');
  const setTopicSection = (value: string) => { setSection(value); window.history.replaceState(window.history.state, '', '#/topics/' + encodeURIComponent(topicId) + (value === 'community' ? '/community' : '')); };
  useEffect(() => { const sync = () => setSection(window.location.hash.split('?')[0].endsWith('/community') ? 'community' : 'overview'); window.addEventListener('hashchange', sync); return () => window.removeEventListener('hashchange', sync); }, []);
  const { categories, fetchCategories, isLoading, error } = useCategoryStore();
  const follows = useTopicFollowStore();
  const fetchFollows = follows.fetch;
  const playableTopic = categories.find((c) => c.id === topicId);
  const discussionTopic = community.data?.enabled ? community.data.topics.find(item => (item.key === topicId || item.id === topicId) && item.active && item.communityEnabled) : undefined;
  const topic: Category | undefined = playableTopic || (discussionTopic ? { id: discussionTopic.key, databaseId: discussionTopic.id, name: discussionTopic.name, icon: '📚', parentId: null } : undefined);
  const scrollRef = useScreenScroll('topic:' + topicId + ':' + section, !!topic && (section !== 'community' || !!community.data));
  const children = categories.filter((c) => c.parentId === topicId);
  const [result, setResult] = useState<{
    topicId: string;
    attempt: number;
    stats: TopicStats | null;
    error: boolean;
  } | null>(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    void fetchCategories();
    void fetchFollows(true);
  }, [fetchCategories, fetchFollows]);
  useEffect(() => {
    let cancelled = false;
    nakama
      .rpc<TopicStats>('get_category_mmr', { category: topicId })
      .then((data) => {
        if (!cancelled) setResult({ topicId, attempt: retry, stats: data, error: false });
      })
      .catch(() => {
        if (!cancelled) setResult({ topicId, attempt: retry, stats: null, error: true });
      });
    return () => {
      cancelled = true;
    };
  }, [topicId, retry]);
  const currentResult = result?.topicId === topicId && result.attempt === retry ? result : null;
  const stats = currentResult?.stats;
  const statsError = currentResult?.error;
  const following = follows.topicIds.includes(topicId);
  const pending = follows.pending.includes(topicId);
  return (
    <main ref={scrollRef} className="discovery arena topic-page content-scrollable" id="topic-detail">
      <div className="discovery-wrap">
        <DiscoveryHeader title={topic?.name || t('discovery.topicDetails')} onBack={onBack} />
        {!topic && section === 'community' && !community.data ? (
          <div className="topic-community-content">
            <CommunityError code={community.error} retry={() => void community.refresh()} />
            {!community.error && <p role="status">{t('common.loading')}</p>}
          </div>
        ) : !topic ? (
          <DiscoveryState
            title={t(
              isLoading
                ? 'discovery.loadingTopics'
                : error
                  ? 'discovery.loadError'
                  : 'discovery.topicUnavailable'
            )}
            loading={isLoading}
            action={t('discovery.browseTopics')}
            onAction={onBack}
          />
        ) : (
          <>
            <section className="topic-hero">
              <div className="topic-hero__heading">
                <span className="discovery-eyebrow">
                  {topic.parentId
                    ? categories.find((p) => p.id === topic.parentId)?.name
                    : t('discovery.yourNextDiscovery')}
                </span>
                <h1>{topic.name}</h1>
                <p>{topic.description || t('discovery.topicDescription', { name: topic.name })}</p>
              </div>
              <div className="topic-hero__art">
                <TopicArtwork topic={topic} priority="high" />
              </div>
              <div className="topic-hero__actions">
                <button className="discovery-button" disabled={!playableTopic} onClick={() => onPlay(topic.id, 'ranked')}>
                  <BoltIcon size={24} />
                  {t('reference.play')}
                </button>
                <button
                  className="discovery-button topic-action--follow"
                  aria-pressed={following}
                  disabled={pending || follows.loading || !follows.loaded}
                  onClick={() => void follows.setFollowing(topic.id, !following)}
                >
                  {following ? <CheckIcon size={22} /> : <span aria-hidden="true">+</span>}
                  {t(pending ? 'discovery.saving' : following ? 'reference.following' : 'reference.follow')}
                </button>
                <button
                  className="discovery-button topic-action--rankings"
                  onClick={() => onRankings(topic.id)}
                >
                  <TrophyIcon size={22} />
                  {t('discovery.rankings')}
                </button>
              </div>
              {!playableTopic && <p className="discovery-notice topic-hero__notice">{t('community.noQuizYet')}</p>}
              {follows.error && (
                <p className="discovery-notice topic-hero__notice" data-feedback="notice" role="alert">
                  {t('discovery.followError')}{' '}
                  <button onClick={() => void follows.fetch(true)}>{t('common.retry')}</button>
                </p>
              )}
            </section>
            <nav className="community-tabs topic-community-tabs" aria-label={t('community.sections')}><button aria-current={section === 'overview' ? 'page' : undefined} onClick={() => setTopicSection('overview')}>{t('community.overview')}</button>{(community.data?.enabled || section === 'community') && <button aria-current={section === 'community' ? 'page' : undefined} onClick={() => setTopicSection('community')}>{t('community.title')}</button>}<button onClick={() => onRankings(topicId)}>{t('discovery.rankings')}</button></nav>
            {section === 'community' ? <div className="topic-community-content">
              {!community.data ? <>
                <CommunityError code={community.error} retry={() => void community.refresh()} />
                {!community.error && <p role="status">{t('common.loading')}</p>}
              </> : !community.data.enabled ? <p className="community-notice">{t('community.disabled')} <button onClick={() => void community.refresh()}>{t('common.retry')}</button></p> : <>
                {(!community.data.writeEnabled || !community.data.actor.canWrite) && <p className="community-notice">{t(community.data.actor.restriction ? 'community.restricted' : 'community.readOnly')}</p>}
                <CommunityFeed scope="topic" topicId={topicId} onOpenPlayer={onOpenPlayer} onOpenTopic={onOpenTopic} />
              </>}
            </div> : <>
            <TopicProgressionCard topicId={topicId} childIds={children.map(child => child.id)} onOpenTopic={onOpenTopic} />
            <section className="topic-record">
              <h2>{t('reference.yourRecord')}</h2>
              {statsError ? (
                <p className="discovery-notice" data-feedback="notice" role="alert">
                  {t('discovery.statsError')}{' '}
                  <button onClick={() => setRetry((n) => n + 1)}>{t('common.retry')}</button>
                </p>
              ) : (
                <div className="topic-stats">
                  <div>
                    <span>{t('discovery.matchesPlayed')}</span>
                    <strong>{stats ? <AnimatedNumber value={stats.gamesPlayed} /> : '—'}</strong>
                  </div>
                  <div>
                    <span>{t('discovery.wins')}</span>
                    <strong>{stats ? <AnimatedNumber value={stats.wins} /> : '—'}</strong>
                  </div>
                  <div>
                    <span>{t('discovery.rating')}</span>
                    <strong>{stats && stats.gamesPlayed > 0 ? <AnimatedNumber value={stats.mmr} /> : '—'}</strong>
                  </div>
                </div>
              )}
              {stats && stats.gamesPlayed === 0 && (
                <p className="discovery-muted">{t('discovery.firstMatchHint')}</p>
              )}
            </section>
            <div className="reference-paper topic-content">
              <section className="topic-about">
                <SectionTitle title={t('reference.topicAbout')} />
                <p>{topic.description || t('discovery.topicDescription', { name: topic.name })}</p>
                {(topic.questionsPerMatch != null || topic.timePerQuestion != null) && (
                  <div className="topic-rules">
                    {topic.questionsPerMatch != null && (
                      <span>{t('discovery.questionCount', { count: topic.questionsPerMatch })}</span>
                    )}
                    {topic.timePerQuestion != null && (
                      <span>{t('discovery.secondsPerQuestion', { count: topic.timePerQuestion })}</span>
                    )}
                  </div>
                )}
              </section>
              <section className="topic-options">
                <button className="topic-option topic-option--practice" type="button" disabled={!playableTopic} onClick={() => onPlay(topic.id, 'practice')}>
                  <span className="topic-option-icon" aria-hidden="true">
                    <BookIcon size={22} />
                  </span>
                  <span className="topic-option-copy">
                    <strong>{t('discovery.practice')}</strong>
                    <small>{t('discovery.practiceHint')}</small>
                  </span>
                </button>
                <button className="topic-option topic-option--friends" type="button" onClick={onFriends}>
                  <span className="topic-option-icon" aria-hidden="true">
                    <UsersIcon size={22} />
                  </span>
                  <span className="topic-option-copy">
                    <strong>{t('discovery.playWithFriends')}</strong>
                    <small>{t('discovery.friendsHint')}</small>
                  </span>
                </button>
              </section>
              {children.length > 0 && (
                <section className="discovery-section">
                  <SectionTitle title={t('discovery.insideTopic')} />
                  <div className="topic-grid">
                    {children.map((child) => (
                      <TopicCard
                        key={child.id}
                        topic={child}
                        onOpen={onOpenTopic}
                        following={follows.topicIds.includes(child.id)}
                      />
                    ))}
                  </div>
                </section>
              )}
            </div>
            </>}
          </>
        )}
      </div>
    </main>
  );
}
