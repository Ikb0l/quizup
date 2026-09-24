const test = require('node:test');
const assert = require('node:assert/strict');
const { beforeMatchmakerAdd } = require('../../build/main/matchmaker.js');
const { CATEGORIES_CACHE_STORE, CONFIG_CACHE_STORE } = require('../../build/main/config.js');
const logger={info(){},warn(){},error(){},debug(){}};
const userId='11111111-1111-4111-8111-111111111111';
function fixture(rating=1730) {
 CATEGORIES_CACHE_STORE.cache.value=null;CATEGORIES_CACHE_STORE.cache.expiresAt=0;CONFIG_CACHE_STORE.cache={};
 return {
  storageRead(requests){return requests.some(r=>r.key==='provisioning')?[{key:'provisioning',value:{status:'complete',schemaVersion:1}}]:[{value:{mmr:rating}}]},
  sqlQuery(sql,p){
   if(sql.includes('FROM categories'))return [{id:'root',category_key:'science',is_active:true},{id:'a',category_key:'physics',parent_id:'root',is_active:true},{id:'b',category_key:'biology',parent_id:'root',is_active:true}];
   if(sql.includes('question_count'))return (p[0]||[]).map(category=>({category,question_count:1000}));
   return [];
  }
 };
}
function queue(nk,properties={category:'science',all_in_category:'1'}) {
 return beforeMatchmakerAdd({userId},logger,nk,{matchmakerAdd:{query:'*',stringProperties:properties,numericProperties:{mmr:0,range:300,account_id:123}}}).matchmakerAdd;
}
test('queue query uses current stored rating and authenticated identity',()=>{
 const result=queue(fixture());
 assert.equal(result.numericProperties.mmr,1730);
 assert.match(result.query,/mmr:>=1430/);assert.match(result.query,/mmr:<=2030/);
 assert.ok(result.query.includes('-properties.account_id:'+userId));
 assert.equal(result.stringProperties.account_id,userId);assert.equal(result.numericProperties.account_id,undefined);
 assert.equal(result.minCount,2);assert.equal(result.maxCount,2);
});
test('single, multi and all-topic queries match precisely overlapping sets',()=>{
 const nk=fixture();
 const all=queue(nk),one=queue(nk,{category:'science',subcategory:'physics'}),multi=queue(nk,{category:'science',subcategories:'biology,physics'}),other=queue(nk,{category:'science',subcategory:'biology'});
 const accepts=(ticket,opponent)=>new RegExp('^'+ticket.query.match(/topics:\/(.*?)\//)[1]+'$').test(opponent.stringProperties.topics);
 for(const [left,right] of [[all,one],[all,multi],[one,multi]]){assert.equal(accepts(left,right),true);assert.equal(accepts(right,left),true)}
 assert.equal(accepts(one,other),false);assert.equal(accepts(other,one),false);
});
test('unavailable ratings and invalid selections never become default queue intent',()=>{
 const nk=fixture();nk.storageRead=()=>{throw new Error('storage unavailable')};
 assert.throws(()=>queue(nk),/unavailable/);
 assert.throws(()=>queue(fixture(),{category:'science',subcategory:'missing'}),/outside/);
 assert.throws(()=>queue(fixture(),{category:'missing'}),error=>error.message.includes('active category'));
});
test('queue admission requires a valid authenticated envelope',()=>{
 assert.throws(()=>beforeMatchmakerAdd({},logger,{},{}),e=>e.code===16);
 assert.throws(()=>beforeMatchmakerAdd({userId},logger,{},{}),e=>e.code===3);
});
test('ranked queue admission stops during the reset maintenance barrier',()=>{
 const nk=fixture(), query=nk.sqlQuery.bind(nk);
 nk.sqlQuery=(sql,params)=>sql.includes('ranked_reset_control')?[{epoch:1,active:true}]:query(sql,params);
 assert.throws(()=>queue(nk),/paused for maintenance/);
});
