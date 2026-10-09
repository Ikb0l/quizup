const { randomUUID } = require('node:crypto');
const { setup, end } = require('./scenario.cjs');
const { createDefaultChampionshipConfig, createDefaultOnlineChampionshipSettings } = require('../../build/shared/championship.js');
// These tests use a dedicated, fully migrated database, including the actual
// tournament engine, instead of reducing its constraints to mocks.
async function onlineFixture(pool, { capacity=8, players=capacity+2, settings={}, finalize=true, userIds, publish=true }={}) {
  const fixturePool = { query(sql, args) {
    if (sql === 'INSERT INTO categories(id,category_key,name) VALUES($1,$2,$2)') sql = "INSERT INTO categories(id,category_key,name,rating_policy) VALUES($1,$2,$2,'global')";
    if (sql === 'INSERT INTO questions(category) SELECT $1 FROM generate_series(1,30)') sql = `INSERT INTO questions(category,difficulty,question_text,options,correct_index)
      SELECT $1::text,'easy',$1::text||' public question '||n,'["Correct","Wrong"]',0 FROM generate_series(1,30) n`;
    return pool.query(sql, args);
  } };
  const f = await setup(fixturePool);
  const ids = (userIds || Array.from({length:players}, randomUUID)).slice().sort();
  await pool.query("INSERT INTO users(id,username) SELECT id,'online_'||id FROM unnest($1::uuid[]) id ON CONFLICT(id) DO NOTHING",[ids]);
  await pool.query(`INSERT INTO season_entries(season_id,user_id,seed_rating,rating,games_played,rated_games,qualifying_games,distinct_opponents,qualified_at)
    SELECT $1,id,1000,2000-ord,30,30,20,10,now() FROM unnest($2::uuid[]) WITH ORDINALITY t(id,ord)`,[f.sid,ids]);
  const bank='final_'+randomUUID().replaceAll('-','');
  await pool.query("INSERT INTO categories(category_key,name,tournament_only) VALUES($1,'Private final bank',true)",[bank]);
  await pool.query(`INSERT INTO questions(category,difficulty,question_text,options,correct_index)
    SELECT $1::text,'easy',$1::text||' reserved question '||n,'["Correct","Wrong"]',0 FROM generate_series(1,80) n`,[bank]);
  const config = {...createDefaultChampionshipConfig(), delivery:'online', capacity,
    online:{...createDefaultOnlineChampionshipSettings(capacity), operationsPolicy: undefined, minParticipants:2, topicKey:bank, ...settings},
    rules:{en:'Frozen qualification and recorded online games.',uz:'Yakuniy saralash va onlayn o‘yinlar.'},
    prizes:[{id:'trophy',name:{en:'Trophy',uz:'Kubok'},description:{en:'Winner trophy',uz:'G‘olib kubogi'},maximumPlace:1}]};
  const event=async()=> (await pool.query('SELECT * FROM season_championships WHERE season_id=$1',[f.sid])).rows[0];
  const mutate=async(action,body={},expected,actor=f.users[0],op=randomUUID())=>{
    if (expected===undefined) expected=Number((await event())?.revision||0);
    return (await pool.query('SELECT season_championship_mutate($1,$2,$3,$4,$5,$6,$7) result',[actor,op,f.sid,expected,action,body,JSON.stringify({actor,action,body,expected})])).rows[0].result;
  };
  const row=async id=>(await pool.query('SELECT * FROM season_championship_candidates WHERE championship_id=(SELECT id FROM season_championships WHERE season_id=$1) AND user_id=$2',[f.sid,id])).rows[0];
  const respond=async(id,response='accept',op=randomUUID())=>mutate('respond',{response},Number((await row(id)).revision),id,op);
  const tick=async(admissions=true)=>(await pool.query('SELECT season_online_championship_tick($1,$2) result',[(await event()).id,admissions])).rows[0].result;
  const overview=async(id=ids[0],admin=false)=>(await pool.query('SELECT season_championship_overview($1,$2,$3) result',[f.sid,id,admin])).rows[0].result;
  if (publish) {
    await mutate('save',{config,reason:'Create isolated online final fixture'});
    await mutate('publish',{reason:'Publish isolated online final fixture'});
  }
  if (finalize && publish) { await end(pool,f.sid); await tick(); }
  const closeRsvp=async()=>{
    const db=await pool.connect();
    try {
      await db.query('BEGIN'); await db.query('ALTER TABLE season_championships DISABLE TRIGGER season_championship_frozen');
      await db.query(`UPDATE season_championships SET frozen_at=now()-interval '4 minutes',config=jsonb_set(jsonb_set(config,'{rsvpDeadlineMs}',to_jsonb(season_ms(now()-interval '2 minutes'))),'{eventStartsAtMs}',to_jsonb(season_ms(now()-interval '1 second'))) WHERE season_id=$1`,[f.sid]);
      await db.query('ALTER TABLE season_championships ENABLE TRIGGER season_championship_frozen'); await db.query('COMMIT');
    } catch(e) { await db.query('ROLLBACK'); throw e; } finally { db.release(); }
  };
  return {...f, ids, config, bank, mutate, event, row, respond, tick, overview, closeRsvp};
}
module.exports={onlineFixture};
