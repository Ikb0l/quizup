const test = require('node:test');
const assert = require('node:assert/strict');
const { loadTs } = require('./load-ts.cjs');
const { playableForBoard, resolveChoice, samePlayScope, topicChoice } = loadTs(require.resolve('../src/lib/playTopics.ts'));

const categories = [
  { id: 'family', effectiveRatingPolicy: 'learning' },
  { id: 'topic', parentId: 'family', effectiveRatingPolicy: 'topic' },
  { id: 'global', parentId: 'family', effectiveRatingPolicy: 'global' },
  { id: 'unrated', parentId: 'family', effectiveRatingPolicy: 'learning' },
  { id: 'other', effectiveRatingPolicy: 'global' },
  { id: 'other-child', parentId: 'other', effectiveRatingPolicy: 'learning' },
];
const ids = rows => Array.from(rows, row => row.id);

test('board eligibility comes from playable children even when a parent has another policy', () => {
  assert.deepEqual(ids(playableForBoard(categories, 'ranked')), ['family','topic','global']);
  assert.deepEqual(ids(playableForBoard(categories, 'global')), ['family','global']);
});

test('a chosen child stays explicit and cannot fall through to all after retirement or reparenting', () => {
  const requested = topicChoice(categories,'topic');
  assert.equal(requested.parentId, 'family');
  const choices = rows => resolveChoice(rows, requested.parentId, requested.subIds);
  assert.deepEqual(ids(choices(categories).topics), ['topic']);
  for (const rows of [
    categories.filter(row=>row.id!=='topic'),
    categories.filter(row=>row.id!=='family'),
    categories.map(row=>row.id==='topic'?{...row,parentId:'other'}:row),
  ]) {
    assert.equal(choices(rows).available, false);
    assert.deepEqual(ids(choices(rows).topics), []);
  }
  const partial = resolveChoice(categories, 'family', ['topic','retired']);
  assert.equal(partial.available, false);
});

test('changed timers and sorting are safe, changes to participating topics or rating policy are not', () => {
  const before = resolveChoice(categories, 'family', []).topics;
  assert.equal(samePlayScope(before, [...before].reverse().map(topic=>({...topic,timePerQuestion:45}))), true);
  assert.equal(samePlayScope(before, before.slice(1)), false);
  assert.equal(samePlayScope(before, before.map(topic=>({...topic,effectiveRatingPolicy:'global'}))), false);
});

const { recentPlayTopics, playPlan } = loadTs(require.resolve('../src/lib/playTopics.ts'));
test('recent rows skip duplicate, archived, parent and orphan topics and respect the board scope', () => {
  const keys = ['retired','family','global','global','topic','unrated','other-child'];
  assert.deepEqual(ids(recentPlayTopics(categories,keys)),['global','topic','unrated']);
  assert.deepEqual(ids(recentPlayTopics(playableForBoard(categories,'global'),keys)),['global']);
  assert.deepEqual(ids(recentPlayTopics(categories.slice(1),keys)),['other-child']);
});
test('board-filtered practice and ranked launches cannot broaden to the full family', () => {
  const scoped = playableForBoard(categories,'global');
  const choice = topicChoice(scoped,'family');
  const plan = playPlan(categories,scoped,choice,'');
  for (const mode of ['practice','ranked']) {
    const request = plan.selection(mode);
    assert.equal(request.allInCategory,false);
    assert.deepEqual(Array.from(request.subcategories),['global']);
    assert.equal(request.ratingMode,mode==='ranked'?'global':undefined);
  }
});
test('a changed rating cancels selection and mixed practice keeps every explicitly chosen topic', () => {
  const choice = {parentId:'family',subIds:['topic','global'],catalogue:categories};
  const plan = playPlan(categories,categories,choice,'topic');
  assert.deepEqual(Array.from(plan.selection('practice').subcategories),['topic','global']);
  assert.deepEqual(Array.from(plan.selection('ranked').subcategories),['topic']);
  assert.equal(playPlan(categories,categories,choice,'').selection('ranked'),null);
  const changed = categories.map(row=>row.id==='topic'?{...row,effectiveRatingPolicy:'learning'}:row);
  assert.equal(playPlan(changed,changed,choice,'topic').selection('practice'),null);
});
