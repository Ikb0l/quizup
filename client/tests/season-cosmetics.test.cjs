const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {loadTs} = require('./load-ts.cjs');
const {SEASON_COSMETICS} = loadTs(require.resolve('../../server/src/shared/season-cosmetics.ts'));
const {safeFrameId,safeCoverId} = loadTs(require.resolve('../src/components/progression/presentation.ts'));
const {seasonCosmeticId} = loadTs(require.resolve('../src/lib/seasons/presentation.ts'));
const {progressionCoverSource,progressionCoverSrcSet} = loadTs(require.resolve('../src/components/progression/assets.ts'));

test('all installed seasonal assets resolve consistently in season previews and profile cosmetics', () => {
  for (const item of SEASON_COSMETICS) {
    assert.equal(seasonCosmeticId(item.asset),item.id);
    assert.equal(safeFrameId(item.id),item.kind === 'frame' ? item.id : null);
    assert.equal(safeCoverId(item.id),item.kind === 'cover' ? item.id : null);
    if (item.kind === 'cover') {
      assert.equal(progressionCoverSource(item.id),'/assets/worlds/'+item.id+'-1536.webp');
      for(const size of ['768','1536','original']) assert.ok(fs.statSync(path.resolve(__dirname,'../public/assets/worlds/'+item.id+'-'+size+'.webp')).size > 1000);
      assert.equal(progressionCoverSrcSet(item.id),`/assets/worlds/${item.id}-768.webp 768w, /assets/worlds/${item.id}-1536.webp 1536w`);
      assert.ok(fs.existsSync(path.resolve(__dirname,'../public'+item.asset)), 'vector fallback remains installed');
    }
  }
  assert.equal(safeFrameId('season:arbitrary-instance'),null);
  assert.equal(safeCoverId('season_unknown_vista'),null);
  assert.equal(seasonCosmeticId('/assets/seasons/../season_solar_frame.svg'),null);
});

test('all 70 confirmed grants reveal their artwork while preserving immutable equip identity', () => {
  const {presentSeasonReward} = loadTs(require.resolve('../src/components/progression/awardPresentation.ts'));
  const {seasonCosmeticDefinition} = loadTs(require.resolve('../../server/src/shared/season-cosmetics.ts'));
  for(const item of SEASON_COSMETICS) {
    const reward={instanceId:'season:immutable:'+item.id+':v1',definition:seasonCosmeticDefinition(item),state:'granted',grantedAtMs:1900000000000};
    const award=presentSeasonReward(reward); assert.equal(award.id,reward.instanceId); assert.equal(award.reward.id,item.id); assert.equal(award.kind,item.kind);
    assert.equal(award.tier,item.tier==='luminary'?3:item.tier==='scholar'?2:1);
    for(const state of ['pending','review','revoked','locked']) assert.equal(presentSeasonReward({...reward,state}),null);
    assert.equal(presentSeasonReward({...reward,grantedAtMs:null}),null);
  }
});
