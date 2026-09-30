export interface RankedConductPolicy {
  version: 2;
  reconnectSeconds: number;
  totalDisconnectSeconds: number;
  incidentWindowDays: number;
  cooldownMinutes: number[];
  afkWarningQuestions: number;
  afkForfeitQuestions: number;
  afkAnswerSeconds: number;
}

export const DEFAULT_CONDUCT_POLICY: RankedConductPolicy = {
  version: 2, reconnectSeconds: 60, totalDisconnectSeconds: 90, incidentWindowDays: 7,
  cooldownMinutes: [5, 15, 60, 360, 1440], afkWarningQuestions: 2, afkForfeitQuestions: 3, afkAnswerSeconds: 60,
};

export function conductPolicyErrors(policy: RankedConductPolicy): Record<string, string> {
  const errors: Record<string, string> = {};
  const limits = { reconnectSeconds: [15, 120], totalDisconnectSeconds: [30, 300], incidentWindowDays: [1, 30],
    afkWarningQuestions: [1, 5], afkForfeitQuestions: [2, 10], afkAnswerSeconds: [30, 180] } as const;
  for (const key of Object.keys(limits) as (keyof typeof limits)[]) {
    const [min, max] = limits[key];
    if (!Number.isSafeInteger(policy[key]) || policy[key] < min || policy[key] > max) {
      errors[key] = `Enter a whole number from ${min} to ${max}.`;
    }
  }
  if (!errors.totalDisconnectSeconds && policy.totalDisconnectSeconds < policy.reconnectSeconds) {
    errors.totalDisconnectSeconds = 'The total allowance must be at least as long as one reconnect window.';
  }
  if (!errors.afkForfeitQuestions && policy.afkForfeitQuestions <= policy.afkWarningQuestions) {
    errors.afkForfeitQuestions = 'The forfeit threshold must be higher than the warning threshold.';
  }
  policy.cooldownMinutes.forEach((minutes, index) => {
    if (!Number.isSafeInteger(minutes) || minutes < 1 || minutes > 10080) {
      errors[`cooldown-${index}`] = 'Choose a duration from 1 minute to 7 days, in whole minutes.';
    } else if (index > 0 && minutes < policy.cooldownMinutes[index - 1]) {
      errors[`cooldown-${index}`] = 'This duration must be at least as long as the previous penalty.';
    }
  });
  return errors;
}

export function readableMinutes(minutes: number): string {
  if (!Number.isSafeInteger(minutes) || minutes <= 0) return '—';
  const days = Math.floor(minutes / 1440), hours = Math.floor(minutes % 1440 / 60), rest = minutes % 60;
  return [[days, 'day'], [hours, 'hour'], [rest, 'minute']]
    .filter(([count]) => Number(count) > 0).map(([count, unit]) => `${count} ${unit}${count === 1 ? '' : 's'}`).join(' ');
}
