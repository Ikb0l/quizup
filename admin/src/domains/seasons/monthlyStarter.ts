import { seasonalParticipationPack } from './cosmeticLibraryRules';
import { createDefaultSeasonRules, type SeasonRules } from '../../../../server/src/shared/seasons';

/** New-draft presentation defaults only. Rating, seed and qualification rules are preserved. */
export function createMonthlySeasonDraft(nowMs = Date.now()): SeasonRules {
  const rules = createDefaultSeasonRules(nowMs);
  return {
    ...rules,
    name: { en: 'Monthly challenge', uz: 'Oylik bellashuv' },
    description: {
      en: 'One topic, a month of progress. Play ranked, reach personal milestones and compete for a place in the live championship.',
      uz: 'Bir oy, bitta mavzu. Reytingli o‘yinlarda qatnashing, shaxsiy marralarga erishing va jonli chempionat yo‘llanmasi uchun bellashing.',
    },
    endsAtMs: rules.startsAtMs + 30 * 86400000,
    ...participationRewardPack(rules),
  };
}

export function participationRewardPack(rules: SeasonRules): Pick<SeasonRules, 'rewards' | 'rewardRules'> {
  return seasonalParticipationPack(rules);
}
