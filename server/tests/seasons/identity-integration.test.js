const test=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs');const path=require('node:path');const {randomUUID}=require('node:crypto');
const {createSeasonFixture}=require('./fixture.cjs');
const {createDefaultSeasonRules}=require('../../build/shared/seasons.js');
test('permanent season identity and published dependency integration',{skip:!process.env.SEASON_TEST_DATABASE_URL,timeout:60000},async t=>{
 const fixture=await createSeasonFixture();const p=fixture.pool;
 const q=async(sql,args=[]) => (await p.query(sql,args)).rows;
 try {
  await q(`CREATE TABLE player_match_archive(user_id uuid REFERENCES users ON DELETE CASCADE,match_id text,completed_at_ms bigint,category text,mode text,result text,summary jsonb,review jsonb,PRIMARY KEY(user_id,match_id));
   CREATE TABLE admin_audit_log(id uuid DEFAULT gen_random_uuid(),admin_id uuid,action_type text,target_type text,target_id text,old_value jsonb,new_value jsonb,metadata jsonb);`);
  for(const file of ['060_progression_catalogue_identity.sql','061_progression_accounting.sql','062_progression_functions.sql','125_season_identity_integration.sql','126_season_dependency_guards.sql'])
   await q(fs.readFileSync(path.join(__dirname,'../../migrations',file),'utf8'));
  const owner=randomUUID(),other=randomUUID(),sid=randomUUID(),topic=randomUUID();
  await q('INSERT INTO users(id,username) VALUES($1,\'owner\'),($2,\'other\')',[owner,other]);
  await q("INSERT INTO categories(id,category_key,name) VALUES($1,'identity_topic','Identity')",[topic]);
  const rules=createDefaultSeasonRules();rules.topics=[{id:topic,key:'identity_topic',label:{en:'Identity',uz:'Sinov'},revision:1}];
  await q("INSERT INTO seasons(id,season_number,name,start_date,end_date,schema_version,lifecycle,rules_revision) VALUES($1,1,'Identity',now()-interval '8 days',now()-interval '1 day',1,'finalized',1)",[sid]);
  await q("INSERT INTO season_rule_revisions(season_id,revision,rules,rules_hash,published_at) VALUES($1,1,$2,'identity_hash',now())",[sid,rules]);
  await q('UPDATE season_control SET grants_enabled=true');
  let frameId,frameEnt,titleId;
  async function grant(kind,id){
   const instance='season:'+sid+':'+id+':v1',definition={id,kind,version:1,name:{en:id,uz:id},description:{en:'Season cosmetic',uz:'Mavsum mukofoti'},asset:kind==='title'?null:'/assets/progression/coral_outline.svg'};
   const ent=(await q("INSERT INTO season_reward_entitlements(season_id,user_id,instance_id,definition,reward_rule,outcome_revision) VALUES($1,$2,$3,$4,'{}',1) RETURNING id",[sid,owner,instance,definition]))[0].id;
   const saved=(await q('SELECT season_grant_entitlement($1) result',[ent]))[0].result;assert.equal(saved.granted,true);
   return {instance,ent};
  }
  const identity=async()=> (await q('SELECT get_season_identity($1) result',[owner]))[0].result;
  const account=async()=> (await q('SELECT * FROM progression_accounts WHERE user_id=$1 AND epoch_id=(SELECT epoch_id FROM progression_control)',[owner]))[0];
  const save=async(req,user=owner)=>(await q('SELECT update_progression_profile($1,$2) result',[user,req]))[0].result;
  const slots=()=>({titleId:titleId||null,frameId:frameId||null,coverId:null,showcaseIds:[]});
  await t.test('automatic grant is permanent, idempotent and increments collection revision outside XP cohort',async()=>{
   ({instance:frameId,ent:frameEnt}=await grant('frame','season_frame'));
   const a=await account();assert.equal(a.enrolled,false);assert.equal(a.xp,'0');assert.equal(a.revision,'1');
   await q('SELECT season_grant_entitlement($1)',[frameEnt]);assert.equal((await account()).revision,'1');
   ({instance:titleId}=await grant('title','season_title'));assert.equal((await account()).revision,'2');
   assert.equal((await identity()).rewards.length,2);
  });
  await t.test('equip validates ownership and kind; concurrent identical saves converge',async()=>{
   const req={requestId:randomUUID(),expectedRevision:2,selections:slots(),preferences:{showPublicProgression:false,topicProgressVisibility:'private'}};
   const [a,b]=await Promise.all([save(req),save(req)]);assert.deepEqual(a,b);assert.equal(a.revision,3);
   await assert.rejects(save({...req,requestId:randomUUID()}),/STALE_REVISION/);
   await assert.rejects(save({...req,requestId:randomUUID(),expectedRevision:3,selections:{...slots(),titleId:frameId}}),/INVALID_SELECTION/);
   await assert.rejects(save({...req,requestId:randomUUID(),expectedRevision:0},other),/PROGRESSION_UNAVAILABLE/);
   assert.equal((await identity()).preferences.showPublicProgression,false);
  });
  await t.test('XP reconciliation and epoch replacement preserve equipped cosmetics and privacy',async()=>{
   await q("UPDATE progression_accounts SET selections=jsonb_build_object('titleId',NULL,'frameId',NULL,'coverId',NULL,'showcaseIds','[]'::jsonb),preferences=jsonb_set(preferences,'{showPublicProgression}','true') WHERE user_id=$1",[owner]);
   assert.equal((await account()).selections.frameId,frameId);assert.equal((await account()).preferences.showPublicProgression,false);
   await q("UPDATE progression_control SET epoch_id='next_epoch',ui_enabled=false,cohort_percent=0");
   assert.equal((await identity()).selections.frameId,frameId);
   const saved=await save({requestId:randomUUID(),expectedRevision:0,selections:slots(),preferences:{celebrationsEnabled:false}});
   assert.equal(saved.selections.frameId,frameId);assert.equal(saved.preferences.showPublicProgression,false);assert.equal((await account()).enrolled,false);
  });
  await t.test('revocation clears only revoked slot and increments owner revision; regrant never auto-equips',async()=>{
   await q('UPDATE season_cosmetic_grants SET valid=false,revoked_at=now() WHERE entitlement_id=$1',[frameEnt]);
   assert.equal((await account()).selections.frameId,null);assert.equal((await account()).selections.titleId,titleId);assert.equal((await account()).revision,'2');
   await q('SELECT season_grant_entitlement($1)',[frameEnt]);assert.equal((await account()).revision,'3');assert.equal((await account()).selections.frameId,null);
   assert.equal((await identity()).rewards.length,2);
  });
  await t.test('published topic dependencies allow corrections, block competition changes and require pause before retirement',async()=>{
   await q("UPDATE seasons SET lifecycle='active' WHERE id=$1",[sid]);
   const impact=(await q("SELECT season_dependency_impact('topic',$1) result",[topic]))[0].result;assert.equal(impact.blocked,true);assert.equal(impact.references[0].seasonId,sid);
   await q("UPDATE categories SET name='Corrected name' WHERE id=$1",[topic]);
   await assert.rejects(q("UPDATE categories SET rating_policy='learning' WHERE id=$1",[topic]),/SEASON_PUBLISHED_TOPIC_DEPENDENCY/);
   await assert.rejects(q('DELETE FROM categories WHERE id=$1',[topic]),/SEASON_PUBLISHED_TOPIC_DEPENDENCY/);
   await assert.rejects(q('UPDATE categories SET is_active=false WHERE id=$1',[topic]),/SEASON_PUBLISHED_TOPIC_DEPENDENCY/);
   await q("UPDATE seasons SET admissions_paused=true,pause_reason='Verified emergency retirement' WHERE id=$1",[sid]);
   await q('UPDATE categories SET is_active=false WHERE id=$1',[topic]);
   assert.equal((await q("SELECT season_dependency_impact('rank',$1) r",[rules.ranks[0].id]))[0].r.blocked,false);
  });
  await t.test('ranked reset cannot begin while a season is active or settling',async()=>{
   await assert.rejects(q('UPDATE ranked_reset_control SET active=true'),/SEASON_MUST_SETTLE_BEFORE_RANKED_RESET/);
   await q("UPDATE seasons SET lifecycle='settling' WHERE id=$1",[sid]);
   await assert.rejects(q('UPDATE ranked_reset_control SET active=true'),/SEASON_MUST_SETTLE_BEFORE_RANKED_RESET/);
   await q("UPDATE seasons SET lifecycle='finalized' WHERE id=$1",[sid]);await q('UPDATE ranked_reset_control SET active=true');
  });
 } finally {await fixture.close();}
});
