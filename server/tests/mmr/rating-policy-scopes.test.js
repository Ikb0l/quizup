const test = require('node:test');
const assert = require('node:assert/strict');
const { applyRankedResult, refreshPlayerRatingLeaderboards, applyRankedAbandonment } = require('../../build/main/mmr.js');
const { resolveCategoryRatingPolicy, resolveMatchRatingPolicyFromCategories, validateMatchRatingPolicy } = require('../../build/main/rating-policy.js');
const logger = { info() {}, warn() {}, error() {}, debug() {} };
const copy = value => JSON.parse(JSON.stringify(value));

class Database {
  constructor() { this.records = new Map(); this.version = 0; this.writes = []; this.boards = []; }
  key(row) { return `${row.collection}:${row.userId}:${row.key}`; }
  storageRead(requests) { return requests.flatMap(request => { const row = this.records.get(this.key(request)); return row ? [copy(row)] : []; }); }
  storageWrite(writes) {
    for (const write of writes) {
      const prior = this.records.get(this.key(write));
      if ((write.version === '*' && prior) || (write.version && write.version !== '*' && write.version !== prior?.version)) throw new Error('version conflict');
    }
    for (const write of writes) this.records.set(this.key(write), { ...copy(write), version: String(++this.version) });
    this.writes.push(copy(writes));
  }
  sqlQuery(sql, params) { return sql.includes('SELECT config_value FROM game_config') ? [{ config_value: params[0] === 'mmr_floor' ? 100 : 10000 }] : []; }
  leaderboardRecordWrite(board, user, name, score) { this.boards.push({ board, user, score }); }
  accountGetId(id) { return { user: { username: id, displayName: id } }; }
  put(id, key, value) { this.records.set(this.key({ collection: 'player_data', userId: id, key }), { collection: 'player_data', userId: id, key, value: copy(value), version: String(++this.version) }); }
  get(id, key) { return this.storageRead([{ collection: 'player_data', userId: id, key }])[0]?.value; }
}
function policy(mode) { return resolveMatchRatingPolicyFromCategories({ science: { id: 'science', categoryKey: 'science', ratingPolicy: mode, ratingPolicyVersion: 3 } }, 'science', 'ranked'); }
const pair = (extra = {}) => [{ userId: 'a', score: 1, delta: 30, globalMmr: 1000, categoryMmr: 1000, ...extra }, { userId: 'b', score: 0, delta: 30, globalMmr: 1000, categoryMmr: 1000, ...extra }];
function database() {
  const db = new Database();
  for (const id of ['a', 'b']) {
    db.put(id, 'global_mmr', { mmr: 1300, gamesPlayed: 9, wins: 5, losses: 3, draws: 1, rankTier: 'silver', peakMmr: 1400 });
    db.put(id, 'category_mmr', { science: { mmr: 1100, gamesPlayed: 4, wins: 2, losses: 1, draws: 1 }, history: { mmr: 1500, gamesPlayed: 20 } });
  }
  return db;
}

test('topic-only settlement leaves global rating, counters, tier and global boards byte-for-byte unchanged', () => {
  const db = database(), frozen = policy('topic');
  const globalBefore = copy(db.get('a', 'global_mmr'));
  const result = applyRankedResult(db, logger, 'topic-only', 'science', pair(), frozen);
  assert.deepEqual(db.get('a', 'global_mmr'), globalBefore);
  assert.equal(db.get('a', 'category_mmr').science.mmr, 1130);
  assert.equal(db.get('b', 'category_mmr').science.mmr, 1070);
  assert.deepEqual(db.get('a', 'category_mmr').history, { mmr: 1500, gamesPlayed: 20 });
  assert.equal(result.a.globalChange, 0);
  assert.equal(result.a.change, 30);
  assert.equal(db.get('a', 'recent_activity'), undefined);
  assert.ok(db.writes.flat().every(row => row.key !== 'global_mmr'));
  refreshPlayerRatingLeaderboards(db, logger, 'a', 'science', frozen);
  assert.deepEqual(db.boards.map(row => row.board), ['category_science', 'category_science_daily', 'category_science_weekly', 'category_science_monthly']);
});

test('learning games produce no rating receipts, counters or leaderboard writes', () => {
  const db = database(), before = db.version;
  assert.deepEqual(applyRankedResult(db, logger, 'learning', 'science', pair(), policy('learning')), {});
  refreshPlayerRatingLeaderboards(db, logger, 'a', 'science', policy('learning'));
  assert.equal(db.version, before);
  assert.deepEqual(db.boards, []);
});

test('global and topic qualification facts share the atomic rating receipt and retries cannot increment them', () => {
  const db = database(), frozen = policy('global');
  const write = db.storageWrite.bind(db); let lost = true;
  db.storageWrite = rows => { write(rows); if (lost) { lost = false; throw new Error('commit acknowledgement lost'); } };
  const first = applyRankedResult(db, logger, 'global', 'science', pair(), frozen);
  assert.deepEqual(applyRankedResult(db, logger, 'global', 'science', pair(), frozen), first);
  for (const id of ['a', 'b']) {
    const global = db.get(id, 'global_mmr'), topic = db.get(id, 'category_mmr').science;
    assert.equal(global.gamesPlayed, 10);
    assert.equal(topic.gamesPlayed, 5);
    assert.equal(global.qualification.games, 1);
    assert.deepEqual(global.qualification, topic.qualification);
    assert.deepEqual(Object.keys(global.qualification.opponents), [id === 'a' ? 'b' : 'a']);
    assert.equal(global.qualification.wins, id === 'a' ? 1 : 0);
    assert.equal(first[id].ratingPolicy.mode, 'global');
  }
  assert.equal(db.writes.length, 1, 'one storage commit includes both users, both scopes and their receipts');
});

test('topic qualification never becomes global qualification and nonqualifying losses do not satisfy minimum history', () => {
  const db = database();
  applyRankedResult(db, logger, 'topic-qualified', 'science', pair(), policy('topic'));
  assert.equal(db.get('a', 'global_mmr').qualification, undefined);
  assert.equal(db.get('a', 'category_mmr').science.qualification.games, 1);
  applyRankedResult(db, logger, 'unengaged', 'science', pair({ qualifying: false }), policy('global'));
  assert.equal(db.get('a', 'global_mmr').qualification, undefined);
  assert.equal(db.get('a', 'category_mmr').science.qualification.games, 1);
  assert.equal(db.get('a', 'global_mmr').mmr, 1330, 'ordinary outcome is still rated');
});

test('explicit policy inheritance, cycles and mode overrides never promote an unrated game', () => {
  const graph = { parent: { id: 'p', categoryKey: 'parent', ratingPolicy: 'topic', ratingPolicyVersion: 4 }, child: { id: 'c', categoryKey: 'child', parentId: 'p', ratingPolicy: 'inherit', ratingPolicyVersion: 2 } };
  assert.deepEqual(resolveCategoryRatingPolicy(graph, 'child'), { mode: 'topic', source: 'parent', version: 'child:2:inherit/parent:4:topic' });
  for (const mode of ['practice', 'bot', 'challenge']) assert.equal(resolveMatchRatingPolicyFromCategories(graph, 'child', mode).mode, 'learning');
  assert.equal(resolveMatchRatingPolicyFromCategories(graph, 'child', 'tournament', true).mode, 'learning');
  assert.equal(resolveMatchRatingPolicyFromCategories(graph, 'child', 'ranked').mode, 'topic');
  assert.throws(() => validateMatchRatingPolicy({ ...policy('topic'), global: true }, 'science'), /invalid/);
  assert.throws(() => validateMatchRatingPolicy(policy('global'), 'another-topic'), /invalid/);
  graph.parent.ratingPolicy = 'inherit'; graph.parent.parentId = 'c';
  assert.throws(() => resolveCategoryRatingPolicy(graph, 'child'), /cycle/);
});

test('stored null, string and out-of-bounds ratings fail before any paired mutation', () => {
  for (const mmr of [null, '', '1300', 0, -30, 10001]) {
    const db = database(); db.put('a', 'global_mmr', { mmr, gamesPlayed: 9 });
    const before = db.version;
    assert.throws(() => applyRankedResult(db, logger, 'invalid-rating', 'science', pair(), policy('global')), /rating/i, `rating ${JSON.stringify(mmr)} must be rejected`);
    assert.equal(db.version, before);
  }
});

test('a paired settlement rejects self-results, missing opponents, invalid scores and nonfinite deltas', () => {
  for (const inputs of [pair().slice(0, 1), [pair()[0], pair()[0]], pair({ score: .1 }), pair({ delta: NaN }), pair({ delta: -30 })]) {
    const db = database(), before = db.version;
    assert.throws(() => applyRankedResult(db, logger, 'invalid-result', 'science', inputs, policy('global')), /invalid|participant|rating|result/i);
    assert.equal(db.version, before);
  }
});

test('abandonment is an idempotent cooldown separate from rating and repeated old recovery cannot shorten it', () => {
  const db = database(), now = Date.now();
  const before = db.get('a', 'global_mmr');
  for (let index = 0; index < 3; index++) applyRankedAbandonment(db, 'a', `left-${index}`, now + index * 1000);
  const conduct = db.get('a', 'ranked_conduct');
  assert.equal(conduct.incidents.length, 3);
  assert.equal(conduct.cooldownUntil, now + 2000 + 3600000);
  applyRankedAbandonment(db, 'a', 'left-2', now + 2000);
  assert.deepEqual(db.get('a', 'ranked_conduct'), conduct);
  assert.deepEqual(db.get('a', 'global_mmr'), before);
});

test('late abandonment recovery keeps chronological incidents and cannot create a fresh penalty for an expired game', () => {
  const db = database(), now = Date.now();
  applyRankedAbandonment(db, 'a', 'recent-1', now - 2000);
  applyRankedAbandonment(db, 'a', 'recent-2', now - 1000);
  applyRankedAbandonment(db, 'a', 'earlier', now - 3000);
  const conduct = db.get('a', 'ranked_conduct');
  assert.deepEqual(conduct.incidents.map(event => event.at), [now - 3000, now - 2000, now - 1000]);
  assert.equal(conduct.cooldownUntil, now - 1000 + 3600000);
  applyRankedAbandonment(db, 'a', 'expired', now - 8 * 86400000);
  assert.deepEqual(db.get('a', 'ranked_conduct'), conduct);
});

test('qualification activity uses actual match completion time through delayed and out-of-order commits', () => {
  const db = database(), now = Date.now();
  applyRankedResult(db, logger, 'recent-game', 'science', pair({ completedAt: now - 1000 }), policy('global'));
  applyRankedResult(db, logger, 'late-old-game', 'science', pair({ completedAt: now - 86400000 }), policy('global'));
  const qualification = db.get('a', 'global_mmr').qualification;
  assert.equal(qualification.games, 2);
  assert.equal(qualification.lastPlayedAt, now - 1000);
});

test('a committed legacy rating receipt still replays after unrelated stored data becomes invalid', () => {
  const db = database();
  const committed = applyRankedResult(db, logger, 'legacy', 'science', pair());
  db.put('a', 'global_mmr', { mmr: null });
  const before = db.version;
  assert.deepEqual(applyRankedResult(db, logger, 'legacy', 'science', pair()), committed);
  assert.equal(db.version, before);
});
