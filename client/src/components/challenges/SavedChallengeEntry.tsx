import { useTranslation } from 'react-i18next';
import { useSavedChallengeStore } from '../../stores/savedChallengeStore';
import { savedChallengeFilter, savedChallengeOpponent, openSavedChallenge } from '../../lib/saved-challenges';
import { ClockIcon, PlayIcon } from '../ui/Icons';
import { SocialDialog } from '../social/SocialUI';
import '../../styles/saved-challenges.css';

export function SavedChallengeEntry({ home = false, onOpen }: { home?: boolean; onOpen?: (id?: string) => void }) {
  const { t } = useTranslation();
  const challenges = useSavedChallengeStore(state => state.challenges);
  const actionable = challenges.filter(row => savedChallengeFilter(row) === 'your_turn');
  const active = actionable.find(row => row.myAttempt.status === 'in_progress') || actionable[0];
  if (home && !active) return null;
  return <button className={'saved-entry' + (home ? ' saved-entry--home' : '')} onClick={() => (onOpen || openSavedChallenge)(home ? active?.id : undefined)}>
    {home ? <PlayIcon size={23} /> : <ClockIcon size={23} />}<span><strong>{t(home ? active?.myAttempt.status === 'in_progress' ? 'savedChallenges.resume' : 'savedChallenges.yourTurn' : 'savedChallenges.title')}</strong>
      <small>{home && active ? t('savedChallenges.cardHint', { name: savedChallengeOpponent(active).displayName, topic: active.topicName }) : t('savedChallenges.entryHint')}</small></span>
    {actionable.length > 0 && <b>{actionable.length}</b>}
  </button>;
}

export function SavedChallengeResumeDialog() {
  const { t } = useTranslation();
  const id = useSavedChallengeStore(state => state.liveBlockedId);
  const dismiss = useSavedChallengeStore(state => state.dismissLiveBlock);
  if (!id) return null;
  return <SocialDialog title={t('savedChallenges.resumeTitle')} onClose={dismiss} footer={<button className="duel-button duel-button--wide" onClick={() => { dismiss(); openSavedChallenge(id); }}><PlayIcon size={18} />{t('savedChallenges.resume')}</button>}>
    <p className="social-muted">{t('savedChallenges.resumeHint')}</p>
  </SocialDialog>;
}
