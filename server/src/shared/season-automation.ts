import { SEASON_COSMETICS, SEASON_COSMETIC_THEMES, seasonCosmeticDefinition, type InstalledSeasonCosmetic } from './season-cosmetics';
import { createDefaultSeasonRules, type SeasonRules, type SeasonRewardRule } from './seasons';
import { type ChampionshipConfig, createDefaultChampionshipConfig, createDefaultOnlineChampionshipSettings } from './championship';

export type SeasonRewardMode = 'automatic' | 'theme' | 'custom';

/** The same eligibility contract is used by the library, setup and database catalogue. */
export function cosmeticLibraryRule(item: InstalledSeasonCosmetic, rules: SeasonRules): SeasonRewardRule {
  var base = { id: item.id + '_rule', family: item.id, rewardId: item.id };
  if (item.tier === 'luminary') return { ...base, basis: 'placement', maximumPlace: 3 };
  if (item.tier === 'scholar') return { ...base, basis: 'participation', minimumGames: rules.qualification.games, minimumOpponents: rules.qualification.opponents };
  if (item.id.endsWith('_crest') || item.id.endsWith('_realm')) return { ...base, basis: 'placement', maximumPlace: item.kind === 'frame' ? 10 : 3 };
  var games = Math.min(item.kind === 'title' ? 5 : item.kind === 'frame' ? 10 : rules.qualification.games, rules.qualification.games);
  return { ...base, basis: 'participation', minimumGames: games, minimumOpponents: Math.min(item.kind === 'title' ? 2 : item.kind === 'frame' ? 3 : rules.qualification.opponents, rules.qualification.opponents, games) };
}

export function seasonThemePack(rules: SeasonRules, theme: string): Pick<SeasonRules, 'rewards' | 'rewardRules'> {
  var items = SEASON_COSMETICS.filter(function(item) { return item.theme === theme; });
  if (!items.length) throw new Error('Unknown season reward theme');
  return { rewards: items.map(seasonCosmeticDefinition), rewardRules: items.map(function(item) { return cosmeticLibraryRule(item, rules); }) };
}

export function seasonAutomationCatalogue() {
  return SEASON_COSMETIC_THEMES.map(function(theme, index) {
    return { id: theme.id, name: theme.name, position: index, items: SEASON_COSMETICS.filter(function(item) { return item.theme === theme.id; }).map(function(item) {
      return { ...seasonCosmeticDefinition(item), tier: item.tier };
    }) };
  });
}

export function createSeasonSetupRules(nowMs: number = Date.now()): SeasonRules {
  var rules = createDefaultSeasonRules(nowMs);
  return { ...rules, name: { en: 'Monthly challenge', uz: 'Oylik bellashuv' },
    description: { en: 'A month of ranked play, personal milestones and permanent rewards.', uz: 'Bir oy davomida reytingli o‘yinlar, shaxsiy marralar va doimiy mukofotlar.' },
    endsAtMs: rules.startsAtMs + 30 * 86400000, notifications: { start: true, results: true, rewards: true } };
}

export function createSeasonFinalConfig(rules: SeasonRules, capacity = 32): ChampionshipConfig {
  var eventStart = rules.endsAtMs + 7 * 86400000;
  return { ...createDefaultChampionshipConfig(), delivery: 'online', capacity: capacity, online: createDefaultOnlineChampionshipSettings(capacity, rules.timezone),
    title: { en: (rules.name.en + ' finals').slice(0, 100), uz: (rules.name.uz + ' finali').slice(0, 100) },
    description: { en: 'The highest-ranked eligible students compete in an online championship.', uz: 'Talablarni bajargan eng yuqori reytingli ishtirokchilar onlayn finalda bellashadi.' },
    eventStartsAtMs: eventStart, eventEndsAtMs: null, timezone: rules.timezone, rsvpDeadlineMs: eventStart - 3 * 86400000,
    attendanceInstructions: { en: 'Accept your invitation and open the tournament before its scheduled start. Stay connected between rounds.', uz: 'Taklifni qabul qiling va belgilangan vaqtdan oldin turnirni oching. Raundlar orasida aloqada qoling.' },
    rules: { en: 'Qualification uses the finalized season standings. Accept your invitation before the deadline. The online bracket determines the champion; empty places receive byes. Games do not change season rating.', uz: 'Yo‘llanmalar mavsumning yakuniy reyting jadvali asosida beriladi. Taklifni muddatidan oldin qabul qiling. G‘olib onlayn turnirda aniqlanadi. Bo‘sh o‘rinlar avtomatik o‘tish beradi. O‘yinlar mavsum reytingini o‘zgartirmaydi.' } };
}
