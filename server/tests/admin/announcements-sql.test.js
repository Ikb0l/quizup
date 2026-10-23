const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { Client } = require('pg');

test('announcement publications enforce audience, timing, revision races, receipts, persisted popup and immutable history', {skip:process.env.ANNOUNCEMENTS_SQL_TESTS!=='1'}, async t => {
  const db=new Client(),peer=new Client(); await db.connect(); await peer.connect();
  const schema='announcements_'+randomUUID().replaceAll('-','');
  await db.query('CREATE SCHEMA '+schema);
  t.after(async()=>{await peer.end();await db.query('DROP SCHEMA '+schema+' CASCADE');await db.end();});
  for(const connection of [db,peer])await connection.query('SET search_path TO '+schema+',public');
  await db.query(`CREATE TABLE users(id uuid PRIMARY KEY); CREATE TABLE categories(category_key text PRIMARY KEY,is_active boolean);
    CREATE FUNCTION public_category_available(k text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT coalesce((SELECT is_active FROM categories WHERE category_key=k),false) $$;
    CREATE TABLE tournaments(id uuid PRIMARY KEY); CREATE TABLE tournament_participants(tournament_id uuid,user_id uuid,status text);
    CREATE TABLE seasons(id uuid PRIMARY KEY,removed_from_app_at timestamptz); CREATE TABLE season_entries(season_id uuid,user_id uuid,eligibility text);`);
  await db.query(fs.readFileSync(path.join(__dirname,'../../migrations/179_announcements.sql'),'utf8'));
  await db.query(fs.readFileSync(path.join(__dirname,'../../migrations/182_announcement_audience_followup.sql'),'utf8'));
  const actor=randomUUID(),u=randomUUID(),outsider=randomUUID(),event=randomUUID(),season=randomUUID();
  await db.query('INSERT INTO users VALUES($1),($2),($3)',[actor,u,outsider]);
  await db.query('INSERT INTO tournaments VALUES($1)',[event]); await db.query('INSERT INTO seasons(id) VALUES($1)',[season]);
  await db.query("INSERT INTO tournament_participants VALUES($1,$2,'registered');",[event,u]);
  await db.query("INSERT INTO season_entries VALUES($1,$2,'eligible')",[season,u]);
  const base={purpose:'tip',title:{en:'Learning update',uz:'Yangilik'},body:{en:'**Learn** every day',uz:'Har kuni o‘rganing'},images:[],actions:[],audience:{kind:'everyone'},startsAt:null,endsAt:null,popup:true};
  const save=async (id,revision,document=base,operation='publish',requestId=randomUUID(),connection=db)=>{
    const request={id,expectedRevision:revision,document,operation};
    return (await connection.query('SELECT announcement_save($1,$2,$3) AS result',[actor,requestId,request])).rows[0].result;
  };
  const available=async(id,user=u,expired=false)=>(await db.query('SELECT announcement_available(a,$2,$3) AS available FROM announcements a WHERE id=$1',[id,user,expired])).rows[0].available;
  const interact=async(id,op,user=u,index=null,connection=db)=>(await connection.query('SELECT announcement_interact($1,$2,$3,$4) AS result',[user,id,op,index])).rows[0].result;
  const id=randomUUID(),requestId=randomUUID();
  const first=await save(id,0,base,'publish',requestId); assert.equal(first.revision,1); assert.equal(await available(id),true);
  assert.deepEqual(await save(id,0,base,'publish',requestId),first);
  await assert.rejects(save(id,0,{...base,title:{...base.title,en:'Changed'}},'publish',requestId),/REQUEST_CONFLICT/);
  const race=await Promise.allSettled([interact(id,'popup'),interact(id,'popup',u,null,peer)]);
  assert.equal(race.filter(result=>result.status==='fulfilled'&&result.value.claimed).length,1,'one popup across two clients');
  await interact(id,'view'); await interact(id,'view'); await interact(id,'dismiss');
  assert.equal((await interact(id,'popup')).claimed,false);
  const draft={...base,title:{en:'Unpublished edit',uz:''}};
  await save(id,1,draft,'save');
  assert.equal((await db.query('SELECT published->\'title\'->>\'en\' AS title FROM announcements WHERE id=$1',[id])).rows[0].title,'Learning update');
  assert.equal((await db.query('SELECT count(*)::int AS count FROM announcement_states WHERE announcement_id=$1',[id])).rows[0].count,1);
  const writers=await Promise.allSettled([save(id,2,base,'save'),save(id,2,base,'save',randomUUID(),peer)]);
  assert.equal(writers.filter(result=>result.status==='fulfilled').length,1); assert.match(writers.find(result=>result.status==='rejected').reason.message,/STALE/);
  assert.equal((await db.query('SELECT count(*)::int AS count FROM announcement_revisions WHERE announcement_id=$1',[id])).rows[0].count,3);
  const before=(await db.query('SELECT published_at FROM announcements WHERE id=$1',[id])).rows[0].published_at;
  await save(id,3,base,'publish');
  assert.equal((await db.query('SELECT published_at FROM announcements WHERE id=$1',[id])).rows[0].published_at.getTime(),before.getTime(),'edits keep Activity ordering stable');
  assert.equal((await interact(id,'popup')).claimed,false,'republishing does not reset a read/dismissed popup');
  for(const audience of [{kind:'users',userIds:[u]},{kind:'tournament',id:event},{kind:'season',id:season}]){
    const targeted=randomUUID(); await save(targeted,0,{...base,audience});
    assert.equal(await available(targeted,u),true); assert.equal(await available(targeted,outsider),false);
    await assert.rejects(interact(targeted,'view',outsider),/UNAVAILABLE/);
  }
  await t.test('participant announcements and their images stop authorizing departed or unknown entrant states',async()=>{
    const targeted=randomUUID(),image=randomUUID();
    await db.query("INSERT INTO announcement_images VALUES($1,'participant-image',decode('AA==','base64'),320,180,$2,now())",[image,actor]);
    await save(targeted,0,{...base,audience:{kind:'tournament',id:event},images:[{id:image,alt:{en:'Roster instructions',uz:'Ko‘rsatmalar'}}]});
    const mediaAccess=async()=>(await db.query(`SELECT EXISTS(SELECT 1 FROM announcements a WHERE announcement_available(a,$1,true) AND a.published->'images' @> jsonb_build_array(jsonb_build_object('id',$2::text))) AS allowed`,[u,image])).rows[0].allowed;
    for(const status of ['registered','checked_in','active','eliminated','winner']){
      await db.query('UPDATE tournament_participants SET status=$1 WHERE tournament_id=$2 AND user_id=$3',[status,event,u]);
      assert.equal(await available(targeted,u,true),true,status+' keeps participant access');
      assert.equal(await mediaAccess(),true);
    }
    for(const status of ['forfeited','disqualified','withdrawn','future_unknown_status',null]){
      // Invitation revoke/decline and pre-start withdrawal retain the row as forfeited.
      await db.query('UPDATE tournament_participants SET status=$1 WHERE tournament_id=$2 AND user_id=$3',[status,event,u]);
      assert.equal(await available(targeted,u,true),false,String(status)+' must lose announcement access');
      assert.equal(await mediaAccess(),false,String(status)+' must lose image access');
      await assert.rejects(interact(targeted,'view'),/UNAVAILABLE/);
      await assert.rejects(interact(targeted,'popup'),/UNAVAILABLE/);
    }
    await db.query("UPDATE tournament_participants SET status='registered' WHERE tournament_id=$1 AND user_id=$2",[event,u]);
    assert.equal(await available(targeted,u,true),true,'a new valid admission restores access');
  });
  const future=randomUUID();await save(future,0,{...base,startsAt:'2099-01-01T00:00:00Z'});assert.equal(await available(future),false);assert.equal(await available(future,u,true),false);
  const expired=randomUUID();await save(expired,0,{...base,endsAt:'2000-01-01T00:00:00Z'});assert.equal(await available(expired),false);assert.equal(await available(expired,u,true),true);assert.equal((await interact(expired,'popup')).claimed,false);
  const linked=randomUUID(),action={kind:'season',target:season,label:{en:'Season',uz:'Mavsum'}};
  await save(linked,0,{...base,actions:[action]});assert.deepEqual((await interact(linked,'click',u,0)).action,action);
  await db.query('UPDATE seasons SET removed_from_app_at=now() WHERE id=$1',[season]);
  await assert.rejects(interact(linked,'click',u,0),/ACTION_UNAVAILABLE/);
  await assert.rejects(save(linked,1,{...base,actions:[action]}),/ACTION_UNAVAILABLE/);
  await save(linked,1,{...base,actions:[action]},'withdraw');assert.equal(await available(linked,u,true),false,'withdrawal works even when the old destination is unavailable');
  const missing=randomUUID();await assert.rejects(save(missing,0,{...base,images:[{id:randomUUID(),alt:{en:'Image',uz:'Rasm'}}]}),/IMAGE_UNAVAILABLE/);
  assert.equal((await db.query('SELECT count(*)::int AS count FROM announcements WHERE id=$1',[missing])).rows[0].count,0,'failed publication is atomic');
  const image=randomUUID();await db.query("INSERT INTO announcement_images VALUES($1,'hash',decode('AA==','base64'),320,180,$2,now())",[image,actor]);
  const media=randomUUID();await save(media,0,{...base,audience:{kind:'users',userIds:[u]},images:[{id:image,alt:{en:'Image',uz:'Rasm'}}]});
  const mediaAccess=async(user)=>(await db.query(`SELECT EXISTS(SELECT 1 FROM announcements a WHERE announcement_available(a,$1,true) AND a.published->'images' @> jsonb_build_array(jsonb_build_object('id',$2::text))) AS allowed`,[user,image])).rows[0].allowed;
  assert.equal(await mediaAccess(u),true);assert.equal(await mediaAccess(outsider),false,'targeted image bytes are not accessible to outsiders');
  await assert.rejects(db.query("INSERT INTO announcement_images VALUES($1,'oversized',repeat('a',98305)::bytea,320,180,$2,now())",[randomUUID(),actor]),/check constraint/);
});
