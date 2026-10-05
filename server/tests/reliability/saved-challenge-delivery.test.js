const test=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const delivery=require('../../build/features/saved-challenge-delivery.js');
const notifications=require('../../build/features/notifications.js');
const telegram=require('../../build/telegram-bot.js');
const core=require('../../build/features/saved-challenges.js');
const logger={warn(){},debug(){},info(){},error(){}};
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');

function facts(){
 const creator=crypto.randomUUID(),recipient=crypto.randomUUID(),id=crypto.randomUUID();
 const questions=Array.from({length:7},(_,index)=>({id:crypto.randomUUID(),questionText:'Frozen '+index,options:['A','B'],correctIndex:1,explanation:'Original explanation',passageText:'Original passage',...(index===0?{image:{id:'frozen-image',url:'/immutable/image',alt:'Example',essential:true}}:{})}));
 const answers=questions.map((_,questionIndex)=>({questionIndex,answerIndex:questionIndex<5?1:0,correct:questionIndex<5,timeMs:500}));
 const challenge={id,creator_id:creator,recipient_id:recipient,status:'pending',category_id:'test',topic_name:'Test',creator_identity:{displayName:'Creator'},recipient_identity:{displayName:'Recipient'},pacing:{questionReadMs:1000},completed_at:'2026-10-05T08:00:00.000Z'};
 const attempt={user_id:creator,status:'completed',score:500,answers,completed_at:'2026-10-05T07:00:00.000Z',progression_context:{epochId:'progression-v1',rulesVersion:'xp-v1',catalogueVersion:'identity-v1',startedAtMs:1791183599000},progression_question_facts:questions.map((q,index)=>({questionId:q.id,itemId:'content-'+index,topicId:crypto.randomUUID(),topicName:'Test',contentHash:'original-'+index,index})),progression_eligible:true};
 return {challenge,attempt,questions};
}

test('own completed attempt has one stable learning source without opponent results or competitive awards',()=>{
 const f=facts(),nk={sha256Hash:hash};
 const [source]=delivery.buildSavedChallengeProgressionSource(f,nk);
 assert.equal(source.logicalSourceId,'saved-challenge:'+f.challenge.id+':attempt:'+f.attempt.user_id);
 assert.equal(source.facts.mode,'friend_challenge');assert.equal(source.facts.winnerId,null);assert.equal(source.facts.opponentAnswered,0);
 assert.equal(source.facts.questions.filter(q=>q.correct).length,5);assert.deepEqual(delivery.buildSavedChallengeProgressionSource(f,nk),[source]);
 f.attempt.answers[0].timeout=true;f.attempt.answers[1].flagged=true;
 const protectedAnswers=delivery.buildSavedChallengeProgressionSource(f,nk)[0].facts.questions;
 assert.equal(protectedAnswers[0].accepted,false);assert.equal(protectedAnswers[0].correct,false);assert.equal(protectedAnswers[1].accepted,false);
 f.attempt.status='abandoned';assert.deepEqual(delivery.buildSavedChallengeProgressionSource(f,nk),[]);
});

test('comparison archives exist only after both attempts and retain participant perspectives and media',()=>{
 const f=facts(),peer={...f.attempt,user_id:f.challenge.recipient_id,score:100,answers:f.attempt.answers.map(a=>({...a,answerIndex:0,correct:false}))};
 assert.deepEqual(delivery.buildSavedChallengeArchives(f.challenge,[f.attempt,peer],f.questions),[]);
 f.challenge.status='completed';peer.status='in_progress';assert.deepEqual(delivery.buildSavedChallengeArchives(f.challenge,[f.attempt,peer],f.questions),[]);
 peer.status='completed';const records=delivery.buildSavedChallengeArchives(f.challenge,[f.attempt,peer],f.questions);
 assert.equal(records.length,2);assert.equal(records[0].summary.result,'win');assert.equal(records[1].summary.result,'loss');
 assert.equal(records[0].summary.mmrChange,0);assert.equal(records[0].summary.newMmr,null);assert.equal(records[0].summary.subtype,'saved_challenge');
 assert.equal(records[0].review.questions[0].myAnswerIndex,1);assert.equal(records[1].review.questions[0].myAnswerIndex,0);
 assert.deepEqual(records[0].review.questions[0].image,f.questions[0].image);
 f.questions[0].questionText='Later edit';assert.equal(records[0].review.questions[0].questionText,'Frozen 0');
});

test('challenge notification preferences cover every saved type while quiet hours retain the inbox',()=>{
 const nk={storageRead:()=>[{value:{challengeNotification:false}}]};
 for(const kind of ['invitation','reminder','completed'])assert.equal(notifications.shouldStoreNotification(nk,'user','saved_challenge_'+kind),false);
 const quiet={quietHoursEnabled:true,quietHoursStart:22,quietHoursEnd:8};
 assert.equal(delivery.savedChallengeQuietHoursEnd(quiet,new Date('2026-10-05T23:30:00Z')).toISOString(),'2026-10-06T08:00:00.000Z');
 assert.equal(delivery.savedChallengeQuietHoursEnd(quiet,new Date('2026-10-06T04:30:00Z')).toISOString(),'2026-10-06T08:00:00.000Z');
 assert.equal(delivery.savedChallengeQuietHoursEnd(quiet,new Date('2026-10-06T09:30:00Z')),null);
 assert.equal(telegram.savedChallengeDeepLinkPayload('01234567-89ab-cdef-0123-456789abcdef'),'sc_01234567-89ab-cdef-0123-456789abcdef');
 assert.throws(()=>telegram.savedChallengeDeepLinkPayload('../other'),/Invalid/);
});

test('frozen identities permit a later start without reading deleted question rows',()=>{
 const f=facts();f.questions=f.questions.map((q,i)=>({...q,progressionFact:f.attempt.progression_question_facts[i]}));
 const queries=[];const nk={sqlQuery(sql){queries.push(sql);if(sql.includes('to_regclass'))return[{present:true}];if(sql.includes('progression_get_config'))return[{result:JSON.stringify({...f.attempt.progression_context,captureEnabled:true,cohortPercent:100})}];if(sql.includes('WITH eligible'))return[{eligible:true}];throw new Error('Unexpected bank query')} };
 const frozen=delivery.freezeSavedChallengeAttemptProgression(nk,logger,f.attempt.user_id,f.questions);
 assert.equal(frozen.eligible,true);assert.deepEqual(frozen.questionFacts,f.attempt.progression_question_facts);
 assert.ok(queries.every(sql=>!sql.includes('FROM questions')));
});

function dispatchFixture(t,{quiet=false,outcome='uncertain'}={}){
 const id=crypto.randomUUID(),challenge=crypto.randomUUID();let sends=0,hints=0,insertions=0;
 const state={inbox:'pending',realtime:'pending',telegram:'pending',attempts:0,due:true,claim:null};
 const now=new Date().getUTCHours();const prefs=quiet?{quietHoursEnabled:true,quietHoursStart:now,quietHoursEnd:(now+2)%24}:{};
 t.mock.method(telegram,'sendPushNotification',(...args)=>{sends++;if(outcome==='retry')args[9]({status:'retry',retryAfterSeconds:7});if(outcome==='sent')args[9]({status:'sent'});return outcome==='sent'});
 const nk={uuidv4:()=>crypto.randomUUID(),notificationSend(){hints++},storageRead(requests){return [{value:requests[0].collection==='settings'?prefs:{telegramId:42}}]},
  sqlQuery(sql,args){
   if(sql.startsWith('WITH chosen')){if(!state.due||state.attempts>=5||![state.inbox,state.realtime,state.telegram].includes('pending'))return[];state.claim=args[0];return[{id,challenge_id:challenge,user_id:'user',kind:'reminder',inbox_status:state.inbox,realtime_status:state.realtime,telegram_status:state.telegram,actor_identity:{displayName:'Friend'},category_id:'topic',topic_name:'Topic'}]}
   if(sql.includes('prepare_saved_challenge_inbox')){if(state.inbox==='pending'){insertions++;state.inbox='sent'}return[{status:'sent'}]}
   if(sql.includes("SET realtime_status='sent'")){if(state.realtime!=='pending')return[];state.realtime='sent';return[{id}]}
   if(sql.includes("SET telegram_status='uncertain'")){if(state.telegram!=='pending')return[];state.telegram='uncertain';state.attempts++;return[{id}]}
   throw new Error('Unexpected SQL '+sql);
  },sqlExec(sql,args){
   if(sql.includes('next_attempt_at=$3')){state.due=false;return}
   if(sql.includes('telegram_status=CASE WHEN $4')){state.telegram=args[3]==='pending'&&state.attempts>=5?'failed':args[3];state.due=false;return}
   if(sql.includes('SET claim_until=NULL'))return;
   throw new Error('Unexpected SQL '+sql);
  }};
 return {nk,state,sends:()=>sends,hints:()=>hints,insertions:()=>insertions};
}

test('quiet hours commit a single durable inbox and defer external delivery',t=>{
 const f=dispatchFixture(t,{quiet:true});const result=delivery.dispatchSavedChallengeNotifications(f.nk,logger,20,Date.now()+20000);
 assert.equal(result.inbox,1);assert.equal(result.deferred,1);assert.equal(f.insertions(),1);assert.equal(f.sends(),0);assert.equal(f.hints(),0);assert.equal(f.state.telegram,'pending');
});
test('ambiguous external outcome stays recorded and does not send a duplicate',t=>{
 const f=dispatchFixture(t);delivery.dispatchSavedChallengeNotifications(f.nk,logger,20,Date.now()+20000);f.state.due=true;
 delivery.dispatchSavedChallengeNotifications(f.nk,logger,20,Date.now()+20000);
 assert.equal(f.state.telegram,'uncertain');assert.equal(f.sends(),1);assert.equal(f.hints(),1);assert.equal(f.insertions(),1);
});
test('only confirmed rate limits retry, with a persistent bound of five sends',t=>{
 const f=dispatchFixture(t,{outcome:'retry'});
 for(let i=0;i<8;i++){f.state.due=true;delivery.dispatchSavedChallengeNotifications(f.nk,logger,20,Date.now()+20000)}
 assert.equal(f.state.telegram,'failed');assert.equal(f.sends(),5);assert.equal(f.insertions(),1);assert.equal(f.hints(),1);
});

test('event recovery retries past ten failures and applies performance, exposure and comparison profile effects once',t=>{
 const f=facts();f.attempt.answers.forEach((answer,index)=>{answer.streakAfter=index<5?index+1:0});
 f.challenge.status='completed';f.challenge.selection_context={policy:{version:2,historyGames:10,maxHistoryQuestions:1000}};
 const peer={...f.attempt,user_id:f.challenge.recipient_id,score:100,answers:f.attempt.answers.map(answer=>({...answer,answerIndex:0,correct:false,streakAfter:0}))};
 const document={challenge:f.challenge,questions:f.questions,attempts:[f.attempt,peer]};
 t.mock.method(core,'loadSavedChallengeCompletionFacts',(_nk,_id,user)=>({...document,...(user?{attempt:user===f.attempt.user_id?f.attempt:peer}:{})}));
 const event=(type,user,payload={})=>({id:crypto.randomUUID(),challenge_id:f.challenge.id,event_type:type,user_id:user,payload,attempts:12});
 const own=event('attempt_completed',f.attempt.user_id),exposure=event('question_exposed',peer.user_id,{questionNumber:1,shownAtMs:Date.now()-20000}),comparison=event('completed',null);
 const queue=[own,exposure,comparison],storage=new Map(),finished=[];let lostReply=true;
 const key=row=>row.collection+'/'+row.userId+'/'+row.key;
 const nk={uuidv4:()=>crypto.randomUUID(),sha256Hash:hash,
  storageRead(requests){return requests.map(request=>storage.get(key(request))).filter(Boolean)},
  storageWrite(writes){for(const write of writes)storage.set(key(write),{...write,version:'1'});return[]},
  sqlQuery(sql,args){
   if(sql.startsWith('WITH chosen')){assert.ok(!sql.includes('attempts<10'));return queue.length?[queue.shift()]:[]}
   if(sql==='SELECT id FROM users WHERE id=$1')return[{id:args[0]}];
   if(sql.startsWith('SELECT user_id,status,score'))return[peer,f.attempt];
   if(sql.startsWith('SELECT id FROM users WHERE id IN'))return[{id:f.attempt.user_id},{id:peer.user_id}];
   if(sql.includes('finish_saved_challenge_event')){if(args[0]===comparison.id&&lostReply){lostReply=false;queue.push(comparison);throw new Error('lost reply')}finished.push(args[0]);return[{finished:true}]}
   throw new Error('Unexpected SQL '+sql);
  },sqlExec(sql){assert.ok(sql.includes('UPDATE saved_challenge_events'));assert.ok(sql.includes('least(3600'))}
 };
 const result=delivery.recoverSavedChallengeEvents(nk,logger,20,Date.now()+20000);
 assert.equal(result.processed,3);assert.equal(result.failed,1);assert.equal(new Set(finished).size,3);
 const ownStats=storage.get('player_data/'+f.attempt.user_id+'/stats').value;
 assert.equal(ownStats.totalQuestions,7);assert.equal(ownStats.correctAnswers,5);assert.equal(ownStats.longestStreak,5);assert.equal(ownStats.challengeWins,1);
 assert.equal(storage.get('player_data/'+f.attempt.user_id+'/match_history').value.matches.length,1);
 assert.equal(storage.get('player_data/'+peer.user_id+'/match_history').value.matches.length,1);
 assert.deepEqual(storage.get('player_data/'+peer.user_id+'/recent_questions').value.test,[f.questions[0].id]);
});
