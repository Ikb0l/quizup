import { useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { LevelProgress } from '../shared/types/progression';
import type { Category } from '../shared/types/game';
import { recentPlayTopics } from '../lib/playTopics';
import { indexTopics, searchTopicIndex } from '../lib/topicSearch';
import { quickPlayTopics, type TopicActivity } from '../lib/topicActivity';
import { TopicName } from './discovery/DiscoveryUI';
import { PlayTopicArtwork } from './PlayTopicArtwork';
import { ChevronRightIcon, ClockIcon, SearchIcon, TopicsIcon, XIcon } from './ui/Icons';

export function PlaySearch({ value, onChange, label }: {
  value: string; onChange: (query: string) => void; label: string;
}) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  return <div className="play-search">
    <SearchIcon size={20} />
    <input type="search" autoComplete="off" value={value} ref={input} placeholder={label} aria-label={label}
      onChange={e => onChange(e.target.value)} />
    {value && <button type="button" aria-label={t('discovery.clearSearch')} onClick={() => {
      onChange(''); input.current?.focus();
    }}><XIcon size={17} /></button>}
  </div>;
}

function TopicLevel({ progress }: { progress: LevelProgress }) {
  const { t } = useTranslation();
  const { level, xpRemaining, xpIntoLevel, nextLevelXp } = progress;
  const fraction = nextLevelXp === null ? 1 : xpIntoLevel / Math.max(1, xpIntoLevel + xpRemaining);
  const hint = t(nextLevelXp === null ? 'progression.maxLevel' : 'progression.remaining', { xp: xpRemaining });
  return <span className="play-row__level" title={hint}>
    {t('progression.level', { level })}
    <span aria-hidden="true"><i style={{ transform: `scaleX(${Math.min(1, Math.max(0, fraction))})` }} /></span>
  </span>;
}

type Props = {
  categories: Category[];
  family?: Category;
  selected?: Category;
  query: string;
  recent: string[];
  levels: Map<string, LevelProgress>;
  activity: TopicActivity | null;
  mixLabel: string;
  onMix: () => void;
  onSelect: (topic: Category, folder: boolean) => void;
  actions: ReactNode;
  summary: ReactNode;
};

export function PlayTopicList({ categories, family, selected, query, recent, levels, activity,
  onSelect, mixLabel, onMix, actions, summary }: Props) {
  const { t } = useTranslation();
  const expanded = useRef<HTMLDivElement>(null);
  const search = query.trim();
  const { names, counts, index, roots, children, played } = useMemo(() => {
    const roots = categories.filter(c => !c.parentId);
    const names = new Map(roots.map(c => [c.id, c.name]));
    const valid = categories.filter(c => !c.parentId || names.has(c.parentId));
    const counts = new Map<string, number>();
    for (const c of valid) if (c.parentId) counts.set(c.parentId, (counts.get(c.parentId) || 0) + 1);
    const played = recentPlayTopics(valid, recent);
    const used = new Set(played.map(c => c.id));
    const ordered = quickPlayTopics(valid, activity).map(row => row.category);
    const first = new Set(ordered);
    const children = family ? valid.filter(c => c.parentId === family.id) : [];
    return { names, counts, played, children, index: indexTopics(family ? children : valid),
      roots: [...ordered, ...roots.filter(c => !first.has(c))].filter(c => !used.has(c.id)) };
  }, [categories, family, activity, recent]);

  // Keep the four controls reachable at the bottom of a list and after a
  // virtual keyboard closes. Scroll only this sheet, never the screen below.
  useLayoutEffect(() => {
    const node = expanded.current;
    const body = node?.closest<HTMLElement>('.play-picker__body');
    if (!node || !body) return;
    const reveal = () => {
      const box = node.getBoundingClientRect(), bounds = body.getBoundingClientRect();
      if (box.top < bounds.top || box.height > bounds.height) body.scrollTop += box.top - bounds.top;
      else if (box.bottom > bounds.bottom) body.scrollTop += box.bottom - bounds.bottom + 5;
    };
    reveal();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(reveal);
    observer.observe(body);
    observer.observe(node);
    return () => observer.disconnect();
  }, [selected?.id]);

  const row = (topic: Category, aggregate = false) => {
    const count = counts.get(topic.id) || 0;
    const folder = !aggregate && count > 0;
    const active = !folder && selected?.id === topic.id;
    const level = count ? undefined : levels.get(topic.databaseId || topic.id) ?? levels.get(topic.id);
    const name = aggregate ? mixLabel : topic.name;
    const familyName = topic.parentId && !family ? names.get(topic.parentId) : undefined;
    const subtitle = folder ? t('playPicker.subtopicCount', { count }) : familyName;
    const global = !count && topic.effectiveRatingPolicy === 'global';
    return <div key={topic.id} className={'play-row' + (active ? ' is-open' : '')} ref={active ? expanded : undefined}>
      <button type="button" className="play-picker__topic-choice" data-topic={topic.id} data-sound="topicSelect"
        aria-label={familyName ? name + ' · ' + familyName : name} aria-expanded={folder ? undefined : active}
        onClick={() => onSelect(topic, folder)}>
        <PlayTopicArtwork topic={topic} />
        <span className="play-row__copy"><strong><TopicName name={name} highlight={search} /></strong>
          {active ? summary : (subtitle || global) && <small>{[subtitle, global && t('playPicker.globalMmr')].filter(Boolean).join(' · ')}</small>}
        </span>
        {level && <TopicLevel progress={level} />}
        <ChevronRightIcon className={folder ? '' : 'play-row__chevron'} size={17} />
      </button>
      {active && actions}
    </div>;
  };
  if (search) {
    const results = searchTopicIndex(index, search);
    return <section className="play-section">
      <h2><SearchIcon size={16} />{t('social.searchResults')}</h2>
      {results.map(topic => row(topic))}
      {!results.length && <p className="play-picker__notice" role="status">{t('playPicker.noSearchResults')}</p>}
    </section>;
  }
  if (family) return <section className="play-section">
    {children.length > 1 && row(family, true)}
    {children.length > 1 && <div className="play-section__tools">
      <h2><TopicsIcon size={16} />{t('playPicker.subtopics')}</h2>
      <button className="play-link" onClick={onMix} type="button">{t('playPicker.mix')}</button>
    </div>}
    {children.map(topic => row(topic))}
  </section>;
  return <>
    {played.length > 0 && <section className="play-section">
      <h2><ClockIcon size={16} />{t('playPicker.recent')}</h2>
      {played.map(topic => row(topic))}
    </section>}
    {roots.length > 0 && <section className="play-section">
      <h2><TopicsIcon size={16} />{t(played.length ? 'playPicker.more' : 'playPicker.allTopics')}</h2>
      {roots.map(topic => row(topic))}
    </section>}
  </>;
}
