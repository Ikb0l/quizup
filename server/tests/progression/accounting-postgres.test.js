const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');const crypto=require('node:crypto');
const {Client}=require('pg');
const url=process.env.PROGRESSION_TEST_DATABASE_URL;
// Explicit opt-in URL; all tables and fixtures live in a new disposable schema.
test('real PostgreSQL progression integrity and recovery', {skip:!url,timeout:120000}, async t=>{
 const target=new URL(url);assert.ok(['127.0.0.1','localhost'].includes(target.hostname),'Only isolated loopback beta database is allowed');assert.equal(target.port,'5443','Only isolated beta port5443 is allowed');
 const schema='progression_test_'+crypto.randomBytes(8).toString('hex');const db=new Client({connectionString:url,connectionTimeoutMillis:5000,statement_timeout:10000});await db.connect();
 try {const marker=await db.query("SELECT stack_id FROM local_beta_rehearsal_guard WHERE stack_id='beneficial-knowledge-beta-2026-09-13'");assert.equal(marker.rows.length,1,'Dedicated beta marker required before schema DDL');}catch(error){await db.end();throw error;}
 const opened=[];let topic,opponent;const now=Date.now()-10000;
 async function q(sql,args=[]){return (await db.query(sql,args)).rows;}
 async function user(){return (await q('INSERT INTO users DEFAULT VALUES RETURNING id'))[0].id;}
 async function source(u,opts={}){const id=opts.id||crypto.randomUUID();const n=opts.n??7;const right=opts.correct??5;const f={mode:opts.mode||'ranked',reason:opts.reason||'completed',topicId:topic,categoryKey:'test',opponentId:opponent,opponentIsBot:opts.bot===true,winnerId:opts.win===false?opponent:u,plannedQuestions:n,opponentAnswered:n,questions:Array.from({length:n},(_,i)=>({itemId:(opts.items||id)+':'+i,questionId:crypto.randomUUID(),topicId:topic,topicName:'Test',correct:i<right,accepted:opts.accepted===undefined||i<opts.accepted,index:i})),...(opts.facts||{})};if(opts.accepted!==undefined)f.questions.forEach(x=>{if(!x.accepted)x.correct=false;});return{userId:u,logicalSourceId:id,matchId:id,sourceKind:opts.kind||'match_completed',epochId:'progression-v1',rulesVersion:opts.rules||'xp-v1',catalogueVersion:opts.catalogue||'identity-v1',completedAtMs:opts.time??now,sourceHash:crypto.createHash('sha256').update(JSON.stringify(f)).digest('hex'),facts:f,...(opts.eligible===false?{eligible:false}:{})};}
 async function capture(s,archives=[]){return(await q('SELECT capture_progression_sources($1,$2) result',[JSON.stringify(archives),JSON.stringify([s])]))[0].result[0].sourceId;}
 async function apply(id,conn=db){return(await conn.query('SELECT apply_progression_source($1) result',[id])).rows[0].result;}
 async function account(u){return(await q('SELECT * FROM progression_accounts WHERE user_id=$1',[u]))[0];}
 async function correction(actor,request){return(await q('SELECT progression_correct_source($1,$2) result',[actor,JSON.stringify(request)]))[0].result;}
 try{
  await q('CREATE SCHEMA '+schema);await q('SET search_path TO '+schema+',public');
  await q(`CREATE TABLE users(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),disable_time timestamptz);CREATE TABLE user_bans(user_id uuid,is_active boolean,is_permanent boolean,expires_at timestamptz);
  CREATE TABLE categories(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),category_key text,name text,is_active boolean DEFAULT true);
  CREATE TABLE questions(id uuid PRIMARY KEY DEFAULT gen_random_uuid());CREATE TABLE player_match_archive(user_id uuid REFERENCES users ON DELETE CASCADE,match_id text,completed_at_ms bigint,category text,mode text,result text,summary jsonb,review jsonb,PRIMARY KEY(user_id,match_id));
  CREATE TABLE admin_audit_log(id uuid DEFAULT gen_random_uuid(),admin_id uuid,action_type text,target_type text,target_id text,old_value jsonb,new_value jsonb,metadata jsonb);`);
  for(const file of ['060_progression_catalogue_identity.sql','061_progression_accounting.sql','062_progression_functions.sql'])await q(fs.readFileSync(path.join(__dirname,'../../migrations',file),'utf8'));
  await q('UPDATE progression_control SET capture_enabled=true,apply_enabled=true,ui_enabled=true,cohort_percent=100');
  topic=(await q("INSERT INTO categories(category_key,name) VALUES('test','Test') RETURNING id"))[0].id;opponent=await user();
  await t.test('cancellation migration restores exact surviving topic links and preserves deleted identities',async()=>{
   const archived=(await q("INSERT INTO categories(category_key,name) VALUES('deleted','Deleted') RETURNING id"))[0].id;
   await q('DELETE FROM categories WHERE id=$1',[archived]);
   await q('UPDATE progression_topic_identity SET category_id=NULL,archived=true WHERE id=$1',[topic]);
   await q(fs.readFileSync(path.join(__dirname,'../../migrations/103_progression_cancellation_recovery.sql'),'utf8'));
   assert.deepEqual((await q('SELECT category_id,archived FROM progression_topic_identity WHERE id=$1',[topic]))[0],{category_id:topic,archived:false});
   assert.deepEqual((await q('SELECT category_id,archived FROM progression_topic_identity WHERE id=$1',[archived]))[0],{category_id:null,archived:true});
  });
  await t.test('runtime cancellations settle once with zero XP while invalid reasons still fail',async()=>{
   for(const reason of ['media_unavailable','tournament_cancelled','configuration_unavailable','ranked_reset']){
    const u=await user(),s=await source(u,{reason}),id=await capture(s),receipt=await apply(id);
    assert.equal(receipt.status,'ineligible');assert.equal(receipt.reason,reason);assert.equal(receipt.overall.delta,0);
    assert.equal(Number((await account(u)).xp),0);assert.equal(await capture(s),id);
    assert.deepEqual(await apply(id),{...receipt,correctionSourceId:null,acknowledged:false});
    assert.equal((await q('SELECT count(*)::int n FROM progression_ledger WHERE source_id=$1 AND granted<>0',[id]))[0].n,0);
   }
   await assert.rejects(capture(await source(await user(),{reason:'unknown_cancellation'})),/INVALID_ELIGIBILITY/);
  });
  await t.test('golden examples, draw outcome and mirrored topic ledger',async()=>{
   for(const example of [{correct:5,total:112,topic:68},{correct:5,win:false,total:107,topic:68},{correct:5,facts:{winnerId:null},total:107,topic:68},{correct:5,mode:'practice',total:86,topic:51},{n:30,correct:20,mode:'practice',total:245,topic:210},{correct:7,total:128,topic:84}]){
    const u=await user(),s=await source(u,example),id=await capture(s),r=await apply(id);assert.equal(r.overall.delta,example.total);assert.equal(r.topics[0].delta,example.topic);assert.equal(r.topics[0].xpAfter,example.topic);
    const sum=(await q("SELECT scope,sum(granted)::int xp FROM progression_ledger WHERE source_id=$1 GROUP BY scope ORDER BY scope",[id]));assert.deepEqual(sum,[{scope:'overall',xp:example.total},{scope:'topic',xp:example.topic}]);
   }
  });
  await t.test('duplicate source, repeated questions, fresh boundary and delayed capture',async()=>{
   const u=await user(),s=await source(u,{items:'repeat',time:now-86400000}),id=await capture(s);await apply(id);assert.equal(await capture(s),id);assert.equal((await apply(id)).overall.delta,112);
   const repeated=await capture(await source(u,{items:'repeat',time:now-1}));assert.equal((await apply(repeated)).overall.delta,0);
   const fresh=await capture(await source(u,{items:'repeat',time:now}));assert.equal((await apply(fresh)).overall.delta,112);
   const late=await capture(await source(u,{items:'repeat',time:now-172800000}));assert.equal((await apply(late)).overall.delta,0);
   assert.equal(Number((await account(u)).xp),224);
  });
  await t.test('separate connections cannot double award a source',async()=>{
   const u=await user(),id=await capture(await source(u));const other=new Client({connectionString:url});await other.connect();opened.push(other);await other.query('SET search_path TO '+schema+',public');
   const [a,b]=await Promise.all([apply(id),apply(id,other)]);assert.deepEqual(a.overall,b.overall);assert.equal(Number((await account(u)).xp),112);assert.equal((await q('SELECT count(*)::int n FROM progression_ledger WHERE source_id=$1',[id]))[0].n,17);
  });
  await t.test('failure after question writes rolls back XP, items, ledger and daily budgets',async()=>{
   const u=await user(),id=await capture(await source(u));
   await q(`CREATE FUNCTION fail_test_award() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.user_id='${u}'::uuid AND NEW.component='completion' THEN RAISE EXCEPTION 'forced_failure';END IF;RETURN NEW;END $$;CREATE TRIGGER fail_test_award BEFORE INSERT ON progression_ledger FOR EACH ROW EXECUTE FUNCTION fail_test_award();`);
   await assert.rejects(apply(id),/forced_failure/);assert.equal(Number((await account(u)).xp),0);for(const table of ['progression_ledger','progression_user_items','progression_daily','progression_achievements'])assert.equal((await q('SELECT count(*)::int n FROM '+table+' WHERE user_id=$1',[u]))[0].n,0);
   await q('DROP TRIGGER fail_test_award ON progression_ledger');assert.equal((await apply(id)).overall.delta,112);
  });
  await t.test('profile validates ownership, atomic slots and stale/idempotent saves',async()=>{
   const u=await user(),id=await capture(await source(u));await apply(id);const r={requestId:'profile-request-'+crypto.randomUUID(),expectedRevision:1,selections:{titleId:'curious_mind',frameId:null,coverId:null,showcaseIds:['first_completion_1']},preferences:{topicProgressVisibility:'private'}};
   const call=req=>q('SELECT update_progression_profile($1,$2) result',[u,JSON.stringify(req)]);await call(r);await call(r);assert.equal(Number((await account(u)).revision),2);await assert.rejects(call({...r,requestId:crypto.randomUUID()}),/STALE_REVISION/);
   await assert.rejects(call({...r,requestId:crypto.randomUUID(),expectedRevision:2,selections:{...r.selections,titleId:'lifelong_learner'}}),/INVALID_SELECTION/);assert.equal((await account(u)).selections.titleId,'curious_mind');
  });
  await t.test('correction preview is read-only, signed ledger preserves original receipt, retry is idempotent',async()=>{
   const u=await user(),actor=await user(),id=await capture(await source(u));const original=await apply(id);const req={operation:'invalidate',sourceId:id,reason:'Incorrect verified source',expectedRevision:1};const preview=await correction(actor,{...req,preview:true});assert.equal(preview.impact.overallAfter,0);assert.equal(Number((await account(u)).xp),112);
   const commit={...req,previewHash:preview.previewHash,requestId:crypto.randomUUID()};const result=await correction(actor,commit);assert.equal(result.receipt.overall.delta,-112);assert.deepEqual(await correction(actor,commit),result);assert.equal(Number((await account(u)).xp),0);
   const saved=(await q('SELECT receipt,invalidated FROM progression_sources WHERE id=$1',[id]))[0];assert.deepEqual(saved.receipt,original);assert.equal(saved.invalidated,true);assert.equal((await q('SELECT count(*)::int n FROM progression_entitlement_grants WHERE user_id=$1 AND valid',[u]))[0].n,0);
   assert.equal((await q("SELECT sum(granted)::int xp FROM progression_ledger WHERE user_id=$1 AND scope='overall'",[u]))[0].xp,0);
  });
  await t.test('pending poisoned source has audited terminal resolution and unblocks next game',async()=>{
   const u=await user(),actor=await user(),s=await source(u),id=await capture(s);await capture({...s,sourceHash:'different-facts-hash'});const next=await capture(await source(u));assert.equal((await apply(next)).reason,'earlier_source_pending');
   const req={operation:'invalidate',sourceId:id,reason:'Resolve conflicting capture',expectedRevision:0};const p=await correction(actor,{...req,preview:true});await correction(actor,{...req,previewHash:p.previewHash,requestId:crypto.randomUUID()});assert.equal((await apply(next)).overall.delta,112);const receipt=(await q('SELECT progression_source_receipt(s) r FROM progression_sources s WHERE id=$1',[id]))[0].r;assert.equal(receipt.status,'ineligible');assert.equal(receipt.overall.levelBefore,1);
  });
  await t.test('1000 questions retain all evidence, cap deterministically and mirror partial topic grant',async()=>{
   const u=await user(),id=await capture(await source(u,{n:1000,correct:1000})),start=Date.now(),r=await apply(id);assert.equal(r.overall.delta,3000);assert.equal(r.topics[0].delta,3000);assert.ok(r.limitations.includes('daily_cap'));assert.equal((await q("SELECT jsonb_array_length(evidence->'items') n FROM progression_sources WHERE id=$1",[id]))[0].n,1000);t.diagnostic('1000-question application '+(Date.now()-start)+'ms');
  });
  await t.test('surrender forfeiter, timeout and bot win semantics',async()=>{
   const surrenderer=await user();assert.equal((await apply(await capture(await source(surrenderer,{reason:'surrender',win:false})))).overall.delta,0);
   const winner=await user(),r=await apply(await capture(await source(winner,{reason:'surrender'})));assert.equal(r.overall.delta,68);assert.equal((await account(winner)).counters.completed_sessions,0);
   const botUser=await user(),bot=await apply(await capture(await source(botUser,{mode:'tournament',bot:true})));assert.equal(bot.overall.delta,86);assert.equal((await account(botUser)).counters.human_wins,0);
  });
  await t.test('active ban holds application without discarding committed source',async()=>{
   const u=await user(),id=await capture(await source(u));await q('INSERT INTO user_bans VALUES($1,true,true,NULL)',[u]);const r=await apply(id);assert.equal(r.status,'review_required');assert.equal(Number((await account(u)).xp),0);
  });
  await t.test('secondary ceiling, partial question allocation and opponent encounter limit',async()=>{
   const u=await user(),id=await capture(await source(u,{n:1000,correct:1000,mode:'practice'})),r=await apply(id);assert.equal(r.overall.delta,1025);assert.equal(r.topics[0].delta,1000);assert.ok(r.limitations.includes('secondary_daily_cap'));assert.equal((await account(u)).counters.correct_answers,1000);
   const competitor=await user();for(let i=0;i<4;i++){const a=await apply(await capture(await source(competitor)));assert.equal(a.components.find(x=>x.key==='competitive_win').granted,i<3?5:0);}assert.equal((await account(competitor)).counters.human_wins,3);
  });
  await t.test('completion boundaries and combined short-session learning day',async()=>{
   const a=await user(),b=await user();await apply(await capture(await source(a,{accepted:5})));await apply(await capture(await source(b,{accepted:6})));assert.equal((await account(a)).counters.completed_sessions,0);assert.equal((await account(b)).counters.completed_sessions,1);
   const u=await user();const first=await apply(await capture(await source(u,{n:3,correct:3}))),second=await apply(await capture(await source(u,{n:3,correct:3})));assert.equal(first.overall.delta,47);assert.equal(second.overall.delta,72);assert.equal((await account(u)).counters.completed_sessions,0);assert.equal((await account(u)).counters.learning_days,1);
  });
  await t.test('corrected-item evidence and its dependent achievement are removed on invalidation',async()=>{
   const u=await user(),actor=await user(),wrong=await capture(await source(u,{n:10,correct:0,items:'mistakes',time:now-86400000}));await apply(wrong);await apply(await capture(await source(u,{n:10,correct:10,items:'mistakes',time:now})));assert.equal((await account(u)).counters.corrected_items,10);
   const req={operation:'invalidate',sourceId:wrong,expectedRevision:2,reason:'Invalid wrong-answer evidence'};const p=await correction(actor,{...req,preview:true});assert.equal(p.impact.countersAfter.corrected_items,0);assert.ok(p.impact.revokedAchievements.includes('corrected_items_10'));await correction(actor,{...req,previewHash:p.previewHash,requestId:crypto.randomUUID()});assert.equal((await account(u)).counters.corrected_items,0);
  });
  await t.test('tournament title requires two verified human games and correction rechecks dependencies',async()=>{
   const u=await user(),actor=await user(),event=crypto.randomUUID();const games=[];for(let i=0;i<2;i++){const id=await capture(await source(u,{mode:'tournament',facts:{tournamentId:event}}));games.push(id);await apply(id);}
   const final=await capture(await source(u,{kind:'tournament_completed',n:0,correct:0,mode:'tournament',reason:'tournament_completed',facts:{tournamentId:event,tournamentEligible:true,tournamentHumanParticipants:8,tournamentChampion:true,tournamentBotInfluenced:false}}));await apply(final);assert.equal((await account(u)).counters.tournament_champion,1);assert.equal((await account(u)).counters.tournament_debut,1);
   const req={operation:'invalidate',sourceId:games[0],expectedRevision:3,reason:'Voided qualifying tournament game'};const p=await correction(actor,{...req,preview:true});assert.equal(p.impact.countersAfter.tournament_champion,0);assert.ok(p.impact.revokedRewards.includes('tournament_champion'));await correction(actor,{...req,previewHash:p.previewHash,requestId:crypto.randomUUID()});assert.equal((await account(u)).counters.tournament_champion,0);
  });
  await t.test('exceptional support grant has exact milestone preview without inventing learning counters',async()=>{
   const u=await user(),actor=await user();await capture(await source(u,{eligible:false}));const req={operation:'grant',userId:u,expectedRevision:0,reason:'Verified missing progression credit',overallDelta:2000,topics:[{topicId:topic,delta:800}]};const p=await correction(actor,{...req,preview:true});assert.equal(p.impact.overallLevelAfter,10);assert.ok(p.impact.grantedRewards.includes('explorer'));assert.ok(p.impact.grantedRewards.includes('topic_explorer:'+topic));assert.equal(p.impact.countersAfter.topic_breadth,1);const result=await correction(actor,{...req,previewHash:p.previewHash,requestId:crypto.randomUUID()});assert.equal(result.receipt.overall.delta,2000);assert.equal((await account(u)).counters.correct_answers||0,0);
  });
  await t.test('immutable publication, supported numeric preview and retired ownership impact',async()=>{
   const actor=await user();const original=(await q("SELECT catalogue FROM progression_releases WHERE rules_version='xp-v1' AND catalogue_version='identity-v1'"))[0].catalogue;const draft=JSON.parse(JSON.stringify(original));draft.version='identity-test';draft.rulesVersion='xp-test';draft.rules.winXp=6;draft.rewards.find(x=>x.id==='curious_mind').retired=true;
   const call=r=>q('SELECT progression_publish_release($1,$2) result',[actor,JSON.stringify(r)]);const p=(await call({catalogue:draft,expectedRevision:0,preview:true}))[0].result;assert.equal(p.impact.retiredRewards[0].id,'curious_mind');assert.ok(p.impact.retiredRewards[0].existingOwners>0);
   const req={catalogue:draft,expectedRevision:0,requestId:crypto.randomUUID()};const saved=(await call(req))[0].result;assert.equal(saved.revision,1);assert.deepEqual((await call(req))[0].result,saved);await assert.rejects(q("UPDATE progression_releases SET hash='modified' WHERE rules_version='xp-test'"),/IMMUTABLE_RELEASE/);
   const u=await user(),id=await capture(await source(u,{rules:'xp-test',catalogue:'identity-test',time:Date.now()}));const r=await apply(id);assert.equal(r.overall.delta,113);assert.equal((await q("SELECT count(*)::int n FROM progression_entitlement_grants WHERE user_id=$1 AND instance_id='curious_mind' AND valid",[u]))[0].n,0);
   await q("UPDATE progression_control SET rules_version='xp-v1',catalogue_version='identity-v1'");
  });
  await t.test('malformed source is rejected before archive or source capture',async()=>{
   const u=await user(),s=await source(u);delete s.facts.mode;await assert.rejects(capture(s),/INVALID_QUESTIONS/);assert.equal((await q('SELECT count(*)::int n FROM progression_sources WHERE user_id=$1',[u]))[0].n,0);
  });
  await t.test('retry cannot turn an unenrolled completion into an award',async()=>{
   const u=await user(),actor=await user(),id=await capture(await source(u,{eligible:false}));await q('SELECT progression_retry_source($1,$2,$3,$4)',[actor,id,crypto.randomUUID(),'Retry pending completion']);assert.equal((await apply(id)).overall.delta,0);assert.equal((await account(u)).enrolled,false);
  });
  await t.test('account deletion cascades through receipts, ledger, equipment and support response data',async()=>{
   const u=await user(),actor=await user(),id=await capture(await source(u,{time:Date.now()}));await apply(id);const req={operation:'invalidate',sourceId:id,expectedRevision:1,reason:'Correction before delete fixture'};const p=await correction(actor,{...req,preview:true});await correction(actor,{...req,previewHash:p.previewHash,requestId:crypto.randomUUID()});await q('DELETE FROM users WHERE id=$1',[u]);
   for(const table of ['progression_accounts','progression_sources','progression_topics','progression_ledger','progression_user_items','progression_daily','progression_opponent_daily','progression_achievements','progression_entitlement_grants','progression_delivery_outbox','progression_admin_audit'])assert.equal((await q('SELECT count(*)::int n FROM '+table+' WHERE user_id=$1',[u]))[0].n,0,table+' deleted');assert.equal((await q('SELECT count(*)::int n FROM progression_mutations WHERE subject_user_id=$1',[u]))[0].n,0);
  });
  await t.test('a newly eligible account can set privacy before playing without inventing progression',async()=>{
   const u=await user();const r={requestId:crypto.randomUUID(),expectedRevision:0,preferences:{showPublicProgression:false,topicProgressVisibility:'private'}};await q('SELECT update_progression_profile($1,$2)',[u,JSON.stringify(r)]);const a=await account(u);assert.equal(Number(a.xp),0);assert.equal(Number(a.revision),1);assert.equal(a.preferences.showPublicProgression,false);assert.equal((await q('SELECT count(*)::int n FROM progression_sources WHERE user_id=$1',[u]))[0].n,0);
   const invalid=await user();await assert.rejects(q('SELECT update_progression_profile($1,$2)',[invalid,JSON.stringify({requestId:crypto.randomUUID(),expectedRevision:0,preferences:{topicProgressVisibility:null}})]),/INVALID_PREFERENCES/);assert.equal(await account(invalid),undefined);
  });
  await t.test('invalidating a learning day preserves spent budgets but permits factual requalification',async()=>{
   const u=await user(),actor=await user(),id=await capture(await source(u,{time:Date.now()}));await apply(id);const req={operation:'invalidate',sourceId:id,expectedRevision:1,reason:'Incorrect learning day evidence'};const p=await correction(actor,{...req,preview:true});await correction(actor,{...req,previewHash:p.previewHash,requestId:crypto.randomUUID()});assert.equal((await account(u)).counters.learning_days,0);
   const r=await apply(await capture(await source(u,{time:Date.now()})));assert.equal(r.overall.delta,87);assert.equal((await account(u)).counters.learning_days,1);assert.equal((await q('SELECT earned::int earned FROM progression_daily WHERE user_id=$1',[u]))[0].earned,199);
  });
  await t.test('first activation pins the progression start date and later settings never move it',async()=>{
   const actor=await user();await q('UPDATE progression_control SET capture_enabled=false,starts_at=NULL');let revision=Number((await q('SELECT revision FROM progression_control'))[0].revision);
   const call=r=>q('SELECT progression_publish_release($1,$2) result',[actor,JSON.stringify(r)]);const req={expectedRevision:revision,flags:{captureEnabled:true},requestId:crypto.randomUUID()};assert.ok((await call({...req,preview:true}))[0].result.startsAt);await call(req);const first=(await q('SELECT starts_at FROM progression_control'))[0].starts_at;assert.ok(first);await call({expectedRevision:revision+1,flags:{cohortPercent:99},requestId:crypto.randomUUID()});assert.equal((await q('SELECT starts_at FROM progression_control'))[0].starts_at.toISOString(),first.toISOString());await q('UPDATE progression_control SET cohort_percent=100,starts_at=NULL');
  });
  await t.test('archive and source capture commit together; conflicting retry preserves original archive',async()=>{
   const u=await user(),s=await source(u,{time:Date.now()});const archive={userId:u,matchId:s.matchId,completedAt:s.completedAtMs,category:'test',mode:'ranked',result:'win',summary:{score:5},review:{progressionProvisional:true,questions:['original']}};
   await q(`CREATE FUNCTION fail_test_capture() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.user_id='${u}'::uuid THEN RAISE EXCEPTION 'capture_failure';END IF;RETURN NEW;END $$;CREATE TRIGGER fail_test_capture BEFORE INSERT ON progression_sources FOR EACH ROW EXECUTE FUNCTION fail_test_capture();`);
   await assert.rejects(capture(s,[archive]),/capture_failure/);assert.equal((await q('SELECT count(*)::int n FROM player_match_archive WHERE user_id=$1',[u]))[0].n,0);assert.equal(await account(u),undefined);await q('DROP TRIGGER fail_test_capture ON progression_sources');
   const id=await capture(s,[archive]);await capture({...s,sourceHash:'conflicting-source-hash'},[{...archive,review:{progressionProvisional:false,questions:['changed']}}]);assert.deepEqual((await q('SELECT review FROM player_match_archive WHERE user_id=$1',[u]))[0].review,archive.review);assert.equal((await apply(id)).status,'review_required');
  });
  await t.test('all 30 achievement tiers and final centennial milestone are reachable',async()=>{
   const u=await user(),id=await capture(await source(u));await apply(id);const counters={first_completion:1,completed_sessions:500,correct_answers:5000,learning_days:365,topic_breadth:20,human_wins:250,perfect_match:50,corrected_items:100,tournament_debut:1,tournament_champion:5};
   await q('UPDATE progression_accounts SET counters=$2,xp=131175 WHERE user_id=$1',[u,JSON.stringify(counters)]);await q("SELECT progression_sync_unlocks('progression-v1',$1,$2,(SELECT catalogue FROM progression_releases WHERE rules_version='xp-v1' AND catalogue_version='identity-v1'))",[u,id]);
   assert.equal((await q('SELECT count(*)::int n FROM progression_achievements WHERE user_id=$1 AND valid',[u]))[0].n,30);assert.equal((await q("SELECT count(*)::int n FROM progression_entitlement_grants WHERE user_id=$1 AND instance_id='centennial' AND valid",[u]))[0].n,1);
  });
 } finally {for(const c of opened)await c.end();await db.query('DROP SCHEMA IF EXISTS '+schema+' CASCADE');await db.end();}
});
