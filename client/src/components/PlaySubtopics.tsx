import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Category } from '../shared/types/game';
import { CheckIcon } from './ui/Icons';

type SelectionProps = {
  topicName: string;
  topics: Category[];
  selected: string[];
  onAll: () => void;
  onToggle: (id: string) => void;
};

function SubtopicOption({ name, checked, onChange, all = false }: { name: string; checked: boolean; onChange: () => void; all?: boolean }) {
  return <label className={`play-subtopics-browser__option${all ? ' play-subtopics-browser__all' : ''}`}>
    <span className="play-subtopics-browser__check">
      <input type="checkbox" checked={checked} onChange={onChange} />
      {checked && <CheckIcon size={16} />}
    </span>
    <span className="play-subtopics-browser__name">{name}</span>
  </label>;
}

export function PlaySubtopicBrowser({ topicName, topics, selected, onAll, onToggle }: SelectionProps) {
  const { t } = useTranslation();
  const hintId = useId();
  const [search, setSearch] = useState('');
  const query = search.trim().toLocaleLowerCase();
  const visible = topics.filter(topic => topic.name.toLocaleLowerCase().includes(query));
  const all = selected.length === 0;
  return <div className="play-subtopics-browser">
    <p className="play-subtopics-browser__topic">{topicName}</p>
    <p className="play-subtopics-browser__hint" id={hintId}>{t('playPicker.selectOneOrMore')}</p>
    {topics.length > 5 && <input className="play-picker__search" type="search" value={search} onChange={event => setSearch(event.target.value)}
      placeholder={t('playPicker.searchSubtopics')} aria-label={t('playPicker.searchSubtopics')} />}
    <p className="play-subtopics-browser__selection" role="status">{t(all ? 'matchUi.allSubtopics' : 'matchUi.selectedCount', { count: selected.length })}</p>
    <div className="play-subtopics-browser__options" role="group" aria-label={t('playPicker.subtopics')} aria-describedby={hintId}>
      <SubtopicOption name={t('matchUi.allSubtopics')} checked={all} onChange={onAll} all />
      {visible.map(topic => <SubtopicOption key={topic.id} name={topic.name} checked={selected.includes(topic.id)} onChange={() => onToggle(topic.id)} />)}
    </div>
    {!visible.length && <p className="play-picker__notice" role="status">{t('playPicker.noSubtopicsFound')}</p>}
  </div>;
}
