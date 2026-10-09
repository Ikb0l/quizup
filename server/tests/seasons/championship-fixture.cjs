const {createSeasonFixture}=require('./fixture.cjs');
const {setup,end}=require('./scenario.cjs');
const {randomUUID}=require('node:crypto');
const fs=require('node:fs');const path=require('node:path');
const {createDefaultChampionshipConfig}=require('../../build/shared/championship.js');
async function createChampionshipFixture(){
 const fx=await createSeasonFixture();
 try{await fx.pool.query(fs.readFileSync(path.resolve(__dirname,'../../migrations/128_season_offline_championship.sql'),'utf8'));return fx;}
 catch(e){await fx.close();throw e;}
}
async function championshipSetup(pool,{capacity=100,players=105,finalize=true}={}){
 const f=await setup(pool);const prefix=randomUUID().slice(0,8);const ids=Array.from({length:players},(_,i)=>prefix+'-0000-4000-8000-'+String(i+1).padStart(12,'0'));
 await pool.query("INSERT INTO users(id,username) SELECT id::uuid,'championship_'||ord FROM unnest($1::text[]) WITH ORDINALITY t(id,ord)",[ids]);
 // Independent synthetic final facts exercise cutoff ordering; no game algorithm is changed.
 await pool.query(`INSERT INTO season_entries(season_id,user_id,seed_rating,rating,games_played,rated_games,qualifying_games,distinct_opponents,qualified_at)
 SELECT $1,id::uuid,1000,CASE WHEN ord<=98 THEN 2000 ELSE 1500 END,30,30,20,10,now() FROM unnest($2::text[]) WITH ORDINALITY t(id,ord)`,[f.sid,ids]);
 const config=createDefaultChampionshipConfig();config.capacity=capacity;config.venue={en:'Fixture hall',uz:'Sinov zali'};config.rules={en:'Bring invitation. Published deterministic cutoff applies.',uz:'Taklifni olib keling. E’lon qilingan saralash qoidasi amal qiladi.'};
 config.prizes=[{id:'trophy',name:{en:'Trophy',uz:'Kubok'},description:{en:'Offline championship trophy',uz:'Chempionat kubogi'},maximumPlace:1}];
 const mutate=async(action,body={},expected,actor=f.users[0],op=randomUUID())=>{
  if(expected===undefined){expected=Number((await pool.query('SELECT revision FROM season_championships WHERE season_id=$1',[f.sid])).rows[0]?.revision||0);}
  const response=(await pool.query('SELECT season_championship_mutate($1,$2,$3,$4,$5,$6,$7) result',[actor,op,f.sid,expected,action,body,JSON.stringify({actor,action,body,expected})])).rows[0].result;
  return {response,op,expected,actor,body,action};
 };
 await mutate('save',{config,reason:'Create isolated championship fixture'});
 await mutate('publish',{reason:'Publish isolated championship contract'});
 if(finalize){await end(pool,f.sid);await mutate('qualify',{reason:'Freeze finalized standings for offline final'});}
 const row=async(user)=> (await pool.query('SELECT * FROM season_championship_candidates WHERE championship_id=(SELECT id FROM season_championships WHERE season_id=$1) AND user_id=$2',[f.sid,user])).rows[0];
 const review=async(user,decision='verified')=>mutate('review',{userId:user,decision,reason:'Fixture administrative review completed'},Number((await row(user)).revision));
 const respond=async(user,response,op=randomUUID())=>mutate('respond',{response},Number((await row(user)).revision),user,op);
 return {...f,ids,config,mutate,row,review,respond};
}
async function advanceChampionshipRsvpDeadline(pool,sid){
 // Move only an owned disposable fixture's clock boundary; the immutable production guard is covered separately.
 const db=await pool.connect();
 try{await db.query('BEGIN');await db.query('ALTER TABLE season_championships DISABLE TRIGGER season_championship_frozen');
  await db.query("UPDATE season_championships SET config=jsonb_set(config,'{rsvpDeadlineMs}',to_jsonb(season_ms(now()-interval '1 second'))) WHERE season_id=$1",[sid]);
  await db.query('ALTER TABLE season_championships ENABLE TRIGGER season_championship_frozen');await db.query('COMMIT');
 }catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}
}
module.exports={createChampionshipFixture,championshipSetup,advanceChampionshipRsvpDeadline};
