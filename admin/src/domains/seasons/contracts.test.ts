import { describe, expect, it } from 'vitest';
import { seasonDetailSchema, seasonRulesSchema, validateDraft } from './contracts';
import { fixtureDetail, fixtureRules } from './fixtures.test-support';
import { seasonSeedRating } from '../../../../server/src/shared/seasons';
describe('season admin contract', () => {
  it('round trips all persisted rules without replacing fields with defaults', () => { const rules = fixtureRules(); rules.seed = { mode: 'soft', base: 1234, floor: 200, ceiling: 8000, carryBps: 7500 }; rules.ranks[0].minimumRating = 200; expect(seasonRulesSchema.parse(JSON.parse(JSON.stringify(rules)))).toEqual(rules); expect(validateDraft(rules)).toEqual([]); expect(seasonSeedRating(1500,rules.seed)).toBe(1433); });
  it('rejects missing operational metrics and unknown rule fields', () => { const detail = fixtureDetail(); const { metrics: omitted, ...incomplete } = detail; expect(omitted).toBeTruthy(); expect(() => seasonDetailSchema.parse(incomplete)).toThrow(); expect(() => seasonRulesSchema.parse({ ...detail.rules, globalReset: true })).toThrow(); });
  it('validates real ranges, locales, timezone, qualification and reward coverage', () => { const rules = fixtureRules(); rules.name.uz = ''; rules.timezone = 'Not/A_Zone'; rules.qualification.opponents = rules.qualification.games + 1; rules.rewardRules = [{ id: 'gift', basis: 'participation', family: 'frame', rewardId: 'missing', minimumGames: 201, minimumOpponents: 20 }]; const paths = validateDraft(rules).map(i => i.path); expect(paths).toContain('name.uz'); expect(paths).toContain('timezone'); expect(paths).toContain('qualification.opponents'); expect(paths).toContain('rewardRules.0.rewardId'); expect(paths).toContain('rewardRules.0.minimumGames'); });
});
