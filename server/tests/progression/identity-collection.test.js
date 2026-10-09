const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { INITIAL_PROGRESSION_CATALOGUE, validateProgressionCatalogue } = require('../../build/main/progression/catalogue.js');
const { expandIdentityCatalogue, IDENTITY_EXPANSION } = require('../../build/main/progression/identityExpansion.js');

test('identity expansion preserves every existing reward, threshold and earning rule', () => {
  const before = structuredClone(INITIAL_PROGRESSION_CATALOGUE);
  const expanded = expandIdentityCatalogue(INITIAL_PROGRESSION_CATALOGUE);
  assert.deepEqual(INITIAL_PROGRESSION_CATALOGUE, before);
  assert.deepEqual(expanded.rules, before.rules);
  assert.deepEqual(expanded.overallThresholds, before.overallThresholds);
  assert.deepEqual(expanded.topicThresholds, before.topicThresholds);
  assert.deepEqual(expanded.achievements, before.achievements);
  assert.deepEqual(expanded.rewards.slice(0, before.rewards.length), before.rewards);
  for (const milestone of before.milestones) {
    const current = expanded.milestones.find(m => m.scope === milestone.scope && m.level === milestone.level);
    for (const id of milestone.rewardIds) assert.ok(current.rewardIds.includes(id));
  }
  assert.equal(validateProgressionCatalogue(structuredClone(expanded), expanded).version, 'identity-v2');
});

test('all 24 new cosmetics have unique local artwork and reachable server milestones', () => {
  const expanded = expandIdentityCatalogue(INITIAL_PROGRESSION_CATALOGUE);
  assert.equal(expanded.rewards.filter(r => r.kind === 'frame').length, 16);
  assert.equal(expanded.rewards.filter(r => r.kind === 'cover').length, 15);
  assert.equal(new Set(expanded.rewards.map(r => r.id)).size, expanded.rewards.length);
  for (const item of IDENTITY_EXPANSION) {
    assert.ok(item.level >= 2 && item.level <= expanded.overallThresholds.length);
    const grants = expanded.milestones.filter(m => m.rewardIds.includes(item.id));
    assert.equal(grants.length, 1);
    assert.equal(grants[0].scope, 'overall');
    assert.equal(grants[0].level, item.level);
    assert.ok(!('level' in expanded.rewards.find(r => r.id === item.id)));
    assert.match(item.requirement.en, new RegExp(`level ${item.level}\\.`));
    const art = fs.readFileSync(path.join(__dirname, '../../../client/public', item.asset), 'utf8');
    assert.match(art, /<svg[^>]+viewBox=/);
    assert.doesNotMatch(art, /<script|<foreignObject|onload=|https?:\/\/(?!www\.w3\.org)|<animate/i);
    assert.ok(Buffer.byteLength(art) < 25000);
  }
});
