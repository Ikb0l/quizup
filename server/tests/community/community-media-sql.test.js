const test=require('node:test'),assert=require('node:assert/strict'),{randomUUID,createHash}=require('node:crypto'),{Pool}=require('pg');
const jpeg=require('./media-fixture.cjs');
test('community image ownership, immutable publication and retention on PostgreSQL',{skip:!process.env.COMMUNITY_TEST_DATABASE_URL},async t=>{
 const uri=new URL(process.env.COMMUNITY_TEST_DATABASE_URL);assert.ok(['127.0.0.1','localhost'].includes(uri.hostname)&&/community/.test(uri.pathname));
 const db=new Pool({connectionString:uri.href,max:6}),ids=[randomUUID(),randomUUID(),randomUUID()], [owner,reader,admin]=ids,key='photos_'+randomUUID().slice(0,8);
 const q=async(sql,values=[]) => (await db.query(sql,values)).rows;
 const policy=(await q('SELECT * FROM community_policy'))[0];let topic,first,second,post;
 const upload=(actor=owner,request=randomUUID(),hash=createHash('sha256').update(jpeg).digest('hex'))=>q('SELECT community_media_upload($1,$2,$3,$4,256,256) result',[actor,request,hash,jpeg.slice(23)]).then(r=>r[0].result.image);
 const media=(actor,image,adminMode=false)=>q('SELECT community_media_read($1,$2,$3) result',[actor,image,adminMode]).then(r=>r[0].result);
 const write=(actor,req)=>q('SELECT community_write($1,$2) result',[actor,{requestId:randomUUID(),...req}]).then(r=>r[0].result);
 const read=actor=>q('SELECT community_read($1,$2) result',[actor,{view:'post',postId:post.id}]).then(r=>r[0].result.post);
 const moderate=(decision,revision)=>q('SELECT community_admin_write($1,99123001,$2) result',[admin,{operation:'moderate',targetType:'post',targetId:post.id,expectedRevision:revision,decision,requestId:randomUUID(),reason:'Photo publication test'}]).then(r=>r[0].result);
 try{
  for(let i=0;i<ids.length;i++)await q('INSERT INTO users(id,username,display_name) VALUES($1,$2,$2)',[ids[i],key+i]);
  topic=(await q("INSERT INTO categories(category_key,name) VALUES($1,'Photo tests') RETURNING id",[key]))[0].id;
  await q('UPDATE community_policy SET enabled=true,write_enabled=true');await q('INSERT INTO community_accounts(user_id,trust_override) VALUES($1,true)',[owner]);
  await t.test('simultaneous upload retry stores one image and rejects changed request reuse',async()=>{
   const request=randomUUID(),uploads=await Promise.all([upload(owner,request),upload(owner,request),upload(owner,request)]);first=uploads[0];assert.ok(uploads.every(v=>v.id===first.id));
   await assert.rejects(upload(owner,request,'f'.repeat(64)),/COMMUNITY_REQUEST_CONFLICT/);
   assert.equal((await media(owner,first.id)).dataUrl,jpeg);await assert.rejects(media(reader,first.id),/COMMUNITY_IMAGE_UNAVAILABLE/);
  });
  await t.test('image-only posts publish, cannot steal uploads or attach them to comments',async()=>{
   await assert.rejects(write(reader,{operation:'post_create',topicId:topic,body:'',images:[{id:first.id,alt:''}]}),/COMMUNITY_IMAGE_UNAVAILABLE/);
   await assert.rejects(write(owner,{operation:'post_create',topicId:topic,body:'',images:Array(5).fill({id:first.id,alt:''})}),/COMMUNITY_INVALID/);
   post=await write(owner,{operation:'post_create',topicId:topic,body:'',images:[{id:first.id,alt:'Original photo'}]});assert.equal(post.status,'published');
   const detail=await read(reader);assert.equal(detail.body,'');assert.equal(detail.images[0].alt,'Original photo');assert.equal((await media(reader,first.id)).dataUrl,jpeg);
   await assert.rejects(write(owner,{operation:'comment_create',postId:post.id,body:'A comment',images:[{id:first.id,alt:''}]}),/COMMUNITY_INVALID/);
  });
  await t.test('pending replacement photos stay private; moderation preserves immutable image evidence',async()=>{
   await q('UPDATE community_topics SET approval_required=true WHERE id=$1',[topic]);second=await upload();
   await write(owner,{operation:'post_edit',targetId:post.id,expectedRevision:1,body:'',images:[{id:second.id,alt:'Replacement'}]});
   assert.equal((await read(reader)).images[0].id,first.id);assert.equal((await read(owner)).pendingRevision.images[0].id,second.id);
   await assert.rejects(media(reader,second.id),/COMMUNITY_IMAGE_UNAVAILABLE/);assert.equal((await media(admin,second.id,true)).dataUrl,jpeg);
   const report=await write(reader,{operation:'report',targetType:'post',targetId:post.id,reasonCode:'other'});
   assert.equal((await q('SELECT context FROM moderation_reports WHERE id=$1',[report.reportId]))[0].context.community.images[0].id,first.id);
   const result=await moderate('approve',2);post.revision=result.revision;
   assert.equal((await read(reader)).images[0].id,second.id);await assert.rejects(media(reader,first.id),/COMMUNITY_IMAGE_UNAVAILABLE/);assert.equal((await media(admin,first.id,true)).dataUrl,jpeg);
   await assert.rejects(q("UPDATE community_revisions SET images='[]' WHERE content_id=$1",[post.id]),/COMMUNITY_IMMUTABLE_REVISION/);
  });
  await t.test('blocks in either direction, removal and disabling prevent photo reads',async()=>{
   await q('INSERT INTO blocked_users(user_id,blocked_user_id) VALUES($1,$2)',[reader,owner]);await assert.rejects(media(reader,second.id),/COMMUNITY_IMAGE_UNAVAILABLE/);await q('DELETE FROM blocked_users WHERE user_id=$1',[reader]);
   await q('INSERT INTO blocked_users(user_id,blocked_user_id) VALUES($1,$2)',[owner,reader]);await assert.rejects(media(reader,second.id),/COMMUNITY_IMAGE_UNAVAILABLE/);await q('DELETE FROM blocked_users WHERE user_id=$1',[owner]);
   await moderate('remove',post.revision);await assert.rejects(media(reader,second.id),/COMMUNITY_IMAGE_UNAVAILABLE/);
   await q('UPDATE users SET disable_time=now() WHERE id=$1',[owner]);await assert.rejects(media(owner,second.id),/COMMUNITY_UNAVAILABLE/);await q("UPDATE users SET disable_time='1970-01-01 UTC' WHERE id=$1",[owner]);
   await q('UPDATE community_policy SET enabled=false');await assert.rejects(media(owner,second.id),/COMMUNITY_DISABLED/);await q('UPDATE community_policy SET enabled=true');
  });
  await t.test('orphan cleanup expires unused drafts without deleting linked evidence',async()=>{
   const unused=await upload();await q("UPDATE community_media SET created_at=now()-interval '2 days' WHERE owner_id=$1",[owner]);
   await assert.rejects(write(owner,{operation:'post_create',topicId:topic,body:'',images:[{id:unused.id,alt:''}]}),/COMMUNITY_IMAGE_UNAVAILABLE/);
   await q('SELECT community_media_cleanup(100)');assert.equal((await q('SELECT id FROM community_media WHERE id=$1',[unused.id])).length,0);assert.equal((await q('SELECT id FROM community_media WHERE id=ANY($1::uuid[])',[[first.id,second.id]])).length,2);
  });
 }finally{
  await q('DELETE FROM moderation_reports WHERE reporter_id=ANY($1::uuid[])',[ids]);await q('DELETE FROM community_content WHERE topic_id=$1',[topic]);
  await q('DELETE FROM users WHERE id=ANY($1::uuid[])',[ids]);await q('DELETE FROM categories WHERE id=$1',[topic]);await q('DELETE FROM community_topics WHERE id=$1',[topic]);
  await q('UPDATE community_policy SET enabled=$1,write_enabled=$2,revision=$3,limits=$4',[policy.enabled,policy.write_enabled,policy.revision,policy.limits]);await db.end();
 }
});
