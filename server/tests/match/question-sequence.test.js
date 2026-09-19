const test = require('node:test');
const assert = require('node:assert/strict');
const { startRoundIntro, startQuestion, buildQuestionPayload, sendMatchStateSnapshot, handleAnswer } = require('../../build/main/match-helpers.js');
const { matchLoop } = require('../../build/main/match-handlers.js');
const { normalizeFlowPacingProfiles, getResolvedMatchPacingForMode, CONFIG_CACHE_STORE } = require('../../build/main/config.js');
const logger = { info() {}, warn() {}, error() {}, debug() {} };
function fixture(extra = {}) {
 const messages = [];
 const player = id => ({ oderId: id, username: id, score: 0, streak: 0, answers: [], connected: true, answeredCurrent: false });
 const state = { phase: 'countdown', tickRate: 10, phaseStartTick: 0, questionStartTick: 0, currentQuestionIndex: 0, questionsAsked: 0,
  category: 'science', questionReadMs: 2000, roundIntroMs: 1200, countdownSeconds: 3, revealDelayMs: 1000, timePerQuestionMs: 15000,
  questions: [{ id: 'q1', questionText: 'First question', options: ['A','B'], correctIndex: 1, difficulty: 'easy' }, { id: 'q2', questionText: 'Second question', options: ['A','B'], correctIndex: 0, difficulty: 'easy' }],
  players: { u1: player('u1'), u2: player('u2') }, spectators: {}, ...extra };
 const dispatcher = { broadcastMessage(code, payload, recipients) { messages.push({code, data: JSON.parse(payload), recipients}); } };
 return {state, messages, dispatcher};
}
test('round slate precedes reading; answer options are released after two seconds with a full separate answer window', () => {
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
 matchLoop({},logger,{},dispatcher,62,state,[]);
 const answering=messages.at(-1).data;
 assert.equal(answering.answersAvailable,true); assert.deepEqual(answering.question.options,['A','B']);
 assert.equal(answering.questionNumber,reading.questionNumber); assert.equal(answering.timeLimitMs,15000);
 matchLoop({},logger,{},dispatcher,63,state,[]); assert.equal(messages.filter(m=>m.code===20).length,2);
});
test('input during reading never consumes an answer; scored response time starts when options open', () => {
 const {state,messages,dispatcher}=fixture(); startQuestion(state,100,dispatcher,logger);
 handleAnswer(state,'u1',1,119,dispatcher,logger,1,'q1');
 assert.equal(state.players.u1.answeredCurrent,false); assert.equal(state.players.u1.answers.length,0); assert.equal(state.players.u1.suspiciousActions,undefined);
 handleAnswer(state,'u1',1,130,dispatcher,logger,1,'q1');
 assert.equal(state.players.u1.answers[0].timeMs,1000); assert.ok(state.players.u1.score>0);
 assert.equal(messages.at(-1).code,11);
});
test('a reconnect in reading gets remaining reading time; an answering reconnect immediately gets options', () => {
 const {state,dispatcher,messages}=fixture(); startQuestion(state,100,dispatcher,logger);
 const reading=buildQuestionPayload(state,115);
 assert.equal(reading.answersAvailable,false); assert.equal(reading.answersOpenAtMs-reading.serverTimeMs,500); assert.deepEqual(reading.question.options,[]);
 const answering=buildQuestionPayload(state,145);
 assert.equal(answering.answersAvailable,true); assert.equal(answering.serverTimeMs-answering.answersOpenAtMs,2500);
 assert.equal(answering.answersOpenAtMs+answering.timeLimitMs-answering.serverTimeMs,12500);
 state.phase='round_intro';state.phaseStartTick=200; sendMatchStateSnapshot(state,205,dispatcher,{userId:'u1'});
 assert.equal(messages.at(-1).code,23); assert.equal(messages.at(-1).data.endsAtMs-messages.at(-1).data.serverTimeMs,700);
});
test('timeout and next round progression exclude the reading interval', () => {
 const {state,dispatcher,messages}=fixture();startQuestion(state,0,dispatcher,logger);
 matchLoop({},logger,{},dispatcher,150,state,[]); assert.equal(state.phase,'question');
 matchLoop({},logger,{},dispatcher,170,state,[]); assert.equal(state.phase,'reveal');
 assert.equal(state.players.u1.answers[0].timeMs,15000);
 matchLoop({},logger,{},dispatcher,180,state,[]); assert.equal(state.phase,'round_intro'); assert.equal(messages.at(-1).data.questionNumber,2);
});
test('bot answer schedule begins after options release', () => {
 const {state,dispatcher}=fixture({botMatch:true,botId:'u2'});state.players.u2.isBot=true;
 startQuestion(state,100,dispatcher,logger);
 assert.ok(state.players.u2.botAnswerTick > state.questionStartTick);
 assert.equal(state.questionStartTick,120);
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

test('reading time permits a prompt legitimate choice without subtracting from speed scoring', () => {
 const {state,dispatcher}=fixture();startQuestion(state,100,dispatcher,logger);
 handleAnswer(state,'u1',1,121,dispatcher,logger,1,'q1');
 assert.equal(state.players.u1.answers[0].correct,true);
 assert.equal(state.players.u1.answers[0].timeMs,100);
 assert.equal(state.players.u1.answers[0].flagged,undefined);
});

test('mixed client versions send reading only to opted-in connected sessions and release choices to everyone', () => {
 const modern={userId:'u1',sessionId:'modern'}, legacy={userId:'u2',sessionId:'legacy'}, spectator={userId:'watcher',sessionId:'watcher'};
 const {state,dispatcher,messages}=fixture({questionSequenceClients:{modern,watcher:spectator,stale:{userId:'gone',sessionId:'stale'}},playerSessions:{u1:{modern:true},u2:{legacy:true}},spectatorSessions:{watcher:{watcher:true}}});
 startQuestion(state,100,dispatcher,logger);
 assert.deepEqual(messages.at(-1).recipients,[modern,spectator]);
 assert.deepEqual(messages.at(-1).data.question.options,[]);
 matchLoop({},logger,{},dispatcher,120,state,[]);
 assert.equal(messages.at(-1).recipients,undefined);
 assert.deepEqual(messages.at(-1).data.question.options,['A','B']);
 assert.equal(messages.at(-1).data.timeLimitMs,15000);
});

test('legacy-only matches never broadcast an empty reading packet through an empty recipient list', () => {
 const {state,dispatcher,messages}=fixture({questionSequenceClients:{}});
 startQuestion(state,100,dispatcher,logger);
 assert.equal(messages.filter(m=>m.code===20).length,0);
 matchLoop({},logger,{},dispatcher,119,state,[]);
 assert.equal(messages.filter(m=>m.code===20).length,0);
 matchLoop({},logger,{},dispatcher,120,state,[]);
 assert.equal(messages.filter(m=>m.code===20).length,1);
 assert.equal(messages.at(-1).data.answersAvailable,true);
});

test('legacy reconnects wait for released choices while modern reconnects receive the remaining reading stage', () => {
 const modern={userId:'u1',sessionId:'modern'},legacy={userId:'u2',sessionId:'legacy'};
 const {state,dispatcher,messages}=fixture({questionSequenceClients:{modern}});
 startQuestion(state,100,dispatcher,logger);
 sendMatchStateSnapshot(state,110,dispatcher,legacy);
 assert.equal(messages.filter(m=>m.code===20).length,0);
 sendMatchStateSnapshot(state,110,dispatcher,modern);
 assert.equal(messages.at(-1).data.answersAvailable,false);
 assert.deepEqual(messages.at(-1).recipients,[modern]);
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
 assert.equal(matchJoinAttempt({},logger,{storageRead:()=>[{key:'provisioning',value:{status:'complete',schemaVersion:1}}]},dispatcher,0,state,modern,{questionSequenceVersion:'2'}).accept,true);
 assert.deepEqual(state.questionSequenceClients.modern,modern);
 matchLeave({},logger,{},dispatcher,1,state,[modern]);
 assert.equal(state.questionSequenceClients.modern,undefined);
});

test('image rounds preserve the two-second gate and image identity through shuffling, reconnect, and archived review', () => {
  const image = { id: '11111111-1111-4111-8111-111111111111', width: 800, height: 500, alt: 'A stone arch' };
  const { state, dispatcher, messages } = fixture(); state.questions[0].image = image;
  const { randomizeOptionsForQuestions } = require('../../build/main/match-helpers.js');
  state.questions = randomizeOptionsForQuestions(state.questions);
  startQuestion(state, 42, dispatcher, logger);
  assert.deepEqual(buildQuestionPayload(state, 42).question.image, image);
  assert.deepEqual(buildQuestionPayload(state, 42).question.options, []);
  assert.equal(buildQuestionPayload(state, 42).answersOpenAtMs - buildQuestionPayload(state, 42).questionShownAtMs, 2000);
  assert.deepEqual(buildQuestionPayload(state, 62).question.image, image);
  assert.equal(buildQuestionPayload(state, 62).question.options.length, 2);
  assert.equal(JSON.stringify(messages).includes('data:image/'), false, 'image bytes never bloat realtime state');
  const { buildParticipantReview } = require('../../build/main/match-review.js');
  state.revealedQuestionCount = 1;
  assert.deepEqual(buildParticipantReview(state, 'u1')[0].image, image);
  assert.equal(buildParticipantReview(state, 'spectator').length, 0);
});
