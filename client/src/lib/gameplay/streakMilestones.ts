import type { QuestionData } from '../../shared/lib/nakama';

/** Five beats across the actual format, rounded and deduplicated for short games.
 * A 15-question game gives 3/5/7/10/15; a 7-question game gives 3/5/7.
 * Overtime starts a new scoring streak, so its block supplies the length.
 */
export function streakMilestones(length: number): number[] {
  if (!Number.isSafeInteger(length) || length < 2) return [];
  const minimum = Math.min(3, length);
  return [...new Set([.2, 1 / 3, 7 / 15, 2 / 3, 1].map(fraction => Math.max(minimum, Math.round(length * fraction))))];
}

export function streakLength(question: QuestionData | null): number {
  return question?.blockLength ?? question?.regulationQuestions ?? question?.totalQuestions ?? 0;
}

export function streakTier(streak: number, length: number): number {
  if (!Number.isSafeInteger(streak) || streak < 1 || streak > length) return 0;
  const milestones = streakMilestones(length);
  const index = milestones.filter(value => value <= streak).length - 1;
  return index < 0 ? 0 : milestones.length === 1 ? 5 : Math.round(1 + index * 4 / (milestones.length - 1));
}

export function isStreakMilestone(streak: number, length: number): boolean {
  return streakMilestones(length).includes(streak);
}

export function nextStreakMilestone(streak: number, remaining: number, length: number): number | null {
  if (!Number.isSafeInteger(streak) || streak < 0 || !Number.isFinite(remaining)) return null;
  return streakMilestones(length).find(value => value > streak && value <= streak + Math.max(0, remaining)) ?? null;
}
