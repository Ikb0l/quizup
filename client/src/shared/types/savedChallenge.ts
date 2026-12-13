import type { QuestionImage, QuestionType } from './game';
import type { ChallengeNotification, MatchPacingData } from '../lib/nakama';
import type { ScoreBreakdown } from '../../lib/gameplay/matchFeedback';

export type SavedChallengeStatus = 'draft' | 'pending' | 'completed' | 'expired' | 'declined' | 'cancelled';
export type SavedAttemptStatus = 'not_started' | 'in_progress' | 'completed' | 'abandoned';
export type SavedChallengeFilter = 'your_turn' | 'waiting' | 'completed';
export interface SavedChallengePlayer { id: string; displayName: string; avatarUrl?: string }
export interface SavedChallengeQuestion {
  questionNumber: number; id: string; text: string; options: string[]; difficulty: string;
  type?: QuestionType; passage?: string; image?: QuestionImage | null;
  timeLimitMs: number; questionShownAtMs: number; answersOpenAtMs: number;
  answerDeadlineMs: number; answersAvailable: boolean;
}
export interface SavedChallengeReview {
  questionNumber: number; id: string; text: string; options: string[]; correctIndex: number;
  explanation: string; passage?: string; image?: QuestionImage | null;
  answerIndex: number | null; correct: boolean; scoreGained: number; timeMs: number | null;
  scoreBreakdown?: ScoreBreakdown;
}
export interface SavedChallenge {
  pacing?: MatchPacingData & { timePerQuestionMs?: number; mediaWaitMs?: number };
  id: string; status: SavedChallengeStatus; categoryId: string; topicName: string; questionCount: number;
  terminalReason?: string | null;
  createdAt: string; publishedAt: string | null; expiresAt: string | null; completedAt: string | null;
  creator: SavedChallengePlayer; recipient: SavedChallengePlayer; myRole: 'creator' | 'recipient';
  myAttempt: {
    status: SavedAttemptStatus; phase: 'idle' | 'media_ready' | 'reading' | 'answering' | 'reveal' | 'ended';
    score: number; correct: number; total: number; answered: number; streak?: number; startedAt: string | null;
    completedAt: string | null; completionDeadlineAt: string | null; questionNumber: number;
    question: SavedChallengeQuestion | null;
    media: { questionNumber: number; questionId: string; image: QuestionImage; deadlineMs: number } | null;
    reveal: { questionNumber: number; correctIndex: number; explanation: string; answerIndex: number | null;
      correct: boolean; scoreGained: number; scoreBreakdown?: ScoreBreakdown; timeMs: number; nextAvailableAtMs: number } | null;
    review?: SavedChallengeReview[];
    history?: SavedChallengeReview[];
  };
  opponentAttempt: { status: SavedAttemptStatus; score?: number; correct?: number; total?: number;
    answered?: number; review?: SavedChallengeReview[] };
  result: { winnerId: string | null; draw: boolean; creatorScore: number; recipientScore: number } | null;
}
export interface SavedChallengeError { code: string; message?: string; retryable?: boolean }
export interface SavedChallengeResponse { success: boolean; challenge?: SavedChallenge; serverTimeMs: number; error?: SavedChallengeError }
export interface SavedChallengeCounts { yourTurn: number; waiting: number; completed: number }
export interface SavedChallengePage { success: boolean; challenges: SavedChallenge[]; openChallenges?: SavedChallenge[];
  liveInvites?: ChallengeNotification[];
  counts?: SavedChallengeCounts; nextCursor: string | null; serverTimeMs: number; error?: SavedChallengeError }
export type SavedChallengeOperation = 'get' | 'start' | 'answer' | 'next' | 'media_ready' | 'decline' | 'cancel';
