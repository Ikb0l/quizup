import { useTranslation } from 'react-i18next';
import type { PlayPlan, PlayRating, PlaySelection } from '../lib/playTopics';
import { formatConductTime, type useRankedConduct } from '../hooks/useRankedConduct';
import { BoltIcon, BookIcon, TrophyIcon, UsersIcon } from './ui/Icons';

function matchLabel(policy: PlayPlan['policy']) {
  return policy === 'learning' ? 'playPicker.findOpponent' : 'competition.playRanked';
}

export function PlayFacts({ plan }: { plan: PlayPlan }) {
  const { t } = useTranslation();
  const topics = plan.topics;
  const counts = new Set(topics.map(topic => topic.questionsPerMatch));
  const times = new Set(topics.map(topic => topic.timePerQuestion));
  const count = topics[0]?.questionsPerMatch, seconds = topics[0]?.timePerQuestion;
  return <small className="play-picker__rules">
    {counts.size === 1 && count && times.size === 1 && seconds
      ? t('discovery.questionCount', { count }) + ' · ' + t('playPicker.seconds', { count: seconds })
      : t('playPicker.rulesVary')}
  </small>;
}

export function PlayActions({ plan, conduct, onRating, onPlay, onMore, disabled, practiceFirst }: {
  plan: PlayPlan;
  conduct: ReturnType<typeof useRankedConduct>;
  onRating: (value: PlayRating) => void;
  onPlay: (mode: PlaySelection['mode']) => void;
  onMore: (action: 'challenge' | 'rankings') => void;
  disabled: boolean;
  practiceFirst: boolean;
}) {
  const { t } = useTranslation();
  const { policy, policies, ranked, topics } = plan;
  const restricted = policy && policy !== 'learning' && conduct.remainingMs > 0;
  return <div className="play-options">
    {policies.length > 1 && <label className="play-picker__rating-choice">
      <select aria-label={t('matchmaking.chooseRating')} value={policy || ''} onChange={event => onRating(event.target.value as PlayRating)}>
        <option value="" disabled>{t('matchmaking.chooseRating')}</option>
        {policies.map(value => <option value={value} key={value}>{t('matchmaking.rating.' + value)}</option>)}
      </select>
      {policy && <small role="status">{t('matchmaking.filteredTopics', { count: ranked.length })} {ranked.map(item => item.name).join(', ')}</small>}
    </label>}
    {restricted && <p className="play-cooldown" role="status">
      <strong>{t('rankedConduct.restricted', { time: formatConductTime(conduct.remainingMs) })}</strong>
      {' '}{t('rankedConduct.reason.' + (conduct.status?.reason || 'disconnect'))} {t('rankedConduct.practiceAvailable')}
    </p>}
    <div className="play-actions" role="group" aria-label={t('matchUi.chooseMode')}>
      <button type="button" className="play-action play-action--match" data-primary={!practiceFirst || undefined}
        disabled={disabled || !policy || !!restricted} onClick={() => onPlay('ranked')}>
        <BoltIcon size={22} /><span>{t(matchLabel(policy))}
          {policy && <small>{t('playPicker.impact.' + policy)}</small>}</span>
      </button>
      <button type="button" className="play-action play-action--challenge" disabled={disabled} onClick={() => onMore('challenge')}>
        <UsersIcon size={19} />{t('social.challenge')}
      </button>
      <button type="button" className="play-action play-action--practice" data-primary={practiceFirst || undefined}
        disabled={disabled} onClick={() => onPlay('practice')}>
        <BookIcon size={20} />{t('playPicker.solo')}
      </button>
      <button type="button" className="play-action play-action--rankings" disabled={disabled}
        onClick={() => onMore('rankings')}><TrophyIcon size={18} />{t('discovery.rankings')}</button>
    </div>
    {policies.length > 1 && <small>{t('playPicker.practiceAll', { count: topics.length })}</small>}
  </div>;
}

export function PlayRules({ plan }: { plan: PlayPlan | null }) {
  const { t } = useTranslation();
  return <section className="play-rules">
    <h2><BoltIcon size={20} />{t(matchLabel(plan?.policy ?? null))}</h2>
    <p>{t('playPicker.matchHelp')}</p>
    {plan?.policy && <p>{t('matchmaking.rating.' + plan.policy)}</p>}
    {plan?.policy !== 'learning' && <p>{t(plan?.ranked.length && plan.ranked.every(topic => topic.overtimeAvailable)
      ? 'matchmaking.overtimeAvailable' : 'matchmaking.overtimeByTopic')}</p>}
    <h2><UsersIcon size={19} />{t('social.challenge')}</h2>
    <p>{t('playPicker.challengeHelp')}</p>
    <h2><BookIcon size={20} />{t('playPicker.solo')}</h2>
    <p>{t('playPicker.practiceHint')}</p>
    <h2><TrophyIcon size={18} />{t('discovery.rankings')}</h2>
    <p>{t('competition.subtopicRatings')}</p>
  </section>;
}
