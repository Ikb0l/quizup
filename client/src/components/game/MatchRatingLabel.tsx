import { useTranslation } from 'react-i18next';
import { useMatchState } from '../../hooks/useMatchSession';

/** Show the server's frozen scope, including after reconnect or result retry. */
export function MatchRatingLabel() {
  const { t } = useTranslation();
  const policy = useMatchState(state => state.matchRatingPolicy);
  const mode = useMatchState(state => state.matchMode);
  const impact = mode === 'practice' || mode === 'bot' || mode === 'challenge' ? 'learning' : policy?.mode;
  if (!impact) return null;
  return <span className="match-rating-label" data-rating={impact}>
    {t(`matchSequence.rating.${impact}`)}
  </span>;
}
