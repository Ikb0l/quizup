const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {loadTs} = require('./load-ts.cjs');
const exportsFor = file => loadTs(path.join(__dirname,file));
const presentation = exportsFor('../src/lib/seasons/presentation.ts');
const rules = { minimumPlacementField: 10, ranks: [{ id: 'bronze', minimumRating: 0 }, { id: 'gold', minimumRating: 1400 }] };
test('Telegram season links resolve one validated season without consuming other app links', () => {
  const id = '11111111-1111-4111-8111-111111111111';
  assert.equal(presentation.seasonStartParam('s_' + id), id);
  assert.equal(presentation.seasonStartParam('season:' + id), id);
  for (const value of ['s_invalid', 's_' + id + '/history', 's_' + id + '?tab=championship', 't_' + id, 'sc_' + id, '']) {
    assert.equal(presentation.seasonStartParam(value), null);
  }
});
test('archived cancellation keeps its disposition and never promises a final outcome', () => {
  const archived = { state: 'archived', season: { outcomeRevision: 0, cancellationReason: 'Competition cancelled' } };
  assert.equal(presentation.seasonWasCancelled(archived), true);
  assert.equal(presentation.seasonHasFinalOutcome(archived), false);
  assert.equal(presentation.seasonHasFinalOutcome({ state: 'finalized', season: { outcomeRevision: 0, cancellationReason: null } }), false);
  assert.equal(presentation.seasonHasFinalOutcome({ ...archived, season: { outcomeRevision: 1, cancellationReason: null } }), true);
  assert.equal(presentation.seasonHasFinalOutcome(null), false);
});
test('earned tier requires a valid earned peak and qualification, never the starting rating alone', () => {
  const rule = { basis: 'earned_tier', minimumRating: 1400 };
  assert.equal(presentation.rewardRequirementMet(rule, { rating: 1600, earnedPeakRating: null, qualified: true, eligibility: 'eligible' }, rules), false);
  assert.equal(presentation.rewardRequirementMet(rule, { rating: 1300, earnedPeakRating: 1500, qualified: true, eligibility: 'eligible' }, rules), true);
  assert.equal(presentation.rewardRequirementMet(rule, { earnedPeakRating: 1500, qualified: false, eligibility: 'eligible' }, rules), false);
});
test('participation treats game and opponent targets separately and reviewed results do not imply entitlement', () => {
  const rule = { basis: 'participation', minimumGames: 10, minimumOpponents: 3 };
  assert.equal(presentation.rewardRequirementMet(rule, { qualifyingGames: 10, distinctOpponents: 2, eligibility: 'eligible' }, rules), false);
  assert.equal(presentation.rewardRequirementMet(rule, { qualifyingGames: 10, distinctOpponents: 3, eligibility: 'eligible' }, rules), true);
  assert.equal(presentation.rewardRequirementMet(rule, { qualifyingGames: 10, distinctOpponents: 3, eligibility: 'review' }, rules), false);
});
test('only installed frame and cover renderer assets are accepted', () => {
  assert.equal(presentation.seasonCosmeticId('/assets/progression/laurel.svg'), 'laurel');
  for (const asset of ['https://example.com/frame.svg', '/assets/progression/../../secret.svg', '/assets/progression/custom.svg', '<svg>']) assert.equal(presentation.seasonCosmeticId(asset), null);
});
test('rank boundaries use the season frozen definition and localized labels preserve Uzbek', () => {
  assert.equal(presentation.seasonRank(rules, 1399).id, 'bronze'); assert.equal(presentation.seasonRank(rules, 1400).id, 'gold');
  assert.equal(presentation.seasonText({ en: 'Gold', uz: 'Oltin' }, 'uz-UZ'), 'Oltin');
});

test('qualification copy pluralizes each remaining target and omits requirements already met in EN and UZ', async () => {
  const i18n = require('i18next').createInstance();
  await i18n.init({ lng: 'en', fallbackLng: 'en', resources: { en: { translation: { season: JSON.parse(fs.readFileSync(path.join(__dirname, '../src/lib/i18n/locales/season-en.json'), 'utf8')) } }, uz: { translation: { season: JSON.parse(fs.readFileSync(path.join(__dirname, '../src/lib/i18n/locales/season-uz.json'), 'utf8')) } } } });
  for (const [games, opponents, expected] of [
    [1, 1, '1 more game and 1 more distinct opponent to enter the standings.'],
    [5, 1, '5 more games and 1 more distinct opponent to enter the standings.'],
    [1, 2, '1 more game and 2 more distinct opponents to enter the standings.'],
    [5, 2, '5 more games and 2 more distinct opponents to enter the standings.'],
    [0, 1, '1 more distinct opponent to enter the standings.'],
    [0, 2, '2 more distinct opponents to enter the standings.'],
    [1, 0, '1 more game to enter the standings.'],
    [5, 0, '5 more games to enter the standings.'],
    [0, 0, 'Leaderboard requirements met'],
    [-3, 1, '1 more distinct opponent to enter the standings.'],
  ]) assert.equal(presentation.seasonQualificationHint(i18n.t.bind(i18n), games, opponents, 'en'), expected);
  await i18n.changeLanguage('uz');
  assert.equal(presentation.seasonQualificationHint(i18n.t.bind(i18n), 5, 1, 'uz'), 'Jadvalga kirish uchun yana 5 ta o‘yin va 1 nafar yangi raqib.');
  assert.equal(presentation.seasonQualificationHint(i18n.t.bind(i18n), 0, 1, 'uz'), 'Jadvalga kirish uchun yana 1 nafar yangi raqib.');
  assert.equal(presentation.seasonQualificationHint(i18n.t.bind(i18n), 1, 0, 'uz'), 'Jadvalga kirish uchun yana 1 ta o‘yin.');
});

test('season and championship locales have matching keys and interpolation values without raw state fallbacks', () => {
  const flatten = (value, prefix = '') => Object.entries(value).flatMap(([key, item]) => typeof item === 'string' ? [[prefix + key, item]] : flatten(item, prefix + key + '.'));
  for (const section of ['season', 'championship']) {
    const en = new Map(flatten(JSON.parse(fs.readFileSync(path.join(__dirname, '../src/lib/i18n/locales/' + section + '-en.json'), 'utf8'))));
    const uz = new Map(flatten(JSON.parse(fs.readFileSync(path.join(__dirname, '../src/lib/i18n/locales/' + section + '-uz.json'), 'utf8'))));
    assert.deepEqual([...en.keys()].sort(), [...uz.keys()].sort());
    for (const [key, value] of en) {
      assert.ok(uz.get(key).trim(), 'Uzbek copy exists: ' + key);
      const fields = copy => [...copy.matchAll(/{{(\w+)}}/g)].map(match => match[1]).sort();
      assert.deepEqual(fields(value), fields(uz.get(key)), key + ' preserves all values');
    }
  }
});
