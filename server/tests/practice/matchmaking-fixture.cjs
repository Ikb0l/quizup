const crypto = require('node:crypto');
const { CATEGORIES_CACHE_STORE, CONFIG_CACHE_STORE } = require('../../build/main/config.js');
const { rpcBeginMatchmaking } = require('../../build/main/matchmaking-search.js');
const { beforeMatchmakerAdd } = require('../../build/main/matchmaker.js');
const logger={info(){},warn(){},error(){},debug(){}};
const ids=['11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222'];
function fixture({mode='global', ratings=[1000,1000], topics=[1000,1000], games=10, counts={physics:40,biology:40}}={}) {
 CATEGORIES_CACHE_STORE.cache.value=null;CATEGORIES_CACHE_STORE.cache.expiresAt=0;CONFIG_CACHE_STORE.cache={};
 const data=new Map(), matches=new Map(), sessions=new Set(['session-0','session-1']); let version=0;
 const eligibility=new Map(ids.map(id=>[id,true])), eligibilityQueries=[];
 const key=r=>r.userId+':'+r.collection+':'+r.key;
 const put=(userId,collection,name,value)=>data.set(key({userId,collection,key:name}),{userId,collection,key:name,value:structuredClone(value),version:String(++version)});
 ids.forEach((id,i)=>{
  put(id,'player_data','provisioning',{status:'complete',schemaVersion:1});
  put(id,'player_data','global_mmr',{mmr:ratings[i]});
  put(id,'player_data','category_mmr',{physics:{mmr:topics[i],gamesPlayed:games},biology:{mmr:1000,gamesPlayed:games}});
 });
 const categories=[{id:'root',category_key:'science',is_active:true,rating_policy:mode,rating_policy_version:1},
  ...['physics','biology'].map(category=>({id:category,category_key:category,parent_id:'root',is_active:true,
   rating_policy:'inherit',rating_policy_version:1,questions_per_match:7,min_questions_required:3}))];
 const nk={
  categories, data, matches, sessions, creates:[], put, eligibility, eligibilityQueries, eligibilityFailure:null,
  streamUserList(stream,hidden,visible){
   if(stream.mode!==0||hidden!==true||visible!==true)throw Error('Must check all notification presences');
   return ids.flatMap((userId,i)=>userId===stream.subject&&sessions.has('session-'+i)?[{userId,sessionId:'session-'+i}]:[]);
  },
  storageRead(requests){return requests.map(r=>data.get(key(r))).filter(Boolean).map(r=>structuredClone(r));},
  storageWrite(requests){
   for(const r of requests){const row=data.get(key(r));if((r.version==='*'&&row)||(r.version&&r.version!=='*'&&row?.version!==r.version))throw Error('version conflict');}
   for(const r of requests)put(r.userId,r.collection,r.key,r.value);
   return requests.map(r=>({version:data.get(key(r)).version}));
  },
  sqlQuery(sql,p=[]){
   if(sql.includes('ranked_account_eligibility')){
    eligibilityQueries.push({sql,params:structuredClone(p)});
    if(nk.eligibilityFailure)throw nk.eligibilityFailure;
    return (p[0]||[]).map(user_id=>({user_id,eligible:eligibility.get(user_id)===true}));
   }
   if(sql.includes('FROM categories'))return categories;
   if(sql.includes('public_question_catalogue_counts')){
    const requested=Array.isArray(p[0])?p[0]:[p[0]];
    return requested.filter(c=>counts[c]).map(c=>({category:c,question_count:counts[c],count:counts[c],unique_count:counts[c]}));
   }
   if(sql.includes('COUNT(*)::int AS question_count'))return (p[0]||[]).filter(c=>counts[c]).map(c=>({category:c,question_count:counts[c]}));
   if(sql.includes('COUNT(*) AS count'))return [{count:counts[p[0]]||0}];
   return [];
  },
  matchGet:id=>matches.get(id)||null,
  matchCreate(name,params){const id='match-'+(nk.creates.length+1);nk.creates.push(params);matches.set(id,{matchId:id});return id;},
  matchSignal(id){matches.delete(id);},uuidv4:()=>crypto.randomUUID(),sha256Hash:s=>crypto.createHash('sha256').update(s).digest('hex'),
 };
 const ctx=i=>({userId:ids[i],sessionId:'session-'+i});
 function start(i,selected=['physics'],opts={}){
  return JSON.parse(rpcBeginMatchmaking(ctx(i),logger,nk,JSON.stringify({searchId:'search-identity-'+i+'-'+(opts.suffix||'first'),
   category:'science',subcategories:selected,allInCategory:selected.length===0,replacesSearchId:owner(i)?.value?.search?.id,...opts})));
 }
 function owner(i){return nk.storageRead([{userId:ids[i],collection:'player_state',key:'game_state'}])[0];}
 function editOwner(i,fn){const row=owner(i);fn(row.value);nk.put(ids[i],'player_state','game_state',row.value);}
 function ticket(i,generation=1,extra={}){
  const search=owner(i).value.search;
  return beforeMatchmakerAdd(ctx(i),logger,nk,{matchmakerAdd:{query:'malicious',stringProperties:{search_id:search.id,search_protocol:'2',region:'fake',...extra},
   numericProperties:{search_generation:generation,mmr:0,range:2000}}}).matchmakerAdd;
 }
 function entry(i,t){return {presence:ctx(i),properties:{string_properties:t.stringProperties,numeric_properties:t.numericProperties}};}
 return {nk,ctx,start,owner,editOwner,ticket,entry,ids,logger};
}
module.exports={fixture,logger,ids};
