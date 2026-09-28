import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Category } from '../shared/types/game';
import { useTopicActivity } from '../hooks/useTopicActivity';
import { activeTopicFamilies } from '../lib/topicActivity';
import { TopicArtwork } from './discovery/DiscoveryUI';
import { BoltIcon } from './ui/Icons';
import { VectorMotion } from './ui/VectorMotion';

export function PlayTopicList({ categories, selected, onSelect }: {
  categories: Category[]; selected: string; onSelect: (category: Category) => void;
}) {
  const { t } = useTranslation();
  const activity = useTopicActivity(true);
  const [search, setSearch] = useState('');
  const headingId = useId(), allId = useId();
  const active = activeTopicFamilies(categories, activity.data);
  const parents = categories.filter(category => !category.parentId);
  const visible = parents.filter(category => category.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));
  return <>
    <section className="play-picker__live" aria-labelledby={headingId}>
      <div className="play-picker__section-heading">
        <h2 id={headingId}><BoltIcon size={16} />{t(activity.data?.sampled ? 'playPicker.playingNow' : 'playPicker.mostActive')}</h2>
        {active.length > 0 && <span className="play-picker__live-label"><i />{t('playPicker.live')}</span>}
      </div>
      {active.length > 0 ? <div className="play-picker__active-row">
        {active.map(({ category, activeMatches }) => <button key={category.id} type="button"
          className="play-picker__active-choice" aria-pressed={selected === category.id}
          onClick={() => onSelect(category)} title={category.name}>
          <span className="play-picker__active-art"><TopicArtwork topic={category} priority="high" />
            {selected === category.id && <VectorMotion kind="check" size={13} />}</span>
          <strong>{category.name}</strong>
          <small>{t(activity.data?.sampled ? 'playPicker.activeGamesMinimum' : 'playPicker.activeGames', { count: activeMatches })}</small>
        </button>)}
      </div> : <p className="play-picker__live-empty" role={activity.loading ? 'status' : undefined}>
        {t(activity.loading ? 'playPicker.checkingActivity' : activity.unavailable ? 'playPicker.activityUnavailable' : 'playPicker.activityEmpty')}
      </p>}
    </section>
    <section className="play-picker__catalogue" aria-labelledby={allId}>
      <div className="play-picker__section-heading"><h2 id={allId}>{t('playPicker.allTopics')}</h2><span>{parents.length}</span></div>
      <input className="play-picker__search" type="search" value={search} onChange={event => setSearch(event.target.value)}
        placeholder={t('playPicker.searchTopics')} aria-label={t('playPicker.searchTopics')} />
      <div className="play-picker__topics">
        {visible.map(category => <button key={category.id} type="button" className="play-picker__topic-choice"
          title={category.name} aria-pressed={selected === category.id} onClick={() => onSelect(category)}>
          <TopicArtwork topic={category} /><strong>{category.name}</strong>
          {selected === category.id && <VectorMotion kind="check" size={16} />}
        </button>)}
      </div>
      {!visible.length && <p className="play-picker__notice" role="status">{t('playPicker.noSearchResults')}</p>}
    </section>
  </>;
}
