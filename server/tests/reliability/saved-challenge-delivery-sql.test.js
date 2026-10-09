const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID,createHash}=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');
const {Pool}=require('pg');
const delivery=require('../../build/features/saved-challenge-delivery.js');
const history=require('../../build/main/match-history.js');
const logger={debug(){},info(){},warn(){},error(){}};
const url=process.env.SAVED_CHALLENGE_SQL_TEST_DATABASE_URL;

test('saved challenge delivery, recovery, reward ledger and private history against PostgreSQL',{skip:!url,timeout:120000},async t=>{
 const target=new URL(url);assert.ok(['127.0.0.1','localhost'].includes(target.hostname));
 assert.ok((target.port==='5545'&&target.pathname==='/saved_challenges')||(process.env.CI==='true'&&target.port==='5432'&&target.pathname==='/runtime_ci'),'Only disposable local/CI fixture databases are allowed');
 const schema='saved_delivery_test_'+randomUUID().replaceAll('-','');
 const pool=new Pool({connectionString:url,max:4,options:'-c search_path='+schema+',public',statement_timeout:15000});
 const creator=randomUUID(),recipient=randomUUID(),outsider=randomUUID(),challenge=randomUUID();
 const q=async(sql,args=[])=>(await pool.query(sql,args)).rows;
 const file=name=>fs.readFileSync(path.join(__dirname,'../../migrations',name),'utf8');
 let topic,questions,source,claimSQL,outboxClaimSQL,eventId,claim,records;
 async function rpc(fn,user,payload={}){
  const recorded=[];
  for(;;){let index=0,pending;const execute=(sql,args=[])=>{const at=index++;if(recorded[at]){assert.equal(sql,recorded[at].sql);assert.deepEqual(args,recorded[at].args);return recorded[at].rows}pending={sql,args};throw pending};
   try{return JSON.parse(fn({userId:user},logger,{sqlQuery:execute,sqlExec:execute,storageRead:()=>[]},JSON.stringify(payload)))}
   catch(error){if(error!==pending)throw error;recorded.push({...pending,rows:await q(pending.sql,pending.args)})}
  }
 }
 try{
  await q('CREATE SCHEMA '+schema);
  await q(`CREATE TABLE users(id uuid PRIMARY KEY,disable_time timestamptz);
   CREATE TABLE user_bans(user_id uuid,is_active boolean,is_permanent boolean,expires_at timestamptz);
   CREATE TABLE user_edge(source_id uuid,destination_id uuid,state int,PRIMARY KEY(source_id,destination_id));
   CREATE TABLE blocked_users(user_id uuid,blocked_user_id uuid,PRIMARY KEY(user_id,blocked_user_id));
   CREATE TABLE storage(user_id uuid,collection text,key text,value jsonb,read int DEFAULT 0,PRIMARY KEY(user_id,collection,key));
   CREATE TABLE categories(id uuid PRIMARY KEY,category_key text,name text,is_active boolean DEFAULT true);
   CREATE TABLE questions(id uuid PRIMARY KEY);
   CREATE TABLE notifications(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid,type text CHECK(type='system'),title text,body text,data jsonb,action_url text,is_read boolean DEFAULT false,created_at timestamptz DEFAULT now(),expires_at timestamptz);
   CREATE TABLE admin_audit_log(id uuid DEFAULT gen_random_uuid(),admin_id uuid,action_type text,target_type text,target_id text,old_value jsonb,new_value jsonb,metadata jsonb);
   CREATE TABLE ranked_reset_control(singleton boolean,history_cutoff_ms bigint);
   CREATE TABLE match_history_receipts(match_id text PRIMARY KEY);
   CREATE TABLE match_history(match_id text,category text,player1_id uuid,player2_id uuid,player1_score int,player2_score int,winner_id uuid,
    player1_mmr_before int,player2_mmr_before int,player1_mmr_after int,player2_mmr_after int,questions_data jsonb,duration_seconds int,completed_at timestamptz,game_mode text);
   INSERT INTO ranked_reset_control VALUES(true,0);
   CREATE FUNCTION lock_player_relationship(a uuid,b uuid) RETURNS void LANGUAGE sql AS $$ SELECT pg_advisory_xact_lock(hashtextextended(least(a,b)::text||greatest(a,b)::text,0)) $$;`);
  await q(file('052_match_review_archive.sql'));
  for(const migration of ['060_progression_catalogue_identity.sql','061_progression_accounting.sql','062_progression_functions.sql','111_saved_challenges.sql','112_saved_challenge_delivery.sql','115_saved_challenge_recovery.sql','117_saved_challenges_independent_play.sql'])await q(file(migration));
  await q('UPDATE progression_control SET capture_enabled=true,apply_enabled=true,ui_enabled=true,cohort_percent=100');
  await q('INSERT INTO users(id) VALUES($1),($2),($3)',[creator,recipient,outsider]);
  await q('INSERT INTO user_edge VALUES($1,$2,0),($2,$1,0)',[creator,recipient]);
  topic=randomUUID();await q("INSERT INTO categories(id,category_key,name) VALUES($1,'frozen-topic','Frozen topic')",[topic]);
  questions=Array.from({length:7},(_,i)=>({id:randomUUID(),questionText:'Frozen '+i,options:['A','B'],correctIndex:1,explanation:'Original explanation',passageText:'Original passage',...(i===0?{image:{id:'retained-image',url:'/frozen',alt:'Diagram',essential:true}}:{})}));
  const answers=questions.map((_,questionIndex)=>({questionIndex,answerIndex:questionIndex<5?1:0,correct:questionIndex<5,timeMs:500}));
  await q(`INSERT INTO saved_challenges(id,creator_id,recipient_id,request_id,category_id,topic_name,creator_identity,recipient_identity,status,question_count,pacing,scoring_version,published_at,expires_at)
   VALUES($1,$2,$3,$4,'frozen-topic','Frozen topic','{"displayName":"Creator"}','{"displayName":"Recipient"}','pending',7,'{}','quiz-speed-streak-v1',now()-interval '2 days',now()+interval '23 hours')`,[challenge,creator,recipient,randomUUID()]);
  for(let i=0;i<questions.length;i++)await q('INSERT INTO saved_challenge_questions VALUES($1,$2,$3)',[challenge,i+1,JSON.stringify(questions[i])]);
  await q(`INSERT INTO saved_challenge_attempts(challenge_id,user_id,status,phase,score,answers,completed_at) VALUES($1,$2,'completed','ended',500,$4,now()-interval '1 hour'),($1,$3,'not_started','idle',0,'[]',NULL)`,[challenge,creator,recipient,JSON.stringify(answers)]);

  await t.test('event claim races have one owner, and the invitation receipt survives a repeated completion',async()=>{
   await q("SELECT emit_saved_challenge_event($1,'published',$2)",[challenge,recipient]);
   let sentinel={};try{delivery.recoverSavedChallengeEvents({uuidv4:()=>randomUUID(),sqlQuery(sql){claimSQL=sql;throw sentinel}},logger)}catch(error){assert.equal(error,sentinel)}
   const owners=[randomUUID(),randomUUID()];const claimed=await Promise.all(owners.map(owner=>q(claimSQL,[owner])));
   assert.equal(claimed.reduce((n,r)=>n+r.length,0),1);const index=claimed[0].length?0:1;claim=owners[index];eventId=claimed[index][0].id;
   assert.equal((await q("SELECT finish_saved_challenge_event($1,$2,'[]','[]') AS done",[eventId,claim]))[0].done,true);
   assert.equal((await q("SELECT finish_saved_challenge_event($1,$2,'[]','[]') AS done",[eventId,claim]))[0].done,false);
   assert.equal((await q("SELECT count(*)::int n FROM saved_challenge_delivery_outbox WHERE kind='invitation'"))[0].n,1);
  });
  await t.test('24-hour reminder is deduplicated across concurrent runners; started attempts receive none',async()=>{
   await Promise.all(Array.from({length:4},()=>q('SELECT enqueue_saved_challenge_reminders(100)')));
   assert.equal((await q("SELECT count(*)::int n FROM saved_challenge_delivery_outbox WHERE kind='reminder'"))[0].n,1);
   await q("UPDATE saved_challenge_attempts SET status='in_progress' WHERE challenge_id=$1 AND user_id=$2",[challenge,recipient]);
   assert.equal((await q("SELECT saved_challenge_delivery_allowed(id) AS allowed FROM saved_challenge_delivery_outbox WHERE kind='reminder'"))[0].allowed,false);
   await q("UPDATE saved_challenge_attempts SET status='not_started' WHERE challenge_id=$1 AND user_id=$2",[challenge,recipient]);
  });
  await t.test('quiet hours preserve durable inbox, and outbox claims suppress duplicate concurrent delivery',async()=>{
   await q(`INSERT INTO storage(user_id,collection,key,value) VALUES($1,'settings','preferences',jsonb_build_object('quietHoursEnabled',true,'quietHoursStart',extract(hour FROM now() AT TIME ZONE 'UTC')::int,'quietHoursEnd',(extract(hour FROM now() AT TIME ZONE 'UTC')::int+2)%24))`,[recipient]);
   const sentinel={};try{delivery.dispatchSavedChallengeNotifications({uuidv4:()=>randomUUID(),sqlQuery(sql){outboxClaimSQL=sql;throw sentinel}},logger)}catch(error){assert.equal(error,sentinel)}
   const owners=[randomUUID(),randomUUID()];const claimed=await Promise.all(owners.map(owner=>q(outboxClaimSQL,[owner])));
   const deliveries=claimed.flat();assert.equal(new Set(deliveries.map(d=>d.id)).size,deliveries.length);
   const item=deliveries[0],owner=owners[claimed[0].includes(item)?0:1];
   const args=[item.id,owner,'Title','Body',JSON.stringify({type:'saved_challenge_'+item.kind}),'/challenges/'+challenge];
   await Promise.all([q('SELECT prepare_saved_challenge_inbox($1,$2,$3,$4,$5,$6)',args),q('SELECT prepare_saved_challenge_inbox($1,$2,$3,$4,$5,$6)',args)]);
   assert.equal((await q("SELECT count(*)::int n FROM notifications WHERE data->>'deliveryId'=$1",[item.id]))[0].n,1);
   assert.equal((await q('SELECT saved_challenge_delivery_allowed($1,true) AS allowed',[item.id]))[0].allowed,false);
   await q(`UPDATE storage SET value='{"challengeNotification":false}' WHERE user_id=$1`,[recipient]);
   assert.equal((await q('SELECT saved_challenge_delivery_allowed($1) AS allowed',[item.id]))[0].allowed,false);
   await q('DELETE FROM storage WHERE user_id=$1',[recipient]);
  });
  await t.test('creator learning reward settles once before opponent participation, with no head-to-head archive',async()=>{
   const completed=(await q('SELECT * FROM saved_challenge_attempts WHERE user_id=$1',[creator]))[0];
   const current=(await q('SELECT * FROM saved_challenges WHERE id=$1',[challenge]))[0];
   const facts={challenge:current,questions,attempt:{...completed,progression_context:{epochId:'progression-v1',rulesVersion:'xp-v1',catalogueVersion:'identity-v1',startedAtMs:Date.now()-3600001},progression_eligible:true,progression_question_facts:questions.map((question,index)=>({questionId:question.id,itemId:'frozen-'+index,topicId:topic,topicName:'Frozen topic',contentHash:'original-'+index,index}))}};
   source=delivery.buildSavedChallengeProgressionSource(facts,{sha256Hash:value=>createHash('sha256').update(value).digest('hex')})[0];
   await q('UPDATE saved_challenge_attempts SET progression_context=$2,progression_question_facts=$3,progression_eligible=true WHERE user_id=$1',
    [creator,JSON.stringify(facts.attempt.progression_context),JSON.stringify(facts.attempt.progression_question_facts)]);
   await q("SELECT emit_saved_challenge_event($1,'attempt_completed',$2)",[challenge,creator]);
   const eventOwner=randomUUID(),events=await q(claimSQL,[eventOwner]);assert.equal(events.length,1);
   const settle=()=>q("SELECT finish_saved_challenge_event($1,$2,'[]',$3) AS done",[events[0].id,eventOwner,JSON.stringify([source])]);
   const settled=await Promise.all([settle(),settle()]);assert.deepEqual(settled.flat().map(row=>row.done).sort(),[false,true]);
   // The first response can be lost; the replay still observes its durable ack.
   assert.equal((await settle())[0].done,false);
   const sourceId=(await q('SELECT id FROM progression_sources WHERE user_id=$1',[creator]))[0].id;
   const receipts=await Promise.all([q('SELECT apply_progression_source($1) AS receipt',[sourceId]),q('SELECT apply_progression_source($1) AS receipt',[sourceId])]);
   assert.equal(receipts[0][0].receipt.overall.delta,86);assert.equal(receipts[1][0].receipt.overall.delta,86);
   await q("SELECT capture_progression_sources('[]',$1)",[JSON.stringify([source])]);
   assert.equal((await q('SELECT xp::int xp FROM progression_accounts WHERE user_id=$1',[creator]))[0].xp,86);
   assert.equal((await q('SELECT count(*)::int n FROM progression_sources WHERE user_id=$1',[creator]))[0].n,1);
   assert.equal((await q("SELECT count(*)::int n FROM progression_ledger WHERE source_id=$1 AND component='win'",[sourceId]))[0].n,0);
   assert.equal((await q('SELECT count(*)::int n FROM player_match_archive'))[0].n,0);
  });
  await t.test('comparison event atomically persists frozen reviews and private history, with durable acknowledgement',async()=>{
   await q("UPDATE saved_challenge_attempts SET status='completed',phase='ended',score=100,answers=$2,completed_at=now() WHERE user_id=$1",[recipient,JSON.stringify(answers.map(a=>({...a,answerIndex:0,correct:false})))]);
   await q("UPDATE saved_challenges SET status='completed',completed_at=now() WHERE id=$1",[challenge]);
   const current=(await q('SELECT * FROM saved_challenges WHERE id=$1',[challenge]))[0];const attempts=await q('SELECT * FROM saved_challenge_attempts ORDER BY user_id');
   records=delivery.buildSavedChallengeArchives(current,attempts,questions);
   await q("SELECT emit_saved_challenge_event($1,'completed')",[challenge]);const owner=randomUUID(),events=await q(claimSQL,[owner]);
   assert.equal(events.length,1);assert.equal(events[0].event_type,'completed');
   await q(`CREATE FUNCTION fail_comparison_delivery() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.kind='completed' THEN RAISE EXCEPTION 'forced_delivery_failure';END IF;RETURN NEW;END $$;
    CREATE TRIGGER fail_comparison_delivery BEFORE INSERT ON saved_challenge_delivery_outbox FOR EACH ROW EXECUTE FUNCTION fail_comparison_delivery();`);
   await assert.rejects(q('SELECT finish_saved_challenge_event($1,$2,$3,$4)',[events[0].id,owner,JSON.stringify(records),'[]']),/forced_delivery_failure/);
   assert.equal((await q('SELECT count(*)::int n FROM player_match_archive'))[0].n,0);
   assert.equal((await q('SELECT processed_at FROM saved_challenge_events WHERE id=$1',[events[0].id]))[0].processed_at,null);
   await q('DROP TRIGGER fail_comparison_delivery ON saved_challenge_delivery_outbox');
   assert.equal((await q('SELECT finish_saved_challenge_event($1,$2,$3,$4) AS done',[events[0].id,owner,JSON.stringify(records),'[]']))[0].done,true);
   assert.equal((await q('SELECT count(*)::int n FROM player_match_archive'))[0].n,2);
   assert.equal((await q('SELECT count(*)::int n FROM match_history'))[0].n,1);
   assert.equal((await q('SELECT game_mode FROM match_history'))[0].game_mode,'saved_challenge');
   const mine=await rpc(history.rpcGetMatchReview,creator,{matchId:'saved-challenge:'+challenge});const theirs=await rpc(history.rpcGetMatchReview,recipient,{matchId:'saved-challenge:'+challenge});
   assert.equal(mine.questions[0].myAnswerIndex,1);assert.equal(theirs.questions[0].myAnswerIndex,0);assert.equal(mine.questions[0].image.id,'retained-image');
   await assert.rejects(rpc(history.rpcGetMatchReview,outsider,{matchId:'saved-challenge:'+challenge}),/unavailable/);
   await q('DELETE FROM saved_challenge_questions WHERE challenge_id=$1',[challenge]);
   assert.equal((await rpc(history.rpcGetMatchReview,creator,{matchId:'saved-challenge:'+challenge})).questions[0].questionText,'Frozen 0');
  });
  await t.test('retired frozen epoch captures and applies its own reward without rewriting current epoch',async()=>{
   const current=(await q('SELECT * FROM saved_challenges WHERE id=$1',[challenge]))[0];
   const completed=(await q('SELECT * FROM saved_challenge_attempts WHERE user_id=$1',[recipient]))[0];
   const facts={challenge:current,questions,attempt:{...completed,progression_context:{epochId:'progression-v1',rulesVersion:'xp-v1',catalogueVersion:'identity-v1',startedAtMs:Date.now()-3600001},progression_eligible:true,progression_question_facts:questions.map((question,index)=>({questionId:question.id,itemId:'frozen-'+index,topicId:topic,topicName:'Frozen topic',contentHash:'original-'+index,index}))}};
   await q('UPDATE saved_challenge_attempts SET progression_context=$2,progression_question_facts=$3,progression_eligible=true WHERE user_id=$1',[recipient,JSON.stringify(facts.attempt.progression_context),JSON.stringify(facts.attempt.progression_question_facts)]);
   const oldSource=delivery.buildSavedChallengeProgressionSource(facts,{sha256Hash:value=>createHash('sha256').update(value).digest('hex')})[0];
   await q("UPDATE progression_control SET epoch_id='new-epoch'");
   await assert.rejects(q("SELECT capture_progression_sources('[]',$1)",[JSON.stringify([oldSource])]),/UNSUPPORTED_RELEASE/);
   const captured=await q("SELECT capture_saved_challenge_progression_sources('[]',$1) AS captured",[JSON.stringify([oldSource])]);
   assert.equal(captured[0].captured.length,1);
   let retireSql;delivery.recoverRetiredSavedChallengeRewards({sqlQuery(sql){retireSql=sql;return[]}},logger,Infinity);
   const pending=await q(retireSql);assert.equal(pending.length,1);
   const receipt=(await q('SELECT apply_progression_source($1)::text AS result',[pending[0].id]))[0];
   const applied=delivery.recoverRetiredSavedChallengeRewards({sqlQuery(sql){return sql===retireSql?pending:[receipt]}},logger,Infinity);
   assert.equal(applied,1);assert.ok((await q('SELECT xp::int xp FROM progression_accounts WHERE user_id=$1 AND epoch_id=$2',[recipient,'progression-v1']))[0].xp>0);
   assert.equal((await q('SELECT epoch_id FROM progression_control'))[0].epoch_id,'new-epoch');
   assert.equal((await q(retireSql)).length,0);
   await q("UPDATE progression_control SET epoch_id='progression-v1'");
  });
  await t.test('native block deletes future contact receipts and preserves a completed comparison',async()=>{
   await q('INSERT INTO blocked_users VALUES($1,$2)',[creator,recipient]);
   assert.equal((await q('SELECT status FROM saved_challenges WHERE id=$1',[challenge]))[0].status,'completed');
   assert.equal((await q('SELECT count(*)::int n FROM notifications'))[0].n,0);
   assert.equal((await q("SELECT count(*)::int n FROM saved_challenge_delivery_outbox WHERE telegram_status='pending'"))[0].n,0);
   assert.equal((await q('SELECT count(*)::int n FROM player_match_archive'))[0].n,2);
   await q('DELETE FROM users WHERE id=$1',[creator]);
   assert.equal((await q('SELECT count(*)::int n FROM player_match_archive WHERE user_id=$1',[recipient]))[0].n,1);
  });
  await t.test('native unfriend cancels an open challenge without affecting either live match',async()=>{
   await q('DELETE FROM blocked_users');await q('INSERT INTO users(id) VALUES($1)',[creator]);
   const open=randomUUID();await q(`INSERT INTO saved_challenges(id,creator_id,recipient_id,request_id,category_id,topic_name,creator_identity,recipient_identity,question_count,pacing,scoring_version) VALUES($1,$2,$3,$4,'frozen-topic','Frozen','{}','{}',7,'{}','quiz-speed-streak-v1')`,[open,creator,recipient,randomUUID()]);
   await q("INSERT INTO saved_challenge_attempts(challenge_id,user_id,status,phase) VALUES($1,$2,'in_progress','answering'),($1,$3,'not_started','idle')",[open,creator,recipient]);
   await q(`INSERT INTO storage(user_id,collection,key,value) VALUES($1,'player_state','game_state',jsonb_build_object('matchId','creator-live')),($2,'player_state','game_state','{"matchId":"unrelated-live"}')`,[creator,recipient]);
   await q('DELETE FROM user_edge WHERE source_id=$1 AND destination_id=$2',[creator,recipient]);
   assert.equal((await q('SELECT status FROM saved_challenges WHERE id=$1',[open]))[0].status,'cancelled');
   assert.equal((await q("SELECT count(*)::int n FROM saved_challenge_attempts WHERE challenge_id=$1 AND status='abandoned'",[open]))[0].n,2);
   assert.equal((await q("SELECT count(*)::int n FROM storage WHERE user_id=$1 AND collection='player_state'",[creator]))[0].n,1);
   assert.equal((await q("SELECT value->>'matchId' AS owner FROM storage WHERE user_id=$1 AND collection='player_state'",[recipient]))[0].owner,'unrelated-live');
  });
 }finally{await q('DROP SCHEMA IF EXISTS '+schema+' CASCADE');await pool.end()}
});
