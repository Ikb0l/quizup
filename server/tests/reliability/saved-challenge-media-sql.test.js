const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {Client}=require('pg');
const connectionString=process.env.SAVED_CHALLENGE_SQL_TEST_DATABASE_URL;
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));

test('saved question snapshots retain image assets across concurrent garbage collection',{skip:!connectionString,timeout:15000},async()=>{
  const url=new URL(connectionString);
  assert.ok(['localhost','127.0.0.1'].includes(url.hostname));
  assert.match(url.pathname,/^\/(saved_challenges|runtime_ci|capacity_[a-z_]*test)$/);
  const schema='saved_media_'+randomUUID().replaceAll('-','');
  const a=new Client({connectionString}),b=new Client({connectionString});
  await a.connect();await b.connect();
  try {
    await a.query('CREATE SCHEMA '+schema);
    await a.query('SET search_path TO '+schema);await b.query('SET search_path TO '+schema);
    await a.query(`CREATE TABLE question_images(id uuid PRIMARY KEY);
      CREATE TABLE saved_challenge_questions(challenge_id uuid,question_number integer,snapshot jsonb,PRIMARY KEY(challenge_id,question_number))`);
    await a.query(fs.readFileSync(path.resolve(__dirname,'../../migrations/116_saved_challenge_media_references.sql'),'utf8'));
    const challenge=randomUUID(),image=randomUUID(),concurrentImage=randomUUID();
    await a.query('INSERT INTO question_images VALUES($1),($2)',[image,concurrentImage]);
    await a.query('INSERT INTO saved_challenge_questions VALUES($1,1,$2)',[challenge,JSON.stringify({image:{id:image,essential:true}})]);
    assert.equal((await a.query('SELECT image_id FROM saved_challenge_questions')).rows[0].image_id,image);
    await assert.rejects(b.query('DELETE FROM question_images WHERE id=$1',[image]),/foreign key constraint/);
    await assert.rejects(a.query('INSERT INTO saved_challenge_questions(challenge_id,question_number,snapshot) VALUES($1,2,$2)',
      [challenge,JSON.stringify({image:{id:randomUUID()}})]),/foreign key constraint/);
    await a.query('INSERT INTO saved_challenge_questions(challenge_id,question_number,snapshot) VALUES($1,2,$2)',[challenge,JSON.stringify({image:null})]);
    assert.equal((await a.query('SELECT image_id FROM saved_challenge_questions WHERE question_number=2')).rows[0].image_id,null);

    await a.query('BEGIN');
    await a.query('INSERT INTO saved_challenge_questions(challenge_id,question_number,snapshot) VALUES($1,3,$2)',
      [challenge,JSON.stringify({image:{id:concurrentImage}})]);
    let settled=false;
    const gc=b.query('DELETE FROM question_images WHERE id=$1',[concurrentImage])
      .then(()=>{settled=true;return null;},error=>{settled=true;return error;});
    await sleep(80);assert.equal(settled,false,'GC must wait while a snapshot is acquiring its durable image reference');
    await a.query('COMMIT');
    assert.match((await gc)?.message||'',/foreign key constraint/);
    assert.equal((await a.query('SELECT count(*)::int AS count FROM question_images')).rows[0].count,2);
    await a.query('DELETE FROM saved_challenge_questions WHERE challenge_id=$1',[challenge]);
    await b.query('DELETE FROM question_images');
    assert.equal((await a.query('SELECT count(*)::int AS count FROM question_images')).rows[0].count,0);
  } finally {
    await a.query('ROLLBACK');
    await a.query('DROP SCHEMA IF EXISTS '+schema+' CASCADE');
    await a.end();await b.end();
  }
});
