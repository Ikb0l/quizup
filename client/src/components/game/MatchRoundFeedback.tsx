import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { useMatchState } from '../../hooks/useMatchSession';
import { useMatchIdentity } from '../../hooks/useMatchPresentation';
import { CrownIcon } from '../ui/Icons';
import { closeScoreGap, roundMoment } from '../../lib/gameplay/matchMoments';
import { streakLength, streakTier } from '../../lib/gameplay/streakMilestones';

export const MatchRoundStatus = memo(function MatchRoundStatus({
  submitted = false, confirmed = false, expired = false, connected = true,
  failed = false,
}: {
  submitted?: boolean; confirmed?: boolean; expired?: boolean; connected?: boolean;
  failed?: boolean;
}) {
  const { t } = useTranslation();
  const { isSpectator, saved } = useMatchIdentity();
  if (isSpectator || (!connected && !saved) || (connected && !submitted && !confirmed && !expired && !failed)) return null;
  let label: string;
  let detail = '';
  let tone = 'neutral';
  if (!connected) {
    label = t('matchGameplay.reconnecting');
  } else if (submitted || confirmed) {
    label = t(confirmed ? 'matchGameplay.answerReceived' : 'matchGameplay.answerSelected');
    detail = t(confirmed || expired ? 'matchGameplay.awaitingResult' : 'matchGameplay.confirming');
  } else if (expired) {
    label = t('matchGameplay.timesUp');
    detail = t('matchGameplay.awaitingResult');
  } else if (failed) {
    label = t('matchGameplay.retryAnswer');
    tone = 'error';
  } else {
    label = t('matchGameplay.chooseAnswer');
  }
  return <div className="match-round-status" data-tone={tone}>
    <div className="match-round-status__copy" data-feedback="notice" role={tone === 'error' ? 'alert' : 'status'} aria-atomic="true">
      <strong>{label}</strong>
      <span>{detail}</span>
    </div>
  </div>;
});

/** These moments use revealed scores and streaks, never predicted points. */
export function MatchRoundMoment({ reveal = false }: { reveal?: boolean }) {
  const { t } = useTranslation();
  const { left, right, practice, isSpectator } = useMatchIdentity();
  const question = useMatchState(state => state.currentQuestion);
  const lastReveal = useMatchState(state => state.lastReveal);
  const history = useMatchState(state => state.questionHistory);
  const mine = left ? lastReveal?.playerResults[left.userId] : undefined;
  const theirs = right ? lastReveal?.playerResults[right.userId] : undefined;
  const thisReveal = reveal && !lastReveal?.authoritativeSnapshot && lastReveal?.questionNumber === question?.questionNumber;
  const streak = thisReveal && !isSpectator && mine?.correct && streakTier(mine.streak, streakLength(question)) > 0 ? mine.streak : 0;
  const beforeMine = left ? question?.scores?.[left.userId] : undefined;
  const beforeTheirs = right ? question?.scores?.[right.userId] : undefined;
  const competitive = thisReveal && !practice && !isSpectator && mine && theirs && beforeMine != null && beforeTheirs != null;
  const tookLead = competitive && mine.totalScore > theirs.totalScore && beforeMine <= beforeTheirs;
  const tied = competitive && mine.totalScore === theirs.totalScore && beforeMine !== beforeTheirs;
  const moment = thisReveal ? roundMoment(question, lastReveal, left?.userId, practice ? undefined : right?.userId, history, isSpectator) : null;
  const gap = thisReveal && !practice && !isSpectator ? closeScoreGap(question, lastReveal, left?.userId, right?.userId) : null;
  return <div className="match-round-moment" role="status" aria-atomic="true" data-milestone={moment?.kind === 'streak' || undefined} data-lead={tookLead || undefined} data-moment={streak ? 'streak' : tookLead ? 'lead' : tied ? 'tie' : undefined}>
    {streak > 0 && <span className="match-streak" data-streak={streak}><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M13 2c1 5-4 6-2 10 1-1 2-2 2-4 4 3 6 5 6 8a7 7 0 0 1-14 0c0-4 3-5 3-8 1 1 1 3 1 3 0-4 5-5 4-9Z" fill="currentColor" /></svg>{t('matchGameplay.streak', { count: streak })}<i className="match-streak__burst" aria-hidden="true"><b /><b /><b /><b /></i></span>}
    {tookLead && <span><CrownIcon size={15} />{t(moment?.kind === 'comeback' ? 'matchEnergy.comeback' : 'matchGameplay.tookLead')}</span>}
    {tied && <span>{t('matchGameplay.tied')}</span>}
    {!streak && !tookLead && !tied && gap != null && <span>{t('matchEnergy.closeScore', { count: gap })}</span>}
  </div>;
}
