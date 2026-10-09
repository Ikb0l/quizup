import { useTranslation } from 'react-i18next';
import { useSavedChallengeStore } from '../../stores/savedChallengeStore';
import { savedChallengeFilter, openSavedChallenge } from '../../lib/saved-challenges';
import { ChallengeIcon } from '../ui/Icons';

/** Permanent homepage destination, styled by the same rules as Play and Rankings. */
export function SavedChallengeEntry({ onOpen }: { onOpen?: (id?: string) => void }) {
  const { t } = useTranslation();
  const count = useSavedChallengeStore(state => state.counts?.yourTurn
    ?? state.challenges.filter(row => savedChallengeFilter(row) === 'your_turn').length);
  return <button className="home-lobby__action-row home-lobby__challenges" onClick={() => (onOpen || openSavedChallenge)()}>
    <span className="home-lobby__action-icon" aria-hidden="true"><ChallengeIcon size={22} /></span>
    <strong>{t('savedChallenges.title')}</strong>
    {count > 0 && <span className="home-lobby__challenge-count" aria-label={t('savedChallenges.readyCount', { count })}>{count}</span>}
  </button>;
}
