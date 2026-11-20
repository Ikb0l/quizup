// Exercise the installed migration functions against a disposable database.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Client } = require('pg');
const { setup: setupSeason } = require('../seasons/scenario.cjs');
const url = process.env.BANK_POLICY_TEST_DATABASE_URL;

test('question bank lifecycle across authoring, tournaments and seasons', {skip: !url}, async t => {
  assert.equal(new URL(url).hostname, '127.0.0.1');
  assert.equal(new URL(url).pathname, '/bank_policy_test');
  const db = new Client({ connectionString: url });
  await db.connect();
  t.after(() => db.end());
  const actor = randomUUID();
  const query = (sql, args) => db.query(sql, args);
  const first = async (sql, args) => (await query(sql, args)).rows[0];
  async function check(name, verify) {
    await t.test(name, async () => {
      await query('BEGIN');
      try {
        await query("INSERT INTO users(id,username) VALUES($1,$2)", [actor, 'bank_admin_'+actor]);
        await verify();
        await query('SET CONSTRAINTS ALL IMMEDIATE');
      } finally { await query('ROLLBACK'); }
    });
  }
  async function rejected(fn, pattern) {
    await query('SAVEPOINT attempted_edit');
    await assert.rejects(async () => { await fn(); await query('SET CONSTRAINTS ALL IMMEDIATE'); }, pattern);
    await query('ROLLBACK TO attempted_edit');
  }
  const topic = async (key, privateBank=true, parent=null) => (await first(
    "INSERT INTO categories(category_key,name,tournament_only,parent_id) VALUES($1,$1,$2,$3) RETURNING id", [key,privateBank,parent])).id;
  const questions = async (key,n) => (await query(`INSERT INTO questions(category,question_text,options,correct_index,difficulty)
    SELECT $1::text,$1::text||' item '||i,'["First","Second"]',0,'easy' FROM generate_series(1,$2::integer) i RETURNING id`,[key,n])).rows.map(q=>q.id);
  const event = async (key, policy='private', ids=null) => (await first(`INSERT INTO tournaments
    (name,format,bracket_size,question_count,total_rounds,registration_start,registration_end,tournament_start,status,
     created_by,category,question_pool_ids,overtime_enabled,bank_policy,match_rating_mode,eligibility_mode,rewards)
    VALUES('Fixture event','single_elimination',8,5,3,now()-interval '1 hour',now()+interval '1 hour',now()+interval '2 hours',
    'registration',$1,$2,$3,false,$4,'unrated','open','{}') RETURNING id`,[actor,key,ids,policy])).id;
  const bankSize = async (key,policy) => (await first('SELECT count(*)::int AS n FROM event_bank_questions($1,NULL,$2)',[key,policy])).n;

  await check('a restored package preserves inherited privacy, original IDs and public exposure', async () => {
    await query('SAVEPOINT source_library');
    const root=await topic('backup_parent'), child=await topic('backup_child',false,root);
    await query("UPDATE categories SET rating_policy='topic' WHERE id=$1",[child]);
    const ids=await questions('backup_child',2);
    await query('INSERT INTO public_question_exposures(selection_key) SELECT selection_key FROM questions WHERE id=$1',[ids[0]]);
    const packageId=randomUUID();
    await query('SELECT create_question_backup($1,$2)',[packageId,actor]);
    const header=(await first('SELECT categories FROM admin_question_exports WHERE id=$1',[packageId])).categories;
    const topics=header.filter(c=>c.categoryKey.startsWith('backup_')).map(c=>({...c,parentKey:c.parentId?'backup_parent':null}));
    const records=(await query("SELECT content FROM admin_question_backup_rows WHERE export_id=$1 AND content->>'category'='backup_child' ORDER BY ordinal",[packageId])).rows.map(r=>r.content);
    await query('ROLLBACK TO source_library');
    async function stage(metadata) {
      const id=randomUUID();
      await query("INSERT INTO admin_question_imports(id,owner_id,name,source_hash,expected_rows,metadata) VALUES($1,$2,'Fixture backup','test',2,$3)",
        [id,actor,metadata]);
      const batch=records.map((r,i)=>({row:i+1,content:{...r,sourceId:r.id}}));
      const job=(await first('SELECT append_question_import_rows($1,$2,$3::jsonb) AS j',[actor,id,JSON.stringify(batch)])).j;
      return {id,revision:job.revision};
    }
    const meta={restoreBackup:true,packageVersion:3,packageId,categories:topics};
    const restore=async job=>(await first('SELECT commit_question_import($1,$2,$3,false) AS j',[actor,job.id,job.revision])).j;
    const firstJob=await stage(meta);assert.equal((await restore(firstJob)).imported_rows,2);
    assert.equal((await restore(firstJob)).status,'published');
    const restored=await first("SELECT tournament_only,tournament_category_private(category_key) AS effective,rating_policy FROM categories WHERE category_key='backup_child'");
    assert.deepEqual(restored,{tournament_only:false,effective:true,rating_policy:'topic'});
    assert.equal(await bankSize('backup_parent','private'),1);
    assert.equal((await first('SELECT count(*)::int AS n FROM questions WHERE id=ANY($1::uuid[])',[ids])).n,2);
    const again=await stage(meta);assert.equal((await restore(again)).skipped_rows,2);
    const unknown=await stage({...meta,categories:topics.map(({tournamentOnly,...rest})=>rest)});
    await rejected(()=>restore(unknown),/BACKUP_REVIEW_REQUIRED/);
    await query("UPDATE questions SET explanation='An editor has changed this answer.' WHERE id=$1",[ids[0]]);
    const conflict=await stage(meta);await rejected(()=>restore(conflict),/BACKUP_QUESTION_CONFLICT/);
  });
  await check('inherited banks, fixed mixed pools and staged replacement protect the correct questions', async () => {
    const parent=await topic('guard_parent'),child=await topic('guard_child',false,parent),unused=await topic('guard_unused',false);
    const ids=await questions('guard_child',5), tournament=await event('guard_parent');
    await rejected(()=>query('UPDATE categories SET parent_id=NULL WHERE id=$1',[child]),/TOURNAMENT_BANK_RESERVED/);
    await rejected(()=>query('UPDATE questions SET is_active=false WHERE id=$1',[ids[0]]),/SCHEDULED_BANK_UNREADY/);
    await query('UPDATE questions SET is_active=false WHERE id=$1',[ids[0]]);
    await query("INSERT INTO questions(category,difficulty,question_text,options,correct_index) VALUES('guard_child','easy','Replacement question','[\"A\",\"B\"]',0)");
    await query('SET CONSTRAINTS ALL IMMEDIATE');
    await query("UPDATE tournaments SET status='cancelled' WHERE id=$1",[tournament]);
    await event(null,'private',(await query("SELECT id FROM questions WHERE category='guard_child' AND is_active")).rows.map(q=>q.id));
    await query('UPDATE categories SET tournament_only=true WHERE id=$1',[unused]);
    assert.equal((await first('SELECT count(*)::int AS n FROM topic_bank_dependencies($1)',[unused])).n,0);
  });
  await check('editing another topic name preserves a final review',async()=>{
    const other=await topic('name_edit');await topic('final_review');await questions('final_review',6);
    const fingerprint=async()=> (await first("SELECT season_final_dependencies('{\"delivery\":\"online\",\"online\":{\"topicKey\":\"final_review\"}}') AS h")).h;
    const before=await fingerprint();
    await query("UPDATE categories SET name='Edited',tournament_only=tournament_only,parent_id=parent_id WHERE id=$1",[other]);
    assert.equal(await fingerprint(),before);
  });
  await check('an explicit rating policy on a leaf still inherits visibility from its parent',async()=>{
    const parent=await topic('season_bank_parent',false);
    await setupSeason({query(sql,args){
      if(sql==='INSERT INTO categories(id,category_key,name) VALUES($1,$2,$2)') return query("INSERT INTO categories(id,category_key,name,rating_policy,parent_id) VALUES($1,$2,$2,'global',$3)",[...args,parent]);
      if(sql==='INSERT INTO questions(category) SELECT $1 FROM generate_series(1,30)') return questions(args[0],30);
      return query(sql,args);
    }});
    await rejected(()=>query('UPDATE categories SET tournament_only=true WHERE id=$1',[parent]),/SEASON_PUBLISHED_TOPIC_DEPENDENCY/);
  });
  await check('ordinary games can share a casual bank and exposure is recorded before delivery',async()=>{
    await topic('casual_subject',false); const ids=await questions('casual_subject',8);
    await topic('casual_reserved');const protectedIds=await questions('casual_reserved',5);
    assert.equal(await bankSize('casual_subject','private'),0);
    assert.equal(await bankSize('casual_reserved','ordinary'),0);
    const id=await event('casual_subject','ordinary');
    await rejected(()=>query("UPDATE tournaments SET match_rating_mode='topic_policy' WHERE id=$1",[id]),/ordinary_tournament_scope/);
    await query("UPDATE tournaments SET status='in_progress' WHERE id=$1",[id]);
    assert.equal((await first('SELECT question_publicly_available($1) AS available',[ids[0]])).available,true);
    assert.equal((await first('SELECT admit_frozen_event_questions($1,$2::uuid[]) AS ok',[id,[protectedIds[0]]])).ok,false);
    assert.equal((await first('SELECT admit_frozen_event_questions($1,$2::uuid[]) AS ok',[id,[ids[0]]])).ok,true);
    assert.equal((await first('SELECT count(*)::int AS n FROM public_question_exposures x JOIN questions q USING(selection_key) WHERE q.id=$1',[ids[0]])).n,1);
    await rejected(()=>query("UPDATE tournaments SET bank_policy='private' WHERE id=$1",[id]),/fixed after it starts/);
    await query("UPDATE tournaments SET status='completed' WHERE id=$1",[id]);
    await query("UPDATE categories SET tournament_only=true WHERE category_key='casual_subject'");
    assert.equal(await bankSize('casual_subject','private'),7);
  });
  await check('a published private replay cannot count or admit content released to ordinary players',async()=>{
    const k='after_publication',bank=await topic(k),ids=await questions(k,12),id=await event(k);
    await query("UPDATE tournaments SET status='in_progress' WHERE id=$1",[id]);
    const players=(await query("INSERT INTO tournament_participants(tournament_id,user_id,mmr_at_registration,seed_number) VALUES($1,$2,1000,1),($1,$3,1000,2) RETURNING id",[id,actor,randomUUID()])).rows;
    const m=await first("INSERT INTO tournament_matches(tournament_id,round_number,match_number,status,completed_at,player1_participant_id,player2_participant_id,winner_participant_id,best_of) VALUES($1,1,1,'completed',now(),$2,$3,$2,1) RETURNING id",[id,players[0].id,players[1].id]);
    await query("UPDATE tournaments SET status='completed',finalization_completed_at=now() WHERE id=$1",[id]);
    await query(`INSERT INTO tournament_operations(tournament_id,policy,publication_state,publication_version,created_by)
      VALUES($1,'{"replayBudget":2,"publication":"manual","windowMinutes":20}','published',1,$2)`,[id,actor]);
    await query('UPDATE categories SET tournament_only=false WHERE id=$1',[bank]);
    await query('SELECT * FROM reserve_public_questions($1::uuid[])',[ids.slice(0,8)]);
    const preview=(await first("SELECT tournament_replay_impact($1,$2,'series',NULL,NULL) AS v",[id,m.id])).v;
    assert.equal(preview.allowed,false);
    assert.equal(preview.content.freshQuestions,4);
    assert.equal((await first('SELECT count(*)::int AS n FROM tournament_start_candidates($1,NULL,NULL)',[m.id])).n,4);
    assert.equal((await first('SELECT admit_frozen_event_questions($1,$2::uuid[]) AS ok',[id,ids.slice(0,1)])).ok,false);
  });
  await check('finished matches with closed appeals can be published after a worker gap',async()=>{
    const k='finished_fixture';await topic(k);await questions(k,8);const id=await event(k);
    await query("UPDATE tournaments SET status='in_progress' WHERE id=$1",[id]);
    await query("INSERT INTO tournament_matches(tournament_id,round_number,match_number,status,completed_at) VALUES($1,1,1,'completed',now()-interval '1 day')",[id]);
    await query(`INSERT INTO tournament_operations(tournament_id,policy,publication_state,created_by,created_at)
      VALUES($1,'{"outageSeconds":90,"publication":"manual"}','provisional',$2,now()-interval '1 day')`,[id,actor]);
    await query("UPDATE tournament_operations_heartbeat SET last_seen_at=now()-interval '30 minutes',last_success_at=now()-interval '30 minutes'");
    await query('SELECT tournament_operations_maintenance(1)');
    assert.equal((await first('SELECT outage_at FROM tournament_operations WHERE tournament_id=$1',[id])).outage_at,null);
    await query("UPDATE tournament_matches SET appeal_until=now()+interval '1 hour' WHERE tournament_id=$1",[id]);
    await query("UPDATE tournament_operations_heartbeat SET last_seen_at=now()-interval '30 minutes',last_success_at=now()-interval '30 minutes'");
    await query('SELECT tournament_operations_maintenance(1)');
    assert.ok((await first('SELECT outage_at FROM tournament_operations WHERE tournament_id=$1',[id])).outage_at);
  });
});
