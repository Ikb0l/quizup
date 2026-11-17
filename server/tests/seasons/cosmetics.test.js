const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { SEASON_COSMETICS, SEASON_COSMETIC_THEMES, seasonCosmeticDefinition } = require('../../build/shared/season-cosmetics.js');
const { createDefaultSeasonRules, validateSeasonRules, isSeasonCosmeticAsset } = require('../../build/shared/seasons.js');
const { getPermanentSeasonIdentity } = require('../../build/main/progression/season-identity.js');

test('all 70 installed cosmetics validate with English/Uzbek names and type-specific local artwork', () => {
  assert.equal(SEASON_COSMETICS.length, 70);
  assert.equal(new Set(SEASON_COSMETICS.map(item => item.id)).size, 70);
  assert.deepEqual(['title','frame','cover'].map(kind => SEASON_COSMETICS.filter(item => item.kind === kind).length), [30,20,20]);
  for (const theme of SEASON_COSMETIC_THEMES) {
    const themed = SEASON_COSMETICS.filter(item => item.theme === theme.id);
    assert.equal(themed.length, 7);
    assert.deepEqual(themed.filter(item => item.kind === 'title').map(item => item.tier), ['apprentice','scholar','luminary']);
  }
  const rules = createDefaultSeasonRules(1900000000000);
  rules.topics = [{id:'00000000-0000-4000-8000-000000000001',key:'fixture',label:{en:'Fixture',uz:'Sinov'},revision:1}];
  rules.rewards = SEASON_COSMETICS.map(seasonCosmeticDefinition);
  assert.deepEqual(validateSeasonRules(rules), []);
  for (const item of rules.rewards) {
    assert.equal(isSeasonCosmeticAsset(item.kind, item.asset), true);
    for (const kind of ['title','frame','cover'].filter(kind => kind !== item.kind)) assert.equal(isSeasonCosmeticAsset(kind,item.asset),false);
    for (const lang of ['en','uz']) assert.ok(item.name[lang] && item.description[lang]);
  }
  for (const asset of ['https://example.test/frame.svg','/assets/seasons/unknown.svg','/assets/seasons/../frame.svg','/assets/seasons/season_solar_frame.svg#motion']) assert.equal(isSeasonCosmeticAsset('frame',asset),false);
  assert.equal(isSeasonCosmeticAsset('title',null),true);
  assert.equal(isSeasonCosmeticAsset('frame','/assets/progression/laurel.svg'),true);
});

test('installed SVGs are distinct, bounded, inert and identical in both shipped apps', () => {
  const hashes = new Set(); let total = 0;
  for (const item of SEASON_COSMETICS) {
    const player = fs.readFileSync(path.resolve(__dirname,'../../../client/public'+item.asset));
    const admin = fs.readFileSync(path.resolve(__dirname,'../../../admin/public'+item.asset));
    assert.deepEqual(player,admin); assert.ok(player.length < 40000, item.id + ' exceeds SVG budget'); total += player.length;
    const source = player.toString(); hashes.add(crypto.createHash('sha256').update(player).digest('hex'));
    assert.match(source,/prefers-reduced-motion:no-preference/); assert.match(source,/svg:target/);
    assert.doesNotMatch(source,/<(?:script|foreignObject|image)\b|\bon\w+=|\bhref=/i);
    // Frame motion is bounded by visibility/preferences in the shared renderer.
    // Titles and cover scenes retain their finite SVG choreography.
    if (item.kind !== 'frame') assert.doesNotMatch(source.match(/<style>([\s\S]*?)<\/style>/)[1], /\binfinite\b/i);

    assert.match(source, item.kind === 'cover' ? /viewBox="0 0 1200 480"/ : /viewBox="0 0 320 320"/);
  }
  assert.equal(hashes.size,70); assert.ok(total < 1300000, 'Entire catalogue stays under 1.3 MB of SVG');
});

test('permanent inventory resolves renderer assets while preserving immutable seasonal ownership', () => {
  const definitions = SEASON_COSMETICS.map(item => ({seasonId:'season-1',seasonNumber:1,instanceId:'season:season-1:custom_'+item.id+':v1',definition:{...seasonCosmeticDefinition(item),id:'custom_'+item.id}}));
  const selections = {titleId:definitions[0].instanceId,frameId:definitions[1].instanceId,coverId:definitions[3].instanceId};
  const nk = {sqlQuery(sql) { return sql.includes('to_regprocedure') ? [{ready:true}] : [{result:{rewards:definitions,selections,preferences:null}}]; }};
  const result = getPermanentSeasonIdentity(nk,'player');
  assert.equal(result.rewards.length,70);
  result.rewards.forEach((item,i) => { assert.equal(item.id,SEASON_COSMETICS[i].id); assert.equal(item.instanceId,definitions[i].instanceId); assert.equal(item.permanent,true); assert.equal(item.owned,true); assert.equal(item.asset,SEASON_COSMETICS[i].asset); });
  assert.deepEqual(result.rewards.filter(item=>item.equipped).map(item=>item.kind),['title','frame','cover']);
  definitions[0].definition.kind='frame';
  assert.throws(()=>getPermanentSeasonIdentity(nk,'player'),/INVALID_SEASON_COSMETIC_ASSET/);
});
