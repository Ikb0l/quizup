import type { AnswerRevealData, MatchReviewItem, QuestionData } from '../../shared/lib/nakama';
import { speedRecognition, type FeedbackProfile } from './matchFeedback';
import { isStreakMilestone, streakLength, streakTier } from './streakMilestones';

export type FeedbackEvent = {
  kind: 'streak' | 'lead' | 'fastest' | 'longest' | 'lightning' | 'fast';
  count: number;
  tier: number;
};

/** Replaying the confirmed history makes cooldowns stable after a reconnect or remount. */
export function selectFeedbackEvent(question: QuestionData | null, reveal: AnswerRevealData | null,
  userId: string | undefined, opponentId: string | undefined, history: MatchReviewItem[], profile: FeedbackProfile): FeedbackEvent | null {
  if (!question || !reveal || !userId || reveal.authoritativeSnapshot || reveal.questionNumber !== question.questionNumber) return null;
  const mine = reveal.playerResults[userId];
  if (!mine?.correct || mine.flagged || mine.scoreGained <= 0) return null;
  const number = question.questionNumber;
  const rows = [...new Map(history.filter(row => row.questionNumber < number).map(row => [row.questionNumber, row])).values()]
    .sort((a, b) => a.questionNumber - b.questionNumber);
  rows.push({ blockLength: streakLength(question), timeLimitMs: question.timeLimitMs, questionNumber: number, questionText: '', options: [], correctIndex: reveal.correctIndex, explanation: '',
    myAnswerIndex: mine.answerIndex, myCorrect: mine.correct, myTimeMs: mine.timeMs, myScoreGained: mine.scoreGained, myStreak: mine.streak,
    opponentCorrect: false, opponentAnswerIndex: null, opponentScoreGained: opponentId ? reveal.playerResults[opponentId]?.scoreGained : undefined });
  let fastest = Infinity, longest = 0, streak = 0, lastSecondary = -Infinity, bestCount = 0;
  let myTotal = 0, otherTotal = 0, totalsKnown = true, previousNumber = 0;
  let selected: FeedbackEvent | null = null;
  const blockStart = number - (question.blockQuestionNumber ?? number);
  const length = streakLength(question);
  for (const row of rows) {
    if (row.questionNumber !== previousNumber + 1) totalsKnown = false;
    previousNumber = row.questionNumber;
    if (row.questionNumber === blockStart + 1) streak = 0;
    streak = row.myCorrect ? row.myStreak ?? streak + 1 : 0;
    const correct = row.myCorrect && row.myAnswerIndex != null && (row.myScoreGained == null || row.myScoreGained > 0);
    const time = correct && typeof row.myTimeMs === 'number' && Number.isFinite(row.myTimeMs) && row.myTimeMs >= 0 ? row.myTimeMs : null;
    const speed = speedRecognition(time, row.timeLimitMs ?? question.timeLimitMs, correct, profile);
    const rowLength = row.blockLength ?? (row.questionNumber <= blockStart ? question.regulationQuestions ?? length : length);
    const beforeMine = row.questionNumber === number ? question.scores?.[userId] : totalsKnown ? myTotal : undefined;
    const beforeOther = row.questionNumber === number ? question.scores?.[opponentId || ''] : totalsKnown ? otherTotal : undefined;
    const afterMine = row.questionNumber === number ? mine.totalScore : myTotal + (row.myScoreGained ?? 0);
    const afterOther = row.questionNumber === number ? reveal.playerResults[opponentId || '']?.totalScore : otherTotal + (row.opponentScoreGained ?? 0);
    const tookLead = !!opponentId && beforeMine != null && beforeOther != null && afterOther != null
      && beforeMine <= beforeOther && afterMine > afterOther;
    let event: FeedbackEvent | null = null;
    if (correct && profile.streakCelebrations && isStreakMilestone(streak, rowLength, profile.milestones)) {
      event = { kind: 'streak', count: streak, tier: streakTier(streak, rowLength, profile.milestones) };
    } else if (correct && row.questionNumber - lastSecondary > profile.headlineCooldown) {
      if (profile.leadChanges && tookLead) event = { kind: 'lead', count: afterMine - afterOther!, tier: 2 };
      else if (profile.personalBests && bestCount < profile.personalBestLimit) {
        if (time != null && fastest < Infinity && time < fastest) event = { kind: 'fastest', count: time, tier: 2 };
        else if (longest >= 1 && streak > longest) event = { kind: 'longest', count: streak, tier: 2 };
      }
      if (!event && speed) event = { kind: speed, count: time!, tier: speed === 'lightning' ? 2 : 1 };
    }
    if (event && event.kind !== 'streak') {
      lastSecondary = row.questionNumber;
      if (event.kind === 'fastest' || event.kind === 'longest') bestCount++;
    }
    if (time != null) fastest = Math.min(fastest, time);
    longest = Math.max(longest, streak);
    if (row.myScoreGained == null || (opponentId && row.opponentScoreGained == null)) totalsKnown = false;
    myTotal += row.myScoreGained ?? 0; otherTotal += row.opponentScoreGained ?? 0;
    if (row.questionNumber === number) selected = event;
  }
  return selected;
}
