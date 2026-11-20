const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {Client}=require('pg');
const url=process.env.COMPETITION_RELEASE_TEST_DATABASE_URL;
async function connection(){
  const u=new URL(url);
  assert.equal(u.pathname,'/competition_release_test');
  assert.ok(['127.0.0.1','localhost'].includes(u.hostname));
  const db=new Client({connectionString:url});
  await db.connect();
  return db;
}
const {createDefaultSeasonRules}=require('../../build/shared/seasons.js');
async function event(db,actor,name='Archived test',category=null,status='cancelled'){
  return (await db.query(`INSERT INTO tournaments(name,format,bracket_size,question_count,total_rounds,
    registration_start,registration_end,tournament_start,status,created_by,category,overtime_enabled)
    VALUES($1,'single_elimination',8,5,3,now()-interval '1 hour',now()+interval '1 hour',
    now()+interval '2 hours',$2,$3,$4,false) RETURNING id`,[name,status,actor,category])).rows[0].id;
}
async function actor(db){
  const id=randomUUID();
  await db.query('INSERT INTO users(id,username) VALUES($1,$2)',[id,'release_'+id]);
  return id;
}
test('organizers see actual eligible bank counts and a usable per-topic season duration', {skip:!url},async()=>{
 const db=await connection();
 try {
  await db.query('BEGIN');
  const admin=await actor(db), suffix=randomUUID(),parent='p_'+suffix,child='c_'+suffix,publicKey='s_'+suffix,topic=randomUUID();
  await db.query("INSERT INTO categories(category_key,name,tournament_only) VALUES($1,'Private parent',true)",[parent]);
  await db.query("INSERT INTO categories(category_key,name,tournament_only,parent_id) SELECT $1,'Child',true,id FROM categories WHERE category_key=$2",[child,parent]);
  await db.query("INSERT INTO categories(id,category_key,name,rating_policy,questions_per_match,use_global_answer_time,time_per_question) VALUES($1,$2,'Ranked timing','global',3,false,15)",[topic,publicKey]);
  for(const key of [child,publicKey])await db.query(`INSERT INTO questions(category,difficulty,question_text,options,correct_index)
    SELECT $1::text,'easy',$1::text||' question '||n,'["First","Second"]',0 FROM generate_series(1,30) n`,[key]);
  await db.query("INSERT INTO public_question_exposures(selection_key) SELECT selection_key FROM questions WHERE category=$1 ORDER BY id LIMIT 8",[child]);
  const e=await event(db,admin,'Planning test',parent,'registration');
  const bank=await db.query('SELECT tournament_operations_content_budget($1) b,tournament_content_readiness($2,null,5) r',[e,parent]);
  assert.equal(bank.rows[0].b.availableQuestions,22);
  assert.equal(bank.rows[0].b.availableQuestions,bank.rows[0].r.available);

  const {defaultFeedbackPolicy}=require('../../build/shared/match-feedback.js');
  await db.query("UPDATE game_config SET config_value=$1 WHERE config_key='match_feedback'",[defaultFeedbackPolicy()]);
  const rules={...createDefaultSeasonRules(),topics:[{id:topic,key:publicKey,label:{en:'Topic',uz:'Topic'},revision:1}],maxMatchDurationMs:60000};
  const validate=async()=> (await db.query('SELECT season_validation($1,NULL) d',[rules])).rows[0].d;
  const bad=await validate();
  assert.equal(bad.valid,false);
  assert.match(bad.issues.find(i=>i.code==='match_duration_unsupported').message,/Ranked timing requires up to/);
  assert.equal((await db.query('SELECT season_game_duration_ms(3,false,3,1200,2000,15000,0,2000) ms')).rows[0].ms,'252300');
  await db.query("UPDATE game_config SET config_value=$1 WHERE config_key='flow_pacing_profiles'",[JSON.stringify({rankedPreset:'classic',roundIntroMs:1700,revealDelayMs:6000})]);
  const timing=await db.query('SELECT season_planned_topic_duration($1) planned,season_game_duration_ms(3,true,3,1700,2000,15000,6000,2000) actual',[topic]);
  assert.equal(timing.rows[0].planned,timing.rows[0].actual);
  rules.maxMatchDurationMs=Number(timing.rows[0].planned);
  assert.equal((await validate()).issues.some(i=>i.code==='match_duration_unsupported'),false);
  await db.query("UPDATE game_config SET config_value=$1 WHERE config_key='question_counts'",[JSON.stringify({max_normal:'invalid',default_normal:'5 questions'})]);
  await db.query("UPDATE game_config SET config_value=$1 WHERE config_key='time_per_question_ms'",[JSON.stringify('legacy invalid time')]);
  await db.query("UPDATE game_config SET config_value=$1 WHERE config_key='flow_pacing_profiles'",[JSON.stringify({rankedPreset:'balanced',roundIntroMs:2.5})]);
  await db.query("UPDATE categories SET questions_per_match=NULL,use_global_answer_time=true WHERE id=$1",[topic]);
  const legacy=await db.query('SELECT season_planned_topic_duration($1) planned,season_game_duration_ms(5,true,2,1200,2000,15000,700,2000) expected',[topic]);
  assert.equal(legacy.rows[0].planned,legacy.rows[0].expected);

 } finally {await db.query('ROLLBACK');await db.end();}
});

test('removal serializes only the reviewed event and rejects late or reassigned evidence', {skip:!url},async()=>{
 const first=await connection(),other=await connection();
 try {
  const admin=await actor(first), target=await event(first,admin), independent=await event(first,admin,'Other archived test');
  const preview=(await first.query("SELECT competition_removal_preview($1,'tournament',$2) d",[admin,target])).rows[0].d;
  assert.ok(preview.allowed);
  const remove=()=>first.query("SELECT competition_remove($1,$2,'Archived test','Remove completed test') d",[admin,preview.previewId]);
  await other.query('BEGIN');await other.query('UPDATE tournaments SET name=name WHERE id=$1',[target]);
  await assert.rejects(remove(),/being updated|busy/);
  await other.query('ROLLBACK');
  await first.query('BEGIN');
  await remove();
  const locks=await first.query("SELECT relation::regclass FROM pg_locks WHERE pid=pg_backend_pid() AND mode='ShareRowExclusiveLock'");
  assert.deepEqual(locks.rows,[]);
  await other.query("SET lock_timeout='1s'");
  await other.query("UPDATE tournaments SET name='Unrelated write committed' WHERE id=$1",[independent]);
  const runtime=randomUUID()+'.nakama', linked={state:{tournamentId:target}};
  await assert.rejects(other.query('INSERT INTO accepted_match_results(match_id,input) VALUES($1,$2)',[runtime,linked]),/removal in progress/);
  await first.query('COMMIT');
  await assert.rejects(other.query('INSERT INTO accepted_match_results(match_id,input) VALUES($1,$2)',[runtime,linked]),/already removed/);
  await other.query('INSERT INTO accepted_match_results(match_id,input) VALUES($1,$2)',[runtime,{state:{tournamentId:independent}}]);
  await assert.rejects(other.query('UPDATE accepted_match_results SET input=$2 WHERE match_id=$1',[runtime,linked]),/already removed/);
  assert.equal((await remove()).rows[0].d.receiptId,preview.previewId);
 }finally{await first.query('ROLLBACK');await other.query('ROLLBACK');await first.end();await other.end();}
});

test('worker stage failures are durable and do not prevent independent tasks', {skip:!url},async()=>{
 const db=await connection();
 try{
  await db.query('BEGIN');
  await db.query("CREATE OR REPLACE FUNCTION season_championship_remind(p_limit integer DEFAULT 20) RETURNS integer LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'Temporary reminder failure'; END$$");
  const run=async stage=>(await db.query('SELECT season_run_worker_stage($1,$2) d',[stage,randomUUID()])).rows[0].d;
  assert.match((await run('reminders')).error,/Temporary reminder failure/);
  assert.equal((await run('delivery')).error,null);
  const states=(await db.query("SELECT stage,last_error,succeeded_at FROM season_worker_stages WHERE stage IN('delivery','reminders') ORDER BY stage")).rows;
  assert.ok(states[0].succeeded_at);
  assert.match(states[1].last_error,/Temporary reminder failure/);
 }finally{await db.query('ROLLBACK');await db.end();}
});

test('historical result retries and reward acknowledgments survive removal; stale writes cannot resurrect the event', {skip:!url}, async()=>{
 const author=await connection(), stale=await connection();
 try{
  const user=await actor(author), target=await event(author,user), game=randomUUID()+'.nakama';
  const input={state:{tournamentId:target}}, info={tournamentId:target};
  const result={matchId:game,resultRevision:1};
  await author.query('INSERT INTO accepted_match_results(match_id,input,completed,result) VALUES($1,$2,true,$3)',[game,input,result]);
  await author.query('INSERT INTO progression_accounts(epoch_id,user_id) SELECT epoch_id,$1 FROM progression_control WHERE singleton',[user]);
  const source=(await author.query(`INSERT INTO progression_sources(epoch_id,user_id,sequence,source_kind,logical_source_id,
    rules_version,catalogue_version,completed_at_ms,reward_day,source_hash,facts,status)
    SELECT epoch_id,$1,1,'tournament_completed',$2,rules_version,catalogue_version,1000,current_date,'test-hash',$3,'applied'
    FROM progression_control WHERE singleton RETURNING id`,[user,target,info])).rows[0].id;
  const preview=(await author.query("SELECT competition_removal_preview($1,'tournament',$2) d",[user,target])).rows[0].d;
  assert.ok(preview.allowed,JSON.stringify(preview.blockers));
  await stale.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
  await stale.query('SELECT id FROM tournaments WHERE id=$1',[target]);
  await author.query("SELECT competition_remove($1,$2,'Archived test','Retire this test')",[user,preview.previewId]);
  await assert.rejects(stale.query('INSERT INTO accepted_match_results(match_id,input) VALUES($1,$2)',[randomUUID(),input]),e=>e.code==='40001'||/already removed/.test(e.message));
  await stale.query('ROLLBACK');
  await author.query('INSERT INTO accepted_match_results(match_id,input) VALUES($1,$2) ON CONFLICT DO NOTHING',[game,input]);
  const {saveMatchCompletion}=require('../../build/main/match-completion.js');
  let retry;
  saveMatchCompletion({completionAccepted:true,lastMatchEnd:result,archiveSaved:true,matchId:game},
    {sqlExec(sql,args){retry=author.query(sql,args)}});
  assert.equal((await retry).rowCount,0,'Identical finalization retries preserve the retired receipt');
  await author.query('UPDATE progression_sources SET acknowledged_at=now() WHERE id=$1',[source]);
  await author.query('UPDATE progression_sources SET invalidated=true WHERE id=$1',[source]);
  await assert.rejects(author.query("UPDATE progression_sources SET status='pending' WHERE id=$1",[source]),/already removed/);
  const ownership=(id)=>author.query(`INSERT INTO storage(collection,key,user_id,value,version)
    VALUES('player_state','game_state',$1,$2,'v1') ON CONFLICT(collection,key,user_id) DO UPDATE SET value=excluded.value`,
    [user,{phase:'playing',matchId:id}]);
  await assert.rejects(ownership(game),/already removed/);
  await ownership(randomUUID()+'.nakama');
 }finally{await stale.query('ROLLBACK');await stale.end();await author.end();}
});

test('a busy season task cannot acknowledge a successful health check', {skip:!url},async()=>{
 const a=await connection(),b=await connection();
 try{
  await a.query('BEGIN');
  await a.query("select 1 from season_worker_stages where stage='settlement' for update");
  const state=(await b.query("select season_run_worker_stage('settlement','other') d")).rows[0].d;
  assert.deepEqual(state,{busy:true});
  const {rpcSeasonMaintenanceV2}=require('../../build/main/seasons/jobs.js');
  assert.throws(()=>rpcSeasonMaintenanceV2({executionMode:'rpc'},{warn(){}},{uuidv4:randomUUID,
    sqlQuery:()=>[{result:JSON.stringify(state)}]},'{"stage":"settlement"}'),/still running/);
 }finally{await a.query('ROLLBACK');await a.end();await b.end();}
});

test('admin average includes a tournament with zero entrants', { skip: !url }, async () => {
  const { rpcAdminGetTournamentAnalytics } = require('../../build/features/analytics.js');
  const { withVerifiedAdmin } = require('../helpers/verified-admin.js');
  const admin = randomUUID();
  const db = await connection();
  let averageSql;
  let averageRows = [];
  const nk = withVerifiedAdmin({
    storageRead: () => [{ value: { telegramId: 1 } }],
    sqlQuery(sql) {
      if (sql.includes('FROM admin_users')) return [{ admin_level: 'super_admin' }];
      if (sql.includes('avg_participants')) {
        averageSql = sql;
        return averageRows;
      }
      return [];
    },
  }, admin, 1);
  const analytics = () => JSON.parse(rpcAdminGetTournamentAnalytics(
    { userId: admin, env: {} }, { info() {}, warn() {}, error() {} }, nk, '{}'
  ));
  try {
    analytics();
    assert.ok(averageSql);
    averageRows = (await db.query(`WITH tournaments(id) AS (VALUES (1), (2)),
      tournament_participants(id,tournament_id) AS (SELECT n,1 FROM generate_series(1,8) n)
      ${averageSql}`)).rows;
    assert.equal(analytics().avgParticipantsPerTournament, 4);
  } finally {
    await db.end();
  }
});

test('fresh private imports exclude public copies even when those copies are archived', {skip: !url}, async () => {
  const db = await connection();
  const suffix = randomUUID();
  const privateTopic = 'private_' + suffix, publicTopic = 'public_' + suffix;
  try {
    await db.query('BEGIN');
    await db.query(`INSERT INTO categories(category_key,name,tournament_only)
      VALUES ($1,'Private import',true),($2,'Public import',false)`, [privateTopic, publicTopic]);
    const privateRows = await db.query(`INSERT INTO questions(category,difficulty,question_text,options,correct_index)
      SELECT $1,'easy',$2::text||n,'["A","B"]',0 FROM generate_series(1,3) n RETURNING id,question_text`, [privateTopic,suffix]);
    const [activeCopy,archivedCopy,original] = privateRows.rows.sort((a,b) => a.question_text.localeCompare(b.question_text));
    await db.query(`INSERT INTO questions(category,difficulty,question_text,options,correct_index,is_active)
      VALUES ($1,'easy',$2,'["A","B"]',0,true),($1,'easy',$3,'["A","B"]',0,false)`,
      [publicTopic,activeCopy.question_text,archivedCopy.question_text]);
    const matches = async (topics,pool) => (await db.query(
      'SELECT id FROM private_question_catalogue($1::text[],$2::uuid[]) WHERE category=$3',
      [topics,pool,privateTopic]
    )).rows.map(row => row.id);
    assert.deepEqual(await matches([privateTopic],null),[original.id]);
    assert.deepEqual(await matches(null,privateRows.rows.map(row => row.id)),[original.id]);
    assert.deepEqual(await matches([privateTopic],[]),[]);
    assert.deepEqual(await matches([],null),[]);
  } finally {
    await db.query('ROLLBACK');
    await db.end();
  }
});
