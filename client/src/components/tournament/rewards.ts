export interface TournamentRewardDisplay {
  placement: string;
  mmrBonus: number;
  competitionPoints?: number;
  coins: number;
  badge: string | null;
  order: number;
}

export function getTournamentRewardEntries(rewards: Record<string, unknown> | null | undefined): TournamentRewardDisplay[] {
  return Object.entries(rewards || {}).flatMap(([placement, value]) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
    const entry = value as Record<string, unknown>;
    const positiveInteger = (input: unknown) => {
      const number = Math.floor(Number(input));
      return Number.isFinite(number) && number > 0 ? number : 0;
    };
    const mmrBonus = positiveInteger(entry.mmr_bonus);
    const coins = positiveInteger(entry.coins);
    const competitionPoints = positiveInteger(entry.competition_points);
    const badge = typeof entry.badge === 'string' ? entry.badge.trim() || null : null;
    if (!mmrBonus && !coins && !badge && !competitionPoints) return [];
    const ordinal = placement.match(/^(\d+)(?:st|nd|rd|th)?$/)?.[1];
    const top = placement.match(/^top(\d+)$/)?.[1];
    return [{ placement, mmrBonus, coins, badge, ...(competitionPoints?{competitionPoints}:{}), order: ordinal ? Number(ordinal) : top ? Number(top) : Infinity }];
  }).sort((a, b) => a.order - b.order);
}
