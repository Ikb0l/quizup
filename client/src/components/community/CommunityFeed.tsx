import { Fragment, useEffect, useRef, useState, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { useCommunityRead } from '../../hooks/useCommunity';
import { usePullToRefresh } from '../../hooks/usePullToRefresh';
import { communityKey, useCommunityStore } from '../../stores/communityStore';
import { useTopicFollowStore } from '../../stores/topicFollowStore';
import { TopicFollowNotice } from '../discovery/TopicFollowNotice';
import { usePlayerFollowStore } from '../../stores/playerFollowStore';
import { openCommunity } from '../../lib/community-navigation';
import { CheckIcon, SearchIcon } from '../ui/Icons';
import { CommunityIcon } from './CommunityMedia';
import { CommunityLanguageFilter } from './CommunityLanguageFilter';
import { CommunityTopicArt } from './CommunityTopicArt';
import { CommunityAuthorLine, CommunityError, CommunityPostRow } from './CommunityUI';
import type { CommunityConfig, CommunityDiscovery, CommunityFeed as Feed, CommunityPreferences, CommunityReadRequest } from '../../shared/types/community';

export function CommunityFeed({ scope = 'following', topicId, userId, search, onOpenPlayer, onOpenTopic }: Omit<CommunityReadRequest, 'view'> & { onOpenPlayer: (id: string) => void; onOpenTopic: (id: string) => void }) {
  const { t } = useTranslation();
  const ref = useRef<HTMLElement>(null);
  const [language, setLanguage] = useState<'all' | 'en' | 'uz' | 'und'>('all');
  const config = useCommunityRead<CommunityConfig>({ view: 'config' });
  const emptySearch = search !== undefined && !search.trim();
  const discovering = scope === 'discover' && search === undefined;
  const request: CommunityReadRequest = { view: 'feed', scope, topicId, userId, search, language, limit: 20 };
  const feed = useCommunityRead<Feed>(request, !!config.data?.enabled && !emptySearch);
  const preferences = useCommunityRead<CommunityPreferences>({ view: 'preferences' }, scope === 'following' && !!config.data?.enabled);
  const pull = usePullToRefresh(ref, () => Promise.all([
    feed.refresh(),
    ...(discovering ? [useCommunityStore.getState().read({ view: 'discover' }, false, true)] : []),
  ]), !!config.data?.enabled && !emptySearch);
  const topics = config.data?.topics || [];
  const topic = topicId ? topics.find(t => t.id === topicId || t.key === topicId) : undefined;
  // Keep reading the same rows when a background refresh prepends posts.
  // Only remember ids. Removed or moderated posts always disappear immediately.
  const [waiting, setWaiting] = useState<string[]>([]);
  const key = communityKey(request);
  useEffect(() => useCommunityStore.subscribe((state, prior) => {
    const older = prior.entries[key]?.data as Feed | undefined;
    const current = state.entries[key]?.data as Feed | undefined;
    if (older === current && state.ownerId === prior.ownerId) return;
    const scroll = ref.current?.closest('main');
    if (state.ownerId !== prior.ownerId || !older?.items.length || !current || pull.refreshing ||
        !scroll || scroll.scrollTop < 80 || scope === 'saved' || search !== undefined) {
      setWaiting(list => list.length ? [] : list);
      return;
    }
    const known = new Set(older.items.map(post => post.id));
    const firstKnown = current.items.findIndex(post => known.has(post.id));
    const fresh = firstKnown > 0 ? current.items.slice(0, firstKnown).filter(post => !post.pinned).map(post => post.id) : [];
    setWaiting(list => {
      const retained = list.filter(id => current.items.some(post => post.id === id && !post.pinned));
      return fresh.length || retained.length !== list.length ? [...fresh, ...retained] : list;
    });
  }), [key, pull.refreshing, scope, search]);
  const items = feed.data ? [...(feed.data.pinned || []), ...feed.data.items.filter(p => !waiting.includes(p.id) && !(feed.data!.pinned || []).some(pin => pin.id === p.id))] : [];
  // Likes, saves, pagination and realtime invalidation refresh data quietly.
  // Only a deliberate refresh may open the pull indicator and move the feed.
  const refreshing = pull.refreshing;
  return <section ref={ref} className="community-feed" aria-label={t('community.posts')}>
    {!emptySearch && <>
      {waiting.length > 0 && <div className="community-fresh">
        <button type="button" onClick={() => {
          setWaiting([]);
          ref.current?.closest('main')?.scrollTo({ top: 0 });
          ref.current?.querySelector<HTMLButtonElement>('.community-language-filter')?.focus({ preventScroll: true });
        }}>↑ {t('community.newPosts', { count: waiting.length })}</button>
      </div>}
      <div className="community-pull" data-refreshing={refreshing} data-armed={pull.armed} style={{ '--pull-distance': (refreshing ? 56 : pull.distance) + 'px', '--pull-turn': pull.distance * 4 + 'deg' } as CSSProperties}>
        <span className="community-pull-ring" aria-hidden="true"><svg viewBox="0 0 32 32"><circle cx="16" cy="16" r="12" /></svg></span>
        <span role="status">{refreshing ? t('community.refreshing') : pull.distance > 0 ? t(pull.armed ? 'community.releaseRefresh' : 'community.pullRefresh') : ''}</span>
      </div>
      <button type="button" className="community-keyboard-refresh" disabled={refreshing || feed.loading} onClick={() => void pull.refresh()}>{t('community.refresh')}</button>
      <div className="community-toolbar community-feed-toolbar"><CommunityLanguageFilter value={language} onChange={next => { setWaiting([]); setLanguage(next); }} />
        {scope !== 'profile' && config.data?.actor.canWrite && config.data.writeEnabled && (!topic || topic.canPost) && <button className="community-primary community-compose-button" aria-label={t('community.writePost')} onClick={() => openCommunity('new' + (topicId ? '?topic=' + encodeURIComponent(topicId) : ''))}><CommunityIcon name="plus" /><span>{t('community.create')}</span></button>}
      </div>
      {topic && !topic.communityEnabled && <p className="community-notice">{t('community.topicDisabled')}</p>}
      {scope === 'following' && preferences.data && !preferences.data.onboardingComplete && <button className="community-interest-invite" onClick={() => openCommunity('interests')}><span>{t('community.chooseInterests')}</span></button>}
      <CommunityError code={feed.error} retry={() => void pull.refresh()} />
      {!feed.data && feed.loading && <p role="status">{t('common.loading')}</p>}
      {discovering && <CommunityDiscoveryPanel onOpenPlayer={onOpenPlayer} onOpenTopic={onOpenTopic} />}
      {items.map((post, index) => <Fragment key={post.id}><CommunityPostRow post={post} onOpenPlayer={onOpenPlayer} />{discovering && index === 1 && <CommunityDiscoveryPanel people onOpenPlayer={onOpenPlayer} onOpenTopic={onOpenTopic} />}</Fragment>)}
      {discovering && items.length < 2 && <CommunityDiscoveryPanel people onOpenPlayer={onOpenPlayer} onOpenTopic={onOpenTopic} />}
      {feed.data && !items.length && <div className="community-empty"><span aria-hidden="true">✦</span><h2>{t(search ? 'community.noSearch' : scope === 'saved' ? 'community.noSaved' : 'community.noPosts')}</h2><p>{t(scope === 'following' ? 'community.emptyFollowing' : 'community.emptyHint')}</p>{language !== 'all' ? <button onClick={() => setLanguage('all')}>{t('community.allLanguages')}</button>
        : scope === 'following' && <button onClick={() => openCommunity('discover', true)}>{t('community.discover')}</button>}</div>}
      {feed.data?.nextCursor && <button className="community-load" disabled={feed.loading} onClick={() => void feed.more()}>{t(feed.loading ? 'common.loading' : 'community.loadMore')}</button>}
    </>}
    {emptySearch && <div className="community-search-idle"><SearchIcon size={32} /><p>{t('community.searchStart')}</p></div>}
  </section>;
}
export function CommunityDiscoveryPanel({ onOpenPlayer, onOpenTopic, people = false }: { onOpenPlayer: (id: string) => void; onOpenTopic: (id: string) => void; people?: boolean }) {
  const { t } = useTranslation();
  const discovery = useCommunityRead<CommunityDiscovery>({ view: 'discover' });
  const config = useCommunityRead<CommunityConfig>({ view: 'config' });
  const follows = useTopicFollowStore();
  const fetchFollows = follows.fetch;
  useEffect(() => { void fetchFollows(); }, [fetchFollows]);
  if (people) return discovery.data?.players.length ? <section className="community-people-suggestions"><h2>{t('community.peopleForYou')}</h2>{discovery.data.players.slice(0, 2).map(player => <div className="community-person-suggestion" key={player.author.userId}><div><CommunityAuthorLine author={player.author} onOpenPlayer={onOpenPlayer} /><small>{player.sharedTopics.slice(0, 2).map(topic => topic.name).join(' · ')}</small></div><DiscoverFollow userId={player.author.userId} /></div>)}</section> : null;
  return <section className="community-discovery" aria-label={t('community.topics')}>
    <CommunityError code={discovery.error} retry={() => void discovery.refresh()} />
    {discovery.loading && !discovery.data && <p role="status">{t('common.loading')}</p>}
    {!!discovery.data?.topics.length && <><header><h2>{t('community.topics')}</h2><button onClick={() => openCommunity('interests')}>{t('community.personalize')}</button></header>
      <div className="community-topic-rail">{discovery.data.topics.slice(0, 6).map(topic => {
        const metadata = config.data?.topics.find(t => t.id === topic.id);
        const key = metadata?.key;
        const following = !!key && follows.topicIds.includes(key);
        return <div className="community-topic-suggestion" key={topic.id}>
          <button className="community-topic-link" onClick={() => key ? onOpenTopic(key) : openCommunity('topic/' + topic.id)}><CommunityTopicArt id={topic.id} name={topic.name} topicKey={key} /><strong>{topic.name}</strong></button>
          {key && metadata?.followable !== false && <button className="community-follow-topic" aria-pressed={following} aria-label={t(following ? 'community.followingTopic' : 'community.followTopic', { name: topic.name })} disabled={!follows.loaded || follows.loading || follows.pending.includes(key)} onClick={() => void follows.setFollowing(key, !following)}>{following && <CheckIcon size={13} />}<span>{t(following ? 'community.following' : 'community.follow')}</span></button>}
        </div>;
      })}</div></>}
    <TopicFollowNotice className="community-notice" />
  </section>;
}
function DiscoverFollow({ userId }: { userId: string }) {
  const { t } = useTranslation();
  const state = usePlayerFollowStore();
  const relation = state.relations[userId];
  const fetchSummary = state.fetchSummary;
  useEffect(() => { void fetchSummary(userId); }, [userId, fetchSummary, state.ownerId]);
  return <div className="community-person-follow"><button aria-pressed={!!relation?.following} disabled={state.pendingUserId !== null || relation?.unavailable || (!relation && !state.summaryErrors[userId])} onClick={async () => { await state.fetchSummary(userId); const current = usePlayerFollowStore.getState(); if (current.relations[userId]) await current.setFollowing(userId, !current.relations[userId]!.following); }}>{t(relation?.following ? 'community.following' : 'community.follow')}</button>{(state.saveErrors[userId] || state.summaryErrors[userId]) && <small role="alert">{t('discovery.followError')}</small>}</div>;
}
