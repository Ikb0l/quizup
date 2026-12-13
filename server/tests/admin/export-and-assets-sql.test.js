const test=require('node:test');const assert=require('node:assert/strict');const {Client}=require('pg');const {randomUUID}=require('node:crypto');
const url=process.env.ADMIN_WORKSPACE_DATABASE_URL;
test('export snapshots retain filters, revisions and images; cleanup preserves every content reference',{skip:!url},async t=>{
 const db=new Client({connectionString:url});await db.connect();t.after(()=>db.end());assert.match((await db.query('SELECT current_database() name')).rows[0].name,/admin_verify|admin_test/);
 const actor=randomUUID(),category='export_'+randomUUID().slice(0,8),asset=randomUUID(),orphan=randomUUID();
 await db.query('INSERT INTO users(id,username) VALUES($1,$2)',[actor,'a'+actor]);await db.query('INSERT INTO categories(category_key,name) VALUES($1,$1)',[category]);
 for(const id of [asset,orphan])await db.query("INSERT INTO question_images(id,content_hash,jpeg,width,height,created_by,last_used_at) VALUES($1,$2,decode(repeat('AB',128),'hex'),32,32,$3,now()-interval '8 days')",[id,id.replaceAll('-','').repeat(2),actor]);
 const image={id:asset,alt:'Two letters',width:32,height:32};
 const question=(await db.query(`INSERT INTO questions(category,difficulty,question_text,options,correct_index,question_type,image,created_by) VALUES($1,'easy','Capitalization?','["US","us"]',0,'mcq',$2,$3) RETURNING id,revision`,[category,image,actor])).rows[0];
 await db.query('UPDATE questions SET times_shown=times_shown+1 WHERE id=$1',[question.id]);assert.equal((await db.query('SELECT revision FROM questions WHERE id=$1',[question.id])).rows[0].revision,question.revision);
 // The exported topic is public. A private tournament cannot reserve its questions.
 const ready=(await db.query(`SELECT event_bank_readiness($1,NULL,1,'ordinary') AS ordinary,
   tournament_content_readiness($1,NULL,1) AS private`,[category])).rows[0];
 assert.equal(ready.ordinary.ready,true);
 assert.equal(ready.private.ready,false);
 const exportId=randomUUID();await db.query('SELECT create_question_export($1,$2,$3)',[exportId,actor,{category,difficulty:'easy',search:'Capital'}]);
 await db.query("UPDATE questions SET question_text='Edited later',is_active=false WHERE id=$1",[question.id]);
 const snapshot=(await db.query('SELECT contents,categories FROM admin_question_exports WHERE id=$1',[exportId])).rows[0];assert.equal(snapshot.contents.length,1);assert.equal(snapshot.contents[0].question_text,'Capitalization?');assert.equal(snapshot.contents[0].is_active,true);assert.deepEqual(snapshot.contents[0].image,image);assert.ok(snapshot.categories.some(c=>c.categoryKey===category));
 const filtered=randomUUID();await db.query('SELECT create_question_export($1,$2,$3)',[filtered,actor,{category}]);assert.equal((await db.query('SELECT jsonb_array_length(contents) n FROM admin_question_exports WHERE id=$1',[filtered])).rows[0].n,0);
 await assert.rejects(db.query('SELECT create_question_export($1,$2,$3)',[randomUUID(),actor,{scope:'selected',ids:[]}]),/Select 1/);
 const backup=randomUUID();await db.query('SELECT create_question_export($1,$2,$3)',[backup,actor,{scope:'backup'}]);assert.ok((await db.query('SELECT contents FROM admin_question_exports WHERE id=$1',[backup])).rows[0].contents.some(q=>q.id===question.id&&!q.is_active));
 await db.query('DELETE FROM questions WHERE id=$1',[question.id]);await db.query('SELECT prune_unused_question_images(false)');assert.equal((await db.query('SELECT count(*)::int n FROM question_images WHERE id=$1',[orphan])).rows[0].n,1);
 await db.query('SELECT prune_unused_question_images(true)');assert.equal((await db.query('SELECT count(*)::int n FROM question_images WHERE id=$1',[orphan])).rows[0].n,0);assert.equal((await db.query('SELECT count(*)::int n FROM question_images WHERE id=$1',[asset])).rows[0].n,1);
});
