const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID,createHash}=require('node:crypto');
const {Client}=require('pg');
const url=process.env.ADMIN_WORKSPACE_DATABASE_URL;
test('publishing workspace preserves revisions, ownership, cancellation and atomic publication',{skip:!url},async t=>{
  const db=new Client({connectionString:url});await db.connect();t.after(()=>db.end());
  const database=(await db.query('SELECT current_database() AS name')).rows[0].name;
  assert.match(database,/admin_verify|admin_test/,'This test requires its dedicated database');
  const actor=randomUUID(),other=randomUUID(),category='audit_'+randomUUID().slice(0,8);
  await db.query('INSERT INTO users(id,username) VALUES($1,$2),($3,$4)',[actor,'audit_'+actor,other,'audit_'+other]);
  await db.query('INSERT INTO categories(category_key,name) VALUES($1,$2)',[category,'Workspace verification']);
  const q={category,difficulty:'easy',questionType:'mcq',questionText:'Workspace audit?',options:['One','Two'],correctIndex:0,explanation:'One.',sourceReference:'',passageText:'A passage.',image:null,isActive:true};
  const draft=randomUUID();
  await db.query('INSERT INTO admin_question_drafts(id,owner_id,content) VALUES($1,$2,$3)',[draft,actor,q]);
  await assert.rejects(db.query('SELECT publish_question_draft($1,$2,1,$3)',[other,draft,q]),/not found/);
  const publish=()=>db.query('SELECT publish_question_draft($1,$2,1,$3) AS result',[actor,draft,q]);
  const first=(await publish()).rows[0].result;
  const retry=(await publish()).rows[0].result;
  assert.equal(first.question_id,retry.question_id);
  const id=first.question_id;
  assert.equal(Number((await db.query('SELECT count(*) AS n FROM question_revisions WHERE question_id=$1',[id])).rows[0].n),1);
  await db.query('UPDATE questions SET times_shown=times_shown+1 WHERE id=$1',[id]);
  assert.equal((await db.query('SELECT revision FROM questions WHERE id=$1',[id])).rows[0].revision,1);
  await db.query("UPDATE questions SET explanation='Editor A' WHERE id=$1 AND revision=1",[id]);
  const stale=await db.query("UPDATE questions SET explanation='Editor B' WHERE id=$1 AND revision=1",[id]);
  assert.equal(stale.rowCount,0);
  assert.equal(Number((await db.query('SELECT count(*) AS n FROM question_revisions WHERE question_id=$1',[id])).rows[0].n),2);
  const conflictingDraft=randomUUID();
  await db.query('INSERT INTO admin_question_drafts(id,owner_id,question_id,base_revision,content) VALUES($1,$2,$3,1,$4)',[conflictingDraft,actor,id,q]);
  await assert.rejects(db.query('SELECT publish_question_draft($1,$2,1,$3)',[actor,conflictingDraft,q]),/EDIT_CONFLICT/);
  async function job(contents) {
    const jid=randomUUID();await db.query('INSERT INTO admin_question_imports(id,owner_id,name,source_hash,expected_rows) VALUES($1,$2,$3,$4,$5)',[jid,actor,'Verification',createHash('sha256').update(jid).digest('hex'),contents.length]);
    const result=await db.query('SELECT append_question_import_rows($1,$2,$3) AS result',[actor,jid,JSON.stringify(contents.map((content,i)=>({row:i+1,content,error:content?null:'Invalid options'})))]);
    return result.rows[0].result;
  }
  const partial=await job([{...q,questionText:'Valid staged question'},null]);
  assert.equal(partial.status,'ready');
  await assert.rejects(db.query('SELECT commit_question_import($1,$2,$3,false)',[actor,partial.id,partial.revision]),/invalid rows/);
  assert.equal(Number((await db.query("SELECT count(*) AS n FROM questions WHERE question_text='Valid staged question' AND category=$1",[category])).rows[0].n),0);
  const complete=(await db.query('SELECT commit_question_import($1,$2,$3,true) AS result',[actor,partial.id,partial.revision])).rows[0].result;
  assert.equal(complete.imported_rows,1);assert.equal(complete.status,'published');
  const again=(await db.query('SELECT commit_question_import($1,$2,$3,true) AS result',[actor,partial.id,partial.revision])).rows[0].result;assert.equal(again.imported_rows,1);
  const duplicate=await job([{...q,explanation:'Editor A'}]);
  const dup=(await db.query('SELECT commit_question_import($1,$2,$3,false) AS result',[actor,duplicate.id,duplicate.revision])).rows[0].result;
  assert.equal(dup.imported_rows,0);assert.equal(dup.skipped_rows,1);
  const failed=await job([{...q,questionText:'Must roll back'}, {...q,category:'missing_'+randomUUID()}]);
  await assert.rejects(db.query('SELECT commit_question_import($1,$2,$3,false)',[actor,failed.id,failed.revision]),/no longer available/);
  assert.equal(Number((await db.query("SELECT count(*) AS n FROM questions WHERE question_text='Must roll back' AND category=$1",[category])).rows[0].n),0);
  const cancelled=await job([{...q,questionText:'Never published'}]);
  await db.query("UPDATE admin_question_imports SET status='cancelled' WHERE id=$1",[cancelled.id]);
  await assert.rejects(db.query('SELECT commit_question_import($1,$2,$3,false)',[actor,cancelled.id,cancelled.revision]),/changed/);
  await assert.rejects(db.query('SELECT append_question_import_rows($1,$2,$3)',[actor,cancelled.id,JSON.stringify([{row:1,content:q,error:null}])]),/no longer accepts/);
  // The package importer uses SELECT INTO STRICT. An import belonging to
  // another actor must be indistinguishable from a missing ID (no_data_found).
  for (const target of [complete.id, randomUUID()]) {
    await assert.rejects(db.query('SELECT commit_question_import($1,$2,$3,false)',[other,target,complete.revision]), { code: 'P0002' });
  }
});

test('backup publication restores topic hierarchy and concurrent publication remains idempotent',{skip:!url},async t=>{
  const db=new Client({connectionString:url});const second=new Client({connectionString:url});await db.connect();await second.connect();t.after(async()=>{await db.end();await second.end();});
  assert.match((await db.query('SELECT current_database() AS name')).rows[0].name,/admin_verify|admin_test/);
  const actor=randomUUID(),id=randomUUID(),parent='backup_'+randomUUID().slice(0,8),child=parent+'_child';
  await db.query('INSERT INTO users(id,username) VALUES($1,$2)',[actor,'a'+actor]);
  const topic=(key,parentKey,active)=>({categoryKey:key,parentKey,name:key,isActive:active,tournamentOnly:false,ratingPolicy:parentKey?'inherit':'learning',description:'Restored topic',icon:'',iconUrl:'',categoryType:'normal',questionsPerMatch:null,minQuestionsRequired:10,timePerQuestion:15,useGlobalAnswerTime:false,displayOrder:0});
  const metadata={restoreBackup:true,categories:[topic(child,parent,false),topic(parent,null,false)]};
  await db.query('INSERT INTO admin_question_imports(id,owner_id,name,source_hash,expected_rows,metadata) VALUES($1,$2,$3,$4,1,$5)',[id,actor,'Backup',createHash('sha256').update(id).digest('hex'),metadata]);
  const content={category:child,difficulty:'easy',questionType:'mcq',questionText:'Archived backup?',options:['Yes','No'],correctIndex:0,explanation:'',sourceReference:'',passageText:'',image:null,isActive:false};
  const append=await db.query('SELECT append_question_import_rows($1,$2,$3) AS data',[actor,id,JSON.stringify([{row:1,content,error:null}])]);
  const revision=append.rows[0].data.revision;
  const results=await Promise.all([db,second].map(connection=>connection.query('SELECT commit_question_import($1,$2,$3,false) AS data',[actor,id,revision])));
  assert.equal(results[0].rows[0].data.imported_rows,1);assert.equal(results[1].rows[0].data.imported_rows,1);
  const category=(await db.query('SELECT c.is_active,c.tournament_only,c.rating_policy,c.use_global_answer_time,p.category_key parent FROM categories c JOIN categories p ON c.parent_id=p.id WHERE c.category_key=$1',[child])).rows[0];
  assert.equal(category.tournament_only,false);assert.equal(category.rating_policy,'inherit');
  assert.equal(category.parent,parent);assert.equal(category.is_active,false);assert.equal(category.use_global_answer_time,false);
  const q=(await db.query('SELECT id,revision,is_active FROM questions WHERE category=$1',[child])).rows;
  assert.equal(q.length,1);assert.equal(q[0].is_active,false);
  await db.query('UPDATE questions SET explanation=$2 WHERE id=$1',[q[0].id,'Changed']);
  await assert.rejects(db.query('SELECT set_question_publication($1,$2,true)',[actor,JSON.stringify([{id:q[0].id,revision:q[0].revision}])]),/EDIT_CONFLICT/);
  assert.equal((await db.query('SELECT is_active FROM questions WHERE id=$1',[q[0].id])).rows[0].is_active,false);
});
