import { useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import type { Category } from '../shared/types/game';
import { useTopicActivity } from '../hooks/useTopicActivity';
import { quickPlayTopics } from '../lib/topicActivity';
import { TopicArtwork } from './discovery/DiscoveryUI';
import { TrophyIcon } from './ui/Icons';
import { VectorMotion } from './ui/VectorMotion';
import { PlayTopicArtwork } from './PlayTopicArtwork';

export function PlayTopicList({ categories, selected, onSelect }: {
  categories: Category[]; selected: string; onSelect: (category: Category) => void;
}) {
  const { t } = useTranslation();
  const activity = useTopicActivity(true);
  const quick = quickPlayTopics(categories, activity.data);
  const [showAll, setShowAll] = useState(() => !!selected && !quick.some(row => row.category.id === selected));
  const [search, setSearch] = useState('');
  const headingRef = useRef<HTMLHeadingElement>(null);
  const browseRef = useRef<HTMLButtonElement>(null);
  const previousView = useRef(showAll);
  const allId = useId();
  const parents = categories.filter(category => !category.parentId);
  const visible = parents.filter(category => category.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));

  useEffect(() => {
    if (previousView.current === showAll) return;
    previousView.current = showAll;
    // Announce the new view without opening a mobile keyboard. Search starts
    // only when the player chooses the field; Tab still follows normal order.
    const target = showAll ? headingRef.current : browseRef.current;
    const body = target?.closest('.play-picker__body');
    if (body) body.scrollTop = 0;
    target?.focus({ preventScroll: true });
  }, [showAll]);

  const card = (category: Category, featured = false) => {
    const separator = category.name.indexOf(':');
    const subtitle = !showAll && separator > 0 ? category.name.slice(0, separator).trim() : '';
    const name = subtitle ? category.name.slice(separator + 1).trim() || category.name : category.name;
    return <button key={category.id} type="button"
    className="play-picker__topic-choice" data-featured={featured || undefined} data-sound="topicSelect"
    title={category.name} aria-label={category.name + (featured ? ` · ${t('playPicker.globalMmr')}` : '')}
    aria-pressed={selected === category.id} onClick={() => onSelect(category)}>
    {showAll ? <TopicArtwork topic={category} /> : <PlayTopicArtwork topic={category} />}
    <span className="play-picker__topic-copy">
      {featured && <small><TrophyIcon size={13} />{t('playPicker.globalMmr')}</small>}
      {subtitle && <span className="play-picker__topic-family">{subtitle}</span>}
      <strong>{name}</strong>
    </span>
    {selected === category.id && <VectorMotion kind="check" size={16} />}
    </button>;
  };

  if (!showAll) return <section className="play-picker__shortlist" aria-label={t('playPicker.chooseTopic')}>
    <div className="play-picker__topics play-picker__topics--quick" style={{ '--quick-columns': quick[0]?.global ? Math.max(1, quick.length - 1) : Math.min(2, quick.length) } as CSSProperties}>
      {quick.map(({ category, global }, index) => card(category, index === 0 && global))}
    </div>
    {parents.length > quick.length && <button ref={browseRef} type="button" className="play-picker__browse" onClick={() => setShowAll(true)}>
      {t('playPicker.allTopics')}
    </button>}
  </section>;

  return <section className="play-picker__catalogue" aria-labelledby={allId}>
    <div className="play-picker__section-heading"><h2 id={allId} ref={headingRef} tabIndex={-1}>{t('playPicker.allTopics')}</h2>
      <button type="button" className="play-picker__back" onClick={() => { setSearch(''); setShowAll(false); }}>{t('common.back')}</button>
    </div>
    <input className="play-picker__search" type="search" value={search} onChange={event => setSearch(event.target.value)}
      placeholder={t('playPicker.searchTopics')} aria-label={t('playPicker.searchTopics')} />
    <div className="play-picker__topics">{visible.map(category => card(category))}</div>
    {!visible.length && <p className="play-picker__notice" role="status">{t('playPicker.noSearchResults')}</p>}
  </section>;
}
