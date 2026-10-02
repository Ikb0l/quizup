import type { AchievementDefinition, AchievementItem, ProgressionCatalogue, Receipt, RewardDefinition } from '../../shared/types/progression';
import { achievementLabel, achievementTier, localized } from './presentation';

export type PresentedAward = {
  id: string;
  kind: 'achievement' | 'title' | 'frame' | 'cover';
  achievement?: AchievementDefinition;
  reward?: RewardDefinition;
  tier: number;
  earnedAt: string | null;
  topicName?: string;
};

export function presentAchievement(item: AchievementItem, catalogue: ProgressionCatalogue | null): PresentedAward {
  return { id: item.id, kind: 'achievement', achievement: item, tier: achievementTier(item, catalogue?.achievements), earnedAt: item.earnedAt };
}

/** A receipt describes historical grants. Equipping still checks current ownership separately. */
export function presentReceiptAwards(receipt: Receipt, catalogue: ProgressionCatalogue | null): PresentedAward[] {
  if (receipt.status !== 'applied' || !catalogue) return [];
  const seen = new Set<string>();
  const awards: PresentedAward[] = [];
  for (const unlock of receipt.unlocks || []) {
    const key = unlock.kind + ':' + unlock.id;
    if (seen.has(key)) continue;
    seen.add(key);
    if (unlock.kind === 'achievement') {
      const achievement = catalogue.achievements.find(item => item.id === unlock.id);
      if (achievement) awards.push({ id: unlock.id, kind: unlock.kind, achievement, tier: achievementTier(achievement, catalogue.achievements), earnedAt: receipt.completedAt });
    } else {
      const [id, topicId] = unlock.id.split(':');
      const reward = catalogue.rewards.find(item => item.id === id && item.kind === unlock.kind);
      if (reward) awards.push({ id: unlock.id, kind: unlock.kind, reward, tier: 1, earnedAt: receipt.completedAt, topicName: receipt.topics?.find(topic => topic.topicId === topicId)?.name });
    }
  }
  const priority = (award: PresentedAward) => award.kind === 'achievement' ? 100 + award.tier * 10 + (award.achievement?.family === 'tournament_champion' ? 50 : 0) : { frame: 30, cover: 20, title: 10 }[award.kind];
  return awards.sort((a, b) => priority(b) - priority(a));
}

export function presentedAwardLabel(award: PresentedAward, language: string) {
  return award.achievement ? achievementLabel(award.achievement, language) : localized(award.reward?.name, language, award.topicName);
}
