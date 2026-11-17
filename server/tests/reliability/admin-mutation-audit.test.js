const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { Client } = require('pg');
const { withAdminMutationAudit } = require('../../build/main/admin-mutation-audit.js');

test('admin adapter retains bound values and stable operation steps, leaving transient locks outside replay', () => {
  const actor = randomUUID(), operationId = randomUUID(), calls = [];
  const nk = {
    uuidv4: randomUUID,
    sqlQuery(sql, params) {
      calls.push({ sql, params });
      return sql.includes('execute_admin_mutation') ? [{result:Array.from(Buffer.from(JSON.stringify({rows:[{id:'row'}],rowsAffected:1}),'utf8'))}] : [];
    },
    sqlExec() { return {rowsAffected:0}; },
  };
  for (let attempt = 0; attempt < 2; attempt++) {
    const wrapped = withAdminMutationAudit(nk, actor, 42, 'question_create', {operationId});
    const id = wrapped.uuidv4();
    wrapped.sqlQuery('INSERT INTO runtime_locks(lock_key) VALUES($1) RETURNING owner', ['lock']);
    assert.equal(wrapped.sqlExec('INSERT INTO questions(id,question_text) VALUES($1,$2)', [id,"$1'); DELETE FROM questions; --"]).rowsAffected, 1);
    assert.deepEqual(wrapped.sqlQuery('UPDATE questions SET question_text=$1 WHERE id=$2 RETURNING id', ['new',id]), [{id:'row'}]);
  }
  const receipts = calls.filter(c=>c.sql.includes('execute_admin_mutation'));
  assert.deepEqual(receipts[0].params, receipts[2].params);
  assert.deepEqual(receipts[1].params, receipts[3].params);
  assert.notEqual(receipts[0].params[3], receipts[1].params[3]);
  assert.equal(calls.filter(c=>c.sql.includes('INSERT INTO runtime_locks')).length, 2);
});

test('repeated bot-fill inserts receive distinct retryable audit steps', () => {
  const operationId = randomUUID();
  const receipts = new Map();
  const calls = [];
  const nk = {
    uuidv4: randomUUID,
    sqlQuery(sql, params) {
      assert.match(sql, /execute_admin_mutation/);
      const [actor, , operation, step, , statement, values] = params;
      const key = `${actor}:${operation}:${step}`;
      const fingerprint = JSON.stringify([statement, values]);
      const previous = receipts.get(key);
      if (previous && previous !== fingerprint) throw new Error('Admin operation identity reused for a different mutation');
      receipts.set(key, fingerprint);
      calls.push({ step, statement, values });
      return [{ result: JSON.stringify({ rows: [{ id: `bot_${calls.length}` }], rowsAffected: 1 }) }];
    },
  };
  const actor = randomUUID();
  const sql = 'INSERT INTO tournament_participants(tournament_id,seed_number) VALUES($1,$2) RETURNING id';
  const otherSql = 'UPDATE tournaments SET updated_at=NOW() WHERE id=$1';
  const first = withAdminMutationAudit(nk, actor, 42, 'start_tournament', { operationId });
  first.sqlExec(otherSql, ['event']);
  for (let seed = 1; seed <= 7; seed++) {
    assert.equal(first.sqlQuery(sql, ['event', seed]).length, 1);
  }
  const initialSteps = calls.filter(call => call.statement === sql).map(call => call.step);
  assert.equal(new Set(initialSteps).size, 7);
  assert.ok(initialSteps.every(step => Number.isInteger(step) && step >= 0 && step <= 0x7fffffff));

  // On retry, an unrelated completed statement may be skipped. The same SQL
  // occurrence still resolves to the original receipt identity.
  const retry = withAdminMutationAudit(nk, actor, 42, 'start_tournament', { operationId });
  for (let seed = 1; seed <= 7; seed++) retry.sqlQuery(sql, ['event', seed]);
  assert.deepEqual(calls.slice(-7).map(call => call.step), initialSteps);
  assert.equal(receipts.size, 8);
});

test('a retry reuses pre-upgrade receipts for noncolliding occurrences', () => {
  const sql = 'INSERT INTO tournament_participants(tournament_id,seed_number) VALUES($1,$2) RETURNING id';
  const operationId = randomUUID(), actor = randomUUID();
  function oldStep(occurrence) {
    const identity = `${sql}:${occurrence}`;
    let hash = 0;
    for (let i = 0; i < identity.length; i++) hash = ((hash * 31) + identity.charCodeAt(i)) | 0;
    return hash >>> 1;
  }
  assert.equal(oldStep(1), oldStep(2));
  assert.equal(oldStep(3), oldStep(4));
  const oldReceipts = new Map([
    [oldStep(0), JSON.stringify(['event', 1])],
    [oldStep(1), JSON.stringify(['event', 2])],
  ]);
  let newEffects = 0;
  const usedSteps = [];
  const nk = {
    uuidv4: randomUUID,
    sqlQuery(statement, params) {
      assert.match(statement, /execute_admin_mutation/);
      const step = params[3], values = params[6];
      usedSteps.push(step);
      const previous = oldReceipts.get(step);
      if (previous && previous !== values) throw new Error('Admin operation identity reused for a different mutation');
      if (!previous) {
        oldReceipts.set(step, values);
        newEffects++;
      }
      return [{ result: JSON.stringify({ rows: [{ id: `row_${step}` }], rowsAffected: 1 }) }];
    },
  };
  const retry = withAdminMutationAudit(nk, actor, 42, 'start_tournament', { operationId });
  for (let seed = 1; seed <= 4; seed++) retry.sqlQuery(sql, ['event', seed]);
  assert.deepEqual([usedSteps[0], usedSteps[1]], [oldStep(0), oldStep(1)]);
  assert.equal(new Set(usedSteps).size, 4);
  assert.equal(newEffects, 2);
});

test('PostgreSQL audit failure rolls back mutations; retries and concurrent requests commit one row history',
  {skip:process.env.CONTENT_SQL_TESTS!=='1'}, async t => {
  const db = new Client(); await db.connect(); const schema='admin_audit_'+process.pid;
  await db.query('CREATE SCHEMA '+schema); await db.query('SET search_path TO '+schema+',public');
  t.after(async()=>{await db.query('DROP SCHEMA '+schema+' CASCADE');await db.end()});
  await db.query(`CREATE TABLE questions(id uuid PRIMARY KEY,question_text text,options jsonb);
    CREATE TABLE categories(id uuid PRIMARY KEY,name text);
    CREATE TABLE rank_tiers(id uuid PRIMARY KEY,name text);
    CREATE TABLE game_config(config_key text PRIMARY KEY,config_value jsonb);
    CREATE TABLE tournaments(id uuid PRIMARY KEY,name text);
    CREATE TABLE tournament_matches(id uuid PRIMARY KEY,tournament_id uuid,status text);
    CREATE TABLE mmr_adjustments(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid,user_telegram_id bigint,adjusted_by uuid,old_mmr integer,new_mmr integer,adjustment integer,reason text,created_at timestamptz DEFAULT now());
    CREATE TABLE admin_audit_log(id uuid DEFAULT gen_random_uuid(),admin_id uuid,admin_telegram_id bigint,action_type text,target_type text,target_id text,old_value jsonb,new_value jsonb,metadata jsonb,created_at timestamptz DEFAULT now());
    CREATE FUNCTION fail_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'audit unavailable'; END $$;
    CREATE TRIGGER injected_audit_failure BEFORE INSERT ON admin_audit_log FOR EACH ROW EXECUTE FUNCTION fail_audit();`);
  await db.query(fs.readFileSync(path.join(__dirname,'../../migrations/073_admin_mutation_audit.sql'),'utf8'));
  await db.query(fs.readFileSync(path.join(__dirname,'../../migrations/183_admin_topic_mmr.sql'),'utf8'));
  const actor=randomUUID(), operation=randomUUID(), question=randomUUID();
  const exec='SELECT execute_admin_mutation($1,$2,$3,$4,$5,$6,$7,$8,$9) AS result';
  const text="Quote ' slash \\ token $1); DELETE FROM questions; --";
  const params=[actor,42,operation,0,'question_create','INSERT INTO questions(id,question_text,options) VALUES($1,$2,$3) RETURNING *',JSON.stringify([question,text,JSON.stringify(['A','B'])]),true,'Review correction'];
  await assert.rejects(db.query(exec,params),/audit unavailable/);
  assert.equal((await db.query('SELECT count(*)::int n FROM questions')).rows[0].n,0);
  assert.equal((await db.query('SELECT count(*)::int n FROM admin_mutation_receipts')).rows[0].n,0);
  const projection='SELECT project_admin_mmr_adjustment($1,$2,$3,$4,$5,$6,$7,$8)';
  const projectionArgs=[actor,42,randomUUID(),43,1000,1100,'Corrected rating','mmr-retry'];
  await assert.rejects(db.query(projection,projectionArgs),/audit unavailable/);
  assert.equal((await db.query('SELECT count(*)::int n FROM mmr_adjustments')).rows[0].n,0);
  await db.query('DROP TRIGGER injected_audit_failure ON admin_audit_log');
  const peer=new Client();await peer.connect();await peer.query('SET search_path TO '+schema+',public');t.after(()=>peer.end());
  const attempts=await Promise.all([db.query(exec,params),peer.query(exec,params)]);
  assert.deepEqual(attempts[0].rows,attempts[1].rows);
  assert.equal(attempts[0].rows[0].result.rows[0].question_text,text);
  assert.equal((await db.query('SELECT count(*)::int n FROM admin_audit_log')).rows[0].n,1);
  const first=(await db.query('SELECT * FROM admin_audit_log')).rows[0];
  assert.equal(first.old_value,null);assert.equal(first.new_value.id,question);assert.equal(first.admin_id,actor);assert.equal(first.metadata.operationId,operation);
  await assert.rejects(db.query(exec,[...params.slice(0,6),JSON.stringify([question,'different','[]']),true,'Review correction']),/reused/);
  await db.query(exec,[actor,42,operation,1,'question_update','UPDATE questions SET question_text=$1 WHERE id=$2',JSON.stringify(['edited',question]),false,null]);
  const updated=(await db.query("SELECT * FROM admin_audit_log WHERE action_type='question_update'")).rows[0];
  assert.equal(updated.old_value.question_text,text);assert.equal(updated.new_value.question_text,'edited');
  // No actor context leaks into a later unrelated statement on the same connection.
  await db.query('UPDATE questions SET question_text=$1 WHERE id=$2',['system update',question]);
  assert.equal((await db.query('SELECT count(*)::int n FROM admin_audit_log')).rows[0].n,2);
  for(const table of ['categories','rank_tiers','tournaments']){
    await db.query(exec,[actor,42,randomUUID(),0,'create_'+table,'INSERT INTO '+table+'(id,name) VALUES($1,$2)',JSON.stringify([randomUUID(),'Name']),false,null]);
    assert.equal((await db.query('SELECT count(*)::int n FROM admin_audit_log WHERE target_type=$1',[table])).rows[0].n,1);
  }
  await db.query(exec,[actor,42,randomUUID(),0,'settings_update','INSERT INTO game_config VALUES($1,$2)',JSON.stringify(['telegram_bot_token',JSON.stringify('secret-value')]),false,null]);
  const secret=(await db.query("SELECT new_value FROM admin_audit_log WHERE target_type='game_config'")).rows[0].new_value;
  assert.equal(secret.config_value,'[redacted]');
  // An array parameter retains PostgreSQL array semantics, including the empty set.
  await db.query(exec,[actor,42,operation,2,'question_delete','DELETE FROM questions WHERE id=ANY($1::uuid[])',JSON.stringify([[]]),false,null]);
  assert.equal((await db.query('SELECT count(*)::int n FROM questions')).rows[0].n,1);
  await db.query(exec,[actor,42,operation,3,'question_delete','DELETE FROM questions WHERE id=ANY($1::uuid[])',JSON.stringify([[question]]),false,null]);
  assert.equal((await db.query('SELECT count(*)::int n FROM questions')).rows[0].n,0);
  await db.query(projection,projectionArgs);await db.query(projection,projectionArgs);
  assert.equal((await db.query('SELECT count(*)::int n FROM mmr_adjustments')).rows[0].n,1);
  assert.equal((await db.query("SELECT count(*)::int n FROM admin_audit_log WHERE action_type='mmr_adjust'")).rows[0].n,1);
  const topicOperation=randomUUID(),topicCategory=randomUUID();
  await db.query('INSERT INTO categories(id,name) VALUES($1,$2)',[topicCategory,'English Grammar']);
  const topicProjection='SELECT project_admin_topic_mmr_adjustment($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)';
  const topicArgs=[actor,42,randomUUID(),43,1200,1500,'Topic correction',topicOperation,
    topicCategory,'english_grammar','English Grammar',false,'topic','english_grammar:3:topic',Date.now()];
  await db.query(topicProjection,topicArgs);
  await db.query(topicProjection,topicArgs);
  const topicRows=(await db.query(
    "SELECT rating_scope,category_key,old_mmr,new_mmr FROM mmr_adjustments WHERE operation_id=$1",
    [topicOperation],
  )).rows;
  assert.deepEqual(topicRows,[{
    rating_scope:'topic',category_key:'english_grammar',old_mmr:1200,new_mmr:1500,
  }]);
  assert.equal((await db.query(
    "SELECT count(*)::int n FROM admin_audit_log WHERE action_type='topic_mmr_adjust'",
  )).rows[0].n,1);
  await assert.rejects(db.query(topicProjection,[...topicArgs.slice(0,5),1600,...topicArgs.slice(6)]),
    /different topic MMR adjustment/);
});

test('qualification, replay and event-scoped delivery use stable audited receipts',()=>{
  const calls=[],actor=randomUUID(),operationId=randomUUID();
  const nk={uuidv4:randomUUID,sqlQuery(sql,params){calls.push({sql,params});return [{result:JSON.stringify({rows:[{ok:true}],rowsAffected:1})}];}};
  const statements=['SELECT snapshot_tournament_qualification($1)','SELECT finalize_tournament_qualification($1)',
    'SELECT replay_tournament_tiebreak($1)','SELECT deliver_tournament_qualification_notifications(100,$1)',
    'UPDATE tournament_qualification_outbox SET attempts=0 WHERE tournament_id=$1 AND delivered_at IS NULL'];
  for(let attempt=0;attempt<2;attempt++){
    const wrapped=withAdminMutationAudit(nk,actor,42,'qualification',{operationId});
    for(const sql of statements)wrapped.sqlQuery(sql,['event']);
  }
  assert.ok(calls.every(call=>call.sql.includes('execute_admin_mutation')));
  assert.deepEqual(calls.slice(0,5),calls.slice(5));
});
