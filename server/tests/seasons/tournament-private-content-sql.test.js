const test=require('node:test');const assert=require('node:assert/strict');const {randomUUID}=require('node:crypto');const {Pool}=require('pg');
const {onlineFixture}=require('./online-championship-fixture.cjs');
test('private tournament banks are isolated from public play',{skip:!process.env.ONLINE_CHAMPIONSHIP_TEST_DATABASE_URL},async t=>{
 assert.match(process.env.ONLINE_CHAMPIONSHIP_TEST_DATABASE_URL,/online_championship_test(?:\?|$)/);
 const p=new Pool({connectionString:process.env.ONLINE_CHAMPIONSHIP_TEST_DATABASE_URL});
 const key=prefix=>prefix+randomUUID().replaceAll('-','');
 const topic=async(k,hidden=false,parent=null)=>(await p.query('INSERT INTO categories(category_key,name,tournament_only,parent_id) VALUES($1,$1,$2,$3) RETURNING id',[k,hidden,parent])).rows[0].id;
 const question=async(k,text)=>(await p.query("INSERT INTO questions(category,difficulty,question_text,options,correct_index) VALUES($1,'easy',$2,'[\"A\",\"B\"]',0) RETURNING id,selection_key",[k,text])).rows[0];
 const available=async(id)=>{const point=(await p.query('SELECT question_publicly_available($1) value',[id])).rows[0].value;const batch=await p.query('SELECT id FROM public_question_catalogue(NULL,$1::uuid[])',[[id]]);assert.equal(batch.rowCount>0,point,'Bulk catalogue must preserve point-check privacy');return point;};
 const countsMatch=async(categories=null)=>{
  const expected=(await p.query(`SELECT category,count(*)::bigint total_count,
    count(DISTINCT selection_key)::bigint unique_count,
    count(*) FILTER(WHERE difficulty='easy')::bigint easy_count,
    count(*) FILTER(WHERE difficulty='medium')::bigint medium_count,
    count(*) FILTER(WHERE difficulty='hard')::bigint hard_count
    FROM public_question_catalogue($1::text[]) GROUP BY category ORDER BY category`,[categories])).rows;
  const actual=(await p.query(`SELECT * FROM public_question_catalogue_counts($1::text[])
    ORDER BY category`,[categories])).rows;
  assert.deepEqual(actual,expected,'Narrow counts must match the content catalogue');
 };
 try{
  await t.test('private topic parents hide their children while ordinary topics remain playable',async()=>{
   const root=key('private_'),child=key('leaf_'),pub=key('public_');const parent=await topic(root,true);await topic(child,false,parent);await topic(pub);
   assert.equal((await p.query('SELECT tournament_category_private($1) value',[child])).rows[0].value,true);
   assert.equal((await p.query('SELECT public_category_available($1) value',[child])).rows[0].value,false);
   assert.equal(await available((await question(child,key('secret'))).id),false);assert.equal(await available((await question(pub,key('ordinary'))).id),true);
  });
  await t.test('bulk catalogue respects topic and ID boundaries without leaking private content',async()=>{
   const a=key('batch_'),b=key('other_'),hidden=key('private_');await topic(a);await topic(b);await topic(hidden,true);
   const qa=await question(a,key('first')),qb=await question(b,key('second')),secret=await question(hidden,key('secret'));
   const ids=[qa.id,qb.id,secret.id];
   assert.deepEqual((await p.query('SELECT id FROM public_question_catalogue($1,$2)',[[a],ids])).rows,[{id:qa.id}]);
   assert.deepEqual((await p.query('SELECT id FROM public_question_catalogue(NULL,$1) ORDER BY id',[ids])).rows.map(r=>r.id),[qa.id,qb.id].sort());
   assert.equal((await p.query('SELECT id FROM public_question_catalogue($1,NULL)',[[]])).rowCount,0);
   assert.equal((await p.query('SELECT id FROM public_question_catalogue(NULL,$1)',[[]])).rowCount,0);
   await countsMatch();
   await countsMatch([a]);
  });
  await t.test('identical public copies cannot reveal a reserved tournament question',async()=>{
   const hidden=key('private_'),pub=key('public_'),body=key('reserved');await topic(hidden,true);await topic(pub);
   const secret=await question(hidden,body),copy=await question(pub,body);assert.equal(secret.selection_key,copy.selection_key);
   assert.equal(await available(copy.id),false);
   assert.equal((await p.query('SELECT count(*)::int n FROM tournament_eligible_questions($1,NULL)',[hidden])).rows[0].n,0);
   assert.equal((await p.query('SELECT id FROM reserve_public_questions($1)',[[copy.id]])).rowCount,0);
  });
  await t.test('privacy lookup indexes every content copy, including invalid private copies',async()=>{
   const index=(await p.query("SELECT indexdef FROM pg_indexes WHERE schemaname=current_schema() AND tablename='questions' AND indexname='questions_content_privacy_lookup'")).rows[0];
   assert.ok(index,'All-copy privacy index must be present');assert.match(index.indexdef,/\(selection_key\) INCLUDE \(category\)/);assert.doesNotMatch(index.indexdef,/\bWHERE\b/);
   const hidden=key('private_'),pub=key('public_'),body=key('invalid_reserved');await topic(hidden,true);await topic(pub);
   const secret=await question(hidden,body),copy=await question(pub,body);
   await p.query('UPDATE questions SET is_active=false,selection_valid=false WHERE id=$1',[secret.id]);
   assert.equal(await available(copy.id),false,'Inactive or invalid private copies still reserve their content');
   await countsMatch([pub]);
   const plan=(await p.query('EXPLAIN (FORMAT JSON) SELECT 1 FROM questions reserved WHERE reserved.selection_key=$1 AND tournament_category_private(reserved.category)',[copy.selection_key])).rows[0]['QUERY PLAN'];
   assert.match(JSON.stringify(plan),/questions_content_privacy_lookup/,'Privacy lookup must use the leading content-key index');
  });
  await t.test('public admission records exposure before completion and prevents laundering used content into a final',async()=>{
   const hidden=key('private_'),pub=key('public_');await topic(hidden,true);await topic(pub);const q=await question(pub,key('exposed'));
   const rows=await p.query('SELECT id FROM reserve_public_questions($1)',[[q.id]]);assert.deepEqual(rows.rows,[{id:q.id}]);
   assert.equal((await p.query('SELECT count(*)::int n FROM public_question_exposures WHERE selection_key=$1',[q.selection_key])).rows[0].n,1);
   await p.query('UPDATE questions SET category=$2 WHERE id=$1',[q.id,hidden]);
   assert.equal((await p.query('SELECT count(*)::int n FROM tournament_eligible_questions($1,NULL)',[hidden])).rows[0].n,0);
   await countsMatch([pub]);
  });
  await t.test('mixed-topic tournament selection includes only private fresh banks',async()=>{
   const hidden=key('private_'),pub=key('public_');await topic(hidden,true);await topic(pub);const a=await question(hidden,key('fresh')),b=await question(pub,key('fresh'));
   const rows=(await p.query('SELECT id FROM tournament_eligible_questions(NULL,$1)',[[a.id,b.id]])).rows;
   assert.deepEqual(rows,[{id:a.id}]);
   const readiness=(await p.query('SELECT tournament_content_readiness($1,NULL,1) value',[pub])).rows[0].value;assert.equal(readiness.ready,false);assert.match(readiness.errors.join(' '),/tournament-only/);
  });
  await t.test('published final bank visibility and season topic eligibility cannot be changed accidentally',async()=>{
   const f=await onlineFixture(p,{finalize:false});
   await assert.rejects(p.query('UPDATE categories SET tournament_only=false WHERE category_key=$1',[f.bank]),/TOURNAMENT_BANK_RESERVED/);
   await assert.rejects(p.query('UPDATE categories SET tournament_only=true WHERE id=$1',[f.topic]),/SEASON_PUBLISHED_TOPIC_DEPENDENCY/);
   const privateRules={...f.rules,topics:[{...f.rules.topics[0],id:(await p.query('SELECT id FROM categories WHERE category_key=$1',[f.bank])).rows[0].id,key:f.bank}]};
   await p.query("UPDATE categories SET rating_policy='global' WHERE category_key=$1",[f.bank]);
   assert.equal((await p.query('SELECT season_topics_ready($1) value',[privateRules])).rows[0].value,false);
   const validation=(await p.query('SELECT season_validation($1,$2) value',[privateRules,f.sid])).rows[0].value;
   assert.equal(validation.valid,false);assert.ok(validation.issues.some(i=>i.code==='topic_unready'));
   const publicData=await f.overview(),adminData=await f.overview(f.ids[0],true);
   assert.equal(publicData.config.online.topicKey,undefined);assert.equal(publicData.config.online.questionPoolIds,undefined);assert.equal(adminData.config.online.topicKey,f.bank);
   await require('./scenario.cjs').end(p,f.sid);
   await f.mutate('cancel',{reason:'Finish isolated private-bank fixture'});
  });
 }finally{await p.end();}
});
