import { expect, it } from 'vitest';
import { conductPolicyErrors, DEFAULT_CONDUCT_POLICY, readableMinutes } from './conductPolicy';

it('accepts server defaults and exposes helpful errors for unsafe threshold combinations', () => {
  expect(conductPolicyErrors(DEFAULT_CONDUCT_POLICY)).toEqual({});
  const errors = conductPolicyErrors({ ...DEFAULT_CONDUCT_POLICY, reconnectSeconds: 120, totalDisconnectSeconds: 90,
    afkForfeitQuestions: 2, cooldownMinutes: [5, 4, 60, 360, 1440] });
  expect(errors.totalDisconnectSeconds).toMatch(/at least as long/);
  expect(errors.afkForfeitQuestions).toMatch(/higher than/);
  expect(errors['cooldown-1']).toMatch(/previous penalty/);
});
it.each([NaN, -1, 0, 1.5, 10081])('rejects invalid cooldown duration %s', value => {
  expect(conductPolicyErrors({ ...DEFAULT_CONDUCT_POLICY, cooldownMinutes: [5, 15, 60, 360, value] })['cooldown-4']).toBeTruthy();
});
it.each([[5, '5 minutes'], [60, '1 hour'], [90, '1 hour 30 minutes'], [360, '6 hours'], [1440, '1 day'], [1501, '1 day 1 hour 1 minute']])(
  'formats %s minutes as %s', (minutes, label) => expect(readableMinutes(Number(minutes))).toBe(label),
);
