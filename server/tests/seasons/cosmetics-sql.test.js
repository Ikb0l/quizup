const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {randomUUID}=require('node:crypto');
const {createSeasonFixture}=require('./fixture.cjs');
const {SEASON_COSMETICS,seasonCosmeticDefinition}=require('../../build/shared/season-cosmetics.js');
const {createDefaultSeasonRules}=require('../../build/shared/seasons.js');

test('all 70 fantasy rewards grant once and equip through real permanent ownership checks',{skip:!process.env.SEASON_TEST_DATABASE_URL,timeout:60000},async()=>{
  const fixture=await createSeasonFixture(),p=fixture.pool;
  const q=async(sql,args=[])=>(await p.query(sql,args)).rows;
  try {
    for(const file of ['060_progression_catalogue_identity.sql','061_progression_accounting.sql','062_progression_functions.sql','125_season_identity_integration.sql'])await q(fs.readFileSync(path.join(__dirname,'../../migrations',file),'utf8'));
    const owner=randomUUID(),stranger=randomUUID(),sid=randomUUID();
    await q("INSERT INTO users(id,username) VALUES($1,'fantasy-owner'),($2,'fantasy-stranger')",[owner,stranger]);
    const rules=createDefaultSeasonRules();rules.rewards=SEASON_COSMETICS.map(seasonCosmeticDefinition);
    await q("INSERT INTO seasons(id,season_number,name,start_date,end_date,schema_version,lifecycle,rules_revision) VALUES($1,1,'Cosmetic fixture',now()-interval '8 days',now()-interval '1 day',1,'finalized',1)",[sid]);
    await q("INSERT INTO season_rule_revisions(season_id,revision,rules,rules_hash,published_at) VALUES($1,1,$2,'cosmetics_fixture',now())",[sid,rules]);
    await q('UPDATE season_control SET grants_enabled=true');
    const instances=[];
    for(const item of SEASON_COSMETICS){
      const instance='season:'+sid+':'+item.id+':v1';instances.push(instance);
      const ent=(await q("INSERT INTO season_reward_entitlements(season_id,user_id,instance_id,definition,reward_rule,outcome_revision) VALUES($1,$2,$3,$4,'{}',1) RETURNING id",[sid,owner,instance,seasonCosmeticDefinition(item)]))[0].id;
      await q('SELECT season_grant_entitlement($1)',[ent]);await q('SELECT season_grant_entitlement($1)',[ent]);
    }
    const identity=async user=>(await q('SELECT get_season_identity($1) result',[user]))[0].result;
    assert.equal((await identity(owner)).rewards.length,70);assert.equal((await identity(stranger)).rewards.length,0);
    const account=async()=>(await q('SELECT revision,xp FROM progression_accounts WHERE user_id=$1 AND epoch_id=(SELECT epoch_id FROM progression_control)',[owner]))[0];
    assert.equal((await account()).revision,'70');assert.equal((await account()).xp,'0');
    for (const item of SEASON_COSMETICS.filter(item=>item.kind==='title')) {
      const pick=suffix=>instances[SEASON_COSMETICS.findIndex(value=>value.id==='season_'+item.theme+'_'+suffix)];
      const title=instances[SEASON_COSMETICS.indexOf(item)],frame=pick('crest'),cover=pick('realm');
      const request={requestId:randomUUID(),expectedRevision:Number((await account()).revision),selections:{titleId:title,frameId:frame,coverId:cover,showcaseIds:[]}};
      const first=(await q('SELECT update_progression_profile($1,$2) result',[owner,request]))[0].result;
      const retry=(await q('SELECT update_progression_profile($1,$2) result',[owner,request]))[0].result;assert.deepEqual(first,retry);
      const selected=(await identity(owner)).selections;assert.equal(selected.titleId,title);assert.equal(selected.frameId,frame);assert.equal(selected.coverId,cover);
      await assert.rejects(q('SELECT update_progression_profile($1,$2)',[stranger,{...request,requestId:randomUUID(),expectedRevision:0}]),/PROGRESSION_UNAVAILABLE|INVALID_SELECTION/);
    }
    const revoked=(await identity(owner)).selections.frameId;
    await q('UPDATE season_cosmetic_grants SET valid=false WHERE user_id=$1 AND instance_id=$2',[owner,revoked]);
    assert.equal((await identity(owner)).selections.frameId,undefined);assert.equal((await identity(owner)).rewards.length,69);
    assert.equal((await account()).xp,'0');
  } finally {await fixture.close();}
});
