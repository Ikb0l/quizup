import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCategoryStore } from '../stores/categoryStore';
import { useTopicFollowStore } from '../stores/topicFollowStore';
import { useHomeStore } from '../stores/homeStore';
import { SearchIcon, XIcon } from '../components/ui/Icons';
import {
  DiscoveryHeader,
  DiscoveryState,
  SectionTitle,
  TopicArtwork,
  TopicCard,
} from '../components/discovery/DiscoveryUI';
import type { Category } from '../shared/types/game';

export function TopicsScreen({ onOpenTopic }: { onOpenTopic: (id: string) => void }) {
  const { t } = useTranslation();
  const { categories, isLoading, error, fetchCategories } = useCategoryStore();
  const follows = useTopicFollowStore();
  const fetchFollows = follows.fetch;
  const { config, fetchHomeConfig } = useHomeStore();
  const [savedView] = useState(() => {
    const view = window.history.state?.topicsView;
    return view && typeof view.query === 'string' && typeof view.filter === 'string'
      ? { query: view.query as string, filter: view.filter as string }
      : null;
  });
  const [query, setQuery] = useState(savedView?.query ?? '');
  const [filter, setFilter] = useState(savedView?.filter ?? 'discover');
  useEffect(() => {
    if (window.location.hash.startsWith('#/topics')) {
      window.history.replaceState({ ...window.history.state, topicsView: { query, filter } }, '');
    }
  }, [query, filter]);
  const searchRef = useRef<HTMLInputElement>(null);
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
    const searchText = new Map(categories.map(category => [category.id,
      (category.name + ' ' + (category.description || '') + ' ' + (byId.get(category.parentId || '')?.name || '')).toLocaleLowerCase(),
    ]));
    return { byId, children, parents, searchText };
  }, [categories]);
  const { parents } = catalogue;
  const followedIds = useMemo(() => new Set(follows.topicIds), [follows.topicIds]);
  const featuredIds = useMemo(() => new Set(config?.featuredCategories.map(item => item.categoryKey)), [config?.featuredCategories]);
  const followed = categories.filter((c) => followedIds.has(c.id));
  const featured = (config?.featuredCategories || []).flatMap((item) => {
    const topic = catalogue.byId.get(item.categoryKey);
    return topic ? [topic] : [];
  });
  const filtered = useMemo(() => {
    const search = query.trim().toLocaleLowerCase();
    return categories.filter((c) => {
      const matchesQuery = !search || catalogue.searchText.get(c.id)!.includes(search);
      const matchesFilter =
        filter === 'all' || filter === 'discover'
          ? true
          : filter === 'following'
            ? followedIds.has(c.id)
            : filter === 'subjects'
              ? !c.parentId
              : filter === 'featured'
                ? featuredIds.has(c.id)
                : c.parentId === filter;
      return matchesQuery && matchesFilter;
    });
  }, [categories, catalogue, query, filter, followedIds, featuredIds]);
  const discover = filter === 'discover' && !query.trim();
  const showCollection = (id: string) => {
    setQuery('');
    setFilter(id);
    document.getElementById('topics-screen')?.scrollTo({ top: 0 });
  };
  const cards = (topics: Category[]) =>
    topics.map((topic) => (
      <TopicCard
        key={topic.id}
        topic={topic}
        following={followedIds.has(topic.id)}
        onOpen={onOpenTopic}
        subtitle={catalogue.byId.get(topic.parentId || '')?.name}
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
    <main className="discovery topics-page content-scrollable" id="topics-screen">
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
        {discover && categories.length > 0 && (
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
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('discovery.searchTopics')}
            />
            {query && (
              <button type="button" aria-label={t('discovery.clearSearch')} onClick={() => setQuery('')}>
                <XIcon size={18} />
              </button>
            )}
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
                aria-pressed={filter === item.id}
                onClick={() => showCollection(item.id)}
              >
                {item.name}
              </button>
            ))}
          </div>
        </div>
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
              <div className="topic-grid">{cards(filtered)}</div>
            ) : (
              <DiscoveryState
                title={t(filter === 'following' ? 'discovery.noFollowing' : 'discovery.noResults')}
                description={t(filter === 'following' ? 'discovery.followHint' : 'discovery.searchHint')}
                action={t('discovery.browseTopics')}
                onAction={() => showCollection('all')}
              />
            )}
          </section>
        )}
        {follows.error && (
          <p className="discovery-notice" data-feedback="notice" role="alert">
            {t('discovery.followError')}{' '}
            <button onClick={() => void follows.fetch(true)}>{t('common.retry')}</button>
          </p>
        )}
      </div>
    </main>
  );
}
