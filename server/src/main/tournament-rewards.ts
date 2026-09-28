export interface TournamentRewardDefinition {
  mmr_bonus?: number;
  competition_points?: number;
  coins?: number;
  badge?: string;
}

// These are the reward fields consumed by distributeTournamentRewards. Keep
// legacy coin/badge obligations visible and round-trippable when an event is
// edited; new events still use the rating-only defaults supplied by the caller.
export function sanitizeTournamentRewards(rewards: any): {[key: string]: TournamentRewardDefinition} {
  if (!rewards || typeof rewards !== 'object' || Array.isArray(rewards)) return {};
  var sanitized: {[key: string]: TournamentRewardDefinition} = {};
  Object.keys(rewards).forEach(function(placement) {
    var input = rewards[placement];
    var output: TournamentRewardDefinition = {};
    if (input && typeof input === 'object' && !Array.isArray(input)) {
      var mmr = Math.floor(Number(input.mmr_bonus));
      var coins = Math.floor(Number(input.coins));
      var points = Math.floor(Number(input.competition_points));
      if (Number.isFinite(points) && points > 0 && points <= 1000000) output.competition_points = points;
      if (Number.isFinite(mmr) && mmr > 0) output.mmr_bonus = mmr;
      if (Number.isFinite(coins) && coins > 0) output.coins = coins;
      if (typeof input.badge === 'string' && input.badge.trim()) output.badge = input.badge.trim();
    }
    // Define the own property without invoking Object.prototype.__proto__.
    Object.defineProperty(sanitized, placement, { value: output, enumerable: true, writable: true, configurable: true });
  });
  return sanitized;
}
