import { normalizeFeedbackSnapshot } from './matchFeedback';
import { DEFAULT_MATCH_PACING } from '../../stores/gameStore';
import type { MatchSessionState } from '../../components/game/MatchSession';
import type { SavedChallenge, SavedChallengeQuestion } from '../../shared/types/savedChallenge';
import { savedChallengeOpponent } from '../saved-challenges';

export function savedMatchPacing(challenge: SavedChallenge) {
  return { ...DEFAULT_MATCH_PACING, ...challenge.pacing, feedback: normalizeFeedbackSnapshot(challenge.pacing?.feedback) };
}

/** Adapt only the signed-in participant's public question and confirmed result.
 * Opponent totals/answers never enter gameplay, even if a final DTO contains them. */
export function savedMatchSession(challenge: SavedChallenge, controls: {
  now: number; offset: number; online: boolean; selected: number | null; pending: boolean;
  error: string | null; onAnswer: (index: number) => Promise<void>; onLeave: () => void;
  prelude?: { countdownStart: number; countdownEnd: number; roundEnd: number; number: number };
  completedReveal?: boolean; recoveredReveal?: boolean; revealEndsAtMs?: number;
}): MatchSessionState {
  const mine = challenge.myAttempt;
  const me = challenge.myRole === 'creator' ? challenge.creator : challenge.recipient;
  const peer = savedChallengeOpponent(challenge);
  const pacing = savedMatchPacing(challenge);
  const last = controls.completedReveal ? mine.review?.at(-1) : undefined;
  const q: SavedChallengeQuestion | null = last ? {
    ...last, difficulty: 'medium', timeLimitMs: challenge.pacing?.timePerQuestionMs || 15000,
    questionShownAtMs: controls.now, answersOpenAtMs: controls.now, answerDeadlineMs: controls.now,
    answersAvailable: true,
  } : mine.question;
  const reveal = last ? { ...last, answerIndex: last.answerIndex, nextAvailableAtMs: controls.now } : mine.reveal;
  const confirmed = reveal || mine.history?.at(-1);
  const streak = mine.streak ?? (mine.review ? [...mine.review].reverse().findIndex(row => !row.correct) : 0);
  const confirmedStreak = streak < 0 ? mine.review?.length || 0 : streak;
  const scores = { [me.id]: mine.score - (reveal?.scoreGained || 0) };
  const number = controls.prelude?.number ?? q?.questionNumber ?? mine.questionNumber;
  const round = controls.prelude;
  // Later rounds have no countdown. A server-clock correction can put `now`
  // before their start, but must never reopen the match introduction.
  const countdown = !!round && round.number === 1 && round.countdownEnd > round.countdownStart
    && controls.now < round.countdownEnd;
  const phase = round ? countdown ? 'countdown' : 'round_intro' : mine.media ? 'round_intro' : reveal ? 'reveal' : 'question';
  const stage = { stage: 'regulation' as const, regulationQuestions: challenge.questionCount,
    blockLength: challenge.questionCount, blockQuestionNumber: number, lastQuestionOfStage: number === challenge.questionCount };
  return {
    phase, matchId: 'saved:' + challenge.id, matchMode: 'challenge', matchRatingPolicy: null,
    matchCategory: challenge.categoryId, queueParentCategory: null, queueSubcategories: [], queueMode: 'ranked',
    isSpectator: false, savedChallenge: { userId: me.id, topicName: challenge.topicName, opponentStatus: challenge.opponentAttempt.status },
    players: [me, peer].map((player, index) => ({ userId: player.id, username: player.displayName, avatarUrl: player.avatarUrl,
      mmr: 0, rankTier: '', score: index === 0 ? mine.score : 0, hasAnswered: index === 0 && !!reveal, connected: index === 0 && controls.online })),
    currentQuestion: q ? { ...stage, questionNumber: q.questionNumber, totalQuestions: challenge.questionCount, category: challenge.categoryId,
      question: { id: q.id, text: q.text, options: q.options, difficulty: q.difficulty, type: q.type, passage: q.passage, image: q.image },
      timeLimit: q.timeLimitMs / 1000, timeLimitMs: q.timeLimitMs, questionStartTimeMs: q.answersOpenAtMs,
      questionShownAtMs: q.questionShownAtMs, answersOpenAtMs: q.answersOpenAtMs, answerDeadlineMs: q.answerDeadlineMs,
      answersAvailable: q.answersAvailable, serverTimeMs: controls.now, scores, confirmedStreaks: { [me.id]: confirmedStreak },
    } : null,
    lastReveal: confirmed ? { ...stage, blockQuestionNumber: confirmed.questionNumber, matchId: 'saved:' + challenge.id, questionNumber: confirmed.questionNumber, correctIndex: confirmed.correctIndex,
      revealEndsAtMs: controls.revealEndsAtMs ?? mine.reveal?.nextAvailableAtMs,
      explanation: confirmed.explanation, authoritativeSnapshot: !reveal || controls.recoveredReveal || undefined,
      playerResults: { [me.id]: { answerIndex: confirmed.answerIndex != null && confirmed.answerIndex >= 0 ? confirmed.answerIndex : null,
        correct: confirmed.correct, scoreGained: confirmed.scoreGained, scoreBreakdown: confirmed.scoreBreakdown, totalScore: mine.score, streak: confirmedStreak, timeMs: confirmed.timeMs } },
    } : null,
    questionHistory: (mine.review || mine.history || []).map(row => ({ blockLength: challenge.questionCount, timeLimitMs: pacing.timePerQuestionMs, questionId: row.id, questionNumber: row.questionNumber, questionText: row.text,
      options: row.options, correctIndex: row.correctIndex, explanation: row.explanation,
      myAnswerIndex: row.answerIndex, myCorrect: row.correct, myTimeMs: row.timeMs, myScoreBreakdown: row.scoreBreakdown, myScoreGained: row.scoreGained, opponentAnswerIndex: null, opponentCorrect: false })),
    countdown: countdown ? Math.max(0, Math.ceil((round.countdownEnd - controls.now) / 1000)) : 0,
    countdownStartedAtMs: round?.countdownStart ?? null, countdownEndsAtMs: round?.countdownEnd ?? null,
    roundIntro: round ? { ...stage, questionNumber: number, totalQuestions: challenge.questionCount, category: challenge.categoryId,
      serverTimeMs: controls.now, startsAtMs: round.countdownEnd, endsAtMs: round.roundEnd, scores: { [me.id]: mine.score }, confirmedStreaks: { [me.id]: confirmedStreak } } : mine.media ? { ...stage, questionNumber: number, totalQuestions: challenge.questionCount, category: challenge.categoryId, serverTimeMs: controls.now, startsAtMs: controls.now, endsAtMs: mine.media.deadlineMs, scores: { [me.id]: mine.score }, confirmedStreaks: { [me.id]: confirmedStreak } } : null,
    mediaPreflight: mine.media ? { questionNumber: mine.media.questionNumber, questionId: mine.media.questionId, imageId: mine.media.image.id, waitLimitMs: 10000 } : null,
    selectedAnswer: controls.selected, answerSubmitted: controls.pending, connectionState: controls.online ? 'connected' : 'reconnecting',
    error: controls.error, matchPacing: pacing, timeLimitMs: q?.timeLimitMs || pacing.timePerQuestionMs || 15000,
    questionStartServerMs: q?.answersOpenAtMs || null, serverTimeOffsetMs: -controls.offset,
    pendingQuestion: null, matchConduct: null, submitAnswer: controls.onAnswer, openLeavePrompt: controls.onLeave,
    consumePendingQuestion: () => {},
  };
}
