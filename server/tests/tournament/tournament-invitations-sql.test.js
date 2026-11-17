const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {Pool}=require('pg');
const enabled=process.env.TOURNAMENT_SQL_TESTS==='1'&&!!process.env.TOURNAMENT_TEST_DATABASE_URL;
async function fixture(c,{mode='selected',reserved=8,count=16}={}) {
  const event=randomUUID(),key='invite_'+randomUUID().replaceAll('-',''),users=[];
  const category=(await c.query("INSERT INTO categories(category_key,name,category_type,tournament_only) VALUES($1,$1,'normal',true) RETURNING id",[key])).rows[0].id;
  await c.query(`INSERT INTO questions(category,difficulty,question_text,options,correct_index) SELECT $1,'easy','Invitation fixture '||n,'["A","B","C","D"]',0 FROM generate_series(1,100)n`,[key]);
  for(let i=0;i<count;i++) {const id=randomUUID();users.push(id);await c.query('INSERT INTO users(id,username) VALUES($1,$2)',[id,'invite_'+id.replaceAll('-','')]);await c.query(`INSERT INTO storage(collection,key,user_id,value,version) VALUES('player_data','global_mmr',$1,'{"mmr":1500}','v1')`,[id]);}
  const rules={reservedSlots:reserved,acceptBy:new Date(Date.now()+3600000).toISOString(),checkInDeadline:new Date(Date.now()+7200000).toISOString()};
  await c.query(`INSERT INTO tournaments(id,name,format,bracket_size,category,registration_start,registration_end,tournament_start,created_by,status,eligibility_mode,qualification_rules,min_mmr,max_mmr)
   VALUES($1,'Invitation fixture','single_elimination',8,$2,now()-interval '1 hour',now()+interval '3 hours',now()+interval '4 hours',$3,'registration',$4,$5,1000,2000)`,[event,key,users[0],mode,JSON.stringify(rules)]);
  return {event,key,category,users,rules};
}
const invite=(c,f,users)=>c.query("SELECT admin_tournament_invite($1,$2,$3::uuid[],'invite')",[f.event,f.users[0],users]);
const respond=(c,f,user,action='accept')=>c.query('SELECT tournament_invitation_respond($1,$2,$3) result',[f.event,user,action]);
async function join(c,f,user){return (await c.query('SELECT tournament_invitation_register($1,$2,9999) result',[f.event,user])).rows[0].result;}
async function rejected(c,sql,params,pattern){await c.query('SAVEPOINT rejection');await assert.rejects(c.query(sql,params),pattern);await c.query('ROLLBACK TO SAVEPOINT rejection');}

test('selected and mixed invitation SQL admission',{skip:!enabled},async t=>{
 const pool=new Pool({connectionString:process.env.TOURNAMENT_TEST_DATABASE_URL,max:12});
 const isolated=async run=>{const c=await pool.connect();try{await c.query('BEGIN');await run(c);}finally{await c.query('ROLLBACK');c.release();}};
 try {
  await t.test('selected membership, acceptance, bans, idempotent notices and auditable replacement',()=>isolated(async c=>{
   const f=await fixture(c);
   await rejected(c,'SELECT tournament_invitation_register($1,$2,1500)',[f.event,f.users[1]],/Accept your invitation/);
   await rejected(c,'SELECT * FROM join_tournament_waitlist($1,$2,1500)',[f.event,f.users[1]],/Invitation or public rating/);
   await invite(c,f,[f.users[1],f.users[1]]);await invite(c,f,[f.users[1]]);
   assert.equal((await c.query("SELECT count(*)::int n FROM notifications WHERE data->>'tournamentId'=$1",[f.event])).rows[0].n,1);
   await rejected(c,'SELECT tournament_invitation_register($1,$2,1500)',[f.event,f.users[1]],/Accept your invitation/);
   await respond(c,f,f.users[1]);assert.equal((await c.query('SELECT count(*)::int n FROM tournament_participants WHERE tournament_id=$1',[f.event])).rows[0].n,0);
   const first=await join(c,f,f.users[1]),again=await join(c,f,f.users[1]);assert.equal(first.participantId,again.participantId);
   assert.equal((await c.query('SELECT mmr_at_registration FROM tournament_participants WHERE id=$1',[first.participantId])).rows[0].mmr_at_registration,1500);
   await rejected(c,"UPDATE tournaments SET eligibility_mode='open' WHERE id=$1",[f.event],/rules|qualification/);
   await c.query("SELECT admin_tournament_invite($1,$2,$3::uuid[],'revoke','Incorrect selection')",[f.event,f.users[0],[f.users[1]]]);
   assert.equal((await c.query('SELECT status FROM tournament_participants WHERE id=$1',[first.participantId])).rows[0].status,'forfeited');
   await invite(c,f,[f.users[1]]);await respond(c,f,f.users[1]);assert.equal((await join(c,f,f.users[1])).participantId,first.participantId);
   await c.query('UPDATE users SET disable_time=now() WHERE id=$1',[f.users[2]]);
   await rejected(c,"SELECT admin_tournament_invite($1,$2,$3::uuid[],'invite')",[f.event,f.users[0],[f.users[3],f.users[2]]],/not eligible/);
   assert.equal((await c.query('SELECT count(*)::int n FROM tournament_invitations WHERE tournament_id=$1 AND user_id=$2',[f.event,f.users[3]])).rows[0].n,0);
   assert.equal((await c.query('SELECT count(*)::int n FROM tournament_invitation_audit WHERE tournament_id=$1',[f.event])).rows[0].n,5);
  }));
  await t.test('mixed public capacity cannot consume reserved places and reserves promote separately',()=>isolated(async c=>{
   const f=await fixture(c,{mode:'mixed',reserved:2});await invite(c,f,f.users.slice(0,3));
   for(const user of f.users.slice(0,3))await respond(c,f,user);
   for(const user of f.users.slice(3,9))assert.ok((await join(c,f,user)).participantId);
   const publicWait=await join(c,f,f.users[9]);assert.equal(publicWait.waitlisted,true);assert.equal(publicWait.position,1);
   for(const user of f.users.slice(0,2))assert.ok((await join(c,f,user)).participantId);
   assert.equal((await join(c,f,f.users[2])).waitlisted,true);
   await respond(c,f,f.users[0],'decline');
   assert.equal((await c.query('SELECT status FROM tournament_invitations WHERE tournament_id=$1 AND user_id=$2',[f.event,f.users[2]])).rows[0].status,'checked_in');
   assert.equal((await c.query('SELECT status FROM tournament_waitlist WHERE tournament_id=$1 AND user_id=$2',[f.event,f.users[9]])).rows[0].status,'waiting');
   await c.query('SELECT withdraw_tournament_invitation_entry($1,$2)',[f.event,f.users[3]]);
   assert.equal((await c.query('SELECT status FROM tournament_waitlist WHERE tournament_id=$1 AND user_id=$2',[f.event,f.users[9]])).rows[0].status,'promoted');
   const counts=(await c.query("SELECT admission_source,count(*)::int n FROM tournament_participants WHERE tournament_id=$1 AND status='checked_in' GROUP BY admission_source",[f.event])).rows;
   assert.deepEqual(Object.fromEntries(counts.map(r=>[r.admission_source,r.n])),{public:6,invitation:2});
   assert.equal((await c.query('SELECT registered_count FROM tournaments WHERE id=$1',[f.event])).rows[0].registered_count,8);
  }));
  await t.test('missing topic ratings do not fall back; check-in rechecks bans and deadlines',()=>isolated(async c=>{
   const f=await fixture(c,{mode:'mixed',reserved:2});
   await c.query("UPDATE tournaments SET rating_source='topic',rating_topic=$2 WHERE id=$1",[f.event,f.key]);
   await rejected(c,'SELECT tournament_invitation_register($1,$2,1500)',[f.event,f.users[1]],/Rating outside/);
   await invite(c,f,[f.users[1],f.users[2]]);await respond(c,f,f.users[1]);await respond(c,f,f.users[2]);
   // Selected identities may be unrated; the event's rating source still controls seeding.
   assert.ok((await join(c,f,f.users[1])).participantId);
   await c.query('UPDATE users SET disable_time=now() WHERE id=$1',[f.users[2]]);
   await rejected(c,'SELECT tournament_invitation_register($1,$2,1500)',[f.event,f.users[2]],/not eligible/);
   await c.query('SET LOCAL session_replication_role=replica');
   await c.query(`UPDATE tournaments SET qualification_rules=jsonb_set(qualification_rules,'{checkInDeadline}',to_jsonb((now()-interval '1 second')::text)) WHERE id=$1`,[f.event]);
   await c.query('SET LOCAL session_replication_role=origin');
   await rejected(c,'SELECT tournament_invitation_register($1,$2,1500)',[f.event,f.users[1]],/check-in has closed/);
  }));
  await t.test('expired mixed invitations can explicitly join and leave public entry without consuming reserved places',()=>isolated(async c=>{
   const f=await fixture(c,{mode:'mixed',reserved:2});
   await invite(c,f,f.users.slice(0,5));
   for(const user of f.users.slice(0,4))await respond(c,f,user);
   for(const user of f.users.slice(0,3))await join(c,f,user);
   // Only these disposable fixtures move their schedule past the deadlines.
   await c.query('SET LOCAL session_replication_role=replica');
   await c.query(`UPDATE tournaments SET qualification_rules=qualification_rules||jsonb_build_object('acceptBy',now()-interval '2 minutes','checkInDeadline',now()-interval '1 minute') WHERE id=$1`,[f.event]);
   await c.query('SET LOCAL session_replication_role=origin');
   // A failed rating check does not convert the expired invitation into a place.
   await c.query(`UPDATE storage SET value='{"mmr":999}' WHERE user_id=$1 AND key='global_mmr'`,[f.users[3]]);
   await rejected(c,'SELECT tournament_invitation_register($1,$2,1500)',[f.event,f.users[3]],/Rating outside/);
   await c.query(`UPDATE storage SET value='{"mmr":1500}' WHERE user_id=$1 AND key='global_mmr'`,[f.users[3]]);
   for(const user of [f.users[2],f.users[3],f.users[4]]) {
    assert.ok((await join(c,f,user)).participantId);
    assert.equal((await c.query('SELECT status FROM tournament_invitations WHERE tournament_id=$1 AND user_id=$2',[f.event,user])).rows[0].status,'expired');
    assert.equal((await c.query('SELECT admission_source FROM tournament_participants WHERE tournament_id=$1 AND user_id=$2',[f.event,user])).rows[0].admission_source,'public');
    await c.query('SELECT withdraw_tournament_invitation_entry($1,$2)',[f.event,user]);
   }
   assert.equal((await c.query("SELECT count(*)::int n FROM tournament_participants WHERE tournament_id=$1 AND admission_source='invitation' AND status='checked_in'",[f.event])).rows[0].n,2);
   await rejected(c,'SELECT withdraw_tournament_invitation_entry($1,$2)',[f.event,f.users[0]],/withdrawal is closed/);
  }));
  await t.test('declined and revoked mixed invitations retain public withdrawal while selected expiry never grants public admission',()=>isolated(async c=>{
   const f=await fixture(c,{mode:'mixed',reserved:2});await invite(c,f,f.users.slice(0,2));
   await respond(c,f,f.users[0],'decline');
   await c.query("SELECT admin_tournament_revoke($1,$2,$3,1,'Changed selection')",[f.event,f.users[0],f.users[1]]);
   for(const user of f.users.slice(0,2)) {
    assert.ok((await join(c,f,user)).participantId);
    await c.query('SELECT withdraw_tournament_invitation_entry($1,$2)',[f.event,user]);
    assert.equal((await c.query('SELECT status FROM tournament_participants WHERE tournament_id=$1 AND user_id=$2',[f.event,user])).rows[0].status,'forfeited');
   }
   const selected=await fixture(c);await invite(c,selected,selected.users.slice(0,2));await respond(c,selected,selected.users[0]);
   await c.query('SET LOCAL session_replication_role=replica');
   await c.query(`UPDATE tournaments SET qualification_rules=qualification_rules||jsonb_build_object('acceptBy',now()-interval '2 minutes','checkInDeadline',now()-interval '1 minute') WHERE id=$1`,[selected.event]);
   await c.query('SET LOCAL session_replication_role=origin');
   await rejected(c,'SELECT tournament_invitation_register($1,$2,1500)',[selected.event,selected.users[0]],/check-in has closed/);
   await rejected(c,'SELECT tournament_invitation_register($1,$2,1500)',[selected.event,selected.users[1]],/Accept your invitation/);
  }));
  await t.test('ended event reads expire pending invitations and disable every player and organizer action',()=>isolated(async c=>{
   const {getTournamentInvitations}=require('../../build/features/tournament-invitations');
   for(const mode of ['selected','mixed']) {
    const f=await fixture(c,{mode,reserved:mode==='selected'?8:2});await invite(c,f,[f.users[0],f.users[1]]);await respond(c,f,f.users[1]);
    for(const status of ['in_progress','paused','completed','cancelled']) {
     await c.query('UPDATE tournaments SET status=$2 WHERE id=$1',[f.event,status]);
     for(const user of f.users.slice(0,2)) {
      let query,args;getTournamentInvitations({sqlQuery(sql,params){query=sql;args=params;return [];}},[f.event],user);
      const row=(await c.query(query,args)).rows[0];
      assert.equal(row.effectiveStatus,status==='cancelled'?'revoked':'expired');
      assert.equal(row.canAccept,false);assert.equal(row.canCheckIn,false);assert.equal(row.canDecline,false);
      await rejected(c,"SELECT tournament_invitation_respond($1,$2,'accept')",[f.event,user],/roster is closed/);
      await rejected(c,'SELECT tournament_invitation_register($1,$2,1500)',[f.event,user],/roster is closed/);
      await rejected(c,"SELECT admin_tournament_invite($1,$2,$3::uuid[],'invite')",[f.event,f.users[0],[f.users[3]]],/roster is closed/);
     }
    }
   }
  }));
  await t.test('an expired reserve joins the back of the public queue only after explicit entry and may leave it',()=>isolated(async c=>{
   const f=await fixture(c,{mode:'mixed',reserved:2});await invite(c,f,f.users.slice(0,3));
   for(const user of f.users.slice(0,3)){await respond(c,f,user);await join(c,f,user);}
   for(const user of f.users.slice(3,10))await join(c,f,user);
   await c.query('SET LOCAL session_replication_role=replica');
   await c.query(`UPDATE tournaments SET qualification_rules=qualification_rules||jsonb_build_object('acceptBy',now()-interval '2 minutes','checkInDeadline',now()-interval '1 minute') WHERE id=$1`,[f.event]);
   await c.query('SET LOCAL session_replication_role=origin');
   const converted=await join(c,f,f.users[2]);assert.equal(converted.waitlisted,true);assert.equal(converted.position,2);
   await c.query('SELECT withdraw_tournament_invitation_entry($1,$2)',[f.event,f.users[3]]);
   assert.equal((await c.query('SELECT status FROM tournament_waitlist WHERE tournament_id=$1 AND user_id=$2',[f.event,f.users[9]])).rows[0].status,'promoted');
   assert.equal((await c.query('SELECT status FROM tournament_waitlist WHERE tournament_id=$1 AND user_id=$2',[f.event,f.users[2]])).rows[0].status,'waiting');
   await c.query('SELECT withdraw_tournament_invitation_entry($1,$2)',[f.event,f.users[2]]);
   assert.equal((await c.query('SELECT status FROM tournament_waitlist WHERE tournament_id=$1 AND user_id=$2',[f.event,f.users[2]])).rows[0].status,'withdrawn');
  }));
  await t.test('bracket creation freezes replacements and retains played results',()=>isolated(async c=>{
   const f=await fixture(c);await invite(c,f,[f.users[1],f.users[2]]);for(const u of f.users.slice(1,3)){await respond(c,f,u);await join(c,f,u);}
   const entrants=(await c.query('SELECT id FROM tournament_participants WHERE tournament_id=$1 ORDER BY user_id',[f.event])).rows;
   await c.query("INSERT INTO tournament_matches(tournament_id,round_number,match_number,player1_participant_id,player2_participant_id,status,player1_score,player2_score) VALUES($1,1,1,$2,$3,'completed',10,5)",[f.event,entrants[0].id,entrants[1].id]);
   await rejected(c,"SELECT admin_tournament_invite($1,$2,$3::uuid[],'revoke','Replacement requested')",[f.event,f.users[0],[f.users[1]]],/roster is closed/);
   await rejected(c,"SELECT tournament_invitation_respond($1,$2,'decline')",[f.event,f.users[1]],/roster is closed/);
   assert.equal((await c.query('SELECT player1_score FROM tournament_matches WHERE tournament_id=$1',[f.event])).rows[0].player1_score,10);
  }));
  await t.test('receipts survive lost responses, stale organizer pages cannot revoke reissued invitations, and bots stay disabled',()=>isolated(async c=>{
   const f=await fixture(c),operation=randomUUID(),sql="SELECT admin_tournament_invite($1,$2,$3::uuid[],'invite')::text AS data",args=JSON.stringify([f.event,f.users[0],'{'+f.users[1]+'}']);
   const apply=()=>c.query('SELECT execute_admin_mutation($1,123,$2,1,$3,$4,$5::jsonb,true) result',[f.users[0],operation,'tournament_invitations',sql,args]);
   const first=(await apply()).rows[0].result;
   await c.query("SELECT admin_tournament_revoke($1,$2,$3,1,'Incorrect account')",[f.event,f.users[0],f.users[1]]);
   assert.deepEqual((await apply()).rows[0].result,first);
   assert.equal((await c.query('SELECT status FROM tournament_invitations WHERE tournament_id=$1 AND user_id=$2',[f.event,f.users[1]])).rows[0].status,'revoked');
   await invite(c,f,[f.users[1]]);
   await rejected(c,"SELECT admin_tournament_revoke($1,$2,$3,1,'Stale roster selection')",[f.event,f.users[0],f.users[1]],/Invitation changed/);
   assert.equal((await c.query('SELECT revision FROM tournament_invitations WHERE tournament_id=$1 AND user_id=$2',[f.event,f.users[1]])).rows[0].revision,2);
   assert.ok((await c.query("SELECT count(*)::int n FROM admin_audit_log WHERE metadata->>'operationId'=$1 AND target_type='tournament_invitations'",[operation])).rows[0].n>0);
   await c.query(`UPDATE tournaments SET bot_policy='{"enabled":true,"fillOnStart":true,"replaceMissingBeforeMatch":true}' WHERE id=$1`,[f.event]);
   const policy=(await c.query('SELECT bot_policy FROM tournaments WHERE id=$1',[f.event])).rows[0].bot_policy;
   assert.equal(policy.enabled,false);assert.equal(policy.fillOnStart,false);assert.equal(policy.replaceMissingBeforeMatch,false);
  }));
  await t.test('unexpected promotion errors roll back withdrawal instead of silently expiring valid reserves',()=>isolated(async c=>{
   const f=await fixture(c,{mode:'mixed',reserved:2});for(const u of f.users.slice(0,6))await join(c,f,u);await join(c,f,f.users[6]);
   await c.query(`CREATE FUNCTION pg_temp.reject_invite_notice() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected inbox failure'; END $$; CREATE TRIGGER reject_invite_notice BEFORE INSERT ON notifications FOR EACH ROW EXECUTE FUNCTION pg_temp.reject_invite_notice()`);
   await rejected(c,'SELECT withdraw_tournament_invitation_entry($1,$2)',[f.event,f.users[0]],/injected inbox failure/);
   assert.equal((await c.query('SELECT status FROM tournament_waitlist WHERE tournament_id=$1 AND user_id=$2',[f.event,f.users[6]])).rows[0].status,'waiting');
   assert.equal((await c.query('SELECT registered_count FROM tournaments WHERE id=$1',[f.event])).rows[0].registered_count,6);
  }));
  await t.test('concurrent public and invited check-ins serialize quotas without duplicate admission',async()=>{
   const c=await pool.connect();let f;
   try {
    await c.query('BEGIN');f=await fixture(c,{mode:'mixed',reserved:2,count:16});await invite(c,f,f.users.slice(0,4));for(const u of f.users.slice(0,4))await respond(c,f,u);await c.query('COMMIT');
    const results=await Promise.all(f.users.map(u=>join(pool,f,u)));
    assert.equal(results.filter(r=>r.participantId).length,8);assert.equal(results.filter(r=>r.waitlisted).length,8);
    const counts=(await c.query("SELECT admission_source,count(*)::int n FROM tournament_participants WHERE tournament_id=$1 GROUP BY admission_source",[f.event])).rows;
    assert.equal(counts.find(r=>r.admission_source==='invitation').n,2);assert.equal(counts.find(r=>r.admission_source==='public').n,6);
    // Concurrent admission order is unspecified; choose actual public reserves.
    const publicReserves=f.users.filter((_,i)=>i>=4&&results[i].waitlisted);
    assert.equal(publicReserves.length,6);
    const [raceUser,blockedUser]=publicReserves;
    await invite(c,f,[raceUser]);
    await Promise.allSettled([respond(pool,f,raceUser),pool.query("SELECT admin_tournament_revoke($1,$2,$3,1,'Race verification')",[f.event,f.users[0],raceUser])]);
    assert.equal((await c.query('SELECT status FROM tournament_invitations WHERE tournament_id=$1 AND user_id=$2',[f.event,raceUser])).rows[0].status,'revoked');
    const winner=f.users[results.findIndex(r=>r.participantId)],retries=await Promise.all([join(pool,f,winner),join(pool,f,winner)]);assert.equal(retries[0].participantId,retries[1].participantId);
    await invite(c,f,[blockedUser]);await c.query('BEGIN');await c.query('SELECT id FROM tournaments WHERE id=$1 FOR UPDATE',[f.event]);
    const blocked=respond(pool,f,blockedUser);const rejectedAtStart=assert.rejects(blocked,/roster is closed/);
    await c.query("UPDATE tournaments SET status='in_progress' WHERE id=$1",[f.event]);await c.query('COMMIT');await rejectedAtStart;

   }finally{
    await c.query('ROLLBACK');
    if(f){await c.query('DELETE FROM tournaments WHERE id=$1',[f.event]);await c.query("DELETE FROM notifications WHERE data->>'tournamentId'=$1",[f.event]);await c.query('DELETE FROM storage WHERE user_id=ANY($1::uuid[])',[f.users]);await c.query('DELETE FROM users WHERE id=ANY($1::uuid[])',[f.users]);await c.query('DELETE FROM questions WHERE category=$1',[f.key]);await c.query('DELETE FROM categories WHERE id=$1',[f.category]);}
    c.release();
   }
  });
 }finally{await pool.end();}
});
