import { searchTopics } from '../lib/topicSearch';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Category } from '../shared/types/game';
import { TopicName } from './discovery/DiscoveryUI';
import { CheckIcon } from './ui/Icons';

type SelectionProps = {
  topicName: string;
  topics: Category[];
  selected: string[];
  onAll: () => void;
  onToggle: (id: string) => void;
  showRating?: boolean;
};

function SubtopicOption({ name, checked, onChange, all = false, rating, highlight }: { name: string; highlight?: string; checked: boolean; onChange: () => void; all?: boolean; rating?: string }) {
  const ratingId = useId();
  return <label className={`play-subtopics-browser__option${all ? ' play-subtopics-browser__all' : ''}`}>
    <span className="play-subtopics-browser__check">
      <input type="checkbox" aria-label={name} aria-describedby={rating ? ratingId : undefined} checked={checked} onChange={onChange} />
      {checked && <CheckIcon size={16} />}
    </span>
    <span className="play-subtopics-browser__name"><TopicName name={name} highlight={highlight} />{rating && <small id={ratingId}>{rating}</small>}</span>
  </label>;
}

export function PlaySubtopicBrowser({ topicName, topics, selected, onAll, onToggle, showRating }: SelectionProps) {
  const { t } = useTranslation();
  const hintId = useId();
  const [search, setSearch] = useState('');
  const visible = searchTopics(topics, search);
  const all = selected.length === 0;
  return <div className="play-subtopics-browser">
    <p className="play-subtopics-browser__topic">{topicName}</p>
    <p className="play-subtopics-browser__hint" id={hintId}>{t('playPicker.selectOneOrMore')}</p>
    {topics.length > 5 && <input className="play-picker__search" type="search" value={search} onChange={event => setSearch(event.target.value)}
      placeholder={t('playPicker.searchSubtopics')} aria-label={t('playPicker.searchSubtopics')} />}
    <p className="play-subtopics-browser__selection" role="status">{t(all ? 'matchUi.allSubtopics' : 'matchUi.selectedCount', { count: selected.length })}</p>
    <div className="play-subtopics-browser__options" role="group" aria-label={t('playPicker.subtopics')} aria-describedby={hintId}>
      <SubtopicOption name={t('matchUi.allSubtopics')} checked={all} onChange={onAll} all />
      {visible.map(topic => <SubtopicOption key={topic.id} name={topic.name} highlight={search} checked={selected.includes(topic.id)}
        rating={showRating ? t(`matchmaking.rating.${topic.effectiveRatingPolicy || 'global'}`) : undefined}
        onChange={() => onToggle(topic.id)} />)}
    </div>
    {!visible.length && <p className="play-picker__notice" role="status">{t('playPicker.noSubtopicsFound')}</p>}
  </div>;
}
