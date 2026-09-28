const test=require('node:test');const assert=require('node:assert/strict');const{randomUUID}=require('node:crypto');const{Pool}=require('pg');
const enabled=process.env.TOURNAMENT_SQL_TESTS==='1'&&!!process.env.TOURNAMENT_TEST_DATABASE_URL;
async function fixture(c,{topN=100,reserves=5,count=105,scope='global'}={}){
  const event=randomUUID(),key='q_'+randomUUID().replaceAll('-','');
  const cat=(await c.query('INSERT INTO categories(category_key,name,category_type) VALUES($1,$1,\'normal\') RETURNING id',[key])).rows[0].id;
  await c.query(`INSERT INTO questions(category,difficulty,question_text,options,correct_index) SELECT $1,'easy','Fixture question '||n,'["A","B","C","D"]',0 FROM generate_series(1,30) n`,[key]);
  const rules={seasonId:'legacy-v1',topN,reserveCount:reserves,minGames:20,minOpponents:5,activityDays:14,minParticipants:2,cutoffAt:new Date(Date.now()-60000).toISOString(),checkInDeadline:new Date(Date.now()+3600000).toISOString()};
  const users=[];
  for(let i=0;i<count;i++){
    const id=randomUUID();users.push(id);await c.query('INSERT INTO users(id,username) VALUES($1,$2)',[id,'q_'+id.replaceAll('-','')]);
    const rating={mmr:2000-i,qualification:{seasonId:'legacy-v1',games:20,wins:10,opponents:Object.fromEntries(Array.from({length:5},(_,j)=>[randomUUID(),1])),lastPlayedAt:Date.now()-1000}};
    await c.query(`INSERT INTO storage(collection,key,user_id,value,version) VALUES('player_data','global_mmr',$1,$2,'v1')`,[id,JSON.stringify(rating)]);
    if(scope==='topic')await c.query(`INSERT INTO storage(collection,key,user_id,value,version) VALUES('player_data','category_mmr',$1,$2,'v1')`,[id,JSON.stringify({[key]:rating})]);
  }
  await c.query(`INSERT INTO tournaments(id,name,format,bracket_size,category,registration_start,registration_end,tournament_start,created_by,status,eligibility_mode,rating_source,rating_topic,qualification_rules)
    VALUES($1,'Qualification fixture','single_elimination',128,$2,now()-interval '1 hour',now()+interval '2 hours',now()+interval '3 hours',$3,'registration','top_n',$4,$5,$6)`,[event,key,users[0],scope,scope==='topic'?key:null,JSON.stringify(rules)]);
  return{event,key,cat,users,rules};
}
async function capture(c,event){return(await c.query('SELECT snapshot_tournament_qualification($1) result',[event])).rows[0].result;}
async function closeCheckInFixture(c,f){
  // The fixture moves the clock boundary without waiting an hour. Production
  // cannot modify these published rules; that guard is tested separately.
  await c.query('SET LOCAL session_replication_role=replica');
  await c.query(`UPDATE tournaments SET qualification_rules=jsonb_set(qualification_rules,'{checkInDeadline}',to_jsonb((now()-interval '1 second')::text)) WHERE id=$1`,[f.event]);
  await c.query('SET LOCAL session_replication_role=origin');
}
test('qualification SQL snapshot is atomic, deterministic and independent from projections',{skip:!enabled},async t=>{
  const pool=new Pool({connectionString:process.env.TOURNAMENT_TEST_DATABASE_URL,max:3});
  try{
    await t.test('top100 plus ordered reserves, excluded accounts, retries and frozen registration rating',async()=>{
      const c=await pool.connect();try{await c.query('BEGIN');const f=await fixture(c,{count:108});
        await c.query(`UPDATE storage SET value=jsonb_set(value,'{mmr}','"bad"') WHERE user_id=$1`,[f.users[0]]);
        await c.query(`UPDATE storage SET value=jsonb_set(value,'{qualification,games}','19') WHERE user_id=$1`,[f.users[1]]);
        await c.query(`UPDATE users SET disable_time=now() WHERE id=$1`,[f.users[2]]);
        const first=await capture(c,f.event),retry=await capture(c,f.event);assert.equal(first.candidateCount,105);assert.equal(retry.alreadyCaptured,true);assert.equal(retry.capturedAt,first.capturedAt);
        const rows=(await c.query('SELECT * FROM tournament_qualifiers WHERE tournament_id=$1 ORDER BY rank',[f.event])).rows;
        assert.equal(rows.length,105);assert.equal(rows[99].status,'qualified');assert.equal(rows[100].status,'reserve');assert.equal(rows[0].user_id,f.users[3]);
        await c.query(`UPDATE storage SET value=jsonb_set(value,'{mmr}','0') WHERE user_id=$1`,[rows[99].user_id]);
        await c.query('SELECT register_qualified_tournament_player($1,$2)',[f.event,rows[99].user_id]);
        assert.equal((await c.query('SELECT mmr_at_registration FROM tournament_participants WHERE tournament_id=$1',[f.event])).rows[0].mmr_at_registration,rows[99].rating);
        await c.query('SAVEPOINT reject_policy');await assert.rejects(c.query(`UPDATE tournaments SET rating_source='topic',rating_topic=$2 WHERE id=$1`,[f.event,f.key]),/Published qualification/);await c.query('ROLLBACK TO SAVEPOINT reject_policy');
        await c.query('SELECT deliver_tournament_qualification_notifications(200)');await c.query('SELECT deliver_tournament_qualification_notifications(200)');
        assert.equal((await c.query("SELECT count(*)::int n FROM notifications WHERE data->>'tournamentId'=$1",[f.event])).rows[0].n,106);
      }finally{await c.query('ROLLBACK');c.release();}
    });
    await t.test('reserve check-in promotes in frozen order, never signup order, and leaves byes',async()=>{
      const c=await pool.connect();try{await c.query('BEGIN');const f=await fixture(c,{topN:100,reserves:5,count:105});await capture(c,f.event);
        await c.query('SELECT register_qualified_tournament_player($1,$2)',[f.event,f.users[104]]);
        await c.query('SELECT register_qualified_tournament_player($1,$2)',[f.event,f.users[100]]);
        await c.query(`SELECT register_qualified_tournament_player($1,user_id) FROM tournament_qualifiers WHERE tournament_id=$1 AND rank<=99`,[f.event]);
        await closeCheckInFixture(c,f);await c.query('SELECT finalize_tournament_qualification($1)',[f.event]);await c.query('SELECT finalize_tournament_qualification($1)',[f.event]);
        const seats=(await c.query('SELECT user_id,seed_number FROM tournament_participants WHERE tournament_id=$1 ORDER BY seed_number',[f.event])).rows;
        assert.equal(seats.length,100);assert.equal(seats[99].user_id,f.users[100]);assert.equal(128-seats.length,28);
        assert.equal((await c.query('SELECT status FROM tournament_qualifiers WHERE tournament_id=$1 AND user_id=$2',[f.event,f.users[104]])).rows[0].status,'reserve');
        await c.query('SAVEPOINT change_seed');await assert.rejects(c.query('SELECT assign_tournament_seed($1,$2,128)',[f.event,(await c.query('SELECT id FROM tournament_participants WHERE tournament_id=$1 LIMIT 1',[f.event])).rows[0].id]),/frozen ranking/);await c.query('ROLLBACK TO SAVEPOINT change_seed');
      }finally{await c.query('ROLLBACK');c.release();}
    });
    await t.test('topic qualification never falls back to high global and ties use stable user ID',async()=>{
      const c=await pool.connect();try{await c.query('BEGIN');const f=await fixture(c,{topN:2,reserves:2,count:4,scope:'topic'});
        await c.query(`DELETE FROM storage WHERE key='category_mmr' AND user_id=$1`,[f.users[0]]);
        await c.query(`UPDATE storage SET value=jsonb_set(value,ARRAY[$1,'mmr'],'1000') WHERE key='category_mmr' AND user_id=ANY($2::uuid[])`,[f.key,f.users]);
        const result=await capture(c,f.event);assert.equal(result.candidateCount,3);
        const rows=(await c.query('SELECT user_id FROM tournament_qualifiers WHERE tournament_id=$1 ORDER BY rank',[f.event])).rows;
        assert.deepEqual(rows.map(r=>r.user_id),f.users.slice(1).sort());
      }finally{await c.query('ROLLBACK');c.release();}
    });
    await t.test('simultaneous check-in is idempotent and pending rating changes miss the captured snapshot',async()=>{
      const c=await pool.connect(),other=await pool.connect();let f;
      try {
        await c.query('BEGIN');f=await fixture(c,{topN:2,reserves:1,count:3});await c.query('COMMIT');
        await other.query('BEGIN');await other.query(`UPDATE storage SET value=jsonb_set(value,'{mmr}','9999') WHERE user_id=$1 AND key='global_mmr'`,[f.users[2]]);
        const result=await capture(c,f.event);assert.ok(Date.parse(result.capturedAt)>Date.parse(f.rules.cutoffAt));
        await other.query('COMMIT');
        assert.equal((await c.query('SELECT status,rating FROM tournament_qualifiers WHERE tournament_id=$1 AND user_id=$2',[f.event,f.users[2]])).rows[0].status,'reserve');
        const registered=await Promise.all([c.query('SELECT register_qualified_tournament_player($1,$2) r',[f.event,f.users[0]]),other.query('SELECT register_qualified_tournament_player($1,$2) r',[f.event,f.users[0]])]);
        assert.equal(registered[0].rows[0].r.participantId,registered[1].rows[0].r.participantId);
        assert.equal((await c.query('SELECT registered_count FROM tournaments WHERE id=$1',[f.event])).rows[0].registered_count,1);
      }finally{
        await other.query('ROLLBACK');await c.query('ROLLBACK');
        if(f){await c.query('DELETE FROM tournaments WHERE id=$1',[f.event]);await c.query('DELETE FROM storage WHERE user_id=ANY($1::uuid[])',[f.users]);await c.query('DELETE FROM users WHERE id=ANY($1::uuid[])',[f.users]);await c.query('DELETE FROM questions WHERE category=$1',[f.key]);await c.query('DELETE FROM categories WHERE id=$1',[f.cat]);}
        c.release();other.release();
      }
    });
    await t.test('event start freezes topic policy graph and overtime content with the bracket',async()=>{
      const c=await pool.connect();try{await c.query('BEGIN');const f=await fixture(c,{topN:2,reserves:0,count:2});
        await c.query(`UPDATE categories SET rating_policy='topic' WHERE id=$1`,[f.cat]);
        await capture(c,f.event);for(const user of f.users)await c.query('SELECT register_qualified_tournament_player($1,$2)',[f.event,user]);
        await closeCheckInFixture(c,f);await c.query('SELECT finalize_tournament_qualification($1)',[f.event]);
        const participants=(await c.query('SELECT id,seed_number FROM tournament_participants WHERE tournament_id=$1 ORDER BY seed_number',[f.event])).rows;
        const matchPlan=[{round_number:1,match_number:1,bracket_type:'winners',player1_participant_id:participants[0].id,player2_participant_id:participants[1].id,status:'ready',best_of:1}];
        await c.query('SELECT initialize_tournament_bracket($1,$2::jsonb,$3::jsonb)',[f.event,JSON.stringify(participants),JSON.stringify(matchPlan)]);
        const before=(await c.query('SELECT frozen_rating_categories FROM tournaments WHERE id=$1',[f.event])).rows[0].frozen_rating_categories;
        assert.equal(before[f.key].ratingPolicy,'topic');
        await c.query(`UPDATE categories SET rating_policy='learning',is_active=false WHERE id=$1`,[f.cat]);
        assert.deepEqual((await c.query('SELECT frozen_rating_categories FROM tournaments WHERE id=$1',[f.event])).rows[0].frozen_rating_categories,before);
        assert.equal((await c.query('SELECT count(*)::int n FROM tournament_question_snapshots WHERE tournament_id=$1',[f.event])).rows[0].n,30);
      }finally{await c.query('ROLLBACK');c.release();}
    });
    await t.test('new prizes cannot change MMR and competition-point grants are idempotent',async()=>{
      const c=await pool.connect();try{await c.query('BEGIN');const f=await fixture(c,{topN:2,count:2,reserves:0});
        await c.query('SAVEPOINT mmr_prize');await assert.rejects(c.query(`UPDATE tournaments SET rewards='{"1st":{"mmr_bonus":10}}' WHERE id=$1`,[f.event]),/cannot award skill MMR/);await c.query('ROLLBACK TO SAVEPOINT mmr_prize');
        await c.query("SELECT award_tournament_competition_points($1,$2,'1st',100)",[f.event,f.users[0]]);await c.query("SELECT award_tournament_competition_points($1,$2,'1st',100)",[f.event,f.users[0]]);
        assert.equal(Number((await c.query('SELECT points FROM competition_point_balances WHERE user_id=$1',[f.users[0]])).rows[0].points),100);
        assert.equal((await c.query("SELECT (value->>'mmr')::int rating FROM storage WHERE user_id=$1 AND key='global_mmr'",[f.users[0]])).rows[0].rating,2000);
      }finally{await c.query('ROLLBACK');c.release();}
    });
  }finally{await pool.end();}
});
