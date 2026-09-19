const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {readFileSync}=require('node:fs');
const {Pool}=require('pg');
const {confirmDonationAtomically}=require('../../build/features/donation-confirmation.js');
const {rpcAcceptChallenge,rpcDeclineChallenge}=require('../../build/features/challenges.js');
const logger={info(){},warn(){},error(){}};
const databaseUrl=process.env.MIGRATION_TEST_DATABASE_URL;
test('pooled atomic writes roll back, serialize retries and keep unrelated data intact', {skip:!databaseUrl&&process.env.RELIABILITY_SQL_TESTS!=='1'},async t=>{
 let connection;
 if(databaseUrl)connection={connectionString:databaseUrl};
 else {
  const [c]=JSON.parse(execFileSync('docker',['inspect','beneficial-knowledge-wsl-postgres'],{encoding:'utf8'}));
  const env=Object.fromEntries(c.Config.Env.map(x=>[x.slice(0,x.indexOf('=')),x.slice(x.indexOf('=')+1)]));
  connection={host:'127.0.0.1',port:5433,database:env.POSTGRES_DB,user:env.POSTGRES_USER,password:env.POSTGRES_PASSWORD};
 }
 const schema='reliability_qa_'+randomUUID().replaceAll('-','');
 const pool=new Pool({...connection,max:4,application_name:schema,options:'-c search_path='+schema+',public'});
 try{
  await pool.query('CREATE SCHEMA '+schema);
  await pool.query(`CREATE TABLE donations(id uuid PRIMARY KEY,user_id uuid,amount_cents int,currency text,payment_status text,payment_provider text,payment_id text,badge_awarded_id uuid,coins_bonus int,completed_at timestamptz,manual_confirmation jsonb);
    CREATE UNIQUE INDEX payment_replay ON donations(payment_provider,payment_id) WHERE payment_provider='telegram_stars' AND payment_id IS NOT NULL;
    CREATE TABLE notifications(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid,type text,title text,body text CHECK(body<>'FAIL'),data jsonb,is_read bool DEFAULT false,read_at timestamptz);
    CREATE TABLE runtime_locks(lock_key text PRIMARY KEY,owner text,expires_at timestamptz);
    CREATE TABLE seasons(id uuid PRIMARY KEY,name text,is_active bool,rewards_distributed bool DEFAULT false,reward_config jsonb);
    CREATE TABLE season_rankings(id uuid PRIMARY KEY,season_id uuid REFERENCES seasons,mmr int,games_played int,final_rank int,reward_tier varchar(50));
    CREATE TABLE pending_challenges(id uuid PRIMARY KEY,challenger_id uuid,challenged_id uuid,status text,match_id uuid,expires_at timestamptz,runtime_match_id text);
    CREATE TABLE blocked_users(user_id uuid,blocked_user_id uuid);`);
  await pool.query(readFileSync(require.resolve('../../migrations/050_atomic_season_finalization.sql'),'utf8'));
  const user=randomUUID();
  async function donation(stars=false){const id=randomUUID();await pool.query("INSERT INTO donations(id,user_id,amount_cents,currency,payment_status,payment_provider) VALUES($1,$2,100,$3,'pending',$4)",[id,user,stars?'XTR':'USD',stars?'telegram_stars':null]);return id;}
  function confirm(id,body='Thanks',paymentId=null,owner='lease-owner',evidence={actorId:user,reference:'verified-transfer',method:'manual'}){
   let statement,params;confirmDonationAtomically({sqlQuery:(s,p)=>{statement=s;params=p;return[];}},id,user,paymentId,body,{key:'donation_confirmation:'+id,owner},paymentId===null?evidence:null);return pool.query(statement,params);
  }
  await t.test('notification failure rolls back confirmation; concurrent retries emit one receipt',async()=>{
   const id=await donation();await assert.rejects(confirm(id,'FAIL'),/check constraint/);
   assert.equal((await pool.query('SELECT payment_status FROM donations WHERE id=$1',[id])).rows[0].payment_status,'pending');
   const results=await Promise.all([confirm(id),confirm(id)]);
   assert.ok(results.some(result=>result.rowCount===1));
   for(const result of results)for(const row of result.rows)assert.equal(row.id,id);
   assert.equal((await pool.query('SELECT count(*)::int n FROM notifications')).rows[0].n,1);
   const receipt=(await pool.query('SELECT manual_confirmation FROM donations WHERE id=$1',[id])).rows[0].manual_confirmation;
   assert.equal(receipt.actorId,user);assert.equal(receipt.reference,'verified-transfer');assert.equal(receipt.method,'manual');assert.ok(receipt.confirmedAt);
   assert.equal((await confirm(id)).rows[0].id,id,'same evidence retry returns the existing donation');
   assert.equal((await confirm(id,'Thanks',null,'lease-owner',{actorId:user,reference:'different',method:'manual'})).rowCount,0);
   assert.equal((await pool.query('SELECT count(*)::int n FROM notifications')).rows[0].n,1,'receipt retry does not emit another notification');
  });
  await t.test('Stars replay rolls back the second receipt and status; stale lease cannot write',async()=>{
   const a=await donation(true),b=await donation(true);
   for(const id of [a,b])await pool.query("INSERT INTO runtime_locks VALUES($1,'lease-owner',now()+interval '1 minute')",['donation_confirmation:'+id]);
   assert.equal((await confirm(a,'Stars','telegram-id','stale-owner')).rowCount,0);
   await confirm(a,'Stars','telegram-id');await assert.rejects(confirm(b,'Stars','telegram-id'),/unique constraint/);
   assert.equal((await pool.query('SELECT payment_status FROM donations WHERE id=$1',[b])).rows[0].payment_status,'pending');
   assert.equal((await pool.query("SELECT count(*)::int n FROM notifications WHERE body='Stars'")).rows[0].n,1);
   assert.equal((await confirm(b)).rowCount,0,'manual confirmation cannot bypass Telegram verification');
  });
  async function season(config){const id=randomUUID();await pool.query('INSERT INTO seasons(id,name,is_active,reward_config) VALUES($1,$2,true,$3)',[id,'QA',config]);await pool.query('INSERT INTO season_rankings SELECT gen_random_uuid(),$1,mmr,12,NULL,NULL FROM unnest(ARRAY[1500,1300,1300]) mmr',[id]);return id;}
  const finalize=id=>pool.query('SELECT * FROM finalize_quiz_season($1)',[id]);
  await t.test('finalization failure restores ranks and active status; valid concurrent retry freezes final ranks',async()=>{
   const id=await season({broken:{min_rank:'invalid',max_rank:1}});
   await assert.rejects(finalize(id),/invalid input syntax/);
   assert.equal((await pool.query('SELECT count(*)::int n FROM season_rankings WHERE season_id=$1 AND final_rank IS NOT NULL',[id])).rows[0].n,0);
   assert.equal((await pool.query('SELECT is_active FROM seasons WHERE id=$1',[id])).rows[0].is_active,true);
   await pool.query('UPDATE seasons SET reward_config=$2 WHERE id=$1',[id,{winner:{min_rank:1,max_rank:1},participant:{min_games:10}}]);
   const results=await Promise.all([finalize(id),finalize(id)]);assert.deepEqual(results.map(r=>r.rows[0].already_ended).sort(),[false,true]);
   const ranks=(await pool.query('SELECT final_rank,reward_tier FROM season_rankings WHERE season_id=$1 ORDER BY final_rank',[id])).rows;
   assert.deepEqual(ranks,[{final_rank:1,reward_tier:'winner'},{final_rank:2,reward_tier:'participant'},{final_rank:3,reward_tier:'participant'}]);
   await pool.query('UPDATE season_rankings SET mmr=-mmr WHERE season_id=$1',[id]);await finalize(id);
   assert.deepEqual((await pool.query('SELECT final_rank,reward_tier FROM season_rankings WHERE season_id=$1 ORDER BY final_rank',[id])).rows,ranks);
   await assert.rejects(finalize(randomUUID()),/Season not found/);
  });
  function challengeSQL(id,matchId,decline=false){let statement,params;
   const nk={sqlExec(){},storageRead(requests){return requests.some(r=>r.key==='provisioning')?[{key:'provisioning',value:{status:'complete',schemaVersion:1}}]:[];},storageWrite(){return[];},matchCreate(){return matchId+'.nakama';},notificationSend(){},sqlQuery(s,p){
    if(s.includes('INSERT INTO runtime_locks'))return[{owner:p[1]}];
    if(s.startsWith('WITH ')){statement=s;params=p;return decline?[{challenger_id:user}]:[{id}];}
    if(s.includes('FROM pending_challenges'))return[{challenger_id:randomUUID(),challenged_id:user,status:'pending',expired:false}];
    return[];
   }};
   (decline?rpcDeclineChallenge:rpcAcceptChallenge)({userId:user},logger,nk,JSON.stringify({challengeId:id}));
   return{statement,params};
  }
  await t.test('accept and decline write once; a notification failure cannot leave an accepted challenge',async()=>{
   const id=randomUUID(),matchId=randomUUID();
   await pool.query("INSERT INTO pending_challenges(id,challenger_id,challenged_id,status,match_id,expires_at) VALUES($1,$2,$2,'pending',NULL,now()+interval '1 minute')",[id,user]);
   await pool.query("INSERT INTO notifications(user_id,type,data) VALUES($1,'friend_challenge',$2)",[user,{challengeId:id}]);
   const accept=challengeSQL(id,matchId);await pool.query('INSERT INTO runtime_locks VALUES($1,$2,now()+interval \'1 minute\')',accept.params.slice(3,5));
   await pool.query(`CREATE FUNCTION fail_read() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'notification unavailable'; END $$;
     CREATE TRIGGER test_fail_read BEFORE UPDATE ON notifications FOR EACH ROW EXECUTE FUNCTION fail_read();`);
   await assert.rejects(pool.query(accept.statement,accept.params),/notification unavailable/);
   assert.equal((await pool.query('SELECT status FROM pending_challenges WHERE id=$1',[id])).rows[0].status,'pending');
   await pool.query('DROP TRIGGER test_fail_read ON notifications');
   const results=await Promise.all([pool.query(accept.statement,accept.params),pool.query(accept.statement,accept.params)]);
   assert.equal(results.reduce((n,r)=>n+r.rowCount,0),1);
   const decline=challengeSQL(id,matchId,true);await pool.query('UPDATE runtime_locks SET owner=$2 WHERE lock_key=$1',decline.params.slice(2));
   assert.equal((await pool.query(decline.statement,decline.params)).rowCount,0);
   assert.equal((await pool.query('SELECT is_read FROM notifications WHERE data->>\'challengeId\'=$1',[id])).rows[0].is_read,true);
  });
  assert.equal((await pool.query("SELECT count(*)::int n FROM pg_stat_activity WHERE datname=current_database() AND application_name=$1 AND state LIKE 'idle in transaction%'",[schema])).rows[0].n,0);
 }finally{await pool.query('DROP SCHEMA IF EXISTS '+schema+' CASCADE');await pool.end();}
});
