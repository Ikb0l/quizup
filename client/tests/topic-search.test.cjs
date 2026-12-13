const test = require('node:test');
const assert = require('node:assert/strict');
const {loadTs} = require('./load-ts.cjs');
const { indexTopics, searchTopics, searchTopicIndex } = loadTs(require.resolve('../src/lib/topicSearch.ts'));
const topics=[
  {id:'els180',name:'ELS 180',parentId:'els'},
  {id:'els90',name:'ELS 90',parentId:'els'},
  {id:'els',name:'ELS  Vocab',categoryType:'vocabulary'},
  {id:'geo',name:'Geografiya'},
  {id:'text',name:'Reading',description:'For ELS 90 students'},
];
const keys=list=>Array.from(list, t=>t.id);

test('search uses visible subject spelling, respects scope and puts the exact match first',()=>{
  const index=indexTopics(topics);
  for(const query of ['ELS Vocab', 'ELS  Vocab','els\u00a0vocab']) {
    assert.deepEqual(keys(searchTopicIndex(index,query)),['els','els180','els90']);
  }
  for(const query of ['ELS90',' ELS   90 ','els 90']){
    assert.deepEqual(keys(searchTopics(topics,query)),['els90','text']);
    assert.deepEqual(keys(searchTopicIndex(index,query,t=>t.parentId==='els')),['els90']);
    assert.deepEqual(keys(searchTopics(topics.slice(0,2),query)),['els90']);
  }
  assert.deepEqual(keys(searchTopics(topics,'')),keys(topics));
  assert.equal(topics[2].name,'ELS  Vocab');
});

test('Uzbek type labels and common aliases are searchable in both interface languages',()=>{
  for(const label of ["Lug'at",'Lug‘at','Lugʻat','lugat','LUG’AT','Vocabulary']){
    assert.deepEqual(keys(searchTopics(topics,label)),['els']);
  }
  for(const label of ['Geografiya','Geography'])assert.deepEqual(keys(searchTopics(topics,label)),['geo']);
});

test('range dashes and compact titles match while exact spelling keeps priority',()=>{
  const rows = [{id:'range',name:'Vocabulary B1 - C2'}, {id:'iq',name:'IQ Test'}, {id:'compact',name:'IQTest'}];
  for(const query of ['Vocabulary B1-C2','Vocabulary B1 – C2','B1 C2','B1‑C2']) {
    assert.deepEqual(keys(searchTopics(rows,query)),['range']);
  }
  assert.deepEqual(keys(searchTopics(rows,'IQtest')),['compact','iq']);
  assert.deepEqual(keys(searchTopics(rows,'IQ TEST')),['iq','compact']);
});
