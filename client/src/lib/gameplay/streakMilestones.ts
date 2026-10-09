import type { QuestionData } from '../../shared/lib/nakama';

import { feedbackMilestones } from './matchFeedback';

export const streakMilestones = feedbackMilestones;

export function streakLength(question: Pick<QuestionData, 'blockLength' | 'regulationQuestions' | 'totalQuestions'> | null): number {
  return question?.blockLength ?? question?.regulationQuestions ?? question?.totalQuestions ?? 0;
}

export function streakTier(streak: number, length: number, custom?: number[] | null): number {
  if (!Number.isSafeInteger(streak) || streak < 1 || streak > length) return 0;
  const milestones = streakMilestones(length, custom);
  const index = milestones.filter(value => value <= streak).length - 1;
  if (index < 0) return 0;
  if (streak === length) return 5;
  if (!custom && length >= 15) return streak >= 15 ? 5 : streak >= 10 ? 4 : streak >= 7 ? 3 : streak >= 5 ? 2 : 1;
  return milestones.length === 1 ? 5 : Math.round(1 + index * 4 / (milestones.length - 1));
}

export function isStreakMilestone(streak: number, length: number, custom?: number[] | null): boolean {
  return streakMilestones(length, custom).includes(streak);
}

export function nextStreakMilestone(streak: number, remaining: number, length: number, custom?: number[] | null): number | null {
  if (!Number.isSafeInteger(streak) || streak < 0 || !Number.isFinite(remaining)) return null;
  return streakMilestones(length, custom).find(value => value > streak && value <= streak + Math.max(0, remaining)) ?? null;
}
