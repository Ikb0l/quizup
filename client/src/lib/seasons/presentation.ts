import { seasonCosmeticByAsset } from '../../../../server/src/shared/season-cosmetics';
import type { SeasonLocalized, SeasonOverview, SeasonRank, SeasonRewardRule, SeasonRules, SeasonStanding } from '../../shared/types/seasons';
import type { TFunction } from 'i18next';
export const seasonText = (value: SeasonLocalized | undefined | null, language: string) => value?.[language.startsWith('uz') ? 'uz' : 'en'] || value?.en || '';
export const seasonNumber = (value: number, language: string) => new Intl.NumberFormat(language.startsWith('uz') ? 'uz-UZ' : 'en-US').format(value);
export const seasonWasCancelled = (overview: SeasonOverview | null | undefined) => overview?.state === 'cancelled' || !!overview?.season?.cancellationReason;
export const seasonHasFinalOutcome = (overview: SeasonOverview | null | undefined) => !!overview?.season && !seasonWasCancelled(overview) && overview.season.outcomeRevision > 0 && ['finalized', 'archived'].includes(overview.state);
export function seasonQualificationHint(t: TFunction, games: number, opponents: number, language: string) {
  const gamesLeft = Math.max(0, games), opponentsLeft = Math.max(0, opponents);
  const key = gamesLeft && opponentsLeft ? 'season.qualificationHint' : gamesLeft ? 'season.qualificationGamesHint' : opponentsLeft ? 'season.qualificationOpponentsHint' : 'season.qualificationMet';
  return t(key, {
    games: t('season.gamesRemaining', { count: gamesLeft, value: seasonNumber(gamesLeft, language) }),
    opponents: t('season.opponentsRemaining', { count: opponentsLeft, value: seasonNumber(opponentsLeft, language) }),
  });
}
export function seasonDate(ms: number | null | undefined, language: string, timezone?: string) {
  if (ms == null || !Number.isFinite(ms)) return '—';
  // Numeric Uzbek months remain readable on embedded browsers with incomplete ICU month names.
  try { return new Intl.DateTimeFormat(language.startsWith('uz') ? 'uz-UZ' : 'en-GB', { day: 'numeric', month: language.startsWith('uz') ? 'numeric' : 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', ...(timezone ? { timeZone: timezone, timeZoneName: 'short' } : {}) }).format(ms); }
  catch { return new Date(ms).toLocaleString(); }
}
export const seasonRank = (rules: SeasonRules | null | undefined, rating: number | null | undefined): SeasonRank | undefined => rating == null ? undefined : rules?.ranks.filter(rank => rank.minimumRating <= rating).at(-1);
export function rewardRequirementMet(rule: SeasonRewardRule, own: SeasonStanding | null, rules: SeasonRules) {
  if (!own || own.eligibility !== 'eligible') return false;
  if (rule.basis === 'participation') return own.qualifyingGames >= (rule.minimumGames ?? Infinity) && own.distinctOpponents >= (rule.minimumOpponents ?? Infinity);
  if (rule.basis === 'earned_tier') return own.qualified && own.earnedPeakRating != null && own.earnedPeakRating >= (rule.minimumRating ?? Infinity);
  return own.qualified && own.place != null && own.place <= (rule.maximumPlace ?? 0) && rules.minimumPlacementField > 0;
}
/** Published assets select installed renderers; arbitrary season IDs are never asset paths. */
export function seasonCosmeticId(asset: string | null): string | null {
  return seasonCosmeticByAsset(asset)?.id || /^\/assets\/progression\/(coral_outline|laurel|scholar|centennial|constellation|open_library|night_library)\.svg$/.exec(asset || '')?.[1] || null;
}
export function readSeasonRoute() {
  const parts = window.location.hash.split('?')[0].split('/');
  let id: string | null = null;
  try { if (parts[1] === 'season' && parts[2] && parts[2] !== 'history') id = decodeURIComponent(parts[2]); } catch { id = 'invalid'; }
  const query = new URLSearchParams(window.location.hash.split('?')[1]);
  const tab = ['overview', 'standings', 'rewards', 'championship'].includes(query.get('tab') || '') ? query.get('tab') as 'overview' | 'standings' | 'rewards' | 'championship' : 'overview';
  return { id, history: parts[1] === 'season' && parts[2] === 'history', tab, view: query.get('view') === 'nearby' ? 'nearby' as const : 'top' as const };
}
export function openSeasonRoute(id?: string | null, history = false, tab?: 'championship') {
  window.history.pushState({ ...window.history.state, discoveryNavigation: true }, '', '#/season' + (history ? '/history' : id ? '/' + encodeURIComponent(id) : '') + (!history && tab ? '?tab=' + tab : ''));
  window.dispatchEvent(new PopStateEvent('popstate'));
}
export function seasonStartParam(value: string): string | null {
  return /^(?:s_|season:)([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/i.exec(value)?.[1] || null;
}
