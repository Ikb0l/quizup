const test = require('node:test');
const assert = require('node:assert/strict');
const {loadTs} = require('./load-ts.cjs');
const exportsObject = loadTs(require.resolve('../src/components/progression/presentation.ts'));
const cosmeticExports = loadTs(require.resolve('../src/components/progression/cosmeticAssets.ts'));
const { resolveTopicProgress, localized, achievementLabel, safeFrameId, safeCoverId } = exportsObject;
test('recreated category keys use their current UUID and cannot inherit archived topic experience', () => {
  const old = { topicId: 'old-uuid', categoryKey: 'grammar', archived: true, progress: { xp: 9999 } };
  const current = { topicId: 'new-uuid', categoryKey: 'grammar', archived: false, progress: { xp: 120 } };
  assert.equal(resolveTopicProgress([old], 'grammar', 'new-uuid'), undefined);
  assert.equal(resolveTopicProgress([old, current], 'grammar', 'new-uuid'), current);
  assert.equal(resolveTopicProgress([old], 'grammar'), undefined);
  assert.equal(resolveTopicProgress([old], 'old-uuid'), old, 'Explicit archived identity remains inspectable');
});
test('topic templates preserve names, achievement tiers stay distinct and cosmetic assets are allowlisted', () => {
  assert.equal(localized({ en: '{Topic} Explorer', uz: '{topic} tadqiqotchisi' }, 'uz', 'Grammatika'), 'Grammatika tadqiqotchisi');
  assert.notEqual(achievementLabel({ family: 'completed_sessions', threshold: 10, name: { en: 'Regular Learner' } }, 'en'), achievementLabel({ family: 'completed_sessions', threshold: 50, name: { en: 'Regular Learner' } }, 'en'));
  assert.equal(safeFrameId('coral_outline'), 'coral_outline'); assert.equal(safeCoverId('night_library'), 'night_library');
  assert.equal(safeFrameId('https://example.invalid/frame.svg'), null); assert.equal(safeCoverId('../outside'), null);
});

test('achievement artwork tiers use the full catalogue without mutating its order', () => {
  const definitions = [
    { id: 'sessions_50', family: 'sessions', threshold: 50 },
    { id: 'wins_1', family: 'wins', threshold: 1 },
    { id: 'sessions_10', family: 'sessions', threshold: 10 },
    { id: 'sessions_100', family: 'sessions', threshold: 100 },
  ];
  const before = structuredClone(definitions);
  assert.equal(exportsObject.achievementTier(definitions[0], definitions), 2);
  assert.equal(exportsObject.achievementTier(definitions[3], definitions), 3);
  assert.equal(exportsObject.achievementTier({ id: 'unknown', family: 'sessions' }, definitions), 1);
  assert.deepEqual(definitions, before);
});

const awardExports = loadTs(require.resolve('../src/components/progression/awardPresentation.ts'));
test('unconfirmed results cannot reveal awards, and confirmed awards are distinct and ordered by tier', () => {
  const catalogue = { achievements: [10, 50].map(threshold => ({ id: 'sessions_' + threshold, family: 'sessions', threshold, name: { en: 'Learner', uz: 'O‘rganuvchi' } })), rewards: [{ id: 'explorer', kind: 'title', name: { en: '{Topic} Explorer', uz: '{Topic} bilimdoni' } }] };
  const receipt = { status: 'pending', completedAt: '2026-10-02T00:00:00Z', topics: [{ topicId: 'topic', name: 'Grammar' }], unlocks: [{ kind: 'title', id: 'explorer:topic' }, { kind: 'achievement', id: 'sessions_10' }, { kind: 'achievement', id: 'sessions_50' }, { kind: 'achievement', id: 'sessions_50' }, { kind: 'achievement', id: 'unknown' }] };
  assert.equal(awardExports.presentReceiptAwards(receipt, catalogue).length, 0);
  receipt.status = 'applied';
  const awards = awardExports.presentReceiptAwards(receipt, catalogue);
  assert.deepEqual(Array.from(awards, item => item.id), ['sessions_50', 'sessions_10', 'explorer:topic']);
  assert.equal(awards[0].tier, 2);
  assert.equal(awardExports.presentedAwardLabel(awards[2], 'en'), 'Grammar Explorer');
  assert.equal(awardExports.presentReceiptAwards(receipt, null).length, 0);
});

test('all new local frame and cover IDs resolve and cross-kind paths are rejected', () => {
  for (const id of cosmeticExports.EXTRA_FRAME_IDS) { assert.equal(safeFrameId(id), id); assert.equal(safeCoverId(id), null); }
  for (const id of cosmeticExports.EXTRA_COVER_IDS) { assert.equal(safeCoverId(id), id); assert.equal(safeFrameId(id), null); }
});
