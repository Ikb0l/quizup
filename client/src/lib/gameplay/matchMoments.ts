import type { AnswerRevealData, MatchReviewItem, QuestionData } from '../../shared/lib/nakama';
import { isStreakMilestone, nextStreakMilestone, streakLength, streakTier } from './streakMilestones';
import type { MatchResult } from '../../stores/gameStore';

/** A display of confirmed progress only, including the reset between overtime blocks. */
export function streakProgress(question: QuestionData | null, reveal: AnswerRevealData | null, userId?: string) {
  const result = userId ? reveal?.playerResults[userId] : undefined;
  if (!question || !reveal || !result?.correct || !Number.isSafeInteger(result.streak) || result.streak < 1
    || !reveal.questionNumber || reveal.questionNumber > question.questionNumber || question.questionNumber - reveal.questionNumber > 1
    || (question.overtimeBlock ?? 0) !== (reveal.overtimeBlock ?? 0)) return null;
  const remaining = question.blockLength != null && question.blockQuestionNumber != null
    ? question.blockLength - question.blockQuestionNumber + (question.questionNumber > reveal.questionNumber ? 1 : 0)
    : question.totalQuestions - reveal.questionNumber;
  const length = streakLength(question);
  if (result.streak > length) return null;
  return { streak: result.streak, target: nextStreakMilestone(result.streak, remaining, length), tier: streakTier(result.streak, length) };
}

export type RoundMoment = {
  kind: 'streak' | 'comeback' | 'lead' | 'perfect'; tier: number; streak: number;
};
export function roundMoment(question: QuestionData | null, reveal: AnswerRevealData | null,
  userId: string | undefined, opponentId: string | undefined, history: MatchReviewItem[], spectator = false): RoundMoment | null {
  if (spectator || !question || !reveal || reveal.authoritativeSnapshot || reveal.questionNumber !== question.questionNumber || !userId) return null;
  const mine = reveal.playerResults[userId], theirs = opponentId ? reveal.playerResults[opponentId] : undefined;
  if (!mine?.correct) return null;
  const length = streakLength(question);
  if (isStreakMilestone(mine.streak, length)) return { kind: 'streak', tier: streakTier(mine.streak, length), streak: mine.streak };
  const beforeMine = question.scores?.[userId], beforeTheirs = opponentId ? question.scores?.[opponentId] : undefined;
  if (theirs && typeof beforeMine === 'number' && typeof beforeTheirs === 'number'
    && Number.isFinite(beforeMine) && Number.isFinite(beforeTheirs)
    && beforeMine <= beforeTheirs && mine.totalScore > theirs.totalScore) {
    return { kind: beforeTheirs - beforeMine >= 100 ? 'comeback' : 'lead', tier: 2, streak: mine.streak };
  }
  const total = question.regulationQuestions ?? question.totalQuestions;
  const regulationEnd = (question.stage ?? 'regulation') === 'regulation' && question.questionNumber === total;
  const played = new Set(history.filter(item => item.myCorrect && item.questionNumber >= 1 && item.questionNumber <= total).map(item => item.questionNumber));
  if (regulationEnd && total >= 3 && played.size === total) return { kind: 'perfect', tier: 3, streak: mine.streak };
  return null;
}

export function closeScoreGap(question: QuestionData | null, reveal: AnswerRevealData | null, userId?: string, opponentId?: string): number | null {
  if (!question || !reveal || reveal.authoritativeSnapshot || reveal.questionNumber !== question.questionNumber
    || !userId || !opponentId || question.questionNumber >= question.totalQuestions) return null;
  const mine = reveal.playerResults[userId], theirs = reveal.playerResults[opponentId];
  if (!mine || !theirs) return null;
  const gap = Math.abs(mine.totalScore - theirs.totalScore);
  return Number.isSafeInteger(gap) && gap > 0 && gap <= 100 ? gap : null;
}

/** Result headlines require a completed server result; no guesses from partial history. */
export function resultHighlight(result: MatchResult, question: QuestionData | null, reveal: AnswerRevealData | null,
  userId?: string, opponentId?: string): 'perfect' | 'clutch' | null {
  if (!userId || result.ratingPending || result.outcome === 'cancelled_void' || result.outcome === 'result_pending'
    || (result.reason && result.reason !== 'completed')) return null;
  const stats = result.playerStats[userId];
  const total = question?.totalQuestions;
  if (!total || !stats || stats.totalAnswers !== total) return null;
  if (total >= 3 && stats.correctAnswers === total) return 'perfect';
  if (!opponentId || result.winnerId !== userId || !reveal || !question
    || question.questionNumber !== total || reveal.questionNumber !== total) return null;
  const beforeMine = question.scores?.[userId], beforeTheirs = question.scores?.[opponentId];
  if (beforeMine != null && beforeTheirs != null && beforeMine <= beforeTheirs
    && reveal.playerResults[userId]?.correct && result.finalScores[userId] > result.finalScores[opponentId]) return 'clutch';
  return null;
}
