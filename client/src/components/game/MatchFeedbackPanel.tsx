import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useMatchIdentity } from '../../hooks/useMatchPresentation';
import { useMatchState } from '../../hooks/useMatchSession';
import { normalizeFeedbackSnapshot } from '../../lib/gameplay/matchFeedback';
import { selectFeedbackEvent } from '../../lib/gameplay/feedbackEvents';
import { streakProgress } from '../../lib/gameplay/matchMoments';
import { MatchFeedbackSummary, type FeedbackText } from './MatchFeedbackView';

export function MatchFeedbackPanel() {
  const { t } = useTranslation();
  const { left, right, practice, saved, isSpectator } = useMatchIdentity();
  const phase = useMatchState(state => state.phase);
  const question = useMatchState(state => state.currentQuestion);
  const round = useMatchState(state => state.roundIntro);
  const reveal = useMatchState(state => state.lastReveal);
  const submitted = useMatchState(state => state.answerSubmitted);
  const history = useMatchState(state => state.questionHistory);
  const incoming = useMatchState(state => state.matchPacing.feedback);
  const profile = useMemo(() => normalizeFeedbackSnapshot(incoming), [incoming]);
  const current = phase === 'reveal' && reveal?.questionNumber === question?.questionNumber;
  const event = useMemo(() => current && !isSpectator ? selectFeedbackEvent(question, reveal, left?.userId,
    practice || saved ? undefined : right?.userId, history, profile) : null,
  [current, isSpectator, question, reveal, left?.userId, practice, saved, right?.userId, history, profile]);
  const stage = phase === 'round_intro' && round ? round : question;
  const progress = streakProgress(stage, reveal, left?.userId, profile.milestones);
  const result = left ? reveal?.playerResults[left.userId] : undefined;
  if (isSpectator || !result || (!current && submitted) || !stage || !reveal?.questionNumber
    || stage.questionNumber < reveal.questionNumber || stage.questionNumber - reveal.questionNumber > 1) return null;
  const text: FeedbackText = (key, values) => t('matchFeedback.' + key, values);
  return <MatchFeedbackSummary result={result} windowMs={question?.timeLimitMs ?? 15000} profile={profile}
    text={text} previous={!current} target={progress?.target} streak={progress?.streak} event={event} />;
}
