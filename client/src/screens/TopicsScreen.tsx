import { indexTopics, searchTopicIndex } from '../lib/topicSearch';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuthStore } from '../stores/authStore';
import { useCategoryStore } from '../stores/categoryStore';
import { useTopicFollowStore } from '../stores/topicFollowStore';
import { TopicFollowNotice } from '../components/discovery/TopicFollowNotice';
import { useHomeStore } from '../stores/homeStore';
import { useAccent } from '../hooks/useAccent';
import { useScreenScroll } from '../hooks/useScreenScroll';
import { useCommunityRead } from '../hooks/useCommunity';
import type { CommunityConfig } from '../shared/types/community';
import { SearchIcon, XIcon } from '../components/ui/Icons';
import {
  DiscoveryHeader,
  DiscoveryState,
  SectionTitle,
  TopicArtwork,
  TopicCard,
  TopicMatches,
} from '../components/discovery/DiscoveryUI';
import type { Category } from '../shared/types/game';

export function TopicsScreen({ onOpenTopic }: { onOpenTopic: (id: string) => void }) {
  const { t } = useTranslation();
  const { categories: playable, isLoading, error, fetchCategories } = useCategoryStore();
  const follows = useTopicFollowStore();
  const fetchFollows = follows.fetch;
  const followedIds = useMemo(() => new Set(follows.topicIds), [follows.topicIds]);
  // A public discussion can still be followed while its quiz has too few
  // questions. Keep it in Following without putting it in the Play picker.
  const missing = useMemo(() => {
    const ids = new Set(followedIds);
    for (const topic of playable) ids.delete(topic.id);
    return ids;
  }, [followedIds, playable]);
  const { data: community } = useCommunityRead<CommunityConfig>({ view: 'config' }, !!missing.size && !isLoading);
  const categories = useMemo(() => {
    if (!missing.size || !community?.enabled) return playable;
    const discussions = community.topics.filter(topic => missing.has(topic.key) && topic.followable)
      .map(topic => ({ id: topic.key, name: topic.name, icon: '📚', categoryType: topic.categoryType, parentId: null }));
    return [...playable, ...discussions];
  }, [playable, missing, community]);
  const { config, fetchHomeConfig } = useHomeStore();
  const scrollRef = useScreenScroll('topics', categories.length > 0);
  const ownerId = useAuthStore(state => state.user?.userId);
  const [savedView] = useState(() => {
    const view = window.history.state?.topicsView;
    return ownerId && view?.ownerId === ownerId && typeof view.query === 'string' && typeof view.filter === 'string'
      ? { query: view.query as string, filter: view.filter as string }
      : null;
  });
  const [query, setQuery] = useState(savedView?.query ?? '');
  const [searching, setSearching] = useState(!!savedView?.query);
  const [filter, setFilter] = useState(savedView?.filter ?? 'discover');
  useEffect(() => {
    if (ownerId && window.location.hash.split('?')[0] === '#/topics') {
      window.history.replaceState({ ...window.history.state, topicsView: { ownerId, query, filter } }, '');
    }
  }, [ownerId, query, filter]);
  const searchRef = useRef<HTMLInputElement>(null);
  const accent = useAccent();
  const newFollow = follows.newFollow;
  useEffect(() => {
    if (!newFollow || !followedIds.has(newFollow) || !categories.length) return;
    const chip = scrollRef.current?.querySelector('[data-collection="following"]');
    if (!chip) return;
    accent(chip, 'mint');
    useTopicFollowStore.setState({ newFollow: null });
  }, [accent, newFollow, followedIds, categories.length, scrollRef]);
  useEffect(() => {
    void fetchCategories();
    void fetchFollows();
    void fetchHomeConfig();
  }, [fetchCategories, fetchFollows, fetchHomeConfig]);
  // Build the catalogue once per server update. Searching and opening a
  // collection must not scan the whole catalogue for each topic's parent.
  const catalogue = useMemo(() => {
    const byId = new Map(categories.map(category => [category.id, category]));
    const children = new Map<string, Category[]>();
    const parents: Category[] = [];
    for (const category of categories) {
      if (!category.parentId) parents.push(category);
      else {
        const siblings = children.get(category.parentId) || [];
        siblings.push(category);
        children.set(category.parentId, siblings);
      }
    }
    return { byId, children, parents, index: indexTopics(categories) };
  }, [categories]);
  const { parents } = catalogue;
  const featuredIds = useMemo(() => new Set(config?.featuredCategories.map(item => item.categoryKey)), [config?.featuredCategories]);
  const followed = categories.filter((c) => followedIds.has(c.id));
  const featured = (config?.featuredCategories || []).flatMap((item) => {
    const topic = catalogue.byId.get(item.categoryKey);
    return topic ? [topic] : [];
  });
  const filtered = useMemo(() => searchTopicIndex(catalogue.index, query, topic => {
    switch (filter) {
      case 'all': case 'discover': return true;
      case 'following': return followedIds.has(topic.id);
      case 'subjects': return !topic.parentId;
      case 'featured': return featuredIds.has(topic.id);
      default: return topic.parentId === filter;
    }
  }), [catalogue, query, filter, followedIds, featuredIds]);
  const emptyFollowing = filter === 'following' && !followed.length && !query.trim();
  const scopeName = filter === 'following' ? t('discovery.following')
    : filter === 'subjects' ? t('reference.exploreSubjects')
    : filter === 'featured' ? t('discovery.handpicked') : catalogue.byId.get(filter)?.name;
  const canBroaden = !!query.trim() && filter !== 'all' && filter !== 'discover';
  const discover = filter === 'discover' && !query.trim();
  const showCollection = (id: string) => {
    if (!query && id === 'discover') setSearching(false);
    setFilter(id);
    scrollRef.current?.scrollTo({ top: 0 });
  };
  const cards = (topics: Category[]) =>
    topics.map((topic) => (
      <TopicCard
        key={topic.id}
        topic={topic}
        following={followedIds.has(topic.id)}
        onOpen={onOpenTopic}
        subtitle={missing.has(topic.id) ? t('community.title') : catalogue.byId.get(topic.parentId || '')?.name}
      />
    ));
  const collection = (title: string, topics: Category[], id: string) =>
    topics.length > 0 && (
      <section className="topic-collection" key={id}>
        <SectionTitle title={title} action={t('discovery.seeAll')} onAction={() => showCollection(id)} />
        <div className="topic-shelf">{cards(topics.slice(0, 6))}</div>
      </section>
    );
  return (
    <main ref={scrollRef} className="discovery topics-page content-scrollable" id="topics-screen">
      <div className="discovery-wrap">
        <DiscoveryHeader title={t('discovery.topics')}>
          <button
            className="discovery-icon-button"
            aria-label={t('discovery.searchTopics')}
            onClick={() => searchRef.current?.focus()}
          >
            <SearchIcon size={26} />
          </button>
        </DiscoveryHeader>
        <h1 className="sr-only">{t('discovery.topics')}</h1>
        {discover && !searching && categories.length > 0 && (
          <button className="topics-browse-banner" onClick={() => showCollection('all')}>
            <span className="topics-browse-banner__mosaic" aria-hidden="true">
              {[...parents, ...categories.filter((c) => c.parentId)].slice(0, 18).map((topic) => (
                <TopicArtwork key={topic.id} topic={topic} priority="low" />
              ))}
            </span>
            <span className="topics-browse-banner__copy">
              <strong>{t('reference.browseEveryTopic')}</strong>
              <span>
                {t('discovery.topicCount', { count: categories.length })}
              </span>
            </span>
          </button>
        )}
        <div className="topics-toolbar">
          <label className="discovery-search">
            <SearchIcon size={20} />
            <span className="sr-only">{t('discovery.searchTopics')}</span>
            <input
              ref={searchRef}
              type="search"
              value={query}
              onFocus={() => {
                if (!searching) scrollRef.current?.scrollTo({ top: 0 });
                setSearching(true);
              }}
              onKeyDown={event => {
                if (event.key === 'Escape' && !query && !event.nativeEvent.isComposing) {
                  event.currentTarget.blur();
                  setSearching(false);
                }
              }}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('discovery.searchTopics')}
            />
            <button type="button" aria-label={t('discovery.clearSearch')} disabled={!query}
              onClick={() => { setQuery(''); searchRef.current?.focus(); }}>
              <XIcon size={18} />
            </button>
          </label>
          <div className="discovery-filters" aria-label={t('discovery.filterTopics')}>
            {[
              { id: 'discover', name: t('reference.discover') },
              { id: 'following', name: t('discovery.following') + (followed.length ? ` · ${followed.length}` : '') },
              { id: 'all', name: t('discovery.allTopics') },
              ...(filter === 'subjects' ? [{ id: 'subjects', name: t('reference.exploreSubjects') }] : []),
              ...(filter === 'featured' ? [{ id: 'featured', name: t('discovery.handpicked') }] : []),
              ...(!discover
                ? parents.filter((c) => catalogue.children.has(c.id))
                : []),
            ].map((item) => (
              <button
                key={item.id}
                className="discovery-chip"
                data-collection={item.id}
                aria-pressed={filter === item.id}
                onClick={() => showCollection(item.id)}
              >
                {item.name}
              </button>
            ))}
          </div>
        </div>
        <TopicFollowNotice />
        {error && categories.length > 0 && (
          <p className="discovery-notice" data-feedback="notice" role="alert">
            {t('discovery.loadError')}{' '}
            <button onClick={() => void fetchCategories({ force: true })}>{t('common.retry')}</button>
          </p>
        )}
        {error && categories.length === 0 ? (
          <DiscoveryState
            title={t('discovery.loadError')}
            action={t('common.retry')}
            onAction={() => void fetchCategories({ force: true })}
          />
        ) : isLoading && categories.length === 0 ? (
          <DiscoveryState loading title={t('discovery.loadingTopics')} />
        ) : categories.length === 0 ? (
          <DiscoveryState title={t('matchUi.noTopics')} action={t('common.retry')}
            onAction={() => void fetchCategories({ force: true })} />
        ) : discover ? (
          <div className="topic-collections">
            {collection(t('reference.followedTopics'), followed, 'following')}
            {collection(t('discovery.handpicked'), featured, 'featured')}
            {collection(t('reference.exploreSubjects'), parents, 'subjects')}
            {parents.map((parent) =>
              collection(
                parent.name,
                catalogue.children.get(parent.id) || [],
                parent.id
              )
            )}
          </div>
        ) : (
          <section className="topics-catalog">
            <div className="discovery-results-label" aria-live="polite">
              {t('discovery.topicCount', { count: filtered.length })}
            </div>
            {filtered.length ? (
              <TopicMatches query={query}><div className="topic-grid">{cards(filtered)}</div></TopicMatches>
            ) : (
              <DiscoveryState
                title={canBroaden && scopeName ? scopeName + ' · ' + t('discovery.noResults')
                  : t(emptyFollowing ? 'discovery.noFollowing' : 'discovery.noResults')}
                description={t(emptyFollowing ? 'discovery.followHint' : 'discovery.searchHint')}
                action={t(canBroaden ? 'discovery.searchAllTopics' : 'discovery.browseTopics')}
                onAction={() => {
                  if (!canBroaden) setQuery('');
                  showCollection('all');
                }}
              />
            )}
          </section>
        )}
      </div>
    </main>
  );
}
