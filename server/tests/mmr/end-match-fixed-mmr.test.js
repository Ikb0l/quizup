const test = require('node:test');
const assert = require('node:assert/strict');

const { endMatch } = require('../../build/main/match-helpers.js');

function createLogger() {
  return {
    info: () => {},
    warn: () => {},
    error: () => {},
    debug: () => {},
  };
}

class InMemoryNakamaMock {
  constructor() {
    this.storage = new Map();
    this.versionCounter = 1;
  }

  _key(collection, key, userId) {
    return `${collection}:${userId || ''}:${key}`;
  }

  storageRead(reads) {
    return (reads || []).map((req) => {
      const id = this._key(req.collection, req.key, req.userId);
      const existing = this.storage.get(id);
      if (!existing) {
        return {
          collection: req.collection,
          key: req.key,
          userId: req.userId,
          value: null,
          version: '',
        };
      }
      return {
        collection: existing.collection,
        key: existing.key,
        userId: existing.userId,
        value: existing.value,
        version: existing.version,
      };
    });
  }

  storageWrite(writes) {
    // Validate the whole batch before mutation, matching Nakama's transaction.
    for (const write of writes || []) {
      const prior=this.storage.get(this._key(write.collection,write.key,write.userId));
      if(write.version==='*' && prior || write.version && write.version!=='*' && write.version!==prior?.version) throw new Error('version conflict');
    }
    for (const write of writes || []) {
      const id = this._key(write.collection, write.key, write.userId);
      this.storage.set(id, {
        collection: write.collection,
        key: write.key,
        userId: write.userId,
        value: write.value,
        version: `v${this.versionCounter++}`,
      });
    }
    return [];
  }

  sqlQuery(sql, params = []) {
    if (sql.includes('SELECT config_value FROM game_config WHERE config_key = $1')) {
      const configKey = params[0];
      if (configKey === 'mmr_floor') {
        return [{ config_value: 100 }];
      }
      if (configKey === 'mmr_ceiling') {
        return [{ config_value: 10000 }];
      }
      return [];
    }

    if (sql.includes('SELECT * FROM rank_tiers WHERE is_active = true ORDER BY display_order ASC')) {
      return [];
    }

    return [];
  }

  sqlExec() {
    return { rowsAffected: 1 };
  }

  leaderboardRecordWrite() {}

  accountGetId(userId) {
    return {
      user: {
        displayName: `User ${userId}`,
        username: userId,
      },
    };
  }
}

class DispatcherMock {
  constructor() {
    this.messages = [];
  }

  broadcastMessage(opCode, payload) {
    this.messages.push({ opCode, payload });
  }
}

function buildRankedState() {
  return {
    phase: 'question',
    category: 'science',
    practiceMode: false,
    isChallenge: false,
    isTournament: false,
    matchId: 'match-fixed-mmr-1',
    tickRate: 10,
    questionStartTick: 0,
    matchStartTick: 0,
    timePerQuestionMs: 15000,
    currentQuestionIndex: 0,
    questionsAsked: 1,
    questions: [
      {
        id: 'q1',
        questionText: 'What is 2+2?',
        options: ['1', '2', '3', '4'],
        correctIndex: 3,
        explanation: '2+2=4',
      },
    ],
    players: {
      u1: {
        oderId: 'u1',
        username: 'Alice',
        score: 7,
        mmr: 1200,
        rd: 60,
        volatility: 0.06,
        globalMmr: 1400,
        globalRd: 55,
        globalVolatility: 0.05,
        answers: [{ questionIndex: 0, answerIndex: 3, timeMs: 1200, correct: true }],
        streak: 1,
        answeredCurrent: true,
        connected: true,
      },
      u2: {
        oderId: 'u2',
        username: 'Bob',
        score: 5,
        mmr: 1100,
        rd: 65,
        volatility: 0.06,
        globalMmr: 1300,
        globalRd: 50,
        globalVolatility: 0.05,
        answers: [{ questionIndex: 0, answerIndex: 2, timeMs: 1400, correct: false }],
        streak: 0,
        answeredCurrent: true,
        connected: true,
      },
    },
  };
}

test('endMatch applies fixed ranked MMR +30/-30 and returns same global/category deltas', () => {
  const nk = new InMemoryNakamaMock();
  const logger = createLogger();
  const dispatcher = new DispatcherMock();
  const state = buildRankedState();

  endMatch(state, 150, dispatcher, nk, logger);

  const user1 = state.lastMatchEnd.mmrChanges.u1;
  const user2 = state.lastMatchEnd.mmrChanges.u2;

  assert.equal(user1.change, 30);
  assert.equal(user2.change, -30);
  assert.equal(user1.globalChange, 30);
  assert.equal(user2.globalChange, -30);
  assert.equal(user1.newMmr, 1230);
  assert.equal(user2.newMmr, 1070);
  assert.equal(user1.globalNewMmr, 1430);
  assert.equal(user2.globalNewMmr, 1270);

  const endMessage = dispatcher.messages.find((m) => m.opCode === 30);
  assert.ok(endMessage);
  const payload = JSON.parse(endMessage.payload);

  assert.equal(payload.winnerId, 'u1');
  assert.equal(payload.rematchAvailable, true);
  assert.ok(payload.rematchExpiresAt > Date.now());
  assert.equal(payload.mmrChanges.u1.change, 30);
  assert.equal(payload.mmrChanges.u2.change, -30);
  assert.equal(payload.mmrChanges.u1.globalChange, 30);
  assert.equal(payload.mmrChanges.u2.globalChange, -30);
});

test('ranked results publish after rating but before non-critical projections', () => {
  const nk = new InMemoryNakamaMock();
  const order = [];
  let leaderboardWrites = 0;
  const originalExec = nk.sqlExec.bind(nk);
  nk.sqlExec = (sql, params) => {
    if (sql.includes('question_selection_events')) order.push('selection-diagnostics');
    return originalExec(sql, params);
  };
  nk.leaderboardRecordWrite = () => {
    leaderboardWrites++;
    order.push('leaderboard:' + leaderboardWrites);
  };
  const dispatcher = new DispatcherMock();
  const originalBroadcast = dispatcher.broadcastMessage.bind(dispatcher);
  dispatcher.broadcastMessage = (opCode, payload) => {
    order.push('broadcast:' + opCode);
    originalBroadcast(opCode, payload);
  };
  const state = buildRankedState();
  state.selectionPolicy = { version: 2 };
  state.questionSelectionDiagnostics = {};
  state.questionExposures = { u1: { 0: true }, u2: { 0: true } };

  endMatch(state, 150, dispatcher, nk, createLogger());

  assert.ok(order.indexOf('broadcast:30') >= 0);
  assert.equal(leaderboardWrites, 16, 'both players refresh global and topic boards');
  assert.ok(order.findIndex(entry => entry.startsWith('leaderboard:'))
    > order.indexOf('broadcast:30'), 'leaderboard projection must not delay the result');
  assert.ok(order.indexOf('selection-diagnostics') > order.indexOf('broadcast:30'),
    'selection diagnostics must not block the authoritative result');
  assert.equal(dispatcher.messages.filter(message => message.opCode === 30).length, 1);
});

test('completion saves private reviews before results and retry never reapplies MMR', () => {
  const { matchLoop, matchLeave } = require('../../build/main/match-handlers.js');
  const nk = new InMemoryNakamaMock();
  const logger = createLogger();
  const state = buildRankedState();
  state.revealedQuestionCount = 1;
  const writes = [];
  let fail = true;
  nk.sqlExec = (sql, params) => {
    if (sql.includes('INSERT INTO player_match_archive')) {
      writes.push(JSON.parse(params[0]));
      if (fail) throw new Error('temporary archive failure');
    }
    return { rowsAffected: 1 };
  };
  const dispatcher = new DispatcherMock();
  endMatch(state, 150, dispatcher, nk, logger);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].length, 2);
  assert.equal(writes[0][0].review.questions.length, 1);
  assert.equal(writes[0][1].review.questions[0].myAnswerIndex, 2);
  assert.ok(dispatcher.messages.some(message => message.opCode === 30), 'archive failure must not suppress the result');
  const leaving = matchLeave({}, logger, nk, dispatcher, 151, state, [{ userId: 'u1' }, { userId: 'u2' }]);
  assert.ok(leaving, 'leaving players must not destroy a pending archive before its retry grace');
  const storageVersion = nk.versionCounter;
  fail = false;
  matchLoop({}, logger, nk, dispatcher, 160, state, []);
  endMatch(state, 161, dispatcher, nk, logger);
  assert.equal(state.archiveSaved, true);
  assert.equal(writes.length, 2);
  assert.deepEqual(writes[1], writes[0]);
  assert.equal(nk.versionCounter, storageVersion, 'archive retry must not write rewards or legacy history again');
});


for (const mode of ['ranked', 'challenge', 'bot']) {
  test(`${mode} settles on the first healthy pass and recovers an interrupted result in one fresh worker`, () => {
    const {recoverMatchCompletions} = require('../../build/main/match-completion.js');
    for (const interrupted of [false, true]) {
      const state = buildRankedState(), nk = new InMemoryNakamaMock(), logger = createLogger();
      const dispatcher = new DispatcherMock();
      state.revealedQuestionCount = 1;
      state.isChallenge = mode === 'challenge';
      state.botMatch = mode === 'bot';
      if (state.botMatch) { state.botId = 'u2'; state.players.u2.isBot = true; }
      const query = nk.sqlQuery.bind(nk);
      let input, projection, saved = false, claimed = false, archiveBlocked = interrupted;
      const archives = [], completionWrites = [];
      nk.sqlExec = (sql, args) => {
        if (sql.includes('INSERT INTO accepted_match_results')) input = args[1];
        if (sql.includes('UPDATE accepted_match_results') && !sql.includes('completed=completed OR')) {
          projection = JSON.parse(args[1]);
          assert.doesNotMatch(sql, /retry_at|SET completed/);
        }
        if (sql.includes('INSERT INTO player_match_archive')) {
          if (archiveBlocked) throw Error('Archive unavailable');
          archives.push(...JSON.parse(args[0]));
        }
        if (sql.includes('completed=completed OR')) {
          completionWrites.push(args[2]);
          saved = saved || args[2];
        }
        return {rowsAffected: 1};
      };
      nk.sqlQuery = (sql, args) => {
        if (!sql.includes('WITH candidates AS')) return query(sql, args);
        if (saved || claimed) return [];
        claimed = true;
        return [{input}];
      };
      endMatch(state, 150, dispatcher, nk, logger);
      assert.equal(projection.matchId, state.matchId);
      assert.equal(projection.resultRevision, 1);
      assert.equal(state.completionPending, interrupted);
      assert.equal(saved, !interrupted);
      archiveBlocked = false;
      const recover = () => recoverMatchCompletions(nk, logger, (recovered, tick, winner, reason) =>
        endMatch(recovered, tick, dispatcher, nk, logger, winner, reason));
      assert.equal(recover(), interrupted ? 1 : 0);
      assert.equal(saved, true);
      assert.equal(recover(), 0);
      assert.deepEqual(completionWrites, interrupted ? [false, true] : [true]);
      assert.deepEqual(archives.map(a=>a.userId).sort(), mode === 'bot' ? ['u1'] : ['u1','u2']);
      assert.equal(dispatcher.messages.filter(message=>message.opCode===30).length, 1);
    }
  });
}

test('ranked waiting reconnect follows the frozen individual and cumulative disconnect allowances', () => {
  const {matchLoop, matchJoinAttempt} = require('../../build/main/match-handlers.js');
  const {DEFAULT_CONDUCT_POLICY, validateConductPolicy} = require('../../build/main/ranked-conduct.js');
  const {resolveMatchRatingPolicyFromCategories} = require('../../build/main/rating-policy.js');
  for (const [individual, total, prior, allowance] of [[120,180,0,120], [15,30,0,15], [90,100,80,20]]) {
    const state = buildRankedState(), nk = new InMemoryNakamaMock(), logger = createLogger();
    const dispatcher = new DispatcherMock();
    Object.assign(state, {phase:'waiting', questionsAsked:0, questions:[], expectedPlayers:['u1','u2'],
      conductAcknowledged:{u1:true, u2:true},
      conductPolicy:validateConductPolicy({...DEFAULT_CONDUCT_POLICY, reconnectSeconds:individual, totalDisconnectSeconds:total}),
      ratingPolicy:resolveMatchRatingPolicyFromCategories({science:{id:'science',ratingPolicy:'global'}}, 'science','ranked')});
    Object.assign(state.players.u2, {connected:false, lastDisconnectTick:500, totalDisconnectedTicks:prior*10});
    const deadline = 500 + allowance*10;
    matchLoop({},logger,nk,dispatcher,deadline-1,state,[]);
    assert.equal(state.phase, 'waiting');
    const join = matchJoinAttempt({},logger,nk,dispatcher,deadline,state,{userId:'u2'},{});
    assert.equal(join.accept, false);
    assert.match(join.rejectMessage, /expired/);
    matchLoop({},logger,nk,dispatcher,deadline,state,[]);
    assert.equal(state.lastMatchEnd.reason, 'no_show');
    assert.equal(nk.storageRead([{collection:'player_data',key:'ranked_conduct',userId:'u2'}])[0].value.lastReason, 'no_show');
  }
});

test('concurrent rating changes and ambiguous acknowledgements preserve one paired result',()=>{
 const {applyRankedResult}=require('../../build/main/mmr.js');
 const nk=new InMemoryNakamaMock(), logger=createLogger();
 for(const id of ['u1','u2']) nk.storageWrite([{collection:'player_data',userId:id,key:'global_mmr',value:{mmr:1500,gamesPlayed:5}},{collection:'player_data',userId:id,key:'category_mmr',value:{science:{mmr:1250,gamesPlayed:5}}}]);
 const write=nk.storageWrite.bind(nk);let ambiguous=true;
 nk.storageWrite=batch=>{const result=write(batch);if(ambiguous){ambiguous=false;throw new Error('acknowledgement lost')}return result};
 const inputs=[{userId:'u1',score:1,delta:10,globalMmr:1000,categoryMmr:1000},{userId:'u2',score:0,delta:10,globalMmr:1000,categoryMmr:1000}];
 const first=applyRankedResult(nk,logger,'paired','science',inputs);
 assert.equal(first.u1.globalNewMmr,1510);assert.equal(first.u2.globalNewMmr,1490);
 assert.deepEqual(applyRankedResult(nk,logger,'paired','science',inputs),first);
 for(const id of ['u1','u2']) assert.equal(nk.storageRead([{collection:'player_data',key:'global_mmr',userId:id}])[0].value.gamesPlayed,6);
});

test('history failure still delivers the result and durable retry applies only missing effects',()=>{
 const nk=new InMemoryNakamaMock(),state=buildRankedState(),dispatcher=new DispatcherMock(),logger=createLogger();
 const write=nk.storageWrite.bind(nk);let failing=true;
 nk.storageWrite=batch=>{if(failing&&batch.some(row=>row.key==='match_history'))throw new Error('history temporarily unavailable');return write(batch)};
 endMatch(state,150,dispatcher,nk,logger);
 assert.ok(dispatcher.messages.some(message=>message.opCode===30));assert.equal(state.completionPending,true);
 failing=false;endMatch(state,160,dispatcher,nk,logger);
 assert.equal(state.completionPending,false);
 assert.equal(dispatcher.messages.filter(message=>message.opCode===30).length,1,'history recovery must not repeat the socket result');
 for(const id of ['u1','u2']) {
  const records=nk.storageRead([{collection:'player_data',key:'global_mmr',userId:id},{collection:'player_data',key:'match_history',userId:id}]);
  assert.equal(records[0].value.gamesPlayed,1);assert.equal(records[1].value.matches.length,1);
 }
});

// Equivalent unplayed disconnects must not depend on whether both sockets briefly joined.
test('never-joined and pre-question disconnected opponents share an unrated no-show result', () => {
  for (const reason of ['no_show', 'forfeit']) {
    const nk = new InMemoryNakamaMock(), state = buildRankedState();
    state.questionsAsked = 0;
    Object.values(state.players).forEach(player => { player.answers = []; player.score = 0; });
    endMatch(state, 150, new DispatcherMock(), nk, createLogger(), 'u1', reason);
    assert.equal(state.lastMatchEnd.reason, 'no_show');
    assert.equal(state.lastMatchEnd.mmrChanges.u1.change, 0);
    assert.equal(state.lastMatchEnd.mmrChanges.u2.change, 0);
    for (const row of nk.storage.values()) assert.ok(!['global_mmr', 'category_mmr', 'match_history', 'stats'].includes(row.key));
  }
});

test('a draw after all 3/5/7 blocks settles one rating result with no unused reserve in its durable snapshot', () => {
  const { createOvertimeRules, initializeMatchQuestions, advanceOvertime } = require('../../build/main/match-overtime.js');
  const nk = new InMemoryNakamaMock(), state = buildRankedState(), dispatcher = new DispatcherMock();
  state.questionsPerMatch = 7;
  state.overtime = createOvertimeRules(7, true);
  initializeMatchQuestions(state, Array.from({ length: 22 }, (_, index) => ({ ...state.questions[0], id: `overtime-${index}` })));
  state.players.u1.score = state.players.u2.score = 700;
  for (let block = 0; block < 3; block++) {
    state.currentQuestionIndex = state.questions.length;
    state.revealedQuestionCount = state.questions.length;
    assert.equal(advanceOvertime(state), 'started');
  }
  state.currentQuestionIndex = state.revealedQuestionCount = state.questionsAsked = 22;
  const writes = [];
  nk.sqlExec = (sql, params) => { writes.push({ sql, params }); return { rowsAffected: 1 }; };
  endMatch(state, 150, dispatcher, nk, createLogger());
  assert.equal(state.lastMatchEnd.winnerId, null);
  assert.equal(state.lastMatchEnd.overtimeBlock, 3);
  assert.equal(state.lastMatchEnd.absoluteQuestionNumber, 22);
  assert.equal(state.lastMatchEnd.mmrChanges.u1.change, 0);
  assert.equal(state.lastMatchEnd.mmrChanges.u2.change, 0);
  const accepted = writes.find(write => write.sql.includes('INSERT INTO accepted_match_results'));
  assert.equal(JSON.parse(accepted.params[1]).state.overtimeReserveQuestions, null);
  const version = nk.versionCounter;
  endMatch(state, 151, dispatcher, nk, createLogger());
  assert.equal(nk.versionCounter, version);
  for (const id of ['u1', 'u2']) assert.equal(nk.storageRead([{ collection: 'player_data', key: 'global_mmr', userId: id }])[0].value.gamesPlayed, 1);
});

test('a decisive overtime block awards once and never persists the following unused questions', () => {
  const { createOvertimeRules, initializeMatchQuestions, advanceOvertime } = require('../../build/main/match-overtime.js');
  const nk = new InMemoryNakamaMock(), state = buildRankedState(), dispatcher = new DispatcherMock();
  state.questionsPerMatch = 7;
  state.overtime = createOvertimeRules(7, true);
  initializeMatchQuestions(state, Array.from({ length: 22 }, (_, index) => ({ ...state.questions[0], id: `overtime-${index}` })));
  state.players.u1.score = state.players.u2.score = 700;
  state.currentQuestionIndex = state.revealedQuestionCount = 7;
  advanceOvertime(state);
  state.players.u1.score = 900; state.players.u2.score = 800;
  state.currentQuestionIndex = state.revealedQuestionCount = state.questionsAsked = 10;
  const writes = [];
  nk.sqlExec = (sql, params) => { writes.push({ sql, params }); return { rowsAffected: 1 }; };
  endMatch(state, 150, dispatcher, nk, createLogger());
  assert.equal(state.lastMatchEnd.winnerId, 'u1');
  assert.equal(state.lastMatchEnd.mmrChanges.u1.change, 30);
  const accepted = JSON.parse(writes.find(write => write.sql.includes('INSERT INTO accepted_match_results')).params[1]).state;
  assert.equal(accepted.questions.length, 10);
  assert.equal(accepted.overtimeReserveQuestions, null);
  const archived = JSON.parse(writes.find(write => write.sql.includes('INSERT INTO player_match_archive')).params[0]);
  assert.equal(archived[0].review.questions.length, 10);
  const version = nk.versionCounter;
  endMatch(state, 151, dispatcher, nk, createLogger());
  assert.equal(nk.versionCounter, version);
});

test('longest streak respects the symmetric reset between regulation and overtime', () => {
  const nk = new InMemoryNakamaMock(), state = buildRankedState();
  state.questions = Array.from({ length: 10 }, (_, index) => ({ ...state.questions[0], id: `streak-${index}` }));
  state.questionsAsked = state.revealedQuestionCount = 10;
  state.players.u1.answers = Array.from({ length: 10 }, (_, index) => ({ questionIndex: index, answerIndex: 3,
    correct: true, timeMs: 1200, streakAfter: index < 7 ? index + 1 : index - 6 }));
  endMatch(state, 150, new DispatcherMock(), nk, createLogger());
  assert.equal(state.lastMatchEnd.playerStats.u1.longestStreak, 7);
});

test('qualification requires a real completed game with both players engaged; timeouts and duplicate answers do not count', () => {
  const { resolveMatchRatingPolicyFromCategories } = require('../../build/main/rating-policy.js');
  for (const scenario of ['engaged', 'idle-opponent', 'short-bank', 'duplicate-answers', 'flagged-answers']) {
    const nk = new InMemoryNakamaMock(), state = buildRankedState();
    state.matchId = `qualification-${scenario}`;
    state.ratingPolicy = resolveMatchRatingPolicyFromCategories({ science: { id: 'science', categoryKey: 'science', ratingPolicy: 'global' } }, 'science', 'ranked');
    const count = scenario === 'short-bank' ? 1 : 5;
    state.questions = Array.from({ length: count }, (_, index) => ({ ...state.questions[0], id: `engaged-${index}` }));
    state.questionsAsked = state.revealedQuestionCount = count;
    Object.values(state.players).forEach(player => {
      player.answers = Array.from({ length: count }, (_, index) => ({ questionIndex: index, answerIndex: 0, correct: false, timeMs: 1000 }));
    });
    if (scenario === 'idle-opponent') state.players.u2.answers = [];
    if (scenario === 'duplicate-answers') state.players.u2.answers = Array(5).fill(state.players.u2.answers[0]);
    if (scenario === 'flagged-answers') state.players.u2.answers.forEach(answer => { answer.flagged = 'too_fast'; });
    endMatch(state, 150, new DispatcherMock(), nk, createLogger());
    for (const id of ['u1', 'u2']) {
      const rating = nk.storageRead([{ collection: 'player_data', key: 'global_mmr', userId: id }])[0].value;
      assert.equal(rating.gamesPlayed, 1, 'ordinary rating outcome still settles');
      assert.equal(rating.qualification?.games || 0, scenario === 'engaged' ? 1 : 0, scenario);
      assert.equal(state.lastMatchEnd.mmrChanges[id].qualifying, scenario === 'engaged');
    }
  }
});

test('new frozen rules charge one ordinary forfeit loss while preserving legacy accepted rules', () => {
  const { resolveMatchRatingPolicyFromCategories } = require('../../build/main/rating-policy.js');
  for (const modern of [false, true]) {
    const nk = new InMemoryNakamaMock(), state = buildRankedState();
    if (modern) state.ratingPolicy = resolveMatchRatingPolicyFromCategories({ science: { id: 'science', categoryKey: 'science', ratingPolicy: 'global' } }, 'science', 'ranked');
    endMatch(state, 150, new DispatcherMock(), nk, createLogger(), 'u1', 'forfeit');
    assert.equal(state.lastMatchEnd.mmrChanges.u1.change, 30);
    assert.equal(state.lastMatchEnd.mmrChanges.u2.change, modern ? -30 : -60);
    const conduct = nk.storageRead([{ collection: 'player_data', key: 'ranked_conduct', userId: 'u2' }])[0]?.value;
    assert.equal(conduct?.incidents.length || 0, modern ? 1 : 0);
    assert.equal(state.lastMatchEnd.mmrChanges.u2.qualifying, modern ? false : undefined);
  }
});

test('conduct settlement retries without releasing ownership or applying a second rating loss', () => {
  const {resolveMatchRatingPolicyFromCategories}=require('../../build/main/rating-policy.js');
  const nk=new InMemoryNakamaMock(),state=buildRankedState(),dispatcher=new DispatcherMock();
  state.ratingPolicy=resolveMatchRatingPolicyFromCategories({science:{id:'science',ratingPolicy:'global'}},'science','ranked');
  const write=nk.storageWrite.bind(nk);let fail=true;
  nk.storageWrite=writes=>{if(fail&&writes.some(w=>w.key==='ranked_conduct'))throw Error('conduct storage unavailable');return write(writes);};
  endMatch(state,150,dispatcher,nk,createLogger(),'u1','forfeit');
  assert.equal(state.completionOwnershipReleased,undefined);
  assert.equal(dispatcher.messages.some(message=>message.opCode===30),false);
  assert.equal(state.completionPending,true);
  fail=false;endMatch(state,151,dispatcher,nk,createLogger());
  const read=(id,key)=>nk.storageRead([{collection:'player_data',userId:id,key}])[0]?.value;
  assert.equal(read('u2','ranked_conduct').incidents.length,1);
  assert.equal(read('u2','global_mmr').mmr,1270);
  assert.equal(state.completionOwnershipReleased,true);
});

test('acknowledged no-show records conduct without inventing an MMR win',()=>{
  const {resolveMatchRatingPolicyFromCategories}=require('../../build/main/rating-policy.js');
  const nk=new InMemoryNakamaMock(),state=buildRankedState();
  state.ratingPolicy=resolveMatchRatingPolicyFromCategories({science:{id:'science',ratingPolicy:'global'}},'science','ranked');
  state.expectedPlayers=['u1','u2'];state.conductAcknowledged={u2:true};delete state.players.u2;
  state.questionsAsked=0;endMatch(state,150,new DispatcherMock(),nk,createLogger(),'u1','no_show');
  assert.equal(state.lastMatchEnd.mmrChanges.u1.change,0);
  const conduct=nk.storageRead([{collection:'player_data',userId:'u2',key:'ranked_conduct'}])[0]?.value;
  assert.equal(conduct.incidents[0].reason,'no_show');
});

test('an observed server stall cancels abandonment ratings as well as conduct',()=>{
  const {resolveMatchRatingPolicyFromCategories}=require('../../build/main/rating-policy.js');
  const nk=new InMemoryNakamaMock(),state=buildRankedState();
  state.ratingPolicy=resolveMatchRatingPolicyFromCategories({science:{id:'science',ratingPolicy:'global'}},'science','ranked');
  state.conductSuppressed=true;
  endMatch(state,150,new DispatcherMock(),nk,createLogger(),'u1','forfeit');
  assert.equal(state.lastMatchEnd.mmrChanges.u1.change,0);
  assert.equal(state.lastMatchEnd.mmrChanges.u2.change,0);
  assert.equal(nk.storageRead([{collection:'player_data',userId:'u2',key:'ranked_conduct'}])[0]?.value,null);
});

test('leave control cannot acknowledge an uncommitted conduct restriction',()=>{
  const {matchSignal}=require('../../build/main/match-handlers.js');
  const {resolveMatchRatingPolicyFromCategories}=require('../../build/main/rating-policy.js');
  const nk=new InMemoryNakamaMock(),state=buildRankedState(),dispatcher=new DispatcherMock();
  state.ratingPolicy=resolveMatchRatingPolicyFromCategories({science:{id:'science',ratingPolicy:'global'}},'science','ranked');
  const write=nk.storageWrite.bind(nk);let fail=true;
  nk.storageWrite=writes=>{if(fail&&writes.some(w=>w.key==='ranked_conduct'))throw Error('unavailable');return write(writes);};
  const leave=()=>matchSignal({},createLogger(),nk,dispatcher,150,state,JSON.stringify({type:'player_control',action:'leave',userId:'u2'}));
  assert.equal(JSON.parse(leave().data).leavePending,true);assert.notEqual(state.completionOwnershipReleased,true);
  fail=false;assert.equal(JSON.parse(leave().data).phase,'ended');
  assert.equal(state.completionOwnershipReleased,true);
  assert.equal(nk.storageRead([{collection:'player_data',userId:'u2',key:'ranked_conduct'}])[0].value.incidents.length,1);
});
