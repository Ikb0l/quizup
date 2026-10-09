import { expect, it } from 'vitest';
import { createDefaultSeasonRules, validateSeasonRules } from '../../../../server/src/shared/seasons';
import { createMonthlySeasonDraft, participationRewardPack } from './monthlyStarter';

it('starts a 30-day competition with attainable rewards while retaining the current rating and qualification rules', () => {
  const now = Date.UTC(2026, 9, 8);
  const original = createDefaultSeasonRules(now);
  const monthly = createMonthlySeasonDraft(now);
  expect(monthly.endsAtMs - monthly.startsAtMs).toBe(30 * 86400000);
  for (const key of ['seed', 'scoring', 'qualification', 'pairDailyCap', 'ranks'] as const) expect(monthly[key]).toEqual(original[key]);
  expect(monthly.rewardRules.every(rule => rule.basis === 'participation')).toBe(true);
  expect(monthly.rewardRules.map(rule => rule.minimumGames)).toEqual([5, 10, 20]);
  expect(monthly.rewardRules.map(rule => rule.minimumOpponents)).toEqual([2, 3, 5]);
  expect(monthly.rewards.map(reward => reward.kind)).toEqual(['title', 'frame', 'cover']);
  expect(validateSeasonRules(monthly).map(issue => issue.path)).toEqual(['topics']);
});

it('keeps reward requirements valid for a short qualification format without modifying the draft', () => {
  const rules = createDefaultSeasonRules();
  rules.qualification.games = 1;
  rules.qualification.opponents = 1;
  const snapshot = structuredClone(rules);
  const pack = participationRewardPack(rules);
  expect(rules).toEqual(snapshot);
  for (const rule of pack.rewardRules) expect([rule.minimumGames, rule.minimumOpponents]).toEqual([1, 1]);
  expect(validateSeasonRules({ ...rules, ...pack }).filter(issue => issue.path !== 'topics')).toEqual([]);
});
