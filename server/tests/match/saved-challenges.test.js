const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {Client}=require('pg');
const {buildSavedChallengeDTO,rpcSavedChallenges,loadSavedChallengeCompletionFacts}=require('../../build/features/saved-challenges.js');
const {calculateSpeedBonus,calculateStreakBonus,randomizeOptionsForQuestions}=require('../../build/main/match-helpers.js');
const databaseUrl=process.env.SAVED_CHALLENGE_TEST_DATABASE_URL || process.env.SAVED_CHALLENGE_SQL_TEST_DATABASE_URL;
const migration=fs.readFileSync(path.join(__dirname,'../../migrations/111_saved_challenges.sql'),'utf8');
const readMigration=prefix=>fs.readFileSync(path.join(__dirname,'../../migrations',fs.readdirSync(path.join(__dirname,'../../migrations')).find(name=>name.startsWith(prefix))),'utf8');
const creator=randomUUID(),recipient=randomUUID();
const snapshots=(count=2,image=null)=>Array.from({length:count},(_,i)=>({id:randomUUID(),category:'science',questionText:`Question ${i+1}`,
  options:['A','B','C'],correctIndex:i%3,explanation:`Explanation ${i+1}`,passageText:'',questionType:'mcq',difficulty:'medium',optionOrder:'fixed',image}));
const pacing={questionReadMs:2000,timePerQuestionMs:15000,revealDelayMs:0,mediaWaitMs:10000};
const date=new Date().toISOString();
function document(extra={}) {
 const questions=snapshots();
 const attempt=id=>({user_id:id,status:'in_progress',phase:'reading',question_number:1,score:0,correct_count:0,answers:[],
  started_at:date,question_shown_at:date,answers_open_at:new Date(Date.parse(date)+2000).toISOString(),answer_deadline_at:new Date(Date.parse(date)+17000).toISOString()});
 return {challenge:{id:randomUUID(),creator_id:creator,recipient_id:recipient,creator_identity:{id:creator,displayName:'Creator',avatarUrl:''},
  recipient_identity:{id:recipient,displayName:'Recipient',avatarUrl:''},status:'pending',published_at:date,created_at:date,
  question_count:2,category_id:'science',topic_name:'Science',pacing,scoring_version:'quiz-speed-streak-v1'},
  attempts:[attempt(creator),{...attempt(recipient),score:999,answers:[{questionIndex:0,answerIndex:2,correct:true,timeMs:10,scoreGained:999}]}],
  questions,serverTimeMs:Date.parse(date)+1000,...extra};
}
test('participant projection never leaks future content, answer keys or hidden opponent scores',()=>{
 const input=document(),dto=buildSavedChallengeDTO(input,creator);
 assert.deepEqual(dto.myAttempt.question.options,[]);
 assert.deepEqual(dto.opponentAttempt,{status:'in_progress'});
 assert.equal(dto.myAttempt.question.text,'Question 1');
 const serialized=JSON.stringify(dto);
 for(const secret of ['Question 2','correctIndex','Explanation','"score":999','"scoreGained":999','progressionFact','request_id']) assert.equal(serialized.includes(secret),false,secret);
 assert.throws(()=>buildSavedChallengeDTO(input,randomUUID()),/not found/);
});
test('reveals expose only the accepted current answer; full own review unlocks at completion and terminal',()=>{
 const input=document();input.attempts[0].phase='reveal';input.attempts[0].answers=[{questionIndex:0,questionNumber:1,answerIndex:0,correct:true,timeMs:1000,scoreGained:150}];
 const reveal=buildSavedChallengeDTO(input,creator);
 assert.deepEqual(reveal.myAttempt.question.options,['A','B','C']);assert.equal(reveal.myAttempt.reveal.correctIndex,0);
 assert.equal(reveal.myAttempt.reveal.explanation,'Explanation 1');assert.equal(reveal.myAttempt.review,undefined);
 input.attempts[0].status='completed';input.attempts[0].phase='ended';
 const completeOwn=buildSavedChallengeDTO(input,creator);assert.equal(completeOwn.myAttempt.review.length,2);assert.equal(completeOwn.opponentAttempt.score,undefined);
 input.challenge.status='expired';input.attempts[0].status='abandoned';
 assert.equal(buildSavedChallengeDTO(input,creator).myAttempt.review.length,1);
 assert.equal(buildSavedChallengeDTO(input,recipient).opponentAttempt.review,undefined);
});
test('completed comparison includes both reviews and draw/winner; summary pages omit content',()=>{
 const input=document();input.challenge.status='completed';input.attempts.forEach(a=>{a.status='completed';a.phase='ended';a.score=300;});
 const detail=buildSavedChallengeDTO(input,creator);assert.equal(detail.result.draw,true);assert.equal(detail.result.winnerId,null);assert.equal(detail.opponentAttempt.review.length,2);
 input.attempts[1].score=301;assert.equal(buildSavedChallengeDTO(input,creator).result.winnerId,recipient);
 const summary=buildSavedChallengeDTO(input,creator,false);assert.equal(summary.myAttempt.review,undefined);assert.equal(summary.opponentAttempt.review,undefined);
});
test('essential media preflight exposes image without question text or choices; draft remains private after cancellation',()=>{
 const input=document();input.attempts[0].phase='media_ready';input.attempts[0].media_deadline_at=date;input.questions[0].image={id:randomUUID(),essential:true,alt:'Diagram'};
 const dto=buildSavedChallengeDTO(input,creator);assert.equal(dto.myAttempt.question,null);assert.equal(dto.myAttempt.media.image.alt,'Diagram');
 assert.equal(JSON.stringify(dto).includes('Question 1'),false);
 input.challenge.published_at=null;input.challenge.status='cancelled';assert.throws(()=>buildSavedChallengeDTO(input,recipient),/not found/);
});
test('terminal review contains only previously shown questions and never exposes an unstarted attempt',()=>{
 const input=document();input.challenge.status='expired';input.attempts[0].status='abandoned';input.attempts[0].phase='ended';
 input.attempts[0].question_number=2;input.attempts[0].question_shown_at=null;
 assert.equal(buildSavedChallengeDTO(input,creator).myAttempt.review.length,1);
 input.attempts[0].question_number=1;assert.deepEqual(buildSavedChallengeDTO(input,creator).myAttempt.review,[]);
 input.attempts[1].status='not_started';input.attempts[1].question_number=0;input.attempts[1].question_shown_at=null;
 assert.deepEqual(buildSavedChallengeDTO(input,recipient).myAttempt.review,[]);
});
test('saved option preparation preserves fixed order and selected content without mutating sources',()=>{
 const questions=snapshots();const before=JSON.stringify(questions),frozen=randomizeOptionsForQuestions(questions);
 assert.deepEqual(frozen[0].options,['A','B','C']);assert.equal(frozen[0].correctIndex,0);assert.equal(JSON.stringify(questions),before);
 assert.notEqual(frozen[0].options,questions[0].options);
});

test('saved SQL text transport preserves long Unicode documents without the byte decoder',()=>{
 const input=document();
 input.questions[0].passageText='O‘zbekcha — Кирилл — العربية — 日本語 🧠\n'.repeat(600);
 const utils=require('../../build/main/utils.js'),decode=utils.decodeData;
 const wire=(sql,value,column)=>({[column]:sql.includes('::text AS '+column)?JSON.stringify(value):Array.from(Buffer.from(JSON.stringify(value)))});
 const nk={storageRead:requests=>requests.filter(r=>r.collection!=='rate_limits').map(r=>({...r,key:'provisioning',value:{status:'complete',schemaVersion:1}})),storageWrite:()=>[],
  sqlQuery:(sql)=>{
   if(sql.includes('mutate_saved_challenge'))return [wire(sql,{challengeId:input.challenge.id},'result')];
   if(sql.includes('saved_challenge_document'))return [wire(sql,input,'document')];
   if(sql.includes('SELECT id FROM users'))return [{id:creator}];
   return [];
  }};
 // The driver returns jsonb as bytes and text as strings in Nakama. A slow
 // fallback must never process these potentially large saved documents.
 utils.decodeData=()=>{throw new Error('Saved document entered the byte decoder');};
 try {
  const reply=JSON.parse(rpcSavedChallenges({userId:creator},{debug(){},warn(){}},nk,JSON.stringify({operation:'get',challengeId:input.challenge.id})));
  assert.equal(reply.success,true);
  assert.equal(reply.challenge.myAttempt.question.passage,input.questions[0].passageText);
  assert.deepEqual(reply.challenge.myAttempt.question.options,[],'reading still hides choices');
  assert.equal(reply.challenge.opponentAttempt.score,undefined);
  input.attempts[0].status='completed';
  assert.deepEqual(loadSavedChallengeCompletionFacts(nk,input.challenge.id,creator),{...input,attempt:input.attempts[0]});
  const list=JSON.parse(rpcSavedChallenges({userId:creator},{debug(){},warn(){}},nk,JSON.stringify({operation:'list'})));
  assert.equal(list.success,true);
  assert.equal(list.challenges[0].myAttempt.review,undefined,'list still omits question content');
 }finally{utils.decodeData=decode;}
});

async function fixture(fn) {
 const schema='saved_test_'+randomUUID().replaceAll('-','');
 const a=new Client({connectionString:databaseUrl}),b=new Client({connectionString:databaseUrl});await a.connect();await b.connect();
 await a.query(`CREATE SCHEMA ${schema};SET search_path TO ${schema},public`);await b.query(`SET search_path TO ${schema},public`);
 try {
  await a.query(`CREATE TABLE users(id uuid PRIMARY KEY,username text,display_name text,avatar_url text,disable_time timestamptz);
    CREATE TABLE blocked_users(user_id uuid,blocked_user_id uuid,PRIMARY KEY(user_id,blocked_user_id));
    CREATE TABLE user_edge(source_id uuid,destination_id uuid,state integer,PRIMARY KEY(source_id,destination_id));
    CREATE TABLE categories(category_key text PRIMARY KEY,is_active boolean);
    CREATE TABLE storage(user_id uuid,collection text,key text,value jsonb,PRIMARY KEY(user_id,collection,key));
    INSERT INTO categories VALUES('science',true),('inactive',false);`);
  await a.query(readMigration('054_'));await a.query(readMigration('055_'));await a.query(migration);await a.query(migration);await a.query(readMigration('114_'));await a.query(readMigration('117_'));
  async function friends(owner,peer) {
   await a.query("INSERT INTO users(id,username) VALUES($1,'Creator'),($2,'Recipient') ON CONFLICT DO NOTHING",[owner,peer]);
   await a.query('INSERT INTO user_edge VALUES($1,$2,0),($2,$1,0) ON CONFLICT DO NOTHING',[owner,peer]);
  }
  await friends(creator,recipient);
  async function create(owner=creator,peer=recipient,qs=snapshots(),request=randomUUID(),connection=a,category='science') {
   return (await connection.query('SELECT create_saved_challenge($1,$2,$3,$4,$5,$6,$7,$8) AS result',
    [owner,peer,request,category,'Science',JSON.stringify(qs),JSON.stringify(pacing),'{}'])).rows[0].result;
  }
  async function mutate(user,id,operation,number=null,index=null,media=null,connection=a) {
   return (await connection.query('SELECT mutate_saved_challenge($1,$2,$3,$4,$5,$6,$7) AS result',[user,id,operation,number,index,media,
    JSON.stringify({context:{frozen:true},questionFacts:[{itemId:'frozen-item'}],eligible:true})])).rows[0].result;
  }
  async function start(user,id,connection=a) {return mutate(user,id,'start',null,null,null,connection);}
  async function open(id,user,ms=1000) {
   await a.query("UPDATE saved_challenge_attempts SET question_shown_at=clock_timestamp()-interval '4 seconds',answers_open_at=clock_timestamp()-$3::integer*interval '1 millisecond',answer_deadline_at=clock_timestamp()+interval '15 seconds' WHERE challenge_id=$1 AND user_id=$2",[id,user,ms]);
  }
  async function get(user,id) {await mutate(user,id,'get');return (await a.query('SELECT saved_challenge_document($1,$2) AS document',[id,user])).rows[0].document;}
  await fn({a,b,friends,create,mutate,start,open,get});
 } finally {await a.query(`DROP SCHEMA ${schema} CASCADE`);await a.end();await b.end();}
}

test('PostgreSQL saved challenge lifecycle, privacy, immutable attempts and concurrency',{skip:!databaseUrl},async t=>{
 await t.test('creator publishes only after completion; recipient can finish after72h start deadline; duplicate final score remains immutable',()=>fixture(async f=>{
  const qs=snapshots(),id=(await f.create(creator,recipient,qs)).challengeId;
  assert.equal((await f.a.query('SELECT saved_challenge_document($1,$2) AS document',[id,recipient])).rows[0].document,null);
  assert.equal((await f.mutate(recipient,id,'start')).errorCode,'not_found');
  assert.equal((await f.start(creator,id)).errorCode,undefined);
  assert.equal((await f.mutate(creator,id,'answer',1,0)).errorCode,'reading');
  const first=await f.get(creator,id),same=await f.get(creator,id);await f.mutate(creator,id,'start');
  assert.equal(first.attempts.find(a=>a.user_id===creator).answers_open_at,same.attempts.find(a=>a.user_id===creator).answers_open_at);
  await f.open(id,creator);await f.mutate(creator,id,'answer',1,0);await f.mutate(creator,id,'answer',1,2);
  await f.mutate(creator,id,'next',1);await f.mutate(creator,id,'next',1);
  assert.equal((await f.get(creator,id)).attempts.find(a=>a.user_id===creator).question_number,2);
  await f.open(id,creator);await f.mutate(creator,id,'answer',2,1);
  const pending=await f.get(recipient,id),creatorAttempt=pending.attempts.find(a=>a.user_id===creator);
  assert.equal(pending.challenge.status,'pending');assert.equal(creatorAttempt.status,'completed');assert.equal(creatorAttempt.score,310);
  assert.equal(Date.parse(pending.challenge.expires_at)-Date.parse(pending.challenge.published_at),72*3600000);
  assert.equal(buildSavedChallengeDTO(pending,recipient).opponentAttempt.score,undefined);
  await f.start(recipient,id);
  await f.a.query("UPDATE saved_challenges SET expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",[id]);
  assert.equal((await f.get(recipient,id)).challenge.status,'pending');
  await f.open(id,recipient);await f.mutate(recipient,id,'answer',1,0);await f.mutate(recipient,id,'next',1);
  await f.open(id,recipient);await f.mutate(recipient,id,'answer',2,1);
  const completed=await f.get(recipient,id);assert.equal(completed.challenge.status,'completed');
  assert.equal(buildSavedChallengeDTO(completed,recipient).result.draw,true);
  await f.mutate(recipient,id,'answer',2,2);await f.mutate(creator,id,'start');
  const after=await f.get(recipient,id);assert.deepEqual(after.attempts,completed.attempts);
  const events=(await f.a.query('SELECT event_type,count(*)::int AS n FROM saved_challenge_events GROUP BY event_type ORDER BY event_type')).rows;
  assert.deepEqual(events,[{event_type:'attempt_completed',n:2},{event_type:'completed',n:1},{event_type:'published',n:1},{event_type:'question_exposed',n:4}]);
  assert.deepEqual(after.questions,qs);
 }));
 await t.test('concurrent answers accept once and concurrent repeated next cannot release two questions',()=>fixture(async f=>{
  const id=(await f.create(creator,recipient,snapshots(3))).challengeId;await f.start(creator,id);await f.open(id,creator);
  await Promise.all([f.mutate(creator,id,'answer',1,0,null,f.a),f.mutate(creator,id,'answer',1,1,null,f.b)]);
  let current=await f.get(creator,id),attempt=current.attempts.find(a=>a.user_id===creator);
  assert.equal(attempt.answers.length,1);assert.equal(attempt.score,attempt.answers[0].correct?150:0);
  await Promise.all([f.mutate(creator,id,'next',1,null,null,f.a),f.mutate(creator,id,'next',1,null,null,f.b)]);
  current=await f.get(creator,id);assert.equal(current.attempts.find(a=>a.user_id===creator).question_number,2);
 }));
 await t.test('deadline timeouts consume only current question and overall grace eventually releases the active attempt',()=>fixture(async f=>{
  const id=(await f.create()).challengeId;await f.start(creator,id);
  await f.a.query("UPDATE saved_challenge_attempts SET answer_deadline_at=clock_timestamp()-interval '1 millisecond' WHERE challenge_id=$1 AND user_id=$2",[id,creator]);
  let current=await f.get(creator,id),attempt=current.attempts.find(a=>a.user_id===creator);
  assert.equal(attempt.phase,'reveal');assert.equal(attempt.answers.length,1);assert.equal(attempt.answers[0].timeout,true);assert.equal(attempt.answers[0].answerIndex,null);assert.equal(attempt.score,0);
  await f.a.query("UPDATE saved_challenge_attempts SET completion_deadline_at=clock_timestamp()-interval '1 millisecond' WHERE challenge_id=$1 AND user_id=$2",[id,creator]);
  current=await f.get(creator,id);assert.equal(current.challenge.status,'expired');assert.equal(current.attempts.find(a=>a.user_id===creator).status,'abandoned');
  assert.equal((await f.a.query("SELECT count(*)::int AS n FROM saved_challenge_events WHERE event_type='attempt_completed'")).rows[0].n,0);
  assert.equal((await f.a.query('SELECT saved_challenge_document($1,$2) AS document',[id,recipient])).rows[0].document,null);
 }));
 await t.test('essential images have a bounded preflight; readiness retries never reset the answer deadline',()=>fixture(async f=>{
  const image={id:randomUUID(),alt:'Essential diagram',essential:true};const id=(await f.create(creator,recipient,snapshots(2,image))).challengeId;await f.start(creator,id);
  let current=await f.get(creator,id),attempt=current.attempts.find(a=>a.user_id===creator);assert.equal(attempt.phase,'media_ready');assert.equal(attempt.question_shown_at,null);
  assert.equal((await f.a.query("SELECT count(*)::int AS n FROM saved_challenge_events WHERE event_type='question_exposed'")).rows[0].n,0);
  assert.equal((await f.mutate(creator,id,'answer',1,0)).errorCode,'media_wait');await f.mutate(creator,id,'media_ready',1,null,'ready');
  current=await f.get(creator,id);const openAt=current.attempts.find(a=>a.user_id===creator).answers_open_at;
  await f.mutate(creator,id,'media_ready',1,null,'ready');assert.equal((await f.get(creator,id)).attempts.find(a=>a.user_id===creator).answers_open_at,openAt);
  assert.equal((await f.a.query("SELECT count(*)::int AS n FROM saved_challenge_events WHERE event_type='question_exposed'")).rows[0].n,1);
  await f.open(id,creator);await f.mutate(creator,id,'answer',1,0);await f.mutate(creator,id,'next',1);
  await f.a.query("UPDATE saved_challenge_attempts SET media_deadline_at=clock_timestamp()-interval '1 millisecond' WHERE challenge_id=$1 AND user_id=$2",[id,creator]);
  current=await f.get(creator,id);assert.equal(current.challenge.status,'expired');assert.equal(current.challenge.terminal_reason,'media_timeout');
 }));
 await t.test('saved attempts start beside a live game and still reject a second saved attempt',()=>fixture(async f=>{
  const peer=randomUUID();await f.friends(creator,peer);const one=(await f.create()).challengeId,two=(await f.create(creator,peer)).challengeId;
  const live={phase:'matched',matchId:'real-live-match'};
  await f.a.query("INSERT INTO storage VALUES($1,'player_state','game_state',$2)",[creator,JSON.stringify(live)]);
  assert.equal((await f.start(creator,one)).errorCode,undefined);
  assert.deepEqual((await f.a.query('SELECT value FROM storage WHERE user_id=$1',[creator])).rows[0].value,live);
  assert.equal((await f.start(creator,two)).errorCode,'busy');
  await f.a.query("UPDATE storage SET value=$2 WHERE user_id=$1",[creator,JSON.stringify({phase:"idle",matchId:null})]);
  assert.equal((await f.get(creator,one)).attempts.find(a=>a.user_id===creator).status,'in_progress');
  await f.a.query("UPDATE storage SET value=$2 WHERE user_id=$1",[creator,JSON.stringify(live)]);
  for(const number of [1,2]) {
   await f.open(one,creator);
   await f.mutate(creator,one,'answer',number,0);
   if(number===1)await f.mutate(creator,one,'next',number);
  }
  assert.equal((await f.get(creator,one)).attempts.find(a=>a.user_id===creator).status,'completed');
  assert.deepEqual((await f.a.query('SELECT value FROM storage WHERE user_id=$1',[creator])).rows[0].value,live,'saved completion must preserve live ownership');
  assert.equal((await f.a.query("SELECT count(*)::int AS n FROM saved_challenge_attempts WHERE user_id=$1 AND status='in_progress'",[creator])).rows[0].n,0);
 }));
 await t.test('concurrent devices can start only one saved attempt without a live storage owner',()=>fixture(async f=>{
  const peer=randomUUID();await f.friends(creator,peer);const one=(await f.create()).challengeId,two=(await f.create(creator,peer)).challengeId;
  const results=await Promise.all([f.start(creator,one,f.a),f.start(creator,two,f.b)]);
  assert.equal(results.filter(r=>!r.errorCode).length,1);
  assert.equal(results.filter(r=>r.errorCode==='busy').length,1);
  assert.equal((await f.a.query('SELECT count(*)::int AS n FROM storage')).rows[0].n,0);
 }));
 await t.test('request receipts and unordered open-pair guard withstand concurrent devices and reverse challenges',()=>fixture(async f=>{
  const request=randomUUID(),qs=snapshots();const results=await Promise.all([f.create(creator,recipient,qs,request,f.a),f.create(creator,recipient,qs,request,f.b)]);
  assert.equal(results[0].challengeId,results[1].challengeId);assert.equal(results.filter(r=>r.duplicate).length,1);
  assert.equal((await f.create(recipient,creator)).errorCode,'pair_open');
  assert.equal((await f.create(creator,recipient,qs,request,f.a,'inactive')).errorCode,'request_conflict');
  await f.mutate(creator,results[0].challengeId,'cancel');assert.equal((await f.create()).errorCode,undefined);
 }));
 await t.test('caps permit multiple friends but bound creator and recipient backlog; inactive topics and nonfriends reject',()=>fixture(async f=>{
  assert.equal((await f.create(creator,recipient,snapshots(),randomUUID(),f.a,'inactive')).errorCode,'invalid_request');
  const stranger=randomUUID();await f.a.query("INSERT INTO users(id,username) VALUES($1,'Stranger')",[stranger]);assert.equal((await f.create(creator,stranger)).errorCode,'friends_required');
  for(let i=0;i<5;i++){const peer=randomUUID();await f.friends(creator,peer);assert.equal((await f.create(creator,peer)).errorCode,undefined);}
  assert.equal((await f.create()).errorCode,'outgoing_limit');
  for(let i=0;i<10;i++){const owner=randomUUID();await f.friends(owner,recipient);assert.equal((await f.create(owner,recipient)).errorCode,undefined);}
  const owner=randomUUID();await f.friends(owner,recipient);assert.equal((await f.create(owner,recipient)).errorCode,'incoming_limit');
 }));
 await t.test('block/friend removal cancels before play or publication and never creates completion rewards',()=>fixture(async f=>{
  const id=(await f.create()).challengeId;await f.start(creator,id);await f.a.query('INSERT INTO blocked_users VALUES($1,$2)',[recipient,creator]);
  const current=await f.get(creator,id);assert.equal(current.challenge.status,'cancelled');assert.equal(current.attempts.find(a=>a.user_id===creator).status,'abandoned');
  assert.equal((await f.a.query("SELECT count(*)::int AS n FROM saved_challenge_events WHERE event_type='attempt_completed'")).rows[0].n,0);
 }));
 await t.test('database speed/streak scoring matches the existing live scoring version at every boundary',()=>fixture(async f=>{
  const qs=snapshots(12),id=(await f.create(creator,recipient,qs)).challengeId;await f.start(creator,id);
  const times=[0,3000,3001,5000,5001,8000,8001,10000,10001,12000,2000,2000];
  for(let i=0;i<times.length;i++) {
   const now='2026-10-05T01:00:00Z',open=new Date(Date.parse(now)-times[i]).toISOString();
   await f.a.query('UPDATE saved_challenge_attempts SET phase=$3,answers_open_at=$4,answer_deadline_at=$5 WHERE challenge_id=$1 AND user_id=$2',[id,creator,'answering',open,'2026-10-06T01:00:00Z']);
   await f.a.query('SELECT record_saved_challenge_answer($1,$2,$3,$4,false)',[id,creator,qs[i].correctIndex,now]);
   const attempt=(await f.a.query('SELECT * FROM saved_challenge_attempts WHERE challenge_id=$1 AND user_id=$2',[id,creator])).rows[0];
   const answer=attempt.answers[i];assert.equal(answer.scoreGained,100+calculateSpeedBonus(times[i])+calculateStreakBonus(i+1));
   if(i+1<times.length)await f.a.query('SELECT release_saved_challenge_question($1,$2,$3,clock_timestamp())',[id,creator,i+2]);
  }
 }));
});

test('participant projection supplies frozen live pacing and only the current participant streak',()=>{
 const input=document();
 input.challenge.pacing={...pacing,countdownSeconds:3,roundIntroMs:1200,revealDelayMs:4500};
 input.attempts[0].streak=2; input.attempts[1].streak=99;
 const dto=buildSavedChallengeDTO(input,creator);
 assert.deepEqual(dto.pacing,input.challenge.pacing);
 assert.equal(dto.myAttempt.streak,2); assert.equal(dto.opponentAttempt.streak,undefined);
 delete input.attempts[0].streak;
 assert.equal(buildSavedChallengeDTO(input,creator).myAttempt.streak,0);
});
