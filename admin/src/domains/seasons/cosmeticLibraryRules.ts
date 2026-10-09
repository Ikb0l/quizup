import { SEASON_COSMETICS, seasonCosmeticDefinition, type InstalledSeasonCosmetic } from '../../../../server/src/shared/season-cosmetics';
import type { SeasonRules } from '../../../../server/src/shared/seasons';

import { cosmeticLibraryRule } from '../../../../server/src/shared/season-automation';
export { cosmeticLibraryRule } from '../../../../server/src/shared/season-automation';

/** Library selection changes only an unsaved draft; existing identities and rules survive. */
export function addSeasonCosmetics(rules: SeasonRules, items: readonly InstalledSeasonCosmetic[]): Pick<SeasonRules, 'rewards' | 'rewardRules'> {
  const missing = items.filter(item => !rules.rewards.some(reward => reward.id === item.id));
  const used = new Set(rules.rewardRules.map(rule => rule.id));
  return {
    rewards: [...rules.rewards, ...missing.map(seasonCosmeticDefinition)],
    rewardRules: [...rules.rewardRules, ...missing.map(item => {
      const rule = cosmeticLibraryRule(item, rules), original = rule.id;
      for (let n = 2; used.has(rule.id); n++) rule.id = original + '_' + n;
      used.add(rule.id); return rule;
    })],
  };
}

export function seasonalParticipationPack(rules: SeasonRules, theme = 'solar') {
  const items = SEASON_COSMETICS.filter(item => item.theme === theme && ['title', 'frame', 'vista'].some(suffix => item.id.endsWith('_' + suffix)));
  return { rewards: items.map(seasonCosmeticDefinition), rewardRules: items.map(item => cosmeticLibraryRule(item, rules)) };
}
