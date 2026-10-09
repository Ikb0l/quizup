import { seasonCosmeticById } from '../../../../server/src/shared/season-cosmetics';
import type { AchievementDefinition, LocalizedText, TopicProgress } from '../../shared/types/progression';
import { EXTRA_COVER_IDS, EXTRA_FRAME_IDS } from './cosmeticAssets';
export function localized(value: LocalizedText | undefined, language: string, topicName?: string | null) {
  const text = value?.[language.startsWith('uz') ? 'uz' : 'en'] || value?.en || '';
  return text.replace(/\{\{?\s*(?:topic|Topic|topicName)\s*\}?\}/g, topicName || '');
}
export function number(value: number, language: string) { return new Intl.NumberFormat(language.startsWith('uz') ? 'uz-UZ' : 'en-US').format(value); }
export const safeFrameId = (id?: string | null) => seasonCosmeticById(id)?.kind === 'frame' ? id! : ['coral_outline', 'laurel', 'scholar', 'centennial', ...EXTRA_FRAME_IDS].includes(id || '') ? id! : null;
export const safeCoverId = (id?: string | null) => seasonCosmeticById(id)?.kind === 'cover' ? id! : ['constellation', 'open_library', 'night_library', ...EXTRA_COVER_IDS].includes(id || '') ? id! : null;

/** Catalogue names are shared by tiers; the exact threshold distinguishes saved awards. */
export function achievementLabel(item: AchievementDefinition, language: string) {
  const name = localized(item.name, language);
  return item.family === 'first_completion' || item.family === 'tournament_debut' ? name : name + ' · ' + number(item.threshold, language);
}

/** The same catalogue ordering drives collection, profile, preview and reveal artwork. */
export function achievementTier(item: Pick<AchievementDefinition, 'id' | 'family'>, definitions: AchievementDefinition[] = []) {
  const tiers = definitions.filter(value => value.family === item.family).sort((a, b) => a.threshold - b.threshold);
  return Math.max(1, tiers.findIndex(value => value.id === item.id) + 1);
}

/** A recreated route key must never inherit the archived topic's experience. */
export function resolveTopicProgress(items: TopicProgress[], topicId: string, databaseId?: string) {
  if (databaseId) return items.find(item => item.topicId === databaseId);
  return items.find(item => item.topicId === topicId) || items.find(item => !item.archived && item.categoryKey === topicId);
}
