const test=require('node:test');
const assert=require('node:assert/strict');
const {resolveTournamentEligibility,validateTournamentCompetitionSettings}=require('../../build/main/tournament-qualification');
const {autoReportTournamentResult}=require('../../build/main/tournament-advance');
const logger={warn(){},error(){},info(){},debug(){}};

test('explicit qualification scope never falls back from a missing or malformed topic rating',()=>{
  const event={rating_source:'topic',rating_topic:'physics',category:'biology',eligibility_mode:'mmr_range',min_mmr:1000,max_mmr:2000};
  for(const value of [undefined,NaN,Infinity,'1500',-1,10001]){
    const result=resolveTournamentEligibility(event,{global:{mmr:1800},topics:{physics:{mmr:value}}});
    assert.equal(result.eligible,false);assert.equal(result.mmr,null);assert.equal(result.reason,'rating_unavailable');
  }
  assert.equal(resolveTournamentEligibility(event,{global:{mmr:4000},topics:{physics:{mmr:1200},biology:{mmr:500}}}).eligible,true);
  assert.equal(resolveTournamentEligibility({...event,rating_source:'global'},{global:{mmr:1200},topics:{physics:{mmr:50}}}).eligible,true);
});
test('open entry does not invent a rating and frozen qualification ignores later ratings',()=>{
  assert.deepEqual(resolveTournamentEligibility({eligibility_mode:'open'},{global:null,topics:{}}),{mmr:null,basis:'global',eligible:true,reason:null});
  const q={rank:100,rating:1900,status:'qualified'};
  const result=resolveTournamentEligibility({eligibility_mode:'top_n'},{global:{mmr:100},topics:{}},q);
  assert.equal(result.eligible,true);assert.equal(result.mmr,1900);
  assert.equal(resolveTournamentEligibility({eligibility_mode:'top_n'},{global:{mmr:9999},topics:{}},null).eligible,false);
});
test('qualification rejects absent seasons, invalid history, and cutoff after check-in',()=>{
  const request={bracketSize:128,ratingSource:'global',eligibilityMode:'top_n',registrationStart:'2100-01-01',registrationEnd:'2100-02-02',tournamentStart:'2100-02-03',qualificationRules:{seasonId:'legacy-v1',topN:100,reserveCount:20,minGames:20,minOpponents:5,activityDays:14,minParticipants:2,cutoffAt:'2100-02-01',checkInDeadline:'2100-02-02'}};
  const accepted=validateTournamentCompetitionSettings({},logger,request);
  assert.equal(accepted.qualificationRules.distinctOpponentLimit,64);
  assert.throws(()=>validateTournamentCompetitionSettings({},logger,request,{bracket_size:16}),/Bracket size/);
  assert.throws(()=>validateTournamentCompetitionSettings({},logger,{...request,bracketSize:undefined},{bracket_size:16}),/topN/);
  for(const change of [{minOpponents:65},{topN:129},{minGames:0},{seasonId:'winter2026'},{seasonId:''},{checkInDeadline:'2100-01-01'}]){
    assert.throws(()=>validateTournamentCompetitionSettings({},logger,{...request,qualificationRules:{...request.qualificationRules,...change}}));
  }
});

test('paused admissions block fresh qualification but retain frozen finalization and durable notices',()=>{
  const config=require('../../build/main/config');
  const qualification=require('../../build/main/tournament-qualification');
  const original=config.getCompetitionAdmissionsEnabled;
  const calls=[];
  try {
    config.getCompetitionAdmissionsEnabled=()=>false;
    assert.throws(()=>qualification.requireTournamentCompetitionAdmissions({},logger),/temporarily paused/);
    const nk={sqlQuery(sql,params){calls.push({sql,params});if(sql.includes('SELECT t.id,EXISTS'))return[
      {id:'fresh',captured:false,finalize:true},{id:'frozen',captured:true,finalize:true}
    ];return[];}};
    qualification.runTournamentQualificationJobs(nk,logger);
    assert.equal(calls.some(call=>call.sql.includes('SELECT snapshot_tournament_qualification')),false);
    assert.deepEqual(calls.filter(call=>call.sql.includes('SELECT finalize_tournament_qualification')).map(call=>call.params),[['frozen']]);
    assert.equal(calls.some(call=>call.sql.includes('SELECT deliver_tournament_qualification_notifications')),true);
    assert.equal(qualification.resolveTournamentEligibility({eligibility_mode:'top_n'},{global:null,topics:{}},{rating:1234,status:'qualified'}).eligible,true);
    config.getCompetitionAdmissionsEnabled=()=>true;
    assert.doesNotThrow(()=>qualification.requireTournamentCompetitionAdmissions({},logger));
  }finally{config.getCompetitionAdmissionsEnabled=original;}
});
test('exact tournament draw consumes one game ordinal and waits for explicit tiebreak without advancing seed',()=>{
  const calls=[];const nk={sqlQuery(sql,params){calls.push({sql,params});if(sql.includes('SELECT tm.id'))return [{id:'fixture',tournament_id:'event',round_number:1,match_number:1,status:'in_progress',tournament_status:'in_progress',player1_id:'one',player2_id:'two',player1_participant_id:'p1',player2_participant_id:'p2',player1_seed:1,player2_seed:100,series_game_count:0}];if(sql.includes("status='tiebreak_pending'"))return [{id:'fixture'}];throw Error(sql);}};
  autoReportTournamentResult(nk,logger,'fixture',null,500,500,true,false,false,1,null,'runtime');
  assert.equal(calls.length,2);assert.match(calls[1].sql,/series_game_count=series_game_count\+1/);assert.match(calls[1].sql,/winner_participant_id=NULL/);assert.equal(calls[1].params[4],'runtime');
});


test('qualification Telegram delivery never resends uncertain outcomes and retries only confirmed rejection by rate limit',()=>{
  const telegram=require('../../build/telegram-bot');
  const original={...telegram};const {dispatchTournamentQualificationPush}=require('../../build/main/tournament-qualification');
  try {
    telegram.getBotToken=()=> 'fixture';telegram.getUserTelegramId=()=>123;telegram.canSendPushNotification=()=>true;telegram.getUserLocale=()=> 'en';
    for(const status of ['sent','uncertain','retry']){
      let state='pending',sends=0;const executed=[];
      telegram.sendPushNotification=(...args)=>{sends++;args[9]({status,retryAfterSeconds:3});return status==='sent';};
      const nk={uuidv4:()=> 'claim',sqlQuery(sql){if(sql.includes('INSERT INTO runtime_locks'))return [{owner:arguments[1][1]}];if(sql.includes('SELECT o.id'))return state==='pending'?[{id:'notice',user_id:'user',tournament_id:'event',event:'qualified',title:'Qualified',body:'Check in'}]:[];if(sql.includes("SET telegram_status='uncertain'")){if(state!=='pending')return[];state='uncertain';return[{id:'notice'}];}throw Error(sql);},sqlExec(sql,params){executed.push({sql,params});if(sql.includes("telegram_status='pending'"))state='pending';else if(sql.includes('telegram_status=$3'))state=params[2];}};
      dispatchTournamentQualificationPush(nk,logger);
      assert.equal(state,status==='retry'?'pending':status);
      if(status!=='retry'){dispatchTournamentQualificationPush(nk,logger);assert.equal(sends,1);}
      else {assert.ok(executed.some(call=>/telegram_next_attempt_at=NOW\(\)/.test(call.sql)));assert.ok(executed.some(call=>/UPDATE runtime_locks SET expires_at/.test(call.sql)));}
    }
  }finally{Object.assign(telegram,original);}
});

test('qualification check-in must remain open after registration opens, on creates and schedule edits',()=>{
  const request={bracketSize:128,ratingSource:'global',eligibilityMode:'top_n',registrationStart:'2100-02-03',registrationEnd:'2100-02-04',tournamentStart:'2100-02-05',qualificationRules:{seasonId:'legacy-v1',topN:100,reserveCount:20,minGames:20,minOpponents:5,activityDays:14,minParticipants:2,cutoffAt:'2100-02-01',checkInDeadline:'2100-02-02'}};
  assert.throws(()=>validateTournamentCompetitionSettings({},logger,request),/after registration opens/);
  assert.throws(()=>validateTournamentCompetitionSettings({},logger,{...request,registrationStart:'2100-02-02'}),/after registration opens/);
  assert.doesNotThrow(()=>validateTournamentCompetitionSettings({},logger,{...request,registrationStart:'2100-02-01T12:00:00Z'}));
  const existing={bracket_size:128,rating_source:'global',eligibility_mode:'top_n',qualification_rules:request.qualificationRules,registration_start:'2100-01-01',registration_end:'2100-02-04',tournament_start:'2100-02-05'};
  assert.throws(()=>validateTournamentCompetitionSettings({},logger,{registrationStart:'2100-02-03'},existing),/after registration opens/);
});

test('qualification push drains ten fast deliveries per cycle and stops after a slow provider call',t=>{
  const telegram=require('../../build/telegram-bot');
  const locks=require('../../build/main/runtime-locks');
  const {dispatchTournamentQualificationPush}=require('../../build/main/tournament-qualification');
  let now=0,latency=0,sends=0,releases=0;
  t.mock.method(Date,'now',()=>now);
  t.mock.method(telegram,'getBotToken',()=> 'fixture');
  t.mock.method(telegram,'getUserTelegramId',()=>123);
  t.mock.method(telegram,'canSendPushNotification',()=>true);
  t.mock.method(telegram,'getUserLocale',()=> 'en');
  t.mock.method(telegram,'sendPushNotification',(...args)=>{sends++;now+=latency;args[9]({status:'sent'});return true;});
  t.mock.method(locks,'tryAcquireRuntimeLock',()=>({key:'queue',owner:'worker'}));
  t.mock.method(locks,'releaseRuntimeLock',()=>{releases++;});
  const nk={uuidv4:()=> 'claim',sqlQuery(sql){
    if(sql.includes('SELECT o.id')) {assert.match(sql,/LIMIT 10/);return Array.from({length:10},(_,i)=>({id:String(i),user_id:'user',tournament_id:'event'}));}
    if(sql.includes("SET telegram_status='uncertain'"))return[{id:'notice'}];throw Error(sql);
  },sqlExec(){return{rowsAffected:1};}};
  dispatchTournamentQualificationPush(nk,logger);assert.equal(sends,10);
  sends=0;latency=10000;dispatchTournamentQualificationPush(nk,logger);assert.equal(sends,1);assert.equal(releases,2);
  t.mock.method(locks,'tryAcquireRuntimeLock',()=>null);
  sends=0;dispatchTournamentQualificationPush(nk,logger);assert.equal(sends,0);
});

test('qualification delivery RPC is restricted to service authentication',()=>{
  const {rpcCronTournamentQualificationDispatch}=require('../../build/main/cron');
  assert.throws(()=>rpcCronTournamentQualificationDispatch({userId:'player',executionMode:'rpc'},logger,{},''),/Service authentication/);
  assert.throws(()=>rpcCronTournamentQualificationDispatch({},logger,{},''),/Service authentication/);
});
