const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {Client}=require('pg');
const fs=require('node:fs');
const path=require('node:path');
const config=require('../../build/main/config');
config.isValidCategoryFromDb=()=>true;
const {rpcCronAiGenerationJobs,rpcAdminListAiReviewQueue,rpcAdminRejectAiQuestion,recordedProviderRequest,validateCandidatePublication}=require('../../build/main/ai-questions');
const logger={info(){},warn(){},error(){},debug(){}};
const settings={enabled:true,killSwitch:false,autoPublish:true,strictMode:true,requireCitation:true,maxInputTokensPerRun:6000,maxOutputTokensPerRun:4000,dailyBudgetUsd:5,monthlyBudgetUsd:150};
const question={category:'fixture',questionType:'mcq',questionText:'What follows from the supplied grammar?',options:['A','B','C','D'],correctIndex:0,difficulty:'medium',explanation:'This follows from the supplied source.',sourceReference:'Fixture',citations:[{chunkId:'chunk',quote:'source evidence'}]};

test('disabled AI leaves pending work untouched; losing a claim cannot fail another worker',()=>{
  for(const enabled of [false,true]) {
    let claims=0;
    const nk={uuidv4:randomUUID,sqlQuery(sql){
      if(sql.includes('FROM ai_generation_settings'))return[{settings:{...settings,enabled}}];
      if(sql.includes('reconcile_ai_generation_jobs'))return[{recovered:0}];
      if(sql.includes('SELECT id')&&sql.includes('FROM ai_generation_jobs'))return[{id:'job'}];
      if(sql.includes('claim_ai_generation_job')){claims++;return[{claimed:false}];}
      throw Error('Unexpected SQL '+sql);
    },sqlExec(){throw Error('A losing worker may not mutate a job');},httpRequest(){throw Error('No provider call permitted');}};
    const result=JSON.parse(rpcCronAiGenerationJobs({},logger,nk,''));
    assert.equal(claims,enabled?1:0);if(enabled)assert.equal(result.jobs[0].status,'not_claimed');else assert.equal(result.disabled,true);
  }
});

test('job publication/strictness snapshots survive changed defaults; retries and JSON repair each retain usage',()=>{
  const attempts=[],receipts=[],candidateWrites=[];let http=0,published=0;
  const nk={uuidv4:randomUUID,sha256Hash:()=> 'hash',sqlQuery(sql,args=[]){
    if(sql.includes('FROM ai_generation_settings'))return[{settings}];
    if(sql.includes('reconcile_ai_generation_jobs'))return[{recovered:0}];
    if(sql.includes('SELECT id')&&sql.includes('FROM ai_generation_jobs'))return[{id:'job'}];
    if(sql.includes('claim_ai_generation_job'))return[{claimed:true}];
    if(sql.includes('renew_ai_generation_claim'))return[{renewed:true}];
    if(sql.includes('SELECT status FROM ai_generation_jobs'))return[{status:'completed'}];
    if(sql.includes('SELECT * FROM ai_generation_jobs'))return[{id:'job',requested_by:'user',category_key:'fixture',profile_id:'profile',source_pack_id:'source',auto_publish:false,strict_mode:false,allowed_question_types:['mcq'],question_target_count:1}];
    if(sql.includes('FROM ai_category_overrides'))return[{override_config:{autoPublish:true,strictMode:true}}];
    if(sql.includes('FROM ai_provider_profiles'))return[{id:'profile',profile_key:'fixture',provider_key:'fixture',is_active:true,max_retries:1,timeout_ms:1000,config:{inputUsdPer1M:1,outputUsdPer1M:1}}];
    if(sql.includes('SELECT * FROM ai_source_packs'))return[{id:'source',pack_key:'fixture',category_key:'fixture',is_active:true}];
    if(sql.includes('FROM ai_source_chunks'))return[{id:'chunk',content:'source evidence',title:'Fixture'}];
    if(sql.includes('pgp_sym_decrypt'))return[{api_key:'fixture-never-sent'}];
    if(sql.includes('reserve_ai_attempt')){attempts.push(args);return[{id:'attempt'+attempts.length}];}
    if(sql.includes('SELECT COUNT(*)'))return[{count:0}];
    if(sql.includes('similarity('))return[];
    if(sql.includes('INSERT INTO ai_generated_candidates')){candidateWrites.push(args);return[{id:'candidate'}];}
    if(sql.includes('publish_ai_candidate')){published++;throw Error('Job requested review');}
    throw Error('Unexpected SQL '+sql);
  },sqlExec(sql,args){if(sql.includes('UPDATE ai_generation_attempts'))receipts.push(args);},httpRequest(){
    http++;if(http===1)return{code:500,body:'{}'};
    return{code:200,body:JSON.stringify({choices:[{message:{content:http===2?'this is invalid JSON':JSON.stringify({questions:[question]})}}],usage:{prompt_tokens:100,completion_tokens:40}})};
  }};
  const result=JSON.parse(rpcCronAiGenerationJobs({env:{AI_SECRETS_ENCRYPTION_KEY:'fixture'}},logger,nk,''));
  assert.equal(result.jobs[0].status,'completed');assert.equal(http,3);assert.equal(attempts.length,3);assert.equal(receipts.length,3);
  assert.deepEqual(attempts.map(args=>args[3]),['generation','generation','repair']);
  assert.equal(receipts[0][1],'uncertain');assert.equal(receipts[1][1],'recorded');assert.equal(receipts[2][1],'recorded');
  assert.equal(published,0);assert.equal(candidateWrites[0][7],'needs_review');assert.equal(JSON.parse(candidateWrites[0][8]).strictMode,false);
});

test('timeout keeps reserved cost and over-limit successful usage is recorded before rejecting output',()=>{
  for(const timeout of [false,true]) {
    const writes=[];const nk={sqlQuery:()=>[{id:'attempt'}],sqlExec:(sql,args)=>writes.push({sql,args}),httpRequest(){if(timeout)throw Error('timeout');return{code:200,body:JSON.stringify({usage:{prompt_tokens:1,completion_tokens:5001}})};}};
    assert.throws(()=>recordedProviderRequest(nk,{id:'job',categoryKey:'fixture'},{id:'profile',config:{}},settings,settings,null,'fixture',{messages:[],max_tokens:8000},1000,'generation'),timeout?/timeout/:/token usage/);
    assert.equal(writes.length,1);assert.match(writes[0].sql,/ai_generation_attempts/);
    if(timeout)assert.match(writes[0].sql,/uncertain/);else assert.equal(writes[0].args[1],'recorded');
  }
});

test('manual publication revalidates structure and source citations',()=>{
  const nk={sqlQuery(sql){
    if(sql.includes('FROM ai_generation_settings'))return[{settings}];
    if(sql.includes('FROM ai_category_overrides'))return[];
    if(sql.includes('FROM ai_source_chunks'))return[{id:'chunk',content:'source evidence'}];
    if(sql.includes('COUNT(*)'))return[{count:0}];return[];
  }};
  const candidate={category_key:'fixture',source_pack_id:'source'};
  assert.equal(validateCandidatePublication(nk,logger,candidate,question).schemaPass,true);
  for(const change of [{correctIndex:0.5},{options:['A',42]},{citations:[]},{questionType:'unknown'},{category:'wrong'}]) {
    assert.throws(()=>validateCandidatePublication(nk,logger,candidate,{...question,...change}),/invalid|validation/i);
  }
});

test('AI review JSONB byte arrays and indexed byte objects preserve multilingual text', t=>{
  t.mock.method(require('../../build/main/admin'),'requireAdminCapability',()=>({}));
  const multilingual={...question,questionText:'O‘zbekiston — Привет 🌿',options:['café','日本語'],explanation:'Izoh: naïve, ўзбекча 🌿'};
  const bytes=Array.from(Buffer.from(JSON.stringify(multilingual),'utf8'));
  for(const value of [bytes,Object.fromEntries(bytes.map((byte,index)=>[String(index),byte]))]) {
    const nk={sqlQuery:sql=>sql.includes('COUNT(*)')?[{count:1}]:[{id:'candidate',category_key:'fixture',question_data:value}]};
    const response=JSON.parse(rpcAdminListAiReviewQueue({userId:'admin'},logger,nk,''));
    assert.deepEqual(response.items[0].question,multilingual);
    assert.equal(response.items[0].questionText,multilingual.questionText);
  }
});

test('a stale AI rejection reports conflict and does not write a success audit', t=>{
  t.mock.method(require('../../build/main/admin'),'requireAdminCapability',()=>({telegramId:1}));
  for(const affected of [0,1]){
    let audits=0;
    const nk={sqlExec(sql){
      if(sql.includes('UPDATE ai_generated_candidates'))return{rowsAffected:affected};
      if(sql.includes('INSERT INTO admin_audit_log'))audits++;
      return{rowsAffected:1};
    }};
    const request=()=>rpcAdminRejectAiQuestion({userId:'admin'},logger,nk,JSON.stringify({candidateId:'candidate',reason:'duplicate'}));
    if(affected===0)assert.throws(request,/no longer awaiting review/);
    else assert.equal(JSON.parse(request()).success,true);
    assert.equal(audits,affected);
  }
});

const database=process.env.MIGRATION_TEST_DATABASE_URL;
test('SQL AI budgets serialize concurrent attempts and publication commits once with its candidate receipt',{skip:!database},async()=>{
  const a=new Client({connectionString:database}),b=new Client({connectionString:database});await a.connect();await b.connect();
  const schema='ai_reliability_'+randomUUID().replaceAll('-','');
  try {
    await a.query(`CREATE SCHEMA ${schema}`);await a.query(`SET search_path TO ${schema},public`);await b.query(`SET search_path TO ${schema},public`);
    await a.query(`CREATE TABLE categories(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),category_key text);
      CREATE TABLE ai_provider_profiles(id uuid PRIMARY KEY);
      CREATE TABLE ai_generation_jobs(id uuid PRIMARY KEY,profile_id uuid,category_key text,stats jsonb,created_at timestamptz DEFAULT now(),finished_at timestamptz,last_run_at timestamptz);
      CREATE TABLE questions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),category text,category_id uuid,difficulty text,question_text text,options jsonb,correct_index integer,
        explanation text,source_reference text,question_type text,created_by uuid,created_via text,ai_candidate_id uuid,source_pack_id uuid,citation_data jsonb,quality_gate_report jsonb,created_at timestamptz DEFAULT now());
      CREATE TABLE ai_generated_candidates(id uuid PRIMARY KEY,category_key text,source_pack_id uuid,question_data jsonb,status text,published_question_id uuid,reviewed_by uuid,reviewed_at timestamptz,updated_at timestamptz,gate_report jsonb)`);
    await a.query(fs.readFileSync(path.join(__dirname,'../../migrations/072_ai_execution_reliability.sql'),'utf8'));
    const profile=randomUUID(),job=randomUUID(),candidate=randomUUID(),user=randomUUID();
    await a.query("INSERT INTO categories(category_key)VALUES('fixture')");
    await a.query('INSERT INTO ai_provider_profiles VALUES($1)',[profile]);
    await a.query("INSERT INTO ai_generation_jobs(id,profile_id,category_key,stats)VALUES($1,$2,'fixture','{}')",[job,profile]);
    const reserve=client=>client.query("SELECT reserve_ai_attempt($1,$2,'fixture','generation',0.6,1,10,0,0,0,0)",[job,profile]);
    const raced=await Promise.allSettled([reserve(a),reserve(b)]);
    assert.equal(raced.filter(r=>r.status==='fulfilled').length,1);assert.match(raced.find(r=>r.status==='rejected').reason.message,/budget exceeded/);
    await a.query("UPDATE ai_generation_attempts SET status='uncertain'");await assert.rejects(reserve(a),/budget exceeded/);
    await a.query("INSERT INTO ai_generated_candidates(id,category_key,question_data,status)VALUES($1,'fixture',$2,'needs_review')",[candidate,question]);
    const publish=client=>client.query('SELECT publish_ai_candidate($1,$2::jsonb,$3::jsonb,$4) AS id',[candidate,JSON.stringify(question),'{}',user]);
    await a.query(`CREATE FUNCTION fixture_reject_receipt() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'receipt unavailable';END$$;
      CREATE TRIGGER reject_receipt BEFORE UPDATE ON ai_generated_candidates FOR EACH ROW EXECUTE FUNCTION fixture_reject_receipt()`);
    await assert.rejects(publish(a),/receipt unavailable/);assert.equal((await a.query('SELECT * FROM questions')).rowCount,0);
    await a.query('DROP TRIGGER reject_receipt ON ai_generated_candidates');
    const published=await Promise.all([publish(a),publish(b)]);assert.equal(published[0].rows[0].id,published[1].rows[0].id);
    assert.equal((await a.query('SELECT * FROM questions')).rowCount,1);assert.equal((await a.query('SELECT status FROM ai_generated_candidates')).rows[0].status,'published');
  } finally {await a.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);await a.end();await b.end();}
});
