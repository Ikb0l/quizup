const test=require('node:test');const assert=require('node:assert/strict');const {randomUUID}=require('node:crypto');
const {createChampionshipFixture,championshipSetup,advanceChampionshipRsvpDeadline}=require('./championship-fixture.cjs');
const {end}=require('./scenario.cjs');
test('offline championship PostgreSQL transitions',{skip:!process.env.SEASON_TEST_DATABASE_URL},async t=>{
 const fx=await createChampionshipFixture(),p=fx.pool;
 try{
  await t.test('frozen top 100 splits a shared rating cutoff deterministically without changing season places',async()=>{
   const f=await championshipSetup(p);const c=(await p.query('SELECT * FROM season_championships WHERE season_id=$1',[f.sid])).rows[0];
   const rows=(await p.query('SELECT * FROM season_championship_candidates WHERE championship_id=$1 ORDER BY qualification_order',[c.id])).rows;
   assert.equal(rows.length,105);assert.deepEqual(rows.map(x=>x.user_id),f.ids);assert.equal(rows.filter(x=>x.invitation==='review_pending').length,100);assert.equal(rows.filter(x=>x.invitation==='waitlisted').length,5);
   assert.equal(rows[98].season_place,99);assert.equal(rows[99].season_place,99);assert.equal(rows[100].season_place,99);
   const v=(await p.query('SELECT season_championship_overview($1,$2) v',[f.sid,f.ids[99]])).rows[0].v;
   assert.equal(v.cutoff.tiedAtCutoff,7);assert.equal(v.cutoff.cutoffRating,1500);assert.equal(v.cutoff.selection,'frozen');assert.equal(v.cutoff.sourceChanged,false);assert.equal(v.own.qualificationOrder,100);
   assert.equal((await p.query('SELECT snapshot_id FROM season_finalizations WHERE season_id=$1',[f.sid])).rows[0].snapshot_id,c.snapshot_id);
   await assert.rejects(p.query('UPDATE season_championship_candidates SET rating=rating+1 WHERE championship_id=$1',[c.id]),/CHAMPIONSHIP_ROSTER_FROZEN/);
   await assert.rejects(f.mutate('save',{config:{...f.config,capacity:101},reason:'Cannot change published capacity'}),/CHAMPIONSHIP_CONFIG_FROZEN/);
   await f.mutate('cancel',{reason:'End isolated fixture before next season'});
  });
  await t.test('verification, decline, disqualification and concurrent promotion never exceed capacity',async()=>{
   const f=await championshipSetup(p,{capacity:2,players:5});
   await f.review(f.ids[0]);await f.review(f.ids[1]);await f.review(f.ids[2]);await f.review(f.ids[3]);
   assert.equal((await f.row(f.ids[2])).invitation,'waitlisted');
   assert.equal((await p.query('SELECT count(*)::int n FROM notifications WHERE data->>\'championshipId\'=(SELECT id::text FROM season_championships WHERE season_id=$1)',[f.sid])).rows[0].n,2);
   await Promise.all([f.respond(f.ids[0],'decline'),f.respond(f.ids[1],'decline')]);
   assert.equal((await f.row(f.ids[2])).invitation,'invited');assert.equal((await f.row(f.ids[3])).invitation,'invited');
   const promotion=(await p.query("SELECT data FROM notifications WHERE user_id=$1 AND data->>'championshipId'=(SELECT id::text FROM season_championships WHERE season_id=$2)",[f.ids[2],f.sid])).rows[0].data;
   assert.equal(promotion.titleKey,'championship.promotionNotificationTitle');assert.equal(promotion.bodyKey,'championship.promotionNotificationBody');assert.match(promotion.localizedBody.uz,/Zaxira ro‘yxatidan/);
   const rev=Number((await f.row(f.ids[2])).revision),op=randomUUID();
   const body={response:'accept'},first=await f.mutate('respond',body,rev,f.ids[2],op);
   await f.review(f.ids[3],'disqualified');assert.equal((await f.row(f.ids[4])).invitation,'review_pending');await f.review(f.ids[4]);
   assert.deepEqual((await f.mutate('respond',body,rev,f.ids[2],op)).response,first.response,'retry returns exact originally committed response');
   await assert.rejects(f.mutate('respond',{response:'decline'},rev,f.ids[2],op),/CHAMPIONSHIP_OPERATION_CONFLICT/);
   await assert.rejects(f.mutate('respond',body,rev,f.ids[2]),/CHAMPIONSHIP_REVISION_CONFLICT/);
   const seats=(await p.query("SELECT count(*)::int n FROM season_championship_candidates WHERE championship_id=(SELECT id FROM season_championships WHERE season_id=$1) AND invitation IN('invited','accepted','review_pending','checked_in')",[f.sid])).rows[0].n;assert.equal(seats,2);
   assert.equal((await p.query('SELECT count(*)::int n FROM season_championship_honors WHERE user_id=$1',[f.ids[2]])).rows[0].n,1);
   const dq=(await p.query('SELECT season_championship_overview($1,$2) v',[f.sid,f.ids[3]])).rows[0].v;assert.deepEqual(dq.own.honors,[]);assert.equal(dq.own.reviewReason,null);
   await f.mutate('cancel',{reason:'End isolated fixture before next season'});
  });
  await t.test('results require checked-in verified invitees; honors, prizes and audit are durable and retry safe',async()=>{
   const f=await championshipSetup(p,{capacity:2,players:3});await f.review(f.ids[0]);await f.review(f.ids[1]);await f.respond(f.ids[0],'accept');await f.respond(f.ids[1],'accept');
   await assert.rejects(f.mutate('open_check_in',{reason:'Do not close the promised RSVP window early'}),/CHAMPIONSHIP_DEADLINE_NOT_REACHED/);
   await advanceChampionshipRsvpDeadline(p,f.sid);await f.mutate('open_check_in',{reason:'Open physical venue check in after RSVP closes'});
   await assert.rejects(f.mutate('publish_results',{reason:'Cannot publish absent players',results:[{userId:f.ids[0],place:1}]}),/CHAMPIONSHIP_INVALID_FINISHER/);
   for(const id of f.ids.slice(0,2))await f.mutate('check_in',{userId:id,reason:'Invitation and identity verified at venue'},Number((await f.row(id)).revision));
   const publication=await f.mutate('publish_results',{reason:'Verified official offline final result',results:[{userId:f.ids[1],place:1,note:'Official winner'},{userId:f.ids[0],place:2}]});assert.equal(publication.response.state,'completed');
   const honors=(await p.query('SELECT season_championship_honors_json((SELECT id FROM season_championships WHERE season_id=$1),$2) h',[f.sid,f.ids[1]])).rows[0].h;assert.deepEqual(honors.map(x=>x.kind).sort(),['champion','finalist','qualifier']);
   const prize=(await p.query('SELECT f.* FROM season_championship_fulfillments f JOIN season_championships c ON c.id=f.championship_id WHERE c.season_id=$1',[f.sid])).rows[0];assert.equal(prize.user_id,f.ids[1]);
   const fulfillment=await f.mutate('fulfill',{fulfillmentId:prize.id,state:'fulfilled',reason:'Physical trophy handed to verified winner'},1);
   assert.deepEqual((await f.mutate('fulfill',fulfillment.body,1,fulfillment.actor,fulfillment.op)).response,fulfillment.response);
   assert.equal((await p.query('SELECT state FROM season_championship_fulfillments WHERE id=$1',[prize.id])).rows[0].state,'fulfilled');
   await assert.rejects(p.query('UPDATE season_championship_results SET place=99'),/SEASON_APPEND_ONLY/);
   await assert.rejects(f.mutate('cancel',{reason:'Published result is immutable'}),/CHAMPIONSHIP_TERMINAL/);
   assert.equal((await p.query('SELECT count(*)::int n FROM season_championship_audit WHERE season_id=$1 AND action=\'fulfill\'',[f.sid])).rows[0].n,1);
  });
  await t.test('account exclusions and corrected season source fail closed without replacing frozen evidence',async()=>{
   const f=await championshipSetup(p,{capacity:2,players:3});const frozen=(await p.query('SELECT snapshot_id FROM season_championships WHERE season_id=$1',[f.sid])).rows[0].snapshot_id;
   await p.query("UPDATE users SET metadata='{\"isTestAccount\":true}' WHERE id=$1",[f.ids[0]]);
   await assert.rejects(f.review(f.ids[0]),/CHAMPIONSHIP_ACCOUNT_INELIGIBLE/);
   await f.review(f.ids[0],'disqualified');await f.review(f.ids[1]);
   await p.query("SELECT season_finalize($1,'Isolated fixture reviewed correction')",[f.sid]);
   const v=(await p.query('SELECT season_championship_overview($1,$2) v',[f.sid,f.ids[1]])).rows[0].v;assert.equal(v.cutoff.sourceChanged,true);assert.equal(v.cutoff.snapshotId,frozen);assert.equal(v.capabilities.accept,false);
   await assert.rejects(f.respond(f.ids[1],'accept'),/CHAMPIONSHIP_SOURCE_CHANGED/);await f.mutate('cancel',{reason:'Resolve corrected season through event cancellation'});
  });
  await t.test('freeze excludes banned, disabled, QA and unqualified accounts and pins every cutoff tie field',async()=>{
   const f=await championshipSetup(p,{capacity:2,players:8,finalize:false});
   await p.query("UPDATE users SET metadata='{\"isTestAccount\":true}' WHERE id=$1",[f.ids[0]]);
   await p.query('UPDATE users SET disable_time=now() WHERE id=$1',[f.ids[1]]);
   await p.query('INSERT INTO user_bans(user_id,is_active,is_permanent) VALUES($1,true,true)',[f.ids[2]]);
   await p.query('UPDATE season_entries SET qualified_at=NULL WHERE season_id=$1 AND user_id=$2',[f.sid,f.ids[3]]);
   await p.query('UPDATE season_entries SET qualifying_games=21 WHERE season_id=$1 AND user_id=$2',[f.sid,f.ids[7]]);
   await p.query('UPDATE season_entries SET distinct_opponents=11 WHERE season_id=$1 AND user_id=$2',[f.sid,f.ids[6]]);
   await p.query('UPDATE season_entries SET games_played=31,rated_games=31 WHERE season_id=$1 AND user_id=$2',[f.sid,f.ids[5]]);
   await end(p,f.sid);await f.mutate('qualify',{reason:'Freeze live eligible finalized accounts'});
   const rows=(await p.query('SELECT user_id FROM season_championship_candidates WHERE championship_id=(SELECT id FROM season_championships WHERE season_id=$1) ORDER BY qualification_order',[f.sid])).rows;
   assert.deepEqual(rows.map(r=>r.user_id),[f.ids[7],f.ids[6],f.ids[5],f.ids[4]]);
   await f.mutate('cancel',{reason:'End isolated eligibility fixture'});
  });
  await t.test('deadline closes RSVP and expires pending invitations without sending late promotions',async()=>{
   const f=await championshipSetup(p,{capacity:2,players:4});await f.review(f.ids[0]);await f.review(f.ids[1]);await f.review(f.ids[2]);await f.respond(f.ids[0],'accept');
   await assert.rejects(f.mutate('expire_invitations',{reason:'Deadline has not arrived yet'}),/CHAMPIONSHIP_DEADLINE_NOT_REACHED/);
   await advanceChampionshipRsvpDeadline(p,f.sid);
   await assert.rejects(f.respond(f.ids[1],'accept'),/CHAMPIONSHIP_RESPONSE_NOT_ALLOWED/);
   const notices=(await p.query('SELECT count(*)::int n FROM season_championship_notices WHERE championship_id=(SELECT id FROM season_championships WHERE season_id=$1)',[f.sid])).rows[0].n;
   await f.mutate('expire_invitations',{reason:'Published RSVP deadline has passed'});
   assert.equal((await f.row(f.ids[0])).invitation,'accepted');assert.equal((await f.row(f.ids[1])).invitation,'expired');assert.equal((await f.row(f.ids[2])).invitation,'expired');
   assert.equal((await p.query('SELECT count(*)::int n FROM season_championship_notices WHERE championship_id=(SELECT id FROM season_championships WHERE season_id=$1)',[f.sid])).rows[0].n,notices);
   await f.mutate('cancel',{reason:'End isolated deadline fixture'});
  });
  await t.test('simultaneous duplicate accepts commit one response and one audit record',async()=>{
   const f=await championshipSetup(p,{capacity:1,players:2});await f.review(f.ids[0]);const op=randomUUID(),rev=Number((await f.row(f.ids[0])).revision),body={response:'accept'};
   const responses=await Promise.all(Array.from({length:5},()=>f.mutate('respond',body,rev,f.ids[0],op)));
   responses.forEach(r=>assert.deepEqual(r.response,responses[0].response));
   assert.equal((await p.query('SELECT count(*)::int n FROM season_championship_audit WHERE operation_id=$1',[op])).rows[0].n,1);
   assert.equal((await f.row(f.ids[0])).invitation,'accepted');await f.mutate('cancel',{reason:'End isolated duplicate receipt fixture'});
  });
 }finally{await fx.close();}
});
