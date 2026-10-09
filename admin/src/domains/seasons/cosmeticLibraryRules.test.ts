import { expect, it } from 'vitest';
import { SEASON_COSMETICS, SEASON_COSMETIC_THEMES } from '../../../../server/src/shared/season-cosmetics';
import { createDefaultSeasonRules, validateSeasonRules } from '../../../../server/src/shared/seasons';
import { addSeasonCosmetics, seasonalParticipationPack } from './cosmeticLibraryRules';

it('adds seven editable theme rewards without changing existing definitions or duplicating identities', () => {
  const rules = createDefaultSeasonRules();
  Object.assign(rules,seasonalParticipationPack(rules));
  const before = structuredClone(rules);
  const pack = addSeasonCosmetics(rules,SEASON_COSMETICS.filter(item=>item.theme === 'solar'));
  expect(rules).toEqual(before);
  expect(pack.rewards).toHaveLength(7); expect(pack.rewardRules).toHaveLength(7);
  expect(pack.rewardRules.map(rule=>rule.basis)).toEqual(['participation','participation','participation','placement','placement','participation','placement']);
  expect(pack.rewardRules.filter(rule=>rule.basis === 'placement').map(rule=>rule.maximumPlace)).toEqual([10,3,3]);
  expect(new Set(pack.rewardRules.map(rule=>rule.family)).size).toBe(7);
  expect(addSeasonCosmetics({...rules,...pack},SEASON_COSMETICS.filter(item=>item.theme === 'solar'))).toEqual(pack);
});

it('every theme remains valid at short and standard qualification targets', () => {
  for (const theme of SEASON_COSMETIC_THEMES) for (const games of [1,20]) {
    const rules = createDefaultSeasonRules(); rules.qualification.games=games; rules.qualification.opponents=Math.min(games,5);
    Object.assign(rules,addSeasonCosmetics(rules,SEASON_COSMETICS.filter(item=>item.theme === theme.id)));
    expect(validateSeasonRules(rules).filter(issue=>issue.path!=='topics')).toEqual([]);
  }
});

it('keeps user-edited matching identities and avoids colliding rule IDs', () => {
  const rules=createDefaultSeasonRules(),item=SEASON_COSMETICS[0];
  rules.rewardRules=[{id:item.id+'_rule',family:'existing',rewardId:'other',basis:'participation',minimumGames:1,minimumOpponents:1}];
  const pack=addSeasonCosmetics(rules,[item]);
  expect(pack.rewardRules[1].id).toBe(item.id+'_rule_2');
  pack.rewards[0].name.en='Custom promised title';
  expect(addSeasonCosmetics({...rules,...pack},[item]).rewards[0].name.en).toBe('Custom promised title');
});
