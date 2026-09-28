const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const vm = require('node:vm');
const exported = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(require.resolve('../src/lib/topicActivity.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { exports: exported });
const { activeTopicFamilies, parseTopicActivity } = exported;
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
