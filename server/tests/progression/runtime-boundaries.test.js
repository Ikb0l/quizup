const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const service = require('../../build/main/progression/service.js');
const sources = require('../../build/main/progression/sources.js');
const rpc = require('../../build/main/progression/rpc.js');
const { rpcCronProgressionReconcile } = require('../../build/main/progression/recovery.js');
const owner = '11111111-1111-4111-8111-111111111111';
const peer = '22222222-2222-4222-8222-222222222222';
const topic = '33333333-3333-4333-8333-333333333333';
const logger = { debug() {}, info() {}, warn() {}, error() {} };
const nk = { sha256Hash: input => crypto.createHash('sha256').update(input).digest('hex'),
  sqlQuery: () => [], storageRead: () => [], storageWrite: () => [], sqlExec: () => ({ rowsAffected: 1 }) };

test('reward identity preserves meaning across reordered choices and formatting, but preserves case and passage context', () => {
  const question = { questionText: 'A question?', options: ['Alpha', 'Beta'], correctIndex: 1, passageText: 'Context' };
  const hash = q => sources.rewardItemFingerprint(q, nk);
  assert.equal(hash(question), hash({ ...question, questionText: ' A   question? ', options: ['Beta', 'Alpha'], correctIndex: 0 }));
  assert.notEqual(hash(question), hash({ ...question, passageText: 'Different context' }));
  assert.notEqual(hash(question), hash({ ...question, options: ['alpha', 'Beta'] }));
  assert.notEqual(hash(question), hash({ ...question, correctIndex: 0 }));
});

test('only authoritative accepted answers count, including a valid zero option index', () => {
  assert.equal(sources.acceptedProgressionAnswer({ answerIndex: 0, correct: false }), true);
  for (const answer of [null, {}, { answerIndex: null, timeout: true }, { answerIndex: -1 },
    { answerIndex: 1, flagged: 'too_fast' }, { answerIndex: 0, flagged: 'too_slow' }, { answerIndex: 1.5 }]) {
    assert.equal(sources.acceptedProgressionAnswer(answer), false);
  }
});

test('source facts freeze the first accepted answer, actual topic, human identity and logical tournament game', () => {
  const original = service.isProgressionEligible;
  service.isProgressionEligible = () => true;
  try {
    const state = { matchId: 'runtime-one', category: 'reading', questions: [{}, {}, {}],
      isTournament: true, tournamentId: 'event', tournamentMatchId: 'series',
      progressionContext: { epochId: 'test', rulesVersion: 'xp-v1', catalogueVersion: 'identity-v1',
        tournamentGameOrdinal: 2, startedAtMs: 1000 },
      progressionCompletedAtMs: 2000,
      progressionQuestionFacts: Array.from({ length: 3 }, (_, index) => ({ questionId: 'q' + index,
        itemId: 'item' + index, topicId: topic, topicName: 'Reading', index })),
      players: { [owner]: { oderId: owner, answers: [{ questionIndex: 0, answerIndex: 0, correct: true },
        { questionIndex: 0, answerIndex: 1, correct: false }, { questionIndex: 1, answerIndex: null, timeout: true }] },
      [peer]: { oderId: peer, answers: [{ questionIndex: 0, answerIndex: 0, correct: false }] } } };
    const result = sources.buildProgressionSources(state, { winnerId: owner, reason: 'completed' }, nk);
    assert.equal(result.length, 2);
    assert.equal(result[0].logicalSourceId, 'tournament:series:game:2:attempt:' + nk.sha256Hash(state.matchId));
    assert.equal(result[0].facts.questions[0].correct, true);
    assert.equal(result[0].facts.questions[1].accepted, false);
    assert.equal(result[0].facts.questions[2].accepted, false);
    assert.equal(result[0].facts.opponentAnswered, 1);
    assert.equal(result[0].facts.questions[0].topicId, topic);
    assert.deepEqual(sources.buildProgressionSources(state, { winnerId: owner, reason: 'completed' }, nk), result);
    state.players[peer].isBot = true;
    const botResult = sources.buildProgressionSources(state, { winnerId: owner, reason: 'completed' }, nk);
    assert.equal(botResult.length, 1);
    assert.equal(botResult[0].facts.opponentIsBot, true);
    assert.equal(botResult[0].facts.opponentId, null);
  } finally { service.isProgressionEligible = original; }
});

test('pagination is bounded, stable and bound to owner and filters', () => {
  const items = [{ id: 'c' }, { id: 'a' }, { id: 'b' }], key = item => item.id;
  const first = rpc.progressionPage(items, { limit: 2 }, owner, 'earned', key);
  assert.deepEqual(first.items, [{ id: 'a' }, { id: 'b' }]);
  assert.deepEqual(rpc.progressionPage(items, { cursor: first.nextCursor }, owner, 'earned', key).items, [{ id: 'c' }]);
  assert.throws(() => rpc.progressionPage(items, { cursor: first.nextCursor }, peer, 'earned', key), /CURSOR/);
  assert.throws(() => rpc.progressionPage(items, { cursor: first.nextCursor }, owner, 'all', key), /CURSOR/);
  assert.throws(() => rpc.progressionPage(items, { limit: 10000 }, owner, 'all', key), /LIMIT/);
});

test('RPC boundary rejects unauthenticated, disabled, unknown-field and malformed requests', () => {
  assert.throws(() => rpc.progressionRequest({}, nk, logger, '{}', []), /Authentication/);
  assert.throws(() => rpc.progressionRequest({ userId: owner }, nk, logger, '{}', []), /Authentication/);
  assert.throws(() => rpc.progressionRequest({ userId: owner }, nk, logger, '{"xp":999}', []), /INVALID/);
  assert.throws(() => rpc.progressionRequest({ userId: owner }, nk, logger, '[]', []), /INVALID/);
  assert.throws(() => rpc.progressionRequest({ userId: owner }, nk, logger, '{', []), /INVALID/);
  assert.throws(() => rpcCronProgressionReconcile({ userId: owner, executionMode: 'rpc' }, logger, nk, '{}'), /Service authentication/);
  assert.throws(() => rpcCronProgressionReconcile({ executionMode: 'match' }, logger, nk, '{}'), /Service authentication/);
});

test('public projection respects blocks and visibility without exposing receipts, budgets or hidden achievements', () => {
  const originals = Object.fromEntries(['getProgressionSnapshot', 'getProgressionRewards', 'getProgressionAchievements', 'getProgressionTopics'].map(key => [key, service[key]]));
  let friend = false, visible = true, reads = 0;
  const preferences = { showPublicProgression: true, topicProgressVisibility: 'friends', achievementCollectionVisibility: 'private' };
  service.getProgressionSnapshot = () => { reads++; return { enabled: true, revision: 5, preferences,
    overall: { xp: 500, level: 4 }, daily: { earned: 200 }, pendingCount: 1 }; };
  service.getProgressionRewards = () => [{ instanceId: 'explorer', kind: 'title', owned: true, equipped: true }];
  service.getProgressionAchievements = () => [{ id: 'public', earned: true, featured: true }, { id: 'private', earned: true, featured: false }];
  service.getProgressionTopics = () => [{ topicId: topic }];
  const database = { sqlQuery: () => visible ? [{ id: peer }] : [],
    friendsList: () => ({ friends: friend ? [{ user: { userId: peer } }] : [] }) };
  try {
    let result = rpc.publicProgression(database, owner, peer, 'topics');
    assert.equal(result.visible, true);
    assert.equal(result.title.instanceId, 'explorer');
    assert.deepEqual(result.featured.map(item => item.id), ['public']);
    assert.equal(result.canViewTopics, false);
    assert.equal(result.topics, undefined);
    assert.equal(result.daily, undefined);
    friend = true;
    result = rpc.publicProgression(database, owner, peer, 'topics');
    assert.equal(result.topics.length, 1);
    assert.equal(result.canViewAchievements, false);
    friend = false; preferences.showPublicProgression = false;
    result = rpc.publicProgression(database, owner, peer);
    assert.equal(result.overall, null);
    assert.equal(result.title, null);
    visible = false; const before = reads;
    assert.throws(() => rpc.publicProgression(database, owner, peer), /unavailable/);
    assert.equal(reads, before);
  } finally { Object.assign(service, originals); }
});

test('a pending receipt blocked by an earlier review is explained without changing ledger state', () => {
  let blocked=true; const statements=[];
  const db={sqlQuery(sql,args){
    statements.push(sql);
    if(sql.includes('to_regclass'))return[{present:true}];
    if(sql.includes('progression_get_config'))return[{result:JSON.stringify({epochId:'test',captureEnabled:true})}];
    if(sql.includes('progression_source_receipt')){
      assert.equal(args[0],owner);
      assert.match(sql,/earlier\.user_id=s\.user_id/);
      assert.match(sql,/earlier\.epoch_id=s\.epoch_id/);
      return[{result:JSON.stringify({schemaVersion:1,status:'pending',reason:null}),blocked_by_review:blocked}];
    }
    throw new Error('Unexpected query');
  }};
  assert.equal(service.readProgressionReceipt(db,owner,{matchId:'match'}).reason,'earlier_result_under_review');
  blocked=false;
  assert.equal(service.readProgressionReceipt(db,owner,{matchId:'match'}).reason,null);
  assert.ok(statements.every(sql=>sql.startsWith('SELECT')));
});
