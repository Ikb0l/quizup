const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const vm = require('node:vm');
const exported = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(require.resolve('../src/lib/topicActivity.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { exports: exported });
const { activeTopicFamilies, parseTopicActivity, quickPlayTopics } = exported;
const categories = [{ id:'english' }, { id:'grammar',parentId:'english' }, {id:'vocab',parentId:'english'}, ...Array.from({length:6}, (_,i)=>({id:'topic'+i}))];
test('the live row ranks five unique parent topics using real active matches including their subtopics', () => {
  const activity = { topics:[{id:'grammar',activeMatches:6},{id:'vocab',activeMatches:8},...Array.from({length:6},(_,i)=>({id:'topic'+i,activeMatches:i+1}))] };
  assert.deepEqual(Array.from(activeTopicFamilies(categories,activity), row=>[row.category.id,row.activeMatches]), [['english',14],['topic5',6],['topic4',5],['topic3',4],['topic2',3]]);
  assert.equal(activeTopicFamilies(categories, null).length,0);
});
test('inactive, removed, duplicated and invalid activity never pads the live row', () => {
  const topics = [{id:'grammar',activeMatches:3},{id:'grammar',activeMatches:3},{id:'deleted',activeMatches:999},{id:'topic0',activeMatches:0},{id:'topic1',activeMatches:-1},{id:'topic2',activeMatches:NaN}];
  assert.deepEqual(Array.from(activeTopicFamilies(categories,{topics}),row=>[row.category.id,row.activeMatches]),[['english',3]]);
});
test('unknown or malformed live responses fail closed instead of displaying invented activity', () => {
  for (const value of [null,{}, {topics:[],sampled:false}, {topics:[{id:'a',activeMatches:-1}],sampled:false,updatedAt:1}]) assert.throws(()=>parseTopicActivity(value));
  const valid = {topics:[{id:'a',activeMatches:5}],sampled:true,updatedAt:1};
  assert.equal(parseTopicActivity(valid),valid);
});

test('quick play reserves one of four slots for a global topic and ranks the rest by family activity', () => {
  const catalogue = Array.from({length:8}, (_, i) => ({id:'t'+i, effectiveRatingPolicy:i===7?'global':'topic'}));
  const activity = {topics:catalogue.map((c,i)=>({id:c.id,activeMatches:8-i}))};
  const quick = quickPlayTopics(catalogue,activity);
  assert.deepEqual(Array.from(quick, row=>row.category.id), ['t7','t0','t1','t2']);
  assert.equal(quick[0].global,true);
  assert.equal(new Set(quick.map(row=>row.category.id)).size,4);
});

test('mixed or learning-only children never advertise a global-rated family', () => {
  const catalogue = [{id:'mixed',effectiveRatingPolicy:'global'}, {id:'lesson',parentId:'mixed',effectiveRatingPolicy:'learning'}, {id:'rated',parentId:'mixed',effectiveRatingPolicy:'global'}, {id:'safe',effectiveRatingPolicy:'global'}];
  const quick = quickPlayTopics(catalogue,{topics:[{id:'rated',activeMatches:99}]});
  assert.deepEqual(Array.from(quick, row=>[row.category.id,row.global]), [['safe',true],['mixed',false]]);
  assert.equal(quickPlayTopics([],null).length,0);
  assert.equal(quickPlayTopics([{id:'only',effectiveRatingPolicy:'topic'}],null)[0].global,false);
  assert.equal(quickPlayTopics(catalogue,null).length,2);
});
