const test=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {Client}=require('pg');
const url=process.env.CATEGORY_RATING_DATABASE_URL;
function client() {
 const parsed=new URL(url);
 assert.ok(['127.0.0.1','localhost'].includes(parsed.hostname)&&parsed.pathname==='/parent_rating_test','Use the isolated local parent_rating_test database');
 return new Client({connectionString:url});
}
const updateSql='UPDATE categories SET name=$1,rating_policy=inherit_subtopic_rating_policy(id,$2,$3::jsonb,$4),updated_at=now() WHERE id=$5 AND revision=$4';
async function fixture(db) {
 const ids=Array.from({length:6},()=>randomUUID());
 for(let i=0;i<ids.length;i++)await db.query('INSERT INTO categories(id,category_key,name,parent_id,rating_policy,is_active) VALUES($1,$2,$3,$4,$5,$6)',[
  ids[i],'rating_'+ids[i].replaceAll('-',''),'Rating test '+i,i===0||i===5?null:ids[i===2?1:0],['topic','learning','global','topic','inherit','topic'][i],i!==3]);
 return {ids,parent:ids[0],child:ids[1],grandchild:ids[2],archived:ids[3],inherited:ids[4],outside:ids[5]};
}
async function snapshot(db,f) {return (await db.query('SELECT id,revision FROM categories WHERE id=ANY($1::uuid[]) ORDER BY id',[f.ids.slice(1,5)])).rows;}
async function state(db,f) {return (await db.query('SELECT id,name,rating_policy,revision,rating_policy_version,season_topic_policy(id) AS effective FROM categories WHERE id=ANY($1::uuid[]) ORDER BY id',[f.ids])).rows;}
async function mutate(db,f,expected,revision=1,operation=randomUUID(),actor) {
 const parameters=['Renamed parent','global',JSON.stringify(expected),revision,f.parent];
 return (await db.query('SELECT execute_admin_mutation($1,42,$2,0,$3,$4,$5::jsonb,false) AS result',[actor,operation,'update_category',updateSql,JSON.stringify(parameters)])).rows[0].result;
}
test('parent rating policy updates are atomic, audited and season-aware in PostgreSQL',{skip:!url},async t=>{
 const db=client();await db.connect();await db.query('BEGIN');
 try {
  const actor=(await db.query('SELECT id FROM users LIMIT 1')).rows[0].id,f=await fixture(db);
  async function isolated(name,fn) {await t.test(name,async()=>{await db.query('SAVEPOINT case_start');try {await fn();}finally{await db.query('ROLLBACK TO SAVEPOINT case_start');}});}
  await isolated('all nested and archived topics inherit; existing inheritance and other trees keep their revisions',async()=>{
   const expected=await snapshot(db,f),before=await state(db,f),operation=randomUUID();
   assert.equal((await mutate(db,f,expected,1,operation,actor)).rowsAffected,1);
   const after=await state(db,f),byId=new Map(after.map(row=>[row.id,row]));
   assert.equal(byId.get(f.parent).rating_policy,'global');
   for(const id of f.ids.slice(1,5)){assert.equal(byId.get(id).rating_policy,'inherit');assert.equal(byId.get(id).effective.mode,'global');}
   assert.deepEqual(byId.get(f.outside),before.find(row=>row.id===f.outside));
   assert.equal(byId.get(f.inherited).revision,1);
   const audit=(await db.query("SELECT target_id,old_value->>'rating_policy' AS old_policy,new_value->>'rating_policy' AS new_policy FROM admin_audit_log WHERE metadata->>'operationId'=$1",[operation])).rows;
   assert.deepEqual(audit.map(row=>row.target_id).sort(),[f.parent,f.child,f.grandchild,f.archived].sort());
   assert.equal((await mutate(db,f,expected,1,operation,actor)).rowsAffected,1);
   assert.deepEqual(await state(db,f),after,'retry must not change revisions again');
   await db.query("UPDATE categories SET rating_policy='topic' WHERE id=$1",[f.parent]);
   for(const row of await state(db,f))assert.equal(row.effective.mode,'topic','future parent changes flow through inheriting descendants');
  });
  await isolated('stale parent prevents all subtree writes',async()=>{
   const before=await state(db,f);assert.equal((await mutate(db,f,await snapshot(db,f),99,randomUUID(),actor)).rowsAffected,0);assert.deepEqual(await state(db,f),before);
  });
  await isolated('stale child revisions reject the entire edit and its audit receipt',async()=>{
   const expected=await snapshot(db,f);await db.query("UPDATE categories SET name='Concurrent child edit' WHERE id=$1",[f.child]);
   const before=await state(db,f),operation=randomUUID();await db.query('SAVEPOINT failure');
   await assert.rejects(mutate(db,f,expected,1,operation,actor),/EDIT_CONFLICT/);await db.query('ROLLBACK TO SAVEPOINT failure');
   assert.deepEqual(await state(db,f),before);
   assert.equal((await db.query("SELECT count(*)::integer AS n FROM admin_audit_log WHERE metadata->>'operationId'=$1",[operation])).rows[0].n,0);
   assert.equal((await db.query('SELECT count(*)::integer AS n FROM admin_mutation_receipts WHERE operation_id=$1',[operation])).rows[0].n,0);
  });
  await isolated('changed subtree membership rejects an incomplete snapshot',async()=>{
   const expected=await snapshot(db,f);await db.query('UPDATE categories SET parent_id=$1 WHERE id=$2',[f.parent,f.outside]);
   const before=await state(db,f);await db.query('SAVEPOINT failure');await assert.rejects(mutate(db,f,expected,1,randomUUID(),actor),/EDIT_CONFLICT/);await db.query('ROLLBACK TO SAVEPOINT failure');assert.deepEqual(await state(db,f),before);
  });
  await isolated('a published descendant blocks every parent/subtopic change and audit write',async()=>{
   const season=randomUUID();await db.query("INSERT INTO seasons(id,season_number,name,start_date,end_date,schema_version,lifecycle,rules_revision) SELECT $1,coalesce(max(season_number),0)+1,'Rating protection test',now()+interval '1 day',now()+interval '2 days',1,'scheduled',1 FROM seasons",[season]);
   await db.query("INSERT INTO season_rule_revisions(season_id,revision,rules,rules_hash,published_at) VALUES($1,1,$2::jsonb,'test',now())",[season,JSON.stringify({topics:[{id:f.grandchild}]})]);
   const before=await state(db,f),expected=await snapshot(db,f),operation=randomUUID();await db.query('SAVEPOINT failure');
   await assert.rejects(mutate(db,f,expected,1,operation,actor),/SEASON_PUBLISHED_TOPIC_DEPENDENCY/);await db.query('ROLLBACK TO SAVEPOINT failure');
   assert.deepEqual(await state(db,f),before);
   assert.equal((await db.query("SELECT count(*)::integer AS n FROM admin_audit_log WHERE metadata->>'operationId'=$1",[operation])).rows[0].n,0);
  });
 }finally{await db.query('ROLLBACK');await db.end();}
});
test('overlapping parent and child edits cannot commit a partial subtree update',{skip:!url},async t=>{
 const db=client(),writer=client(),reader=client();await Promise.all([db.connect(),writer.connect(),reader.connect()]);let f;
 try {
  f=await fixture(db);const actor=(await db.query('SELECT id FROM users LIMIT 1')).rows[0].id;
  const pid=(await db.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
  for(const [name,id]of [['parent',f.parent],['child',f.child]])await t.test('concurrent '+name+' revision is rechecked after waiting',async()=>{
   const expected=await snapshot(db,f),revision=(await db.query('SELECT revision FROM categories WHERE id=$1',[f.parent])).rows[0].revision;
   await writer.query('BEGIN');await writer.query("UPDATE categories SET name=name||' edited' WHERE id=$1",[id]);
   const result=mutate(db,f,expected,revision,randomUUID(),actor).then(value=>({value}),error=>({error}));
   const deadline=Date.now()+5000;let blocked=false;
   while(Date.now()<deadline){blocked=(await reader.query("SELECT wait_event_type='Lock' AS blocked FROM pg_stat_activity WHERE pid=$1",[pid])).rows[0]?.blocked;if(blocked)break;await new Promise(resolve=>setTimeout(resolve,20));}
   assert.equal(blocked,true,'bulk save must wait for the in-flight edit');
   await writer.query('COMMIT');const outcome=await result;assert.match(outcome.error?.message||'',/EDIT_CONFLICT/);
   const rows=await state(db,f);assert.equal(rows.find(row=>row.id===f.parent).rating_policy,'topic');
   assert.equal(rows.find(row=>row.id===f.child).rating_policy,'learning');assert.equal(rows.find(row=>row.id===f.grandchild).rating_policy,'global');
  });
 }finally{await writer.query('ROLLBACK');if(f)await reader.query('DELETE FROM categories WHERE id=ANY($1::uuid[])',[f.ids]);await Promise.all([db.end(),writer.end(),reader.end()]);}
});
