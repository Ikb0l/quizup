const test=require('node:test');
const assert=require('node:assert/strict');
const {Pool}=require('pg');
const {randomUUID}=require('node:crypto');
const {onlineFixture}=require('./online-championship-fixture.cjs');
const {generateTournamentBracket}=require('../../build/features/tournaments.js');
const noop=()=>{};
async function startBracket(p, id) {
  const t=(await p.query('SELECT * FROM tournaments WHERE id=$1',[id])).rows[0];
  const players=(await p.query('SELECT * FROM tournament_participants WHERE tournament_id=$1 AND status=\'registered\' ORDER BY seed_number',[id])).rows;
  let params;
  const nk={sqlQuery(sql,values){
    if(sql.includes('SELECT id, user_id, mmr_at_registration')) return players;
    if(sql.includes('initialize_tournament_bracket')) {params=values; return [{initialized:true}];}
    if(sql.includes('config_value FROM game_config')) return [];
    if(sql.includes('AS bot_policy FROM tournaments')) return [{bot_policy:{enabled:false}}];
    if(sql.includes('eligibility_mode')) return [{eligibility_mode:'top_n'}];
    throw new Error('Unexpected bracket query: '+sql);
  },sqlExec(){throw new Error('Unexpected incremental bracket write');}};
  generateTournamentBracket(nk,{info:noop,warn:noop,error:noop,debug:noop},id,t.bracket_size,t.format,'mmr',t.best_of_by_round);
  assert.ok(params);
  return p.query('SELECT initialize_tournament_bracket($1::uuid,$2::jsonb,$3::jsonb,$4::jsonb) AS started',params);
}
test('online final uses the actual migrated PostgreSQL lifecycle',{skip:!process.env.ONLINE_CHAMPIONSHIP_TEST_DATABASE_URL},async t=>{
  assert.match(process.env.ONLINE_CHAMPIONSHIP_TEST_DATABASE_URL,/online_championship_test(?:\?|$)/,'Refuse to write fixtures into an application database');
  const p=new Pool({connectionString:process.env.ONLINE_CHAMPIONSHIP_TEST_DATABASE_URL,max:12});
  try{
    await t.test('100 simultaneous acceptances create one seeded 128-slot human bracket',async()=>{
      const f=await onlineFixture(p,{capacity:100,players:130,settings:{reserveCount:20}});
      assert.equal((await f.overview()).state,'inviting');
      const candidates=(await p.query('SELECT * FROM season_championship_candidates WHERE championship_id=$1 ORDER BY qualification_order',[(await f.event()).id])).rows;
      assert.equal(candidates.length,120);assert.equal(candidates.filter(x=>x.invitation==='invited').length,100);
      assert.equal(candidates.filter(x=>x.invitation==='waitlisted').length,20);
      await Promise.all(f.ids.slice(0,100).map(id=>f.respond(id)));
      await f.closeRsvp(); await Promise.all([f.tick(),f.tick(),f.tick()]);
      const event=await f.event();
      if(!event.tournament_id) await p.query('SELECT season_online_championship_handoff($1)',[event.id]);
      assert.ok(event.tournament_id,JSON.stringify(await f.overview()));
      const tid=event.tournament_id;
      const bracket=(await p.query('SELECT * FROM tournaments WHERE id=$1',[tid])).rows[0];
      assert.equal(bracket.bracket_size,128);assert.equal(bracket.match_rating_mode,'unrated');assert.equal(bracket.progression_eligible,false);assert.equal(bracket.bot_policy.enabled,false);
      assert.equal(bracket.best_of_by_round.winners.at(-1),3);
      assert.equal(bracket.operations_policy,null);
      const operationsRequest={operationId:randomUUID(),tournamentId:tid,action:'configure',expectedRevision:0,reason:'Attempt to change published season final rules',data:{policy:{mode:'live'}}};
      await assert.rejects(p.query('SELECT tournament_operations_mutate($1,1,true,$2::jsonb,$3)',[f.users[0],JSON.stringify(operationsRequest),JSON.stringify(operationsRequest)]),/Published season final rules/);
      await assert.rejects(p.query(`UPDATE tournaments SET operations_policy='{"mode":"live"}' WHERE id=$1`,[tid]),/Published season final rules/);
      assert.equal((await p.query('SELECT count(*)::int n FROM tournament_participants WHERE tournament_id=$1',[tid])).rows[0].n,100);
      await assert.rejects(f.mutate('open_check_in',{reason:'Manual check-in is not permitted online'}),/ONLINE_AUTOMATED/);
      await assert.rejects(p.query('UPDATE tournaments SET question_count=20 WHERE id=$1',[tid]),/CONFIG_FROZEN/);
      await startBracket(p,tid);
      const first=(await p.query("SELECT status,count(*)::int n FROM tournament_matches WHERE tournament_id=$1 AND bracket_type='winners' AND round_number=1 GROUP BY status",[tid])).rows;
      assert.equal(first.find(x=>x.status==='bye')?.n,28,JSON.stringify(first));
      assert.equal(first.reduce((n,x)=>n+x.n,0),64);
      await f.mutate('cancel',{reason:'Complete isolated bracket fixture'});
    });

    await t.test('manual review, duplicate acceptance and ordered reserve promotion preserve capacity',async()=>{
      const f=await onlineFixture(p,{capacity:8,players:11,settings:{qualificationMode:'review',reserveCount:2,startMode:'manual'}});
      assert.equal((await f.row(f.ids[0])).review,'pending');assert.equal((await f.overview()).capabilities.accept,false);
      for(const id of f.ids.slice(0,10)) await f.mutate('review',{userId:id,decision:'verified',reason:'Verified isolated candidate'},Number((await f.row(id)).revision));
      const op=randomUUID(),rev=Number((await f.row(f.ids[0])).revision);
      const receipts=await Promise.all(Array.from({length:8},()=>f.mutate('respond',{response:'accept'},rev,f.ids[0],op)));
      receipts.forEach(r=>assert.deepEqual(r,receipts[0]));
      assert.equal((await p.query('SELECT count(*)::int n FROM season_championship_audit WHERE operation_id=$1',[op])).rows[0].n,1);
      await f.respond(f.ids[0],'decline');assert.equal((await f.row(f.ids[8])).invitation,'invited');
      const notices=(await p.query(`SELECT n.title,n.body,n.data FROM notifications n JOIN season_championship_notices z ON z.notification_id=n.id
        WHERE z.championship_id=$1 AND z.user_id=ANY($2::uuid[]) ORDER BY n.data->>'titleKey'`,[(await f.event()).id,[f.ids[0],f.ids[8]]])).rows;
      assert.deepEqual(notices.map(n=>n.data.titleKey),['championship.online.invitationNotificationTitle','championship.online.promotionNotificationTitle']);
      for(const n of notices) {
        assert.equal(n.title,n.data.localizedTitle.en);assert.equal(n.body,n.data.localizedBody.en);
        assert.match(n.title,/online final/i);assert.match(n.data.localizedTitle.uz,/onlayn final/i);assert.match(n.data.localizedBody.uz,/onlayn final/i);
      }
      await f.respond(f.ids[1]);await f.respond(f.ids[8]);await f.closeRsvp();await f.tick();
      assert.equal((await f.overview()).online.status,'awaiting_start');
      await f.mutate('cancel',{reason:'Finish isolated manual review fixture'});
    });
    await t.test('minimum attendance cancels without a bracket, medals or prizes',async()=>{
      const f=await onlineFixture(p,{capacity:8,settings:{minParticipants:4}});
      await f.respond(f.ids[0]);await f.respond(f.ids[1]);await f.closeRsvp();await f.tick();
      const v=await f.overview();assert.equal(v.state,'cancelled');assert.equal(v.online.reason,'insufficient_entrants');assert.equal(v.online.tournamentId,null);
      assert.equal((await p.query("SELECT count(*)::int n FROM season_championship_honors WHERE championship_id=$1 AND kind IN('champion','finalist')",[(await f.event()).id])).rows[0].n,0);
    });
    await t.test('unready content holds the final and a repaired private bank permits retry',async()=>{
      const f=await onlineFixture(p);
      await f.respond(f.ids[0]);await f.respond(f.ids[1]);await f.closeRsvp();
      await assert.rejects(p.query('UPDATE questions SET is_active=false WHERE category=$1',[f.bank]),/CHAMPIONSHIP_CONTENT_UNAVAILABLE/);
      // Restoring historical public exposure can still reveal that a promised bank was never fresh.
      await p.query('INSERT INTO public_question_exposures(selection_key) SELECT DISTINCT selection_key FROM questions WHERE category=$1 ON CONFLICT DO NOTHING',[f.bank]);
      await f.tick();
      assert.equal((await f.overview()).online.reason,'content_unavailable');assert.equal((await f.event()).tournament_id,null);
      await p.query(`INSERT INTO questions(category,difficulty,question_text,options,correct_index)
        SELECT $1::text,'easy',$1::text||' replacement '||n,'["Correct","Wrong"]',0 FROM generate_series(1,80)n`,[f.bank]);
      await f.tick();
      assert.ok((await f.event()).tournament_id);await f.mutate('cancel',{reason:'Finish isolated content recovery fixture'});
    });
    await t.test('source corrections stop responses and preserve the original frozen roster',async()=>{
      const f=await onlineFixture(p),before=await f.event();
      await p.query("SELECT season_finalize($1,'Reviewed isolated source correction')",[f.sid]);await f.tick();
      const v=await f.overview();assert.equal(v.online.reason,'source_changed');assert.equal(v.capabilities.accept,false);assert.equal((await f.event()).snapshot_id,before.snapshot_id);
      await assert.rejects(f.respond(f.ids[0]),/SOURCE_CHANGED/);await f.mutate('cancel',{reason:'Finish isolated corrected source fixture'});
    });
    await t.test('cutoff tiers split shared places by qualification order and respect reserve promotion',async()=>{
      const f=await onlineFixture(p,{capacity:32,players:40,finalize:false});
      await p.query('UPDATE season_entries SET rating=2000 WHERE season_id=$1',[f.sid]);
      const board=async()=> (await p.query('SELECT season_board($1,$2,NULL,0,100,false) result',[f.sid,f.ids[0]])).rows[0].result;
      let b=await board();assert.equal(b.rows.filter(r=>r.championshipTier).length,32);assert.equal(b.rows.filter(r=>r.championshipTier==='top8').length,8);
      assert.ok(b.rows.every(r=>r.place===1));
      await require('./scenario.cjs').end(p,f.sid);await f.tick();
      await f.respond(f.ids[0],'decline');b=await board();
      assert.equal(b.rows.find(r=>r.userId===f.ids[0]).championshipTier,null);
      assert.equal(b.rows.find(r=>r.userId===f.ids[32]).championshipTier,'selected');assert.equal(b.rows.filter(r=>r.championshipTier).length,32);
      await f.mutate('cancel',{reason:'Finish isolated cutoff styling fixture'});
    });
    async function completedFixture(resultsMode,played=true){
      const f=await onlineFixture(p,{settings:{resultsMode,earlyBestOf:1,semifinalBestOf:1,finalBestOf:1}});
      await Promise.all(f.ids.slice(0,8).map(id=>f.respond(id)));await f.closeRsvp();await f.tick();const tid=(await f.event()).tournament_id;
      await startBracket(p,tid);
      const entrants=(await p.query('SELECT * FROM tournament_participants WHERE tournament_id=$1 ORDER BY seed_number',[tid])).rows;
      if(played) await p.query(`UPDATE tournament_matches SET player1_participant_id=$2,player2_participant_id=$3,winner_participant_id=$2,
        status='completed',started_at=now()-interval '1 minute',completed_at=now(),nakama_match_id=NULL,series_game_count=1,forfeit_reason=NULL
        WHERE tournament_id=$1 AND bracket_type='winners' AND round_number=3 AND match_number=1`,[tid,entrants[0].id,entrants[1].id]);
      await p.query('SELECT * FROM begin_tournament_finalization($1,$2)',[tid,entrants[0].id]);
      await p.query('UPDATE tournaments SET finalization_completed_at=now() WHERE id=$1',[tid]);
      return {...f,tid};
    }
    await t.test('recorded online results award medals and prize records once, including repeated worker ticks',async()=>{
      const f=await completedFixture('automatic');await Promise.all([f.tick(),f.tick(),f.tick()]);assert.equal((await f.overview()).state,'completed');
      const id=(await f.event()).id;
      assert.equal((await p.query("SELECT count(*)::int n FROM season_championship_honors WHERE championship_id=$1 AND kind='champion'",[id])).rows[0].n,1);
      assert.equal((await p.query('SELECT count(*)::int n FROM season_championship_fulfillments WHERE championship_id=$1',[id])).rows[0].n,1);
      assert.equal((await p.query('SELECT count(*)::int n FROM season_championship_results WHERE championship_id=$1',[id])).rows[0].n,2);
    });
    await t.test('reviewed publication imports recorded places and never accepts hand-entered online results',async()=>{
      const f=await completedFixture('review');await f.tick();assert.equal((await f.overview()).online.status,'results_review');
      assert.equal((await p.query('SELECT count(*)::int n FROM season_championship_results WHERE championship_id=$1',[(await f.event()).id])).rows[0].n,0);
      await assert.rejects(f.mutate('publish_results',{reason:'Cannot replace recorded game results',results:[{userId:f.ids[2],place:1}]}),/ONLINE_AUTOMATED/);
      const result=await f.mutate('sync_online_results',{reason:'Reviewed recorded tournament finishes'});assert.equal(result.state,'completed');
    });
    async function correctSource(f) {
      await p.query('SELECT season_finalize($1,$2)',[f.sid,'Reviewed late correction of the season source']);
      return Number((await p.query('SELECT outcome_revision FROM seasons WHERE id=$1',[f.sid])).rows[0].outcome_revision);
    }
    await t.test('a completed final with a corrected source requires explicit revision-bound review and imports recorded results once',async()=>{
      const f=await completedFixture('review'),champ=(await f.event()).id;
      const frozen=(await f.event()).outcome_revision;
      const sourceRevision=await correctSource(f);await f.tick();
      const view=await f.overview(f.users[0],true);
      assert.equal(view.cutoff.sourceChanged,true);assert.equal(view.sourceReview.canPublishFrozenResults,true);
      assert.equal(view.sourceReview.currentOutcomeRevision,sourceRevision);
      assert.equal((await f.overview()).sourceReview,undefined,'review controls stay private');
      await assert.rejects(f.mutate('sync_online_results',{reason:'Ordinary import must remain blocked'}),/SOURCE_CHANGED/);
      await assert.rejects(f.mutate('publish_frozen_results',{reason:'Missing reviewed source revision'}),/SOURCE_REVISION_CONFLICT/);
      const stale=sourceRevision;const current=await correctSource(f);
      await assert.rejects(f.mutate('publish_frozen_results',{reason:'Correction changed after review',expectedSourceRevision:stale}),/SOURCE_REVISION_CONFLICT/);
      assert.equal((await f.event()).reviewed_source_revision,null);
      const op=randomUUID(),revision=Number((await f.event()).revision),body={reason:'Approve recorded final using its original qualification after reviewing corrected standings',expectedSourceRevision:current};
      const results=await Promise.all([f.mutate('publish_frozen_results',body,revision,f.users[0],op),f.mutate('publish_frozen_results',body,revision,f.users[0],op)]);
      assert.deepEqual(results[0],results[1]);assert.equal(results[0].state,'completed');assert.equal(results[0].cutoff.sourceChanged,false);
      await assert.rejects(f.mutate('publish_frozen_results',{...body,reason:'Changed retry must not be accepted'},revision,f.users[0],op),/OPERATION_CONFLICT/);
      assert.equal((await f.event()).outcome_revision,frozen,'original qualification revision is permanent');
      assert.equal(Number((await f.event()).reviewed_source_revision),current);
      const count=async(table)=>Number((await p.query('SELECT count(*) n FROM '+table+' WHERE championship_id=$1',[champ])).rows[0].n);
      assert.equal(await count('season_championship_results'),2);assert.equal(await count('season_championship_fulfillments'),1);
      const audit=(await p.query('SELECT after_data FROM season_championship_audit WHERE operation_id=$1',[op])).rows;
      assert.equal(audit.length,1);assert.equal(audit[0].after_data.frozenOutcomeRevision,Number(frozen));assert.equal(audit[0].after_data.reviewedOutcomeRevision,current);
      await correctSource(f);await f.tick();
      const publicView=await f.overview();assert.equal(publicView.cutoff.sourceChanged,false);assert.ok(publicView.own.honors.some(h=>h.kind==='champion'));
      assert.equal(await count('season_championship_results'),2);assert.equal(await count('season_championship_fulfillments'),1);
    });
    await t.test('reviewing a corrected source cannot manufacture a champion from an unplayed final',async()=>{
      const f=await completedFixture('review',false),sourceRevision=await correctSource(f);
      const result=await f.mutate('publish_frozen_results',{reason:'Review empty completed bracket after source correction',expectedSourceRevision:sourceRevision});
      assert.equal(result.state,'cancelled');assert.equal(result.online.reason,'no_winner');
      assert.equal((await p.query('SELECT count(*)::int n FROM season_championship_results WHERE championship_id=$1',[(await f.event()).id])).rows[0].n,0);
    });
    await t.test('review cannot bypass finalization readiness and failed review leaves no acknowledgment or awards',async()=>{
      const f=await completedFixture('review'),sourceRevision=await correctSource(f);
      await p.query('UPDATE tournaments SET finalization_completed_at=NULL WHERE id=$1',[f.tid]);
      assert.equal((await f.overview(f.users[0],true)).sourceReview.canPublishFrozenResults,false);
      await assert.rejects(f.mutate('publish_frozen_results',{reason:'Settlement must finish before review can publish',expectedSourceRevision:sourceRevision}),/ONLINE_RESULTS_NOT_READY/);
      assert.equal((await f.event()).reviewed_source_revision,null);
      assert.equal((await p.query('SELECT count(*)::int n FROM season_championship_results WHERE championship_id=$1',[(await f.event()).id])).rows[0].n,0);
      await f.mutate('cancel',{reason:'Close corrected championship without importing awards'});
    });
    await t.test('corrected-source cancellation preserves the completed tournament and closes unpublished championship awards',async()=>{
      const f=await completedFixture('automatic');await correctSource(f);await f.tick();
      const before=(await p.query('SELECT to_jsonb(t) doc FROM tournaments t WHERE id=$1',[f.tid])).rows[0].doc;
      const op=randomUUID(),revision=Number((await f.event()).revision),body={reason:'Correction invalidated the final qualification; close without championship awards'};
      const result=await f.mutate('cancel',body,revision,f.users[0],op);assert.equal(result.state,'cancelled');assert.equal(result.cutoff.sourceChanged,false);
      assert.deepEqual(await f.mutate('cancel',body,revision,f.users[0],op),result);
      assert.deepEqual((await p.query('SELECT to_jsonb(t) doc FROM tournaments t WHERE id=$1',[f.tid])).rows[0].doc,before);
      assert.equal((await p.query('SELECT count(*)::int n FROM season_championship_fulfillments WHERE championship_id=$1',[(await f.event()).id])).rows[0].n,0);
    });
    const {operationsPreset}=require('../../build/shared/tournament-operations.js');
    async function pacingFixture(run) {
      const db=await p.connect();
      try { await db.query('BEGIN');
        await db.query("UPDATE game_config SET config_value='{\"tournamentPreset\":\"classic\",\"revealDelayMs\":5000,\"roundIntroMs\":1200}' WHERE config_key='flow_pacing_profiles'");
        await run(db);
      } finally { await db.query('ROLLBACK');db.release(); }
    }
    const slowPacing=db=>db.query("UPDATE game_config SET config_value='{\"tournamentPreset\":\"classic\",\"revealDelayMs\":10000,\"roundIntroMs\":10000}' WHERE config_key='flow_pacing_profiles'");
    await t.test('a pacing change keeps saved drafts readable and repairable while blocking invalid publication',async()=>pacingFixture(async db=>{
      const f=await onlineFixture(db,{publish:false,finalize:false,settings:{operationsPolicy:{...operationsPreset('live','Asia/Tashkent'),windowMinutes:90,publication:'automatic'}}});
      await f.mutate('save',{config:f.config,reason:'Save editable calendar regression'});await slowPacing(db);
      const view=await f.overview(f.users[0],true);assert.match(view.online.calendarError,/Round window too short/);assert.equal(view.online.calendar,null);
      assert.equal((await f.overview()).available,false);
      await db.query('SAVEPOINT invalid_publish');await assert.rejects(f.mutate('publish',{reason:'Cannot publish an invalidated calendar'}),/Round window too short/);await db.query('ROLLBACK TO SAVEPOINT invalid_publish');
      f.config.online.operationsPolicy.windowMinutes=120;
      await f.mutate('save',{config:f.config,reason:'Extend calendar using ordinary draft editing'});
      assert.equal((await f.overview(f.users[0],true)).online.calendarError,null);
      await f.mutate('publish',{reason:'Publish repaired season final calendar'});
      assert.ok((await f.event()).operations_pacing);
    }));
    await t.test('published final pacing survives global edits and reaches the real tournament unchanged',async()=>pacingFixture(async db=>{
      const f=await onlineFixture(db,{settings:{operationsPolicy:{...operationsPreset('live','Asia/Tashkent'),windowMinutes:90,publication:'automatic'}}});
      const frozen=(await f.event()).operations_pacing;assert.equal(frozen.roundIntroMs,1200);
      await slowPacing(db);const view=await f.overview(f.users[0],true);assert.equal(view.online.calendarError,null);assert.equal(view.online.calendar.policy.windowMinutes,90);
      await f.respond(f.ids[0]);await f.respond(f.ids[1]);
      await db.query('ALTER TABLE season_championships DISABLE TRIGGER season_championship_frozen');
      await db.query("UPDATE season_championships SET frozen_at=now()-interval '4 minutes',config=jsonb_set(jsonb_set(config,'{rsvpDeadlineMs}',to_jsonb(season_ms(now()-interval '2 minutes'))),'{eventStartsAtMs}',to_jsonb(season_ms(now()-interval '1 second'))) WHERE season_id=$1",[f.sid]);
      await db.query('ALTER TABLE season_championships ENABLE TRIGGER season_championship_frozen');await f.tick();
      const tid=(await f.event()).tournament_id;assert.ok(tid,JSON.stringify(await f.overview()));
      assert.deepEqual((await db.query('SELECT pacing FROM tournament_operations WHERE tournament_id=$1',[tid])).rows[0].pacing,frozen);
      await db.query('SAVEPOINT immutable_pacing');await assert.rejects(db.query("UPDATE season_championships SET operations_pacing='{}' WHERE season_id=$1",[f.sid]),/PACING_FROZEN/);await db.query('ROLLBACK TO SAVEPOINT immutable_pacing');
    }));
    async function managedFixture(resultsMode='review',appealMinutes=0) {
      const policy={...operationsPreset('live','Asia/Tashkent'),publication:resultsMode==='review'?'manual':'automatic',restMinutes:0,appealMinutes};
      const f=await onlineFixture(p,{settings:{resultsMode,operationsPolicy:policy,minParticipants:8,earlyBestOf:1,semifinalBestOf:1,finalBestOf:1}});
      const admin=await f.overview(f.users[0],true);assert.equal(admin.online.calendar.waves,3);
      assert.equal((await f.overview()).online.calendar,null);
      await Promise.all(f.ids.slice(0,8).map(id=>f.respond(id)));await f.closeRsvp();await f.tick();
      const tid=(await f.event()).tournament_id;assert.ok(tid,JSON.stringify(await f.overview()));
      await startBracket(p,tid);
      const entrants=(await p.query('SELECT * FROM tournament_participants WHERE tournament_id=$1 ORDER BY seed_number',[tid])).rows;
      const ops=async(action,data={},operationId=randomUUID(),revision)=>{
        revision ??= Number((await p.query('SELECT revision FROM tournament_operations WHERE tournament_id=$1',[tid])).rows[0].revision);
        const request={operationId,tournamentId:tid,action,expectedRevision:revision,reason:'Reviewed season final operation',data};
        return (await p.query('SELECT tournament_operations_mutate($1,1,true,$2::jsonb,$3) result',[f.users[0],JSON.stringify(request),JSON.stringify(request)])).rows[0].result;
      };
      return {...f,tid,entrants,ops};
    }
    async function recordedBracket(f) {
      let survivors=f.entrants.slice(),final;
      for(let round=1;survivors.length>1;round++) {
        const next=[];
        const matches=(await p.query("SELECT id FROM tournament_matches WHERE tournament_id=$1 AND bracket_type='winners' AND round_number=$2 ORDER BY match_number",[f.tid,round])).rows;
        for(let i=0;i<survivors.length;i+=2) {
          final=matches[i/2].id;
          await p.query('UPDATE tournament_matches SET player1_participant_id=$2,player2_participant_id=$3 WHERE id=$1',[final,survivors[i].id,survivors[i+1].id]);
          await p.query(`UPDATE tournament_matches SET winner_participant_id=player1_participant_id,status='completed',started_at=now()-interval '1 minute',completed_at=now(),series_game_count=1,series_wins_player1=1,nakama_match_id=NULL WHERE id=$1`,[final]);
          next.push(survivors[i]);
        }
        survivors=next;
      }
      return final;
    }
    await t.test('new finals inherit frozen operations and reject invalid calendars before publication',async()=>{
      const f=await managedFixture();
      const event=(await p.query('SELECT * FROM tournaments WHERE id=$1',[f.tid])).rows[0];
      assert.deepEqual(event.operations_policy,f.config.online.operationsPolicy);
      assert.equal(event.match_rating_mode,'unrated');assert.equal(event.progression_eligible,false);assert.deepEqual(event.rewards,{});
      await assert.rejects(f.ops('configure',{policy:operationsPreset('live')}),/Operations rules must be set before play/);
      const config=structuredClone(f.config);
      config.online.operationsPolicy.windowMinutes=5;
      await assert.rejects(p.query('SELECT season_championship_validate_config($1)',[config]),/Round window too short/);
      config.online.operationsPolicy.windowMinutes=120;config.online.operationsPolicy.publication='automatic';
      await assert.rejects(p.query('SELECT season_championship_validate_config($1)',[config]),/PUBLICATION_POLICY_MISMATCH/);
      config.online.operationsPolicy.publication='manual';config.eventEndsAtMs=config.eventStartsAtMs+60000;
      await assert.rejects(p.query('SELECT season_championship_validate_config($1)',[config]),/end must cover/);
      config.eventEndsAtMs=null;config.online.operationsPolicy={...operationsPreset('multi_day','Asia/Tashkent'),publication:'manual'};
      config.eventStartsAtMs=Date.parse('2030-01-01T04:00:00Z');
      const plan=(await p.query('SELECT season_championship_calendar($1) value',[config])).rows[0].value;
      assert.equal(plan.waves,3);assert.equal(plan.windows[0].opensAt.slice(0,10),plan.windows[1].opensAt.slice(0,10));
      assert.notEqual(plan.windows[1].opensAt.slice(0,10),plan.windows[2].opensAt.slice(0,10));
      config.eventStartsAtMs=Date.parse('2030-01-01T00:00:00Z');
      await assert.rejects(p.query('SELECT season_championship_calendar($1)',[config]),/inside its daily playing hours/);
      await f.mutate('cancel',{reason:'Complete isolated managed calendar fixture'});
    });
    await t.test('disqualification and reinstatement update active final eligibility without rewriting season order',async()=>{
      const f=await managedFixture(), player=f.entrants[0];
      const before=await f.overview(player.user_id);
      assert.equal(before.online.entrants,8);
      const board=async()=> (await p.query("SELECT season_board($1,$2)->'rows' AS rows",[f.sid,player.user_id])).rows[0].rows.find(r=>r.userId===player.user_id);
      const original=await board();
      await p.query("UPDATE tournament_participants SET status='disqualified',eliminated_at=now() WHERE id=$1",[player.id]);
      await f.tick();await f.tick();
      const held=await f.overview(player.user_id);
      assert.equal(held.online.entrants,7);assert.equal(held.own.review,'disqualified');
      assert.equal(held.own.invitation,'disqualified');assert.deepEqual(held.own.honors,[]);
      assert.equal((await board()).place,original.place);assert.equal((await board()).championshipTier,null);
      await p.query("UPDATE tournament_participants SET status='active',eliminated_at=NULL WHERE id=$1",[player.id]);
      await f.tick();
      const restored=await f.overview(player.user_id);
      assert.equal(restored.online.entrants,8);assert.equal(restored.own.invitation,'accepted');
      assert.deepEqual(restored.own.honors,before.own.honors);assert.deepEqual(await board(),original);
      await f.mutate('cancel',{reason:'Complete isolated moderation fixture'});
    });
    await t.test('a late-round pause resumes without repeating the original entry minimum',async()=>{
      const f=await managedFixture();
      await p.query("UPDATE tournament_participants SET status='eliminated' WHERE tournament_id=$1 AND id<>ALL($2::uuid[])",[f.tid,f.entrants.slice(0,2).map(x=>x.id)]);
      await p.query("UPDATE tournaments SET status='paused' WHERE id=$1",[f.tid]);
      await p.query("UPDATE tournaments SET status='in_progress' WHERE id=$1",[f.tid]);
      assert.equal((await f.overview()).online.status,'playing');
      await f.mutate('cancel',{reason:'Complete isolated late-round resume fixture'});
    });
    await t.test('one reviewed tournament publication awards championship medals exactly once',async()=>{
      const f=await managedFixture(),match=await recordedBracket(f),champ=(await f.event()).id;
      const finish=()=>p.query('SELECT * FROM begin_tournament_finalization($1,$2)',[f.tid,f.entrants[0].id]);
      assert.equal((await finish()).rowCount,0);await f.tick();
      assert.equal((await f.overview()).online.status,'results_review');
      assert.equal((await p.query('SELECT season_online_championship_finish($1) done',[champ])).rows[0].done,false);
      assert.equal((await p.query("SELECT count(*)::int n FROM season_championship_honors WHERE championship_id=$1 AND kind='champion'",[champ])).rows[0].n,0);
      const starts=new Date(Date.now()+60000).toISOString(),ends=new Date(Date.now()+7260000).toISOString();
      const impact=(await p.query("SELECT tournament_replay_impact($1,$2,'series',$3,$4) value",[f.tid,match,starts,ends])).rows[0].value;
      assert.equal(impact.allowed,true,impact.issue);
      const operationId=randomUUID(),revision=Number((await p.query('SELECT revision FROM tournament_operations WHERE tournament_id=$1',[f.tid])).rows[0].revision);
      const result=await f.ops('publish',{},operationId,revision);assert.deepEqual(await f.ops('publish',{},operationId,revision),result);
      await finish();
      // No replay may slip between tournament settlement and season award import.
      const locked=(await p.query("SELECT tournament_replay_impact($1,$2,'series',$3,$4) value",[f.tid,match,starts,ends])).rows[0].value;
      assert.equal(locked.allowed,false);assert.match(locked.issue,/Published championship results are permanent/);
      await p.query('UPDATE tournaments SET finalization_completed_at=now() WHERE id=$1',[f.tid]);
      await f.tick();assert.equal((await f.overview()).state,'check_in');
      await p.query('SELECT tournament_operations_publish_snapshot($1)',[f.tid]);
      await Promise.all([f.tick(),f.tick(),f.tick()]);assert.equal((await f.overview()).state,'completed');
      assert.equal((await p.query("SELECT count(*)::int n FROM season_championship_honors WHERE championship_id=$1 AND kind='champion'",[champ])).rows[0].n,1);
      assert.equal((await p.query('SELECT count(*)::int n FROM season_championship_fulfillments WHERE championship_id=$1',[champ])).rows[0].n,1);
      assert.equal((await p.query('SELECT count(*)::int n FROM tournament_publications WHERE tournament_id=$1',[f.tid])).rows[0].n,1);
    });
    await t.test('source review waits for the managed publication snapshot before importing permanent medals',async()=>{
      const f=await managedFixture('review');await recordedBracket(f);
      await p.query('SELECT * FROM begin_tournament_finalization($1,$2)',[f.tid,f.entrants[0].id]);
      await f.ops('publish');await p.query('SELECT * FROM begin_tournament_finalization($1,$2)',[f.tid,f.entrants[0].id]);
      await p.query('UPDATE tournaments SET finalization_completed_at=now() WHERE id=$1',[f.tid]);
      const revision=await correctSource(f),body={reason:'Review corrected source against recorded managed final',expectedSourceRevision:revision};
      assert.equal((await f.overview(f.users[0],true)).sourceReview.canPublishFrozenResults,false);
      await assert.rejects(f.mutate('publish_frozen_results',body),/ONLINE_RESULTS_NOT_READY/);
      assert.equal((await f.event()).reviewed_source_revision,null);
      await p.query('SELECT tournament_operations_publish_snapshot($1)',[f.tid]);
      assert.equal((await f.overview(f.users[0],true)).sourceReview.canPublishFrozenResults,true);
      const result=await f.mutate('publish_frozen_results',body);assert.equal(result.state,'completed');
      assert.ok(result.own===null,'operator does not receive a fabricated player honor');
      assert.equal((await p.query("SELECT count(*)::int n FROM season_championship_honors WHERE championship_id=$1 AND kind='champion'",[(await f.event()).id])).rows[0].n,1);
    });
    await t.test('a reviewed replay before publication changes the champion without rewriting season standings',async()=>{
      const f=await managedFixture('automatic'),match=await recordedBracket(f),champ=(await f.event()).id;
      const standings=(await p.query('SELECT user_id,rating,place,revision FROM season_outcomes WHERE season_id=$1 ORDER BY user_id',[f.sid])).rows;
      const opensAt=new Date(Date.now()+60000).toISOString(),closesAt=new Date(Date.now()+7260000).toISOString();
      const preview=(await p.query("SELECT tournament_replay_impact($1,$2,'series',$3,$4) value",[f.tid,match,opensAt,closesAt])).rows[0].value;
      assert.equal(preview.allowed,true,preview.issue);
      const request={operationId:randomUUID(),tournamentId:f.tid,expectedRevision:preview.revision,reason:'Replay final after verified connection incident',data:{matchId:match,scope:'series',opensAt,closesAt,impactHash:preview.impactHash}};
      const replay=await p.query('SELECT tournament_operations_replay($1,1,true,$2::jsonb,$3) result',[f.users[0],JSON.stringify(request),JSON.stringify(request)]);
      assert.equal(replay.rows[0].result.success,true);await f.tick();assert.equal((await f.overview()).state,'check_in');
      assert.equal((await p.query('SELECT season_online_championship_finish($1) done',[champ])).rows[0].done,false);
      const replayed=(await p.query('SELECT * FROM tournament_matches WHERE id=$1',[match])).rows[0];
      await p.query("UPDATE tournament_matches SET winner_participant_id=player2_participant_id,status='completed',started_at=now()-interval '1 minute',completed_at=now(),series_game_count=series_game_count+1,series_wins_player2=1,nakama_match_id=NULL WHERE id=$1",[match]);
      await p.query('SELECT * FROM begin_tournament_finalization($1,$2)',[f.tid,replayed.player2_participant_id]);
      await p.query('SELECT tournament_operations_publish_snapshot($1)',[f.tid]);
      await p.query('UPDATE tournaments SET finalization_completed_at=now() WHERE id=$1',[f.tid]);await f.tick();
      assert.equal((await f.overview()).state,'completed');
      const winner=(await p.query('SELECT user_id FROM tournament_participants WHERE id=$1',[replayed.player2_participant_id])).rows[0].user_id;
      assert.equal((await p.query("SELECT user_id FROM season_championship_honors WHERE championship_id=$1 AND kind='champion'",[champ])).rows[0].user_id,winner);
      assert.equal((await p.query('SELECT user_id FROM season_championship_fulfillments WHERE championship_id=$1',[champ])).rows[0].user_id,winner);
      assert.deepEqual((await p.query('SELECT user_id,rating,place,revision FROM season_outcomes WHERE season_id=$1 ORDER BY user_id',[f.sid])).rows,standings);
      const locked=(await p.query("SELECT tournament_replay_impact($1,$2,'series',$3,$4) value",[f.tid,match,opensAt,closesAt])).rows[0].value;
      request.operationId=randomUUID();request.expectedRevision=locked.revision;request.data.impactHash=locked.impactHash;
      await assert.rejects(p.query('SELECT tournament_operations_replay($1,1,true,$2::jsonb,$3)',[f.users[0],JSON.stringify(request),JSON.stringify(request)]),/Published championship results are permanent/);
    });
    await t.test('automatic championship publication waits for appeals and open referee cases',async()=>{
      const f=await managedFixture('automatic',15),match=await recordedBracket(f),champ=(await f.event()).id;
      const finish=()=>p.query('SELECT * FROM begin_tournament_finalization($1,$2)',[f.tid,f.entrants[0].id]);
      assert.equal((await finish()).rowCount,0);await f.tick();assert.equal((await f.overview()).state,'check_in');assert.equal((await f.overview()).online.status,'results_pending');
      await p.query("UPDATE tournament_matches SET appeal_until=now()-interval '1 second' WHERE tournament_id=$1",[f.tid]);
      await p.query("INSERT INTO tournament_cases(tournament_id,match_id,opened_by,kind,description) VALUES($1,$2,$3,'technical','Review recorded connection issue')",[f.tid,match,f.ids[0]]);
      assert.equal((await finish()).rowCount,0);
      const caseId=(await p.query("SELECT id FROM tournament_cases WHERE tournament_id=$1 AND status='open'",[f.tid])).rows[0].id;
      await f.ops('resolve_case',{caseId,status:'resolved'});await finish();
      await p.query('UPDATE tournaments SET finalization_completed_at=now() WHERE id=$1',[f.tid]);
      await p.query('SELECT tournament_operations_publish_snapshot($1)',[f.tid]);await f.tick();
      assert.equal((await f.overview()).state,'completed');
      assert.equal((await p.query("SELECT count(*)::int n FROM season_championship_honors WHERE championship_id=$1 AND kind='champion'",[champ])).rows[0].n,1);
    });
    await t.test('an entirely absent field cannot manufacture a champion in automatic or review mode',async()=>{
      for(const mode of ['automatic','review']){
        const f=await completedFixture(mode,false);await f.tick();
        if(mode==='review') await f.mutate('sync_online_results',{reason:'Review unplayed bracket without awarding medals'});
        assert.equal((await f.overview()).state,'cancelled');assert.equal((await f.overview()).online.reason,'no_winner');
        assert.equal((await p.query('SELECT count(*)::int n FROM season_championship_fulfillments WHERE championship_id=$1',[(await f.event()).id])).rows[0].n,0);
      }
    });
  }finally{await p.end();}
});
module.exports={startBracket};
