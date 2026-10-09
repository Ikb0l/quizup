import type { SavedChallenge } from '../../shared/types/savedChallenge';
import type { MatchReviewItem } from '../../shared/lib/nakama';

export function savedMatchReview(challenge: SavedChallenge): MatchReviewItem[] {
  const shared = challenge.status === 'completed' && !!challenge.result;
  return (challenge.myAttempt.review || []).map(row => {
    const peer = shared ? challenge.opponentAttempt.review?.find(other => other.questionNumber === row.questionNumber) : undefined;
    return { questionId: row.id, questionNumber: row.questionNumber, questionText: row.text,
      options: row.options, correctIndex: row.correctIndex, explanation: row.explanation, passage: row.passage, image: row.image,
      myAnswerIndex: row.answerIndex, myCorrect: row.correct, myTimeMs: row.timeMs,
      opponentAnswerIndex: peer?.answerIndex ?? null, opponentCorrect: peer?.correct ?? false };
  });
}
