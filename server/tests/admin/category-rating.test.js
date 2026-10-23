const { withVerifiedAdmin } = require('../helpers/verified-admin');
const test=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {validateSubtopicRatingRevisions}=require('../../build/main/category-rating');
const {rpcAdminUpdateCategory}=require('../../build/main/admin');
const logger={info(){},debug(){},warn(){},error(){}};
function fixture(level='super_admin') {
 const id=randomUUID(),writes=[];
 const nk={uuidv4:randomUUID,storageRead:()=>[{value:{telegramId:42}}],sqlExec(){assert.fail('Unaudited write');},sqlQuery(sql,params){
  if(sql.includes('FROM user_bans'))return[];
  if(sql.includes('FROM admin_users'))return level?[{admin_level:level}]:[];
  if(sql.includes('SELECT * FROM categories'))return[{id,category_type:'normal',questions_per_match:null,revision:7}];
  if(sql.includes('FROM game_config'))return[];
  if(sql.includes('execute_admin_mutation')){writes.push(params);return[{result:JSON.stringify({rows:[],rowsAffected:1})}];}
  throw Error('Unexpected SQL: '+sql);
 }};const ctx={userId:randomUUID(),env:{}};withVerifiedAdmin(nk,ctx.userId,42);return{id,writes,nk,ctx};
}
test('subtopic snapshots validate types, revisions and duplicate identities',()=>{
 const id=randomUUID();assert.equal(validateSubtopicRatingRevisions(undefined,'global'),undefined);
 assert.deepEqual(validateSubtopicRatingRevisions([{id:id.toUpperCase(),revision:1}],'global'),[{id,revision:1}]);
 for(const value of [null,true,{},[{id,revision:0}],[{id,revision:'1'}],[{id,revision:1,policy:'global'}],[{id,revision:1},{id:id.toUpperCase(),revision:2}]])assert.throws(()=>validateSubtopicRatingRevisions(value,'global'));
 assert.throws(()=>validateSubtopicRatingRevisions([],undefined));
});
test('parent and descendant settings use one audited, revision-checked mutation',()=>{
 const f=fixture(),child={id:randomUUID(),revision:3};
 assert.deepEqual(JSON.parse(rpcAdminUpdateCategory(f.ctx,logger,f.nk,JSON.stringify({categoryId:f.id,expectedRevision:7,updates:{name:'New name',ratingPolicy:'global'},ratingPolicySubtopics:[child]}))),{success:true});
 assert.equal(f.writes.length,1);const p=f.writes[0];assert.match(p[5],/UPDATE categories SET .*inherit_subtopic_rating_policy\(id,\$1,\$2::jsonb,\$3\).*AND revision = \$6/);
 assert.deepEqual(JSON.parse(p[6]),['global',JSON.stringify([child]),7,'New name',f.id,7]);
});
test('ordinary parent edits retain the existing independent-subtopic path',()=>{
 const f=fixture();rpcAdminUpdateCategory(f.ctx,logger,f.nk,JSON.stringify({categoryId:f.id,expectedRevision:7,updates:{ratingPolicy:'topic'}}));
 assert.equal(f.writes.length,1);assert.doesNotMatch(f.writes[0][5],/inherit_subtopic/);
});
test('bulk policy changes keep category authorization and reject malformed requests before writes',()=>{
 const denied=fixture(null);assert.throws(()=>rpcAdminUpdateCategory(denied.ctx,logger,denied.nk,JSON.stringify({categoryId:denied.id,expectedRevision:7,updates:{ratingPolicy:'global'},ratingPolicySubtopics:[]})),/capability|access/);assert.equal(denied.writes.length,0);
 const f=fixture();assert.throws(()=>rpcAdminUpdateCategory(f.ctx,logger,f.nk,JSON.stringify({categoryId:f.id,expectedRevision:7,updates:{name:'Title'},ratingPolicySubtopics:[]})),/rating policy/);assert.equal(f.writes.length,0);
});
