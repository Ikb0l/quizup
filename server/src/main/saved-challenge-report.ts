import { buildSavedChallengeDTO } from '../features/saved-challenges';

// Own completed reviews are available before the comparison is archived. Use
// the same participant-scoped projection as the challenge UI for moderation.
export function savedChallengeReportArchive(nk: nkruntime.Nakama, userId: string, matchId: string): any | null {
  var match = /^saved-challenge:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(matchId);
  if (!match) return null;
  var rows = nk.sqlQuery('SELECT saved_challenge_document($1::uuid,$2::uuid,true)::text AS document', [match[1], userId]);
  if (!Array.isArray(rows) || !rows[0]?.document) return null;
  var document = JSON.parse(rows[0].document);
  if (!document) return null;
  var challenge = buildSavedChallengeDTO(document, userId), opponent = challenge.myRole === 'creator' ? challenge.recipient : challenge.creator;
  var review = challenge.myAttempt.review;
  if (!Array.isArray(review) || !review.length) return null;
  return {
    summary: JSON.stringify({ matchId: matchId, category: challenge.categoryId, mode: 'challenge', subtype: 'saved_challenge',
      challengeId: challenge.id, opponentId: opponent.id, opponentName: opponent.displayName,
      playerScore: challenge.myAttempt.score, opponentScore: challenge.opponentAttempt.score ?? null,
      result: challenge.result ? challenge.result.draw ? 'draw' : challenge.result.winnerId === userId ? 'win' : 'loss' : challenge.status,
      totalQuestions: challenge.questionCount }),
    review: JSON.stringify({ questions: review.map(function(question: any) {
      return { questionId: question.id, questionNumber: question.questionNumber, questionText: question.text,
        options: question.options, correctIndex: question.correctIndex, explanation: question.explanation,
        passage: question.passage, image: question.image, myAnswerIndex: question.answerIndex,
        myCorrect: question.correct, myTimeMs: question.timeMs };
    }) }),
  };
}
