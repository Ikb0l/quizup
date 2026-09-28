const {test}=require('node:test');
const assert=require('node:assert/strict');
const {rpcGetTopicActivity,publishMatchActivity}=require('../../build/main/topic-activity');
const {CATEGORIES_CACHE_STORE}=require('../../build/main/config');
const logger={debug(){},info(){},warn(){},error(){}};
function fixture(matches=[]){
 CATEGORIES_CACHE_STORE.cache={value:{math:{id:'math'},grammar:{id:'grammar',parentId:'language'}},expiresAt:Date.now()+60000};
 const cache=new Map(), queries=[];
 const nk={localcacheGet:key=>cache.get(key),localcachePut:(key,value,ttl)=>{assert.equal(ttl,5);cache.set(key,value)},matchList(...args){queries.push(args);return matches}};
 return {nk,queries,cache};
}
const match=(id,category='math',activity='playing')=>({matchId:id,size:2,label:JSON.stringify({category,activity})});
test('activity aggregates active games without leaking identities or counting duplicate/unrelated labels',()=>{
 const f=fixture([match('a'),match('b'),match('c','grammar'),match('a'),match('d','math','ended'),match('e','removed'),{matchId:'broken',label:'not json'}]);
 const result=JSON.parse(rpcGetTopicActivity({userId:'user'},logger,f.nk,''));
 assert.deepEqual(result.topics,[{id:'math',activeMatches:2},{id:'grammar',activeMatches:1}]);assert.equal(result.sampled,false);
 assert.equal(JSON.stringify(result).includes('matchId'),false);
 assert.deepEqual(f.queries,[[10000,true,undefined,1,undefined,'+label.activity:playing']]);
});
test('node-wide activity cache avoids another match scan for another viewer',()=>{
 const f=fixture([match('a')]); const a=rpcGetTopicActivity({userId:'one'},logger,f.nk,'');
 assert.equal(rpcGetTopicActivity({userId:'two'},logger,f.nk,''),a);assert.equal(f.queries.length,1);
 f.cache.clear();rpcGetTopicActivity({userId:'two'},logger,f.nk,'');assert.equal(f.queries.length,2);
 assert.throws(()=>rpcGetTopicActivity({},logger,f.nk,''),/Authentication/);
});
test('a bounded scan explicitly reports lower-bound counts',()=>{
 const f=fixture(Array.from({length:10000},(_,i)=>match(String(i))));
 const result=JSON.parse(rpcGetTopicActivity({userId:'user'},logger,f.nk,''));
 assert.equal(result.sampled,true);assert.equal(result.topics[0].activeMatches,10000);
});
test('discovery changes once at start and end; failures never interrupt gameplay and can retry',()=>{
 const state={category:'math',parentCategory:'science',practiceMode:true};const labels=[];
 const dispatcher={matchLabelUpdate:label=>labels.push(JSON.parse(label))};
 publishMatchActivity(state,dispatcher,logger,'playing');publishMatchActivity(state,dispatcher,logger,'playing');
 publishMatchActivity(state,dispatcher,logger,'ended');publishMatchActivity(state,dispatcher,logger,'ended');
 assert.deepEqual(labels.map(x=>x.activity),['playing','ended']);assert.equal(labels[0].isPractice,true);assert.equal(labels[0].parentCategory,'science');
 const failed={category:'math'};publishMatchActivity(failed,{matchLabelUpdate(){throw Error('index unavailable')}},logger,'playing');
 assert.equal(failed.publishedActivity,undefined);publishMatchActivity(failed,dispatcher,logger,'playing');assert.equal(failed.publishedActivity,'playing');
});
