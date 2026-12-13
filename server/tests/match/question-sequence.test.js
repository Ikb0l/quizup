const test = require('node:test');
const assert = require('node:assert/strict');
const { startRoundIntro, startQuestion, publishQuestionOptions, buildQuestionPayload, sendMatchStateSnapshot, handleAnswer, acceptMediaReadiness } = require('../../build/main/match-helpers.js');
const { matchLoop } = require('../../build/main/match-handlers.js');
const { normalizeFlowPacingProfiles, getResolvedMatchPacingForMode, CONFIG_CACHE_STORE } = require('../../build/main/config.js');
const logger = { info() {}, warn() {}, error() {}, debug() {} };
function matchClock(t) {
 let now = Date.now();
 t.mock.method(Date, 'now', () => now);
 return ms => { now += ms; };
}
function fixture(extra = {}) {
 const messages = [];
 const player = id => ({ oderId: id, username: id, score: 0, streak: 0, answers: [], connected: true, answeredCurrent: false });
 const state = { phase: 'countdown', tickRate: 10, phaseStartTick: 0, questionStartTick: 0, currentQuestionIndex: 0, questionsAsked: 0,
  // These fixtures exercise packet sequencing; ordinary ranked admission has
  // separate authoritative account and lifecycle coverage.
  ratingPolicy:{version:1,mode:'learning',category:'science',categoryPolicyVersion:'fixture',seasonId:'legacy-v1',formulaVersion:'fixed-30-v1',global:false,topic:false,forfeitMultiplier:1},
  category: 'science', questionReadMs: 2000, roundIntroMs: 1200, countdownSeconds: 3, revealDelayMs: 1000, timePerQuestionMs: 15000,
  questions: [{ id: 'q1', questionText: 'First question', options: ['A','B'], correctIndex: 1, difficulty: 'easy' }, { id: 'q2', questionText: 'Second question', options: ['A','B'], correctIndex: 0, difficulty: 'easy' }],
  players: { u1: player('u1'), u2: player('u2') }, spectators: {}, ...extra };
 const dispatcher = { broadcastMessage(code, payload, recipients) { messages.push({code, data: JSON.parse(payload), recipients}); } };
 return {state, messages, dispatcher};
}
test('round slate precedes reading; answer options are released after two seconds with a full separate answer window', t => {
 const advance = matchClock(t);
 const {state,messages,dispatcher} = fixture();
 startRoundIntro(state, 30, dispatcher, logger);
 assert.equal(state.phase, 'round_intro'); assert.equal(messages[0].code, 23);
 assert.equal(messages[0].data.endsAtMs - messages[0].data.startsAtMs, 1200);
 assert.equal(messages[0].data.questionNumber, 1); assert.equal(Object.hasOwn(messages[0].data, 'question'), false);
 matchLoop({},logger,{},dispatcher,41,state,[]); assert.equal(state.phase,'round_intro');
 matchLoop({},logger,{},dispatcher,42,state,[]);
 const reading = messages.at(-1).data;
 assert.equal(state.phase,'question'); assert.equal(reading.question.text,'First question');
 assert.deepEqual(reading.question.options,[]); assert.equal(reading.answersAvailable,false);
 assert.equal(reading.answersOpenAtMs-reading.questionShownAtMs,2000); assert.equal(reading.timeLimitMs,15000);
 matchLoop({},logger,{},dispatcher,61,state,[]); assert.equal(messages.filter(m=>m.code===20).length,1);
 advance(2000);
 matchLoop({},logger,{},dispatcher,62,state,[]);
 const answering=messages.at(-1).data;
 assert.equal(answering.answersAvailable,true); assert.deepEqual(answering.question.options,['A','B']);
 assert.equal(answering.questionNumber,reading.questionNumber); assert.equal(answering.timeLimitMs,15000);
 matchLoop({},logger,{},dispatcher,63,state,[]); assert.equal(messages.filter(m=>m.code===20).length,2);
});
test('input during reading never consumes an answer; scored response time starts when options open', t => {
 const advance = matchClock(t);
 const {state,messages,dispatcher}=fixture(); startQuestion(state,100,dispatcher,logger);
 handleAnswer(state,'u1',1,119,dispatcher,logger,1,'q1');
 assert.equal(state.players.u1.answeredCurrent,false); assert.equal(state.players.u1.answers.length,0); assert.equal(state.players.u1.suspiciousActions,undefined);
 advance(2000);
 publishQuestionOptions(state,120,dispatcher);
 handleAnswer(state,'u1',1,130,dispatcher,logger,1,'q1');
 assert.equal(state.players.u1.answers[0].timeMs,1000); assert.ok(state.players.u1.score>0);
 assert.equal(messages.at(-1).code,11);
});

test('question snapshots conceal the current score gain until reveal for players and spectators', t => {
 const advance = matchClock(t);
 const {state,dispatcher,messages}=fixture();
 state.players.u1.score=200;
 startQuestion(state,100,dispatcher,logger);
 advance(2000);
 publishQuestionOptions(state,120,dispatcher);
 handleAnswer(state,'u1',1,130,dispatcher,logger,1,'q1');
 const scored=state.players.u1.score;assert.ok(scored>200);
 for(const presence of [{userId:'u2'},{userId:'spectator'}]) {
  sendMatchStateSnapshot(state,131,dispatcher,presence);
  const packet=messages.filter(message=>message.code===20).at(-1).data;
  assert.equal(packet.scores.u1,200);assert.equal(packet.answeredBy.u1,true);
 }
 state.phase='reveal';sendMatchStateSnapshot(state,132,dispatcher,{userId:'u2'});
 assert.equal(messages.at(-1).code,21);assert.equal(messages.at(-1).data.playerResults.u1.totalScore,scored);
});
test('a reconnect in reading gets remaining reading time; an answering reconnect immediately gets options', () => {
 const realNow=Date.now; let now=realNow(); Date.now=()=>now;
 try {
  const {state,dispatcher,messages}=fixture(); startQuestion(state,100,dispatcher,logger);
  now+=1500;
  const reading=buildQuestionPayload(state,115);
  assert.equal(reading.answersAvailable,false); assert.equal(reading.answersOpenAtMs-reading.serverTimeMs,500); assert.deepEqual(reading.question.options,[]);
  now+=500;
  publishQuestionOptions(state,120,dispatcher);
  now+=2500;
  const answering=buildQuestionPayload(state,145);
  assert.equal(answering.answersAvailable,true); assert.equal(answering.serverTimeMs-answering.answersOpenAtMs,2500);
  assert.equal(answering.answerDeadlineMs-answering.serverTimeMs,12500);
  state.phase='round_intro';state.phaseStartTick=200; sendMatchStateSnapshot(state,205,dispatcher,{userId:'u1'});
  assert.equal(messages.at(-1).code,23); assert.equal(messages.at(-1).data.endsAtMs-messages.at(-1).data.serverTimeMs,700);
 } finally { Date.now=realNow; }
});
test('a delayed tick cannot move an existing round deadline', () => {
 const realNow=Date.now; let now=realNow(); Date.now=()=>now;
 try {
  const {state,dispatcher}=fixture(); startQuestion(state,100,dispatcher,logger);
  const first=buildQuestionPayload(state,100);
  now+=5000;
  const delayed=buildQuestionPayload(state,110);
  assert.equal(delayed.questionShownAtMs,first.questionShownAtMs);
  assert.equal(delayed.answersOpenAtMs,first.answersOpenAtMs);
  assert.equal(delayed.answerDeadlineMs,first.answerDeadlineMs);
 } finally { Date.now=realNow; }
});
test('timeout and next round progression exclude the reading interval', t => {
 const advance = matchClock(t);
 const {state,dispatcher,messages}=fixture();startQuestion(state,0,dispatcher,logger);
 advance(2000); matchLoop({},logger,{},dispatcher,20,state,[]);
 advance(13000);
 matchLoop({},logger,{},dispatcher,150,state,[]); assert.equal(state.phase,'question');
 advance(2000);
 matchLoop({},logger,{},dispatcher,170,state,[]); assert.equal(state.phase,'reveal');
 assert.equal(state.players.u1.answers[0].timeMs,15000);
 matchLoop({},logger,{},dispatcher,180,state,[]); assert.equal(state.phase,'round_intro'); assert.equal(messages.at(-1).data.questionNumber,2);
});
test('an early match tick cannot reveal choices to reconnects or shorten the advertised answer window', t => {
 const advance = matchClock(t);
 const {state, dispatcher, messages} = fixture({tickRate: 5, timePerQuestionMs: 5000});
 startQuestion(state, 0, dispatcher, logger);
 // The first question may be published between two 200 ms match ticks.
 advance(1811);
 matchLoop({}, logger, {}, dispatcher, 10, state, []);
 assert.equal(state.optionsBroadcast, false);
 sendMatchStateSnapshot(state, 10, dispatcher, {userId: 'u1'});
 assert.deepEqual(messages.at(-1).data.question.options, []);
 advance(200);
 matchLoop({}, logger, {}, dispatcher, 11, state, []);
 const released = messages.at(-1).data;
 assert.equal(released.answersAvailable, true);
 assert.equal(released.answersOpenAtMs - released.questionShownAtMs, 2011);
 assert.equal(released.answerDeadlineMs - released.answersOpenAtMs, 5000);
 advance(4999);
 matchLoop({}, logger, {}, dispatcher, 36, state, []);
 assert.equal(state.phase, 'question');
 advance(200);
 matchLoop({}, logger, {}, dispatcher, 37, state, []);
 assert.equal(state.phase, 'reveal');
 assert.equal(state.players.u1.answers[0].timeMs, 5000);
});
test('a stalled reading tick cannot time out a question before its choices are published', t => {
 const advance = matchClock(t);
 const {state, dispatcher, messages} = fixture({tickRate: 5, timePerQuestionMs: 5000});
 startQuestion(state, 0, dispatcher, logger);
 advance(7500);
 matchLoop({}, logger, {}, dispatcher, 9, state, []);
 assert.equal(state.phase, 'question');
 assert.equal(state.optionsBroadcast, false);
 advance(200);
 matchLoop({}, logger, {}, dispatcher, 10, state, []);
 const released = messages.at(-1).data;
 assert.equal(released.answersAvailable, true);
 assert.equal(released.answerDeadlineMs - released.serverTimeMs, 5000);
});
test('bot answer schedule begins after options release', () => {
 const {state,dispatcher}=fixture({botMatch:true,botId:'u2'});state.players.u2.isBot=true;
 startQuestion(state,100,dispatcher,logger);
 assert.ok(state.players.u2.botAnswerTick > state.questionStartTick);
 assert.equal(state.questionStartTick,120);
});
for (const tickRate of [5, 10]) test(`${tickRate}-tick matches keep the two-second reading gate and ten-second media deadline`, t => {
 const advance = matchClock(t);
 const {state,dispatcher}=fixture({tickRate,botMatch:true,botId:'u2'});
 state.players.u2.isBot=true;
 state.questions[0].image={id:'11111111-1111-4111-8111-111111111111',essential:true};
 startRoundIntro(state,100,dispatcher,logger);
 const introEnd = 100 + Math.ceil(1.2 * tickRate);
 matchLoop({},logger,{},dispatcher,introEnd - 1,state,[]);
 assert.equal(state.phase,'round_intro');
 matchLoop({},logger,{},dispatcher,introEnd,state,[]);
 assert.equal(state.phase,'media_ready');
 assert.equal(state.mediaDeadlineTick,introEnd + 10 * tickRate);
 assert.equal(acceptMediaReadiness(state,'u1','ready',1,'q1'),'ready');
 const readyTick = introEnd + 1;
 const optionsTick = readyTick + 2 * tickRate;
 startQuestion(state,readyTick,dispatcher,logger);
 assert.equal(state.questionStartTick,optionsTick);
 assert.equal(state.answersOpenAtMs-state.questionShownAtMs,2000);
 assert.ok(state.players.u2.botAnswerTick>optionsTick);
 matchLoop({},logger,{},dispatcher,optionsTick - 1,state,[]);
 assert.equal(state.optionsBroadcast,false);
 advance(2000);
 matchLoop({},logger,{},dispatcher,optionsTick,state,[]);
 assert.equal(state.optionsBroadcast,true);
});
test('configuration resolves fixed two-second reading and retains other valid partial overrides', () => {
 CONFIG_CACHE_STORE.cache={};
 const nk={sqlQuery(){return[];}};
 for(const mode of ['ranked','practice','tournament']) {
  const pacing=getResolvedMatchPacingForMode(nk,logger,mode);assert.equal(pacing.questionReadMs,2000);assert.equal(pacing.roundIntroMs,1200);
 }
 const original={rankedPreset:'classic',practicePreset:'classic',tournamentPreset:'classic',questionReadMs:2000,roundIntroMs:1200};
 assert.equal(normalizeFlowPacingProfiles({revealDelayMs:1000},original).questionReadMs,2000);
 assert.equal(normalizeFlowPacingProfiles({questionReadMs:-1,roundIntroMs:'999'},original).roundIntroMs,1200);
 assert.equal(normalizeFlowPacingProfiles({questionReadMs:0,roundIntroMs:null},original).questionReadMs,2000);
});

test('stored reading overrides cannot extend or remove the authoritative two-second phase in any mode', () => {
 for (const questionReadMs of [0, 3500, 10000, null, '9000']) {
  CONFIG_CACHE_STORE.cache={};
  const nk={sqlQuery(sql,params){return params[0]==='flow_pacing_profiles' ? [{config_value:{questionReadMs,roundIntroMs:800,revealDelayMs:650}}] : [];}};
  for (const mode of ['ranked','practice','tournament']) {
   const pacing=getResolvedMatchPacingForMode(nk,logger,mode);
   assert.equal(pacing.questionReadMs,2000);
   assert.equal(pacing.roundIntroMs,800);
   assert.equal(pacing.revealDelayMs,650);
   const {state,dispatcher,messages}=fixture({questionReadMs:pacing.questionReadMs});
   startQuestion(state,100,dispatcher,logger);
   assert.equal(messages.at(-1).data.answersOpenAtMs-messages.at(-1).data.questionShownAtMs,2000);
  }
 }
});

test('reading time permits a prompt legitimate choice without subtracting from speed scoring', t => {
 const advance = matchClock(t);
 const {state,dispatcher}=fixture();startQuestion(state,100,dispatcher,logger);
 advance(2000);
 publishQuestionOptions(state,120,dispatcher);
 handleAnswer(state,'u1',1,121,dispatcher,logger,1,'q1');
 assert.equal(state.players.u1.answers[0].correct,true);
 assert.equal(state.players.u1.answers[0].timeMs,100);
 assert.equal(state.players.u1.answers[0].flagged,undefined);
});
test('an instant round scores a prompt correct answer normally', () => {
 const {state,dispatcher}=fixture({questionReadMs:0});startQuestion(state,100,dispatcher,logger);
 handleAnswer(state,'u1',1,100,dispatcher,logger,1,'q1');
 assert.equal(state.players.u1.answers[0].correct,true);
 assert.ok(state.players.u1.score>0);
});

test('mixed client versions send reading only to opted-in connected sessions and release choices to everyone', t => {
 const advance = matchClock(t);
 const modern={userId:'u1',sessionId:'modern'}, legacy={userId:'u2',sessionId:'legacy'}, spectator={userId:'watcher',sessionId:'watcher'};
 const {state,dispatcher,messages}=fixture({questionSequenceClients:{modern,watcher:spectator,stale:{userId:'gone',sessionId:'stale'}},playerSessions:{u1:{modern:true},u2:{legacy:true}},spectatorSessions:{watcher:{watcher:true}}});
 startQuestion(state,100,dispatcher,logger);
 assert.deepEqual(messages.at(-1).recipients,[modern,spectator]);
 assert.deepEqual(messages.at(-1).data.question.options,[]);
 advance(2000);
 matchLoop({},logger,{},dispatcher,120,state,[]);
 assert.equal(messages.at(-1).recipients,undefined);
 assert.deepEqual(messages.at(-1).data.question.options,['A','B']);
 assert.equal(messages.at(-1).data.timeLimitMs,15000);
});

test('legacy-only matches never broadcast an empty reading packet through an empty recipient list', t => {
 const advance = matchClock(t);
 const {state,dispatcher,messages}=fixture({questionSequenceClients:{}});
 startQuestion(state,100,dispatcher,logger);
 assert.equal(messages.filter(m=>m.code===20).length,0);
 matchLoop({},logger,{},dispatcher,119,state,[]);
 assert.equal(messages.filter(m=>m.code===20).length,0);
 advance(2000);
 matchLoop({},logger,{},dispatcher,120,state,[]);
 assert.equal(messages.filter(m=>m.code===20).length,1);
 assert.equal(messages.at(-1).data.answersAvailable,true);
});

test('legacy reconnects wait for released choices while modern reconnects receive the remaining reading stage', t => {
 const advance = matchClock(t);
 const modern={userId:'u1',sessionId:'modern'},legacy={userId:'u2',sessionId:'legacy'};
 const {state,dispatcher,messages}=fixture({questionSequenceClients:{modern}});
 startQuestion(state,100,dispatcher,logger);
 sendMatchStateSnapshot(state,110,dispatcher,legacy);
 assert.equal(messages.filter(m=>m.code===20).length,0);
 sendMatchStateSnapshot(state,110,dispatcher,modern);
 assert.equal(messages.at(-1).data.answersAvailable,false);
 assert.deepEqual(messages.at(-1).recipients,[modern]);
 advance(2000);
 publishQuestionOptions(state,120,dispatcher);
 sendMatchStateSnapshot(state,125,dispatcher,legacy);
 assert.equal(messages.at(-1).data.answersAvailable,true);
 assert.deepEqual(messages.at(-1).recipients,[legacy]);
});

test('only accepted sessions register reading support and leaving removes it', () => {
 const {matchJoinAttempt,matchLeave}=require('../../build/main/match-handlers.js');
 const {state,dispatcher}=fixture({questionSequenceClients:{},playerSessions:{u1:{modern:true},u2:{legacy:true}}});
 const modern={userId:'u1',sessionId:'modern'}, outsider={userId:'outsider',sessionId:'outsider'};
 assert.equal(matchJoinAttempt({},logger,{},dispatcher,0,state,outsider,{questionSequenceVersion:'2'}).accept,false);
 assert.equal(state.questionSequenceClients.outsider,undefined);
 assert.equal(matchJoinAttempt({},logger,{sqlQuery:()=>[],storageRead:()=>[{key:'provisioning',value:{status:'complete',schemaVersion:1}}]},dispatcher,0,state,modern,{questionSequenceVersion:'2'}).accept,true);
 assert.deepEqual(state.questionSequenceClients.modern,modern);
 matchLeave({},logger,{},dispatcher,1,state,[modern]);
 assert.equal(state.questionSequenceClients.modern,undefined);
});

test('image rounds preserve the two-second gate and image identity through shuffling, reconnect, and archived review', t => {
  const advance = matchClock(t);
  const image = { id: '11111111-1111-4111-8111-111111111111', width: 800, height: 500, alt: 'A stone arch' };
  const { state, dispatcher, messages } = fixture(); state.questions[0].image = image;
  const { randomizeOptionsForQuestions } = require('../../build/main/match-helpers.js');
  state.questions = randomizeOptionsForQuestions(state.questions);
  startQuestion(state, 42, dispatcher, logger);
  assert.deepEqual(buildQuestionPayload(state, 42).question.image, image);
  assert.deepEqual(buildQuestionPayload(state, 42).question.options, []);
  assert.equal(buildQuestionPayload(state, 42).answersOpenAtMs - buildQuestionPayload(state, 42).questionShownAtMs, 2000);
  advance(2000);
  publishQuestionOptions(state,62,dispatcher);
  assert.deepEqual(buildQuestionPayload(state, 62).question.image, image);
  assert.equal(buildQuestionPayload(state, 62).question.options.length, 2);
  assert.equal(JSON.stringify(messages).includes('data:image/'), false, 'image bytes never bloat realtime state');
  const { buildParticipantReview } = require('../../build/main/match-review.js');
  state.revealedQuestionCount = 1;
  assert.deepEqual(buildParticipantReview(state, 'u1')[0].image, image);
  assert.equal(buildParticipantReview(state, 'spectator').length, 0);
});

test('essential image waits for both decoded acknowledgements before starting the full answer clock', () => {
  const image = { id: '11111111-1111-4111-8111-111111111111', width: 800, height: 500, alt: 'Diagram', essential: true };
  const { state, dispatcher, messages } = fixture();
  state.questions[0].image = image;
  startRoundIntro(state,30,dispatcher,logger);
  matchLoop({},logger,{},dispatcher,42,state,[]);
  assert.equal(state.phase,'media_ready');
  assert.equal(messages.some(message => message.code === 20),false);
  assert.equal(messages.at(-1).code,24);
  assert.equal(messages.at(-1).data.imageId,image.id);
  sendMatchStateSnapshot(state,43,dispatcher,{userId:'u1'});
  assert.equal(messages.at(-1).code,24);
  assert.equal(messages.at(-2).code,23);
  assert.equal(acceptMediaReadiness(state,'spectator','ready',1,'q1'),'ignored');
  assert.equal(acceptMediaReadiness(state,'u1','ready',2,'q1'),'ignored');
  const answer = (userId,status,questionId='q1') => ({opCode:24,sender:{userId},data:JSON.stringify({questionNumber:1,questionId,status})});
  matchLoop({},logger,{},dispatcher,43,state,[answer('u1','ready')]);
  assert.equal(state.phase,'media_ready');
  assert.equal(messages.some(message => message.code === 20),false);
  matchLoop({},logger,{},dispatcher,44,state,[answer('u2','ready')]);
  assert.equal(state.phase,'question');
  const question = messages.filter(message => message.code === 20).at(-1).data;
  assert.equal(question.question.image.essential,true);
  assert.equal(question.answerDeadlineMs-question.answersOpenAtMs,15000);
  assert.equal(acceptMediaReadiness(state,'u1','ready',1,'q1'),'ignored');
});
