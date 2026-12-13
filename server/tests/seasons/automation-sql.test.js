const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID, createHash } = require('node:crypto');
const { Pool } = require('pg');
const fs=require('node:fs'),path=require('node:path');
const { createSeasonSetupRules, createSeasonFinalConfig, seasonThemePack, seasonAutomationCatalogue } = require('../../build/shared/season-automation.js');
const { validateSeasonRules } = require('../../build/shared/seasons.js');
const { onlineFixture } = require('./online-championship-fixture.cjs');
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

test('season setup and recurrence use the real migrated database', { skip: !process.env.SEASON_AUTOMATION_TEST_DATABASE_URL }, async t => {
  const url = new URL(process.env.SEASON_AUTOMATION_TEST_DATABASE_URL);
  assert.ok(['127.0.0.1','localhost'].includes(url.hostname));
  assert.equal(url.pathname, '/season_automation_test', 'Only the dedicated disposable database is allowed');
  const p = new Pool({ connectionString: url.toString(), max: 12 });
  const actor = randomUUID(), topic = randomUUID(), key = 'setup_' + topic.replaceAll('-', '');
  const bank = 'bank_' + topic.replaceAll('-', '');
  const created = new Set();
  async function review(body, operation = randomUUID(), who = actor, db = p) {
    const response = (await db.query('SELECT season_workflow_review($1,$2,$3,$4) result', [who,operation,body,hash(body)])).rows[0].result;
    created.add(response.detail.season.id); return response;
  }
  async function publish(result, operation = randomUUID(), db = p) {
    return (await db.query('SELECT season_workflow_publish($1,$2,$3,$4,$5,$6) result', [actor,operation,result.detail.season.id,result.detail.season.revision,result.review.id,hash(result.review)])).rows[0].result;
  }
  function body(changes = {}) {
    const rules = createSeasonSetupRules();
    rules.topics = [{ id: topic, key, label: { en: 'Setup test', uz: 'Sinov' }, revision: 1 }];
    return { expectedRevision: 0, expectedFinalRevision: 0, rules, finalConfig: null, rewardMode: 'automatic', recurring: false, ...changes };
  }
  function edit(result, patch = {}) {
    return { seasonId: result.detail.season.id, expectedRevision: result.detail.season.revision, expectedFinalRevision: result.finalRevision,
      rules: result.detail.rules, finalConfig: result.finalConfig, rewardMode: result.rewardMode, themeId: result.themeId, recurring: result.recurring, ...patch };
  }
  async function cancel(id) {
    const row = (await p.query('SELECT lifecycle,revision FROM seasons WHERE id=$1', [id])).rows[0];
    if (!row) return; // A failed transaction may have rolled back a fixture draft.
    if (['draft','scheduled','active','settling'].includes(row.lifecycle)) {
      await p.query('SELECT season_operation($1,$2,$3,$4,$5,$6,$7)', [actor,randomUUID(),id,row.revision,'cancel',{reason:'Complete disposable setup test'},randomUUID()]);
    }
  }
  async function finishFixture(id) {
    await p.query("UPDATE seasons SET start_date=now()-interval '31 days',end_date=now()-interval '2 hours',settles_by=now()-interval '1 hour',lifecycle='settling' WHERE id=$1",[id]);
    return (await p.query('SELECT season_finalize($1) result',[id])).rows[0].result;
  }
  async function cleanup() {
    for (const row of (await p.query('SELECT w.season_id FROM season_workflows w JOIN season_series s ON s.id=w.series_id WHERE s.created_by=$1',[actor])).rows) created.add(row.season_id);
    await p.query('UPDATE season_series SET paused=true,status=\'paused\' WHERE created_by=$1', [actor]);
    for (const id of created) await cancel(id);
    created.clear();
  }
  async function recurring(final = false) {
    const input = body({recurring:true});
    input.rules.endsAtMs=Number((await p.query('SELECT season_ms(season_calendar_end(to_timestamp($1/1000.0),$2,0)) ms',[input.rules.startsAtMs,input.rules.timezone])).rows[0].ms);
    if(final){input.finalConfig=createSeasonFinalConfig(input.rules);input.finalConfig.online.topicKey=bank;}
    const published=await publish(await review(input));
    // Move only the disposable series' scheduling clock to exercise a month in seconds.
    await p.query("UPDATE season_series SET anchor_start=(now()+interval '2 days')-interval '1 month',next_attempt_at=now() WHERE id=$1",[published.series.id]);
    return published;
  }
  const tick=async id=>(await p.query('SELECT season_series_tick($1) result',[id])).rows[0].result;
  const series=async id=>(await p.query('SELECT season_series_json($1) result',[id])).rows[0].result;
  async function waitForBlock(waiter, blocker) {
    const until=Date.now()+10000;
    do {
      if ((await p.query('SELECT $2::int=ANY(pg_blocking_pids($1)) waiting',[waiter,blocker])).rows[0].waiting) return;
      await new Promise(resolve=>setTimeout(resolve,10));
    } while (Date.now()<until);
    assert.fail(`Database session ${waiter} did not wait for session ${blocker}`);
  }
  t.afterEach(cleanup);
  try {
    await p.query("INSERT INTO users(id,username) VALUES($1,$2)", [actor,'setup_' + actor]);
    await p.query("INSERT INTO categories(id,category_key,name,rating_policy) VALUES($1,$2,'Setup test','global')", [topic,key]);
    await p.query("INSERT INTO categories(category_key,name,tournament_only) VALUES($1,'Setup private final',true)", [bank]);
    for (const category of [key,bank]) await p.query(`INSERT INTO questions(category,difficulty,question_text,options,correct_index)
      SELECT $1::text,'easy',$1::text||' question '||n,'["Correct","Wrong"]',0 FROM generate_series(1,40) n`, [category]);
    await p.query(`UPDATE season_control SET publication_enabled=true,admissions_enabled=true,application_enabled=true,
      grants_enabled=true,delivery_enabled=true,ui_enabled=true,worker_heartbeat_at=now()`);
    await t.test('bulk population keeps bot, QA, disabled-account and current-ban exclusions identical to admission', async () => {
      const db=await p.connect();await db.query('BEGIN');
      try {
        const cases=[
          {metadata:{},eligible:true}, {metadata:{isBot:true},eligible:false}, {metadata:{is_bot:'true'},eligible:false},
          {metadata:{seasonEligible:false},eligible:false}, {metadata:{isTestAccount:true},eligible:false},
          {metadata:{is_test_account:'true'},eligible:false}, {metadata:{isQA:true},eligible:false},
          {metadata:{isBot:false,isQA:null,seasonEligible:true},eligible:true},
          {metadata:{},disabled:true,eligible:false}, {metadata:{},ban:'permanent',eligible:false},
          {metadata:{},ban:'future',eligible:false}, {metadata:{},ban:'indefinite',eligible:false},
          {metadata:{},ban:'expired',eligible:true}, {metadata:{},ban:'inactive',eligible:true},
        ].map(c=>({...c,id:randomUUID()}));
        for(const c of cases){
          await db.query("INSERT INTO users(id,username,metadata,disable_time) VALUES($1::uuid,$1::text,$2,CASE WHEN $3 THEN now() ELSE to_timestamp(0) END)",[c.id,c.metadata,!!c.disabled]);
          if(c.ban)await db.query("INSERT INTO user_bans(user_id,banned_by,reason,is_active,is_permanent,expires_at) VALUES($1,$2,'Population parity fixture',$3,$4,CASE WHEN $5 THEN NULL WHEN $6 THEN now()-interval '1 second' ELSE now()+interval '1 day' END)",[c.id,actor,c.ban!=='inactive',c.ban==='permanent',c.ban==='indefinite',c.ban==='expired']);
        }
        const bulk=(await db.query('SELECT user_id FROM season_eligible_accounts() WHERE user_id=ANY($1::uuid[]) ORDER BY user_id',[cases.map(c=>c.id)])).rows.map(r=>r.user_id);
        const point=(await db.query('SELECT id FROM users WHERE id=ANY($1::uuid[]) AND season_account_eligible(id) ORDER BY id',[cases.map(c=>c.id)])).rows.map(r=>r.id);
        assert.deepEqual(bulk,point);assert.deepEqual(bulk,cases.filter(c=>c.eligible).map(c=>c.id).sort());
        assert.equal((await db.query("SELECT count(*)::int n FROM season_eligible_accounts() WHERE user_id='00000000-0000-0000-0000-000000000000'")).rows[0].n,0);
        const human=cases[0].id;
        await db.query("INSERT INTO user_bans(user_id,banned_by,reason,is_active,is_permanent) VALUES($1,$2,'Live eligibility change',true,true)",[human,actor]);
        assert.equal((await db.query('SELECT count(*)::int n FROM season_eligible_accounts() WHERE user_id=$1',[human])).rows[0].n,0);
        await db.query('UPDATE user_bans SET is_active=false WHERE user_id=$1',[human]);
        assert.equal((await db.query('SELECT count(*)::int n FROM season_eligible_accounts() WHERE user_id=$1',[human])).rows[0].n,1);
      } finally {await db.query('ROLLBACK');db.release();}
    });
    await t.test('review and detail stay bounded with 60000 accounts while retaining exact preview population and retry identity',async()=>{
      const db=await p.connect();await db.query('BEGIN');
      try {
        const before=Number((await db.query('SELECT count(*) n FROM season_eligible_accounts()')).rows[0].n);
        await db.query("INSERT INTO users(id,username) SELECT id,id::text FROM (SELECT gen_random_uuid() id FROM generate_series(1,60000)) accounts");
        await db.query("SET LOCAL statement_timeout='3000ms'");
        const input=body(),operation=randomUUID(),start=performance.now();
        const draft=await review(input,operation,actor,db);
        assert.equal(draft.detail.latestPreview.sample.accounts,before+60000);
        assert.equal(draft.review.validation.issues.some(i=>i.code==='small_population'),false);
        assert.deepEqual(await review(input,operation,actor,db),draft);
        assert.equal((await db.query('SELECT season_admin_detail($1) detail',[draft.detail.season.id])).rows[0].detail.season.id,draft.detail.season.id);
        t.diagnostic(`60000-account review, retry and detail completed in ${Math.round(performance.now()-start)}ms`);
      } finally {await db.query('ROLLBACK');db.release();}
    });
    await t.test('catalogue packs match shared eligibility rules and pass strict validation', async () => {
      for (const theme of seasonAutomationCatalogue()) {
        const rules = body().rules;
        const sql = (await p.query('SELECT season_theme_rules($1,$2) rules', [rules,theme.id])).rows[0].rules;
        const expected = { ...rules, ...seasonThemePack(rules,theme.id) };
        assert.deepEqual(sql, expected); assert.deepEqual(validateSeasonRules(sql), []);
      }
    });
    await t.test('wizard finals cover both brackets at every size without a hidden end and use the season timezone', async () => {
      for (const capacity of [8,16,32,64,128]) for (const format of ['single_elimination','double_elimination']) {
        const rules=body().rules;rules.timezone='UTC';
        const final=createSeasonFinalConfig(rules,capacity);final.online.format=format;final.online.topicKey=bank;
        assert.equal(final.eventEndsAtMs,null);assert.equal(final.online.operationsPolicy.timezone,'UTC');
        await p.query('SELECT season_championship_validate_config($1)',[final]);
        const plan=(await p.query('SELECT season_championship_calendar($1) plan',[final])).rows[0].plan;
        assert.ok(Date.parse(plan.windows.at(-1).closesAt)>final.eventStartsAtMs+4*3600000);
        await assert.rejects(p.query('SELECT season_championship_validate_config($1)',[{...final,eventEndsAtMs:final.eventStartsAtMs+4*3600000}]),/end must cover every scheduled round/);
      }
    });
    await t.test('bulk private catalogue preserves the original eligibility and duplicate-selection contract',async()=>{
      const legacy=fs.readFileSync(path.resolve(__dirname,'../../migrations/130_tournament_private_content.sql'),'utf8');
      const start=legacy.indexOf('CREATE OR REPLACE FUNCTION tournament_eligible_questions('),stop=legacy.indexOf('$$;',start)+3;
      const name='automation_old_private_'+randomUUID().replaceAll('-','');
      await p.query(legacy.slice(start,stop).replace('CREATE OR REPLACE FUNCTION tournament_eligible_questions(',`CREATE FUNCTION ${name}(`));
      try {
        const fresh='private_probe_'+randomUUID().replaceAll('-',''),parent='private_parent_'+randomUUID().replaceAll('-','');
        await p.query("INSERT INTO categories(category_key,name,tournament_only) VALUES($1,'Private parent',true)",[parent]);
        await p.query("INSERT INTO categories(category_key,name,parent_id) SELECT $1,'Private child',id FROM categories WHERE category_key=$2",[fresh,parent]);
        await p.query(`INSERT INTO questions(category,difficulty,question_text,options,correct_index)
          SELECT $1::text,'easy',$1::text||' fresh '||n,'["A","B"]',0 FROM generate_series(1,4) n`,[fresh]);
        await p.query(`INSERT INTO questions(category,difficulty,question_text,options,correct_index)
          SELECT $1,difficulty,question_text,options,correct_index FROM questions WHERE category=$2 ORDER BY id LIMIT 1`,[fresh,key]);
        const exposed=(await p.query('SELECT id,selection_key FROM questions WHERE category=$1 ORDER BY id LIMIT 1',[fresh])).rows[0];
        await p.query('INSERT INTO public_question_exposures(selection_key) VALUES($1) ON CONFLICT DO NOTHING',[exposed.selection_key]);
        const ids=(await p.query('SELECT id FROM questions WHERE category=$1 ORDER BY id LIMIT 3',[fresh])).rows.map(r=>r.id);
        for(const [category,pool] of [[null,null],[bank,null],[parent,null],[fresh,null],['missing_bank',null],[fresh,[]],[fresh,ids]]) {
          const old=(await p.query(`SELECT id FROM ${name}($1,$2::uuid[]) ORDER BY id`,[category,pool])).rows;
          const current=(await p.query('SELECT id FROM tournament_eligible_questions($1,$2::uuid[]) ORDER BY id',[category,pool])).rows;
          assert.deepEqual(current,old,JSON.stringify({category,pool}));
        }
        const inactive='inactive_'+randomUUID().replaceAll('-','');
        await p.query("INSERT INTO categories(category_key,name,is_active,tournament_only) VALUES($1,'Inactive fixture',false,true)",[inactive]);
        assert.deepEqual((await p.query('SELECT id FROM tournament_eligible_questions($1,NULL)',[inactive])).rows,[]);
      } finally {await p.query(`DROP FUNCTION ${name}(text,uuid[])`);}
    });
    await t.test('concurrent creation reserves different themes; retries and reloads keep the exact assignment', async () => {
      const inputs = Array.from({length: 10}, () => body());
      const drafts = await Promise.all(inputs.map(input => review(input)));
      assert.equal(new Set(drafts.map(d => d.themeId)).size,10);
      for (const draft of drafts) assert.equal(draft.detail.rules.rewards.length,7);
      const input = body(), op = randomUUID();
      const retries = await Promise.all(Array.from({length:8}, () => review(input,op)));
      retries.forEach(r => assert.deepEqual(r,retries[0]));
      assert.equal((await p.query('SELECT count(*)::int n FROM season_workflow_mutations WHERE operation_id=$1',[op])).rows[0].n,1);
      const changed = await review(edit(retries[0]));
      assert.equal(changed.themeId,retries[0].themeId);
      await assert.rejects(review({...input,recurring:true},op),/OPERATION_CONFLICT/);
      await cleanup();
    });
    await t.test('cancelled reservations return to rotation and custom legacy rewards stay intact', async () => {
      const first = await review(body()); await cancel(first.detail.season.id);
      const next = await review(body()); assert.equal(next.themeId,first.themeId);
      const input = body({rewardMode:'custom'}); input.rules.rewards=[]; input.rules.rewardRules=[];
      const custom = await review(input); assert.deepEqual(custom.detail.rules.rewards,[]); assert.equal(custom.themeId,null);
      await cleanup();
    });
    await t.test('season and final publish together once; private bank preference is remembered', async () => {
      const input = body(); input.finalConfig = createSeasonFinalConfig(input.rules); input.finalConfig.online.topicKey = bank;
      const draft = await review(input); assert.equal(draft.review.validation.valid,true,JSON.stringify(draft.review.validation));
      assert.equal((await p.query('SELECT count(*)::int n FROM season_championships WHERE season_id=$1',[draft.detail.season.id])).rows[0].n,0);
      const op = randomUUID(); const results = await Promise.all(Array.from({length:6}, () => publish(draft,op)));
      results.forEach(r => assert.deepEqual(r,results[0]));
      assert.equal(results[0].detail.season.state,'scheduled');
      assert.equal((await p.query('SELECT state FROM season_championships WHERE season_id=$1',[draft.detail.season.id])).rows[0].state,'published');
      assert.equal((await p.query('SELECT bank_key FROM season_final_bank_preferences WHERE topic_id=$1',[topic])).rows[0].bank_key,bank);
      await cleanup();
    });
    await t.test('setup and activation use effective game size and distinct playable questions', async () => {
      const db=await p.connect();
      try {
        await db.query('BEGIN');
        await db.query("INSERT INTO game_config(config_key,config_value) VALUES('question_counts',$1) ON CONFLICT(config_key) DO UPDATE SET config_value=EXCLUDED.config_value", [{default_normal:7,max_normal:50}]);
        await db.query('UPDATE categories SET questions_per_match=NULL,min_questions_required=10 WHERE id=$1',[topic]);
        // An earlier private-bank check copies one question from this topic.
        // Keep exactly ten playable rows, independent of the duplicate's UUID.
        await db.query(`DELETE FROM questions WHERE category=$1 AND id NOT IN (
          SELECT id FROM public_question_catalogue(ARRAY[$1]::text[]) ORDER BY id LIMIT 10
        )`,[key]);
        const playable=await db.query('SELECT unique_count FROM public_question_catalogue_counts(ARRAY[$1]::text[])',[key]);
        assert.equal(Number(playable.rows[0].unique_count),10);
        const input=body(); input.rules.qualification.minimumQuestions=10;
        const validate=async()=> (await db.query('SELECT season_validation($1,NULL) v,season_topics_ready($1) ready',[input.rules])).rows[0];
        let check=await validate();
        assert.equal(check.v.valid,false); assert.equal(check.ready,false);
        assert.match(check.v.issues.find(i=>i.code==='topic_unready').message,/7 questions per game.*10/);
        await db.query('UPDATE categories SET questions_per_match=20 WHERE id=$1',[topic]);
        check=await validate();
        assert.equal(check.v.valid,false); assert.equal(check.ready,false);
        assert.match(check.v.issues.find(i=>i.code==='topic_unready').message,/10 distinct.*20/);
        await db.query('UPDATE categories SET questions_per_match=10 WHERE id=$1',[topic]);
        check=await validate(); assert.equal(check.ready,true); assert.equal(check.v.valid,true);
        const draft=await review(input,randomUUID(),actor,db);
        const scheduled=await publish(draft,randomUUID(),db);
        await db.query('UPDATE categories SET questions_per_match=NULL WHERE id=$1',[topic]);
        await db.query("UPDATE seasons SET start_date=now()-interval '1 second' WHERE id=$1",[scheduled.detail.season.id]);
        assert.equal((await db.query('SELECT season_activate($1) a',[scheduled.detail.season.id])).rows[0].a.reason,'content_unready');
      } finally { await db.query('ROLLBACK'); db.release(); }
    });
    await t.test('rescheduling keeps the published invitation window intact, and cancellation retires it',async()=>{
      const input=body(); input.finalConfig=createSeasonFinalConfig(input.rules); input.finalConfig.online.topicKey=bank;
      const scheduled=await publish(await review(input)), sid=scheduled.detail.season.id;
      const rsvp=input.finalConfig.rsvpDeadlineMs;
      const move=endsAtMs=>p.query("SELECT season_operation($1,$2,$3,$4,'reschedule',$5,$6)",
        [actor,randomUUID(),sid,scheduled.detail.season.revision,{reason:'Move the season calendar',startsAtMs:input.rules.startsAtMs,endsAtMs},randomUUID()]);
      await assert.rejects(move(input.finalConfig.eventStartsAtMs+86400000),/SEASON_FINAL_SCHEDULE_CONFLICT/);
      const latestEnd=rsvp-input.rules.maxMatchDurationMs-3600000;
      await assert.rejects(move(latestEnd+1),/SEASON_FINAL_SCHEDULE_CONFLICT/);
      await move(latestEnd);
      await cancel(sid);
      await p.query("SELECT season_operation($1,$2,id,revision,'archive',$3,$4) FROM seasons WHERE id=$5",
        [actor,randomUUID(),{reason:'Archive cancelled season'},randomUUID(),sid]);
      for(let i=0;i<2;i++) {
        const stage=(await p.query("SELECT season_run_worker_stage('championships',$1) result",[randomUUID()])).rows[0].result;
        assert.equal(stage.error,null);
      }
      const final=(await p.query('SELECT state,automation_reason,config FROM season_championships WHERE season_id=$1',[sid])).rows[0];
      assert.equal(final.state,'cancelled'); assert.equal(final.automation_reason,'cancelled'); assert.equal(final.config.rsvpDeadlineMs,rsvp);
    });
    await t.test('rescheduling may not consume the next approved monthly slot',async()=>{
      const input=body({recurring:true});
      const calendar=(await p.query('SELECT season_ms(season_calendar_start(to_timestamp($1/1000.0),$2,1)) AS next',[input.rules.startsAtMs,input.rules.timezone])).rows[0];
      input.rules.endsAtMs=Number(calendar.next)-86400000;
      const scheduled=await publish(await review(input));
      await assert.rejects(p.query("SELECT season_operation($1,$2,$3,$4,'reschedule',$5,$6)",
        [actor,randomUUID(),scheduled.detail.season.id,scheduled.detail.season.revision,
          {reason:'Move into next month',startsAtMs:input.rules.startsAtMs,endsAtMs:Number(calendar.next)},randomUUID()]),
        /SEASON_SERIES_SCHEDULE_CONFLICT/);
    });
    await t.test('multiple reviews in one transaction return and publish the newest revision, including after reload',async()=>{
      const db=await p.connect();
      try {
        await db.query('BEGIN');
        let draft=await review(body(),randomUUID(),actor,db);
        const reviews=[draft.review];
        for(let i=0;i<3;i++) {
          draft=await review(edit(draft),randomUUID(),actor,db);reviews.push(draft.review);
          assert.equal(draft.review.revision,draft.detail.season.revision);
          assert.equal((await db.query('SELECT season_workflow_detail($1) result',[draft.detail.season.id])).rows[0].result.review.id,draft.review.id);
        }
        const times=await db.query('SELECT count(DISTINCT created_at)::int n FROM season_workflow_reviews WHERE season_id=$1',[draft.detail.season.id]);
        assert.equal(times.rows[0].n,1,'Exercise the actual same-transaction timestamp tie');
        assert.equal(new Set(reviews.map(review=>review.id)).size,4);
        assert.equal((await publish(draft,randomUUID(),db)).detail.season.state,'scheduled');
        await db.query('COMMIT');
        assert.equal((await p.query('SELECT season_workflow_detail($1) result',[draft.detail.season.id])).rows[0].result.review.id,draft.review.id);
      } catch(e) {await db.query('ROLLBACK');throw e;} finally {db.release();}
    });
    await t.test('invalid final, changed bank, expired review and stale season cannot partially publish', async () => {
      const input = body(); input.finalConfig = createSeasonFinalConfig(input.rules); input.finalConfig.online.topicKey = 'missing_bank';
      const invalid = await review(input); assert.equal(invalid.review.validation.valid,false);
      await assert.rejects(publish(invalid),/PUBLICATION_BLOCKED/);
      assert.equal((await p.query('SELECT lifecycle FROM seasons WHERE id=$1',[invalid.detail.season.id])).rows[0].lifecycle,'draft');
      input.finalConfig.online.topicKey = bank; const draft = await review(edit(invalid,{finalConfig:input.finalConfig}));
      await p.query('UPDATE questions SET question_text=question_text||\' edited\' WHERE category=$1',[bank]);
      await assert.rejects(publish(draft),/REVIEW_CHANGED/);
      const refreshed = await review(edit(draft));
      await p.query("UPDATE season_workflow_reviews SET expires_at=now()-interval '1 second' WHERE id=$1",[refreshed.review.id]);
      await assert.rejects(publish(refreshed),/PREVIEW_EXPIRED/);
      await assert.rejects(review(edit(draft)),/REVISION_CONFLICT/);
      assert.equal((await p.query('SELECT count(*)::int n FROM season_championships WHERE season_id=$1',[draft.detail.season.id])).rows[0].n,0);
      await cleanup();
    });
    await t.test('calendar anchors survive month-end, leap years and daylight saving', async () => {
      const cases = [
        ['2028-01-31 10:00:00+05','Asia/Tashkent',1,'2028-02-29 10:00'],
        ['2028-01-31 10:00:00+05','Asia/Tashkent',2,'2028-03-31 10:00'],
        ['2027-01-31 10:00:00+05','Asia/Tashkent',1,'2027-02-28 10:00'],
        ['2027-02-15 10:00:00-05','America/New_York',1,'2027-03-15 10:00'],
      ];
      for (const [anchor,zone,index,expected] of cases) {
        const row=(await p.query("SELECT to_char(season_calendar_start($1,$2,$3) AT TIME ZONE $2,'YYYY-MM-DD HH24:MI') date, extract(epoch FROM season_calendar_start($1,$2,$3+1)-season_calendar_end($1,$2,$3)) gap",[anchor,zone,index])).rows[0];
        assert.equal(row.date,expected); assert.ok(Number(row.gap)>=23*3600);
      }
    });
    await t.test('a final write failure rolls back the season, final, jobs and publication receipts',async()=>{
      const input=body();input.finalConfig=createSeasonFinalConfig(input.rules);input.finalConfig.online.topicKey=bank;
      const draft=await review(input),sid=draft.detail.season.id,op=randomUUID();
      await p.query(`CREATE FUNCTION automation_fixture_publication_failure() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN IF NEW.season_id='${sid}'::uuid AND NEW.state='published' THEN RAISE EXCEPTION 'isolated publication failure';END IF;RETURN NEW;END $$;
        CREATE TRIGGER automation_fixture_publication_failure BEFORE UPDATE ON season_championships FOR EACH ROW EXECUTE FUNCTION automation_fixture_publication_failure()`);
      try {
        await assert.rejects(publish(draft,op),/isolated publication failure/);
        assert.equal((await p.query('SELECT lifecycle FROM seasons WHERE id=$1',[sid])).rows[0].lifecycle,'draft');
        assert.equal((await p.query('SELECT count(*)::int n FROM season_championships WHERE season_id=$1',[sid])).rows[0].n,0);
        assert.equal((await p.query('SELECT count(*)::int n FROM season_jobs WHERE season_id=$1',[sid])).rows[0].n,0);
        assert.equal((await p.query('SELECT count(*)::int n FROM season_workflow_mutations WHERE operation_id=$1',[op])).rows[0].n,0);
      } finally {await p.query('DROP FUNCTION automation_fixture_publication_failure() CASCADE');}
      assert.equal((await publish(draft,op)).detail.season.state,'scheduled');
      await cleanup();
    });
    await t.test('monthly maintenance prepares once, waits for settlement and service, then publishes one complete successor',async()=>{
      const first=await recurring(true),id=first.series.id;
      await Promise.all(Array.from({length:6},()=>tick(id)));
      let state=await series(id);assert.equal(state.reason,'predecessor_unsettled');assert.ok(state.pendingSeasonId);
      const next=state.pendingSeasonId;created.add(next);
      assert.equal((await p.query('SELECT count(*)::int n FROM season_workflows WHERE series_id=$1',[id])).rows[0].n,2);
      const draft=(await p.query('SELECT season_workflow_detail($1) result',[next])).rows[0].result;
      assert.notEqual(draft.themeId,first.themeId);assert.equal(draft.detail.rules.predecessorId,first.detail.season.id);
      assert.equal((await p.query('SELECT count(*)::int n FROM season_championships WHERE season_id=$1',[next])).rows[0].n,0);
      await finishFixture(first.detail.season.id);
      await p.query('UPDATE season_control SET publication_enabled=false');await tick(id);
      state=await series(id);assert.equal(state.status,'blocked');assert.match(state.reason,/worker_unready/);
      assert.equal((await p.query('SELECT lifecycle FROM seasons WHERE id=$1',[next])).rows[0].lifecycle,'draft');
      await p.query('UPDATE season_control SET publication_enabled=true,worker_heartbeat_at=now()');
      await Promise.all([tick(id),tick(id),tick(id)]);state=await series(id);
      assert.equal(state.lastSeasonId,next);assert.equal(state.pendingSeasonId,null);
      assert.equal((await p.query('SELECT lifecycle FROM seasons WHERE id=$1',[next])).rows[0].lifecycle,'scheduled');
      assert.equal((await p.query('SELECT state FROM season_championships WHERE season_id=$1',[next])).rows[0].state,'published');
      assert.equal((await p.query("SELECT count(*)::int n FROM season_series_audit WHERE series_id=$1 AND action='schedule_successor'",[id])).rows[0].n,1);
      await cleanup();
    });
    for(const withFinal of [false,true]) await t.test(`first preparation after settlement schedules immediately near the start, final=${withFinal}`,async()=>{
      const first=await recurring(withFinal),id=first.series.id;
      await finishFixture(first.detail.season.id);
      // Less than one retry interval remains. Preparation and refresh happen in
      // the same production SQL transaction, just as after a worker restart.
      await p.query("UPDATE season_series SET anchor_start=now()-interval '1 month'+interval '45 seconds' WHERE id=$1",[id]);
      const result=await tick(id),state=await series(id),next=result.seasonId;created.add(next);
      assert.notEqual(next,first.detail.season.id);assert.equal(state.lastSeasonId,next);assert.equal(state.pendingSeasonId,null);assert.equal(state.reason,null);
      const saved=(await p.query('SELECT season_workflow_detail($1) result',[next])).rows[0].result;
      assert.equal(saved.detail.season.state,'scheduled');assert.ok(saved.detail.rules.startsAtMs>Date.now());
      assert.equal(saved.review.revision,saved.detail.season.revision-1,'Publication follows the newest reviewed draft');
      assert.equal((await p.query('SELECT count(DISTINCT created_at)::int times,count(*)::int reviews FROM season_workflow_reviews WHERE season_id=$1',[next])).rows[0].times,1);
      assert.equal((await p.query('SELECT state FROM season_championships WHERE season_id=$1',[next])).rows[0]?.state,withFinal?'published':undefined);
      await Promise.all([tick(id),tick(id)]);
      assert.equal((await p.query("SELECT count(*)::int n FROM season_series_audit WHERE series_id=$1 AND action='schedule_successor'",[id])).rows[0].n,1);
    });
    await t.test('a committed admin edit while monthly publication waits is held without reviewing or publishing it',async()=>{
      const first=await recurring(),id=first.series.id;await tick(id);
      const next=(await series(id)).pendingSeasonId;created.add(next);await finishFixture(first.detail.season.id);
      const draft=(await p.query('SELECT season_workflow_detail($1) result',[next])).rows[0].result;
      const blocker=await p.connect(),worker=await p.connect();
      try {
        await blocker.query('BEGIN');await blocker.query('SELECT singleton FROM ranked_reset_control WHERE singleton FOR UPDATE');
        const blockerPid=(await blocker.query('SELECT pg_backend_pid() pid')).rows[0].pid;
        const workerPid=(await worker.query('SELECT pg_backend_pid() pid')).rows[0].pid;
        const running=worker.query('SELECT season_series_tick($1) result',[id]).then(result=>({result}),error=>({error}));
        await waitForBlock(workerPid,blockerPid);
        const changed={...draft.detail.rules,name:{en:'Unapproved concurrent admin edit',uz:'Tahrirlangan mavsum'},qualification:{...draft.detail.rules.qualification,games:30}};
        await p.query('SELECT season_save_draft($1,$2,$3,$4,$5,$6)',[actor,randomUUID(),next,draft.detail.season.revision,changed,'concurrent advanced edit']);
        await blocker.query('COMMIT');const outcome=await running;if(outcome.error)throw outcome.error;
        assert.equal((await series(id)).reason,'draft_changed');
        const saved=(await p.query('SELECT season_workflow_detail($1) result',[next])).rows[0].result;
        assert.equal(saved.detail.season.state,'draft');assert.deepEqual(saved.detail.rules,changed);
        assert.equal(saved.review.id,draft.review.id,'The worker must not create a review approving the edit');
        assert.equal(saved.detail.season.revision,draft.detail.season.revision+1);
        assert.equal((await p.query('SELECT generated_revision FROM season_workflows WHERE season_id=$1',[next])).rows[0].generated_revision,String(draft.detail.season.revision));
        await tick(id);assert.equal((await series(id)).reason,'draft_changed');
      } finally {await blocker.query('ROLLBACK');blocker.release();worker.release();}
    });
    await t.test('publication winning the race fences a late admin save without changing the scheduled rules',async()=>{
      const first=await recurring(),id=first.series.id;await tick(id);
      const next=(await series(id)).pendingSeasonId;created.add(next);await finishFixture(first.detail.season.id);
      const draft=(await p.query('SELECT season_workflow_detail($1) result',[next])).rows[0].result;
      const worker=await p.connect(),editor=await p.connect();
      try {
        await worker.query('BEGIN');await worker.query('SELECT season_series_tick($1)',[id]);
        const workerPid=(await worker.query('SELECT pg_backend_pid() pid')).rows[0].pid;
        const editorPid=(await editor.query('SELECT pg_backend_pid() pid')).rows[0].pid;
        const changed={...draft.detail.rules,name:{en:'Too late to change',uz:'Kech tahrir'}};
        const running=editor.query('SELECT season_save_draft($1,$2,$3,$4,$5,$6)',[actor,randomUUID(),next,draft.detail.season.revision,changed,'late concurrent edit']).then(result=>({result}),error=>({error}));
        await waitForBlock(editorPid,workerPid);await worker.query('COMMIT');
        assert.match((await running).error?.message || '',/SEASON_REVISION_CONFLICT|SEASON_RULES_LOCKED/);
        const saved=(await p.query('SELECT season_workflow_detail($1) result',[next])).rows[0].result;
        assert.equal(saved.detail.season.state,'scheduled');assert.deepEqual(saved.detail.rules,draft.detail.rules);
        assert.equal((await series(id)).lastSeasonId,next);
      } finally {await worker.query('ROLLBACK');worker.release();editor.release();}
    });
    await t.test('monthly pause and resume are idempotent, revision checked, and do not cancel published seasons',async()=>{
      const first=await recurring(),id=first.series.id,op=randomUUID();let state=await series(id);
      const args=[actor,op,id,state.revision,true,'pause request'];
      const receipts=await Promise.all(Array.from({length:5},()=>p.query('SELECT season_series_control($1,$2,$3,$4,$5,$6) result',args)));
      receipts.forEach(r=>assert.deepEqual(r.rows[0].result,receipts[0].rows[0].result));
      assert.equal((await tick(id)).processed,false);
      assert.equal((await p.query('SELECT lifecycle FROM seasons WHERE id=$1',[first.detail.season.id])).rows[0].lifecycle,'scheduled');
      await assert.rejects(p.query('SELECT season_series_control($1,$2,$3,$4,$5,$6)',[actor,randomUUID(),id,state.revision,false,'stale resume']),/REVISION_CONFLICT/);
      state=await series(id);await p.query('SELECT season_series_control($1,$2,$3,$4,$5,$6)',[actor,randomUUID(),id,state.revision,false,'resume request']);
      await tick(id);state=await series(id);assert.ok(state.pendingSeasonId);created.add(state.pendingSeasonId);
      await cleanup();
    });
    await t.test('manual draft edits stop automatic publication and can be reviewed and scheduled explicitly',async()=>{
      const first=await recurring(),id=first.series.id;await tick(id);const state=await series(id),next=state.pendingSeasonId;created.add(next);
      let draft=(await p.query('SELECT season_workflow_detail($1) result',[next])).rows[0].result;
      const rules={...draft.detail.rules,rewards:[],rewardRules:[],name:{en:'Manually adjusted season',uz:'Tahrirlangan mavsum'}};
      await p.query('SELECT season_save_draft($1,$2,$3,$4,$5,$6)',[actor,randomUUID(),next,draft.detail.season.revision,rules,'advanced edit']);
      await tick(id);assert.equal((await series(id)).reason,'draft_changed');
      draft=(await p.query('SELECT season_workflow_detail($1) result',[next])).rows[0].result;
      assert.equal(draft.rewardMode,'custom');assert.deepEqual(draft.detail.rules.rewards,[]);
      await finishFixture(first.detail.season.id);await publish(await review(edit(draft)));
      await tick(id);assert.equal((await series(id)).lastSeasonId,next);assert.equal((await series(id)).pendingSeasonId,null);
      await cleanup();
    });
    await t.test('missed starts and cancelled predecessors require attention without creating a replacement',async()=>{
      const first=await recurring(),id=first.series.id;
      await p.query("UPDATE season_series SET anchor_start=now()-interval '2 months' WHERE id=$1",[id]);await tick(id);
      assert.equal((await series(id)).reason,'missed_start');assert.equal((await series(id)).pendingSeasonId,null);
      await p.query("UPDATE season_series SET anchor_start=now()-interval '1 month'+interval '2 days' WHERE id=$1",[id]);
      await cancel(first.detail.season.id);await tick(id);assert.equal((await series(id)).reason,'predecessor_cancelled');
      await p.query("UPDATE seasons SET lifecycle='archived' WHERE id=$1",[first.detail.season.id]);await tick(id);
      assert.equal((await series(id)).reason,'predecessor_cancelled');assert.equal((await series(id)).pendingSeasonId,null);
      await cleanup();
    });
    await t.test('archiving a cancelled successor cannot adopt it or advance the monthly anchor',async()=>{
      const first=await recurring(),id=first.series.id;await tick(id);const next=(await series(id)).pendingSeasonId;
      await cancel(next);await p.query("UPDATE seasons SET lifecycle='archived' WHERE id=$1",[next]);await tick(id);
      const blocked=await series(id);assert.equal(blocked.reason,'successor_cancelled');assert.equal(blocked.pendingSeasonId,next);assert.equal(blocked.lastSeasonId,first.detail.season.id);
      await cleanup();
    });
    await t.test('worker preview cleanup handles expired setup reviews',async()=>{
      const draft=await review(body());
      await p.query("UPDATE season_previews SET expires_at=now()-interval '2 days' WHERE id=$1",[draft.review.id]);
      await p.query('SELECT season_maintenance($1,1)',[randomUUID()]);
      assert.equal((await p.query('SELECT count(*)::int n FROM season_workflow_reviews WHERE id=$1',[draft.review.id])).rows[0].n,0);
      await cleanup();
    });
    await t.test('RSVP reminders respect service pause, accepted invitations and durable deduplication',async()=>{
      const f=await onlineFixture(p,{capacity:8});created.add(f.sid);await f.respond(f.ids[0]);const event=await f.event();
      const db=await p.connect();try{await db.query('BEGIN');await db.query('ALTER TABLE season_championships DISABLE TRIGGER season_championship_frozen');
        await db.query("UPDATE season_championships SET config=jsonb_set(config,'{rsvpDeadlineMs}',to_jsonb(season_ms(now()+interval '12 hours'))) WHERE id=$1",[event.id]);
        await db.query('ALTER TABLE season_championships ENABLE TRIGGER season_championship_frozen');await db.query('COMMIT');
      }catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}
      await p.query("UPDATE season_championship_candidates SET invited_at=now()-interval '2 hours' WHERE championship_id=$1",[event.id]);
      await p.query('UPDATE season_control SET delivery_enabled=false');assert.equal((await p.query('SELECT season_championship_remind(20) n')).rows[0].n,0);
      await p.query('UPDATE season_control SET delivery_enabled=true');
      await Promise.all(Array.from({length:6},()=>p.query('SELECT season_championship_remind(20)')));
      const notices=(await p.query("SELECT z.user_id,n.action_url FROM season_championship_notices z JOIN notifications n ON n.id=z.notification_id WHERE z.championship_id=$1 AND z.event_key='rsvp_reminder'",[event.id])).rows;
      assert.equal(notices.length,7);assert.ok(notices.every(n=>n.user_id!==f.ids[0]));
      assert.ok(notices.every(n=>n.action_url==='/season/'+f.sid+'?tab=championship'));
      assert.equal((await p.query('SELECT season_championship_remind(20) n')).rows[0].n,0);
      await cleanup();
    });
  } finally { await cleanup(); await p.end(); }
});
