const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Client } = require('pg');
const { createSeasonSetupRules, createSeasonFinalConfig } = require('../../build/shared/season-automation.js');
const { onlineChampionshipIssues } = require('../../build/shared/championship.js');

test('large competition banks and actionable setup checks on the migrated database', {skip:!process.env.COMPETITION_REPAIR_TEST_DATABASE_URL}, async t => {
  const url = new URL(process.env.COMPETITION_REPAIR_TEST_DATABASE_URL);
  assert.equal(url.hostname,'127.0.0.1');assert.equal(url.pathname,'/season_automation_test');
  const db = new Client({connectionString:url.toString()});await db.connect();
  await db.query('BEGIN');
  try {
    const actor=randomUUID(),publicId=randomUUID(),privateId=randomUUID(),tinyId=randomUUID();
    const publicKey='repair_public_'+publicId.replaceAll('-',''),privateKey='repair_private_'+privateId.replaceAll('-',''),tinyKey='repair_tiny_'+tinyId.replaceAll('-','');
    await db.query('INSERT INTO users(id,username) VALUES($1,$2)',[actor,'repair_'+actor]);
    await db.query("INSERT INTO categories(id,category_key,name,rating_policy,tournament_only) VALUES($1,$2,'Ranked topic','global',false),($3,$4,'Tournament bank','global',true),($5,$6,'Small bank','global',true)",[publicId,publicKey,privateId,privateKey,tinyId,tinyKey]);
    await db.query(`INSERT INTO questions(category,difficulty,question_text,options,correct_index)
      SELECT $1::text,'easy',$1::text||' question '||n,'["First","Second"]',0 FROM generate_series(1,12001) n`,[privateKey]);
    for (const [key,count] of [[publicKey,30],[tinyKey,1]]) await db.query(`INSERT INTO questions(category,difficulty,question_text,options,correct_index)
      SELECT $1::text,'easy',$1::text||' question '||n,'["First","Second"]',0 FROM generate_series(1,$2::int) n`,[key,count]);
    const ids=(await db.query('SELECT id FROM questions WHERE category=$1 ORDER BY id',[privateKey])).rows.map(q=>q.id);
    const rules=createSeasonSetupRules();rules.topics=[{id:publicId,key:publicKey,label:{en:'Ranked topic',uz:'Ranked topic'},revision:1}];
    const config=createSeasonFinalConfig(rules);config.online.topicKey=privateKey;
    await db.query('UPDATE season_control SET publication_enabled=true,admissions_enabled=true,application_enabled=true,grants_enabled=true,ui_enabled=true,delivery_enabled=true,worker_heartbeat_at=clock_timestamp()');
    await t.test('whole banks above 5,000 and explicit pools above 500 pass content readiness',async()=>{
      for(const pool of [null,ids]) {
        const result=(await db.query('SELECT tournament_content_readiness($1,$2,25) result',[privateKey,pool])).rows[0].result;
        assert.equal(result.ready,true,JSON.stringify(result));assert.equal(result.available,12001);
      }
      const custom={...config,online:{...config.online,questionPoolIds:ids}};
      assert.deepEqual(onlineChampionshipIssues(custom),[]);
      await db.query('SELECT season_championship_validate_config($1)',[custom]);
      const invalid=(await db.query('SELECT tournament_content_readiness($1,$2,25) result',[privateKey,[...ids,randomUUID()]])).rows[0].result;
      assert.equal(invalid.ready,false);assert.match(invalid.errors.join(' '),/missing, archived, invalid/);
    });
    await t.test('image and reading data remain playable in large private banks and frozen snapshots',async()=>{
      const asset=randomUUID();
      await db.query("INSERT INTO question_images(id,content_hash,jpeg,width,height,created_by) VALUES($1::uuid,encode(digest($1::text,'sha256'),'hex'),decode(repeat('00',128),'hex'),640,480,$2)",[asset,actor]);
      const image={id:asset,width:640,height:480,alt:'Question diagram',essential:true};
      await db.query("UPDATE questions SET image=$2,passage_text='Read this passage before answering.',question_type='heading_match' WHERE id=$1",[ids[0],image]);
      const result=(await db.query('SELECT tournament_content_readiness($1,NULL,25) result',[privateKey])).rows[0].result;
      assert.equal(result.available,12001);assert.equal(result.ready,true);
      // This is the same row serialization and hydration used by frozen tournaments.
      const row=(await db.query(`SELECT (jsonb_populate_record(NULL::questions,content)).* FROM
        (SELECT to_jsonb(q) content FROM tournament_eligible_questions($1,$2) q) frozen`,[privateKey,[ids[0]]])).rows[0];
      assert.deepEqual(row.image,image);assert.equal(row.question_type,'heading_match');
      assert.equal(row.passage_text,'Read this passage before answering.');
    });
    await t.test('season checks identify archived and private topics separately',async()=>{
      const wrong={...rules,topics:[{id:privateId,key:privateKey,label:{en:'Tournament bank',uz:'Tournament bank'},revision:1}]};
      const check=async()=>(await db.query('SELECT season_validation($1) result',[wrong])).rows[0].result;
      assert.match((await check()).issues.find(i=>i.code==='topic_unready').message,/Tournament bank.*private tournament bank/);
      await db.query('UPDATE categories SET is_active=false WHERE id=$1',[privateId]);
      assert.match((await check()).issues.find(i=>i.code==='topic_unready').message,/Tournament bank.*archived/);
      await db.query('UPDATE categories SET is_active=true WHERE id=$1',[privateId]);
    });
    let reviewed;
    const review=async(body)=>(await db.query('SELECT season_workflow_review($1,$2,$3,$4) result',[actor,randomUUID(),body,randomUUID()])).rows[0].result;
    await t.test('a blocked final reports its actual available and required question counts',async()=>{
      reviewed=await review({expectedRevision:0,expectedFinalRevision:0,rules,finalConfig:{...config,online:{...config.online,topicKey:tinyKey}},rewardMode:'automatic',recurring:false});
      const issue=reviewed.review.validation.issues.find(i=>i.code==='CHAMPIONSHIP_CONTENT_UNAVAILABLE');
      assert.ok(issue);assert.match(issue.message,/1 eligible questions.*25 \(10 per game plus 15/);
      assert.equal(reviewed.detail.season.state,'draft');
    });
    await t.test('final validation keeps the precise calendar and missing-field repair instructions',async()=>{
      const badCalendar={...config,eventEndsAtMs:config.eventStartsAtMs+60000};
      await db.query('UPDATE season_workflows SET final_config=$2 WHERE season_id=$1',[reviewed.detail.season.id,badCalendar]);
      const calendar=(await db.query('SELECT season_workflow_validation($1) result',[reviewed.detail.season.id])).rows[0].result;
      assert.ok(calendar.issues.some(i=>/end must cover every scheduled round; extend it or leave it open/.test(i.message)),JSON.stringify(calendar));
      const inPerson={...config,delivery:'in_person',venue:{en:'',uz:''},title:{en:'',uz:''}};delete inPerson.online;
      await db.query('UPDATE season_workflows SET final_config=$2 WHERE season_id=$1',[reviewed.detail.season.id,inPerson]);
      const missing=(await db.query('SELECT season_workflow_validation($1) result',[reviewed.detail.season.id])).rows[0].result;
      const issue=missing.issues.find(i=>i.code==='CHAMPIONSHIP_NOT_READY');
      assert.match(issue.message,/final title in English and Uzbek/);assert.match(issue.message,/Venue is required/);
    });
    await t.test('repairing the topic and bank permits atomic scheduling of season and final',async()=>{
      reviewed=await review({seasonId:reviewed.detail.season.id,expectedRevision:reviewed.detail.season.revision,expectedFinalRevision:reviewed.finalRevision,rules,finalConfig:config,rewardMode:'automatic',recurring:false});
      assert.equal(reviewed.review.validation.valid,true,JSON.stringify(reviewed.review.validation));
      const published=(await db.query('SELECT season_workflow_publish($1,$2,$3,$4,$5,$6) result',[actor,randomUUID(),reviewed.detail.season.id,reviewed.detail.season.revision,reviewed.review.id,randomUUID()])).rows[0].result;
      assert.equal(published.detail.season.state,'scheduled');
      assert.equal((await db.query('SELECT state FROM season_championships WHERE season_id=$1',[reviewed.detail.season.id])).rows[0].state,'published');
    });
    await t.test('overlap and paused services explain the conflicting competition and recovery',async()=>{
      const validation=async()=>(await db.query('SELECT season_validation($1) result',[rules])).rows[0].result;
      const overlap=(await validation()).issues.find(i=>i.code==='schedule_overlap');
      assert.match(overlap.message,/Schedule overlaps season #\d+.*reserved from.*through.*Asia\/Tashkent/);
      await db.query('UPDATE season_control SET publication_enabled=false,worker_heartbeat_at=NULL');
      const paused=(await validation()).issues.find(i=>i.code==='worker_unready');
      assert.match(paused.message,/enable the paused services/);assert.match(paused.message,/Ask the server administrator to restore it/);
    });
  } finally {await db.query('ROLLBACK');await db.end();}
});
