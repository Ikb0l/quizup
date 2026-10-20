const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const build = process.env.RANKED_PREFERENCE_BUILD || path.resolve(__dirname, '../../build/main');
const { applyRankedResult } = require(path.join(build, 'mmr.js'));
const { numericRangePattern } = require(path.join(build, 'matchmaker.js'));
const { RECENT_RANKED_OPPONENTS_KEY: key, RECENT_RANKED_OPPONENT_WINDOW_MS: windowMs,
  recordRecentRankedOpponent, normalizeRecentRankedOpponents, freshOpponentUuidPattern,
  augmentOpponentPreference } = require(path.join(build, 'opponent-preference.js'));
const ids = Array.from({ length: 6 }, (_, i) => '00000000-0000-4000-8000-' + String(i + 1).padStart(12, '0'));
const logger = { warn() {}, info() {}, error() {}, debug() {} };

class Store {
  constructor() { this.rows = new Map(); this.writes = []; this.counter = 0; }
  rowId(row) { return [row.collection, row.userId, row.key].join(':'); }
  storageRead(reads) { return reads.map(read => this.rows.get(this.rowId(read))).filter(Boolean).map(row => JSON.parse(JSON.stringify(row))); }
  storageWrite(writes) {
    for (const row of writes) {
      const old = this.rows.get(this.rowId(row));
      if (row.version === '*' ? !!old : row.version && row.version !== old?.version) throw Error('version conflict');
    }
    this.writes.push(JSON.parse(JSON.stringify(writes)));
    for (const row of writes) this.rows.set(this.rowId(row), { ...row, version: String(++this.counter) });
    return [];
  }
  sqlQuery() { return []; }
  sqlExec() { return { rowsAffected: 1 }; }
  leaderboardRecordWrite() {}
  accountGetId(userId) { return { user: { displayName: userId, username: userId } }; }
  value(userId, rowKey = key, collection = 'player_data') { return this.rows.get(this.rowId({ collection, userId, key: rowKey }))?.value; }
  history(userId, value) { this.rows.set(this.rowId({ collection: 'player_data', userId, key }), { collection: 'player_data', userId, key, version: 'seed', value }); }
}

function participants(now, ordinaryRanked = true, score = 1) {
  return [0, 1].map(i => ({ userId: ids[i], score: i ? 1 - score : score, delta: 30,
    categoryMmr: 1000, globalMmr: 1000, completedAt: now, ordinaryRanked }));
}
function preferenceInput(overrides = {}) {
  return { userId: ids[0], mode: 'global', globalMmr: 1000, topics: [{ index: 2, mmr: 1000 }],
    query: '+properties.scope:global properties.global_band:/r(975|1000|1025)w100/^3',
    stringProperties: { scope: 'global', account_id: ids[0] }, numericProperties: { mmr: 1000 },
    rangePattern: numericRangePattern, now: 2000000, ...overrides };
}
function shouldPattern(result) { return new RegExp('^' + result.query.match(/properties\.opponent_band:\/(.*)\/\^0\.5$/)[1] + '$'); }

test('history is unique, bounded and sorted by original completion rather than receipt order', () => {
  const now = 3000000;
  let value = null;
  for (const [index, at] of [[1, now - 100], [2, now - 80], [3, now - 60], [4, now - 40]]) value = recordRecentRankedOpponent(value, ids[index], at, now);
  assert.deepEqual(value.opponents.map(row => row.userId), [ids[4], ids[3], ids[2]]);
  value = recordRecentRankedOpponent(value, ids[3], now - 500, now);
  assert.deepEqual(value.opponents.map(row => row.userId), [ids[4], ids[3], ids[2]]);
  assert.equal(value.opponents[1].completedAt, now - 60);
  value = recordRecentRankedOpponent(value, ids[1], now - windowMs, now);
  assert.equal(value.opponents.some(row => row.userId === ids[1]), false);
  assert.deepEqual(normalizeRecentRankedOpponents(value, now + windowMs), { version: 1, opponents: [] });
});

test('corrupt optional histories fall back to an empty history', () => {
  for (const value of [null, {}, { version: 2, opponents: [] }, { version: 1, opponents: new Array(4).fill({ userId: ids[1], completedAt: 100 }) },
    { version: 1, opponents: [{ userId: 'injected/uuid', completedAt: 100 }] }, { version: 1, opponents: [{ userId: ids[1], completedAt: 3000000 }] }]) {
    assert.deepEqual(normalizeRecentRankedOpponents(value, 2000000), { version: 1, opponents: [] });
  }
});

test('UUID complement excludes only the bounded recent identities without negative lookahead', () => {
  const recent = [ids[1], 'f1234567-1234-4123-8123-123456789abc', '01234567-1234-4123-8123-123456789abc'];
  const pattern = freshOpponentUuidPattern(recent), re = new RegExp('^' + pattern + '$');
  assert.equal(pattern.includes('(?!'), false);
  for (const id of recent) assert.equal(re.test(id), false);
  for (const id of ids.filter(id => !recent.includes(id))) assert.equal(re.test(id), true);
  for (const id of recent) for (let i = 0; i < id.length; i++) {
    if (id[i] === '-') continue;
    const varied = id.slice(0, i) + (id[i] === '0' ? '1' : '0') + id.slice(i + 1);
    if (!recent.includes(varied)) assert.equal(re.test(varied), true, varied);
  }
  assert.equal(freshOpponentUuidPattern(['bad']), null);
  assert.equal(freshOpponentUuidPattern([...ids]), null);
});

test('global freshness is SHOULD-only and limited to the existing inclusive 25-point band', () => {
  const nk = new Store(), input = preferenceInput();
  nk.history(ids[0], { version: 1, opponents: [{ userId: ids[1], completedAt: input.now - 10 }] });
  const result = augmentOpponentPreference(nk, logger, input), re = shouldPattern(result);
  assert.equal(result.applied, true);
  assert.ok(result.query.startsWith(input.query + ' properties.opponent_band:'));
  assert.equal(result.stringProperties.opponent_band, 'r1000u' + ids[0]);
  assert.equal(JSON.stringify(result.stringProperties).includes(ids[1]), false);
  for (const mmr of [975, 1000, 1025]) {
    assert.equal(re.test('r' + mmr + 'u' + ids[2]), true);
    assert.equal(re.test('r' + mmr + 'u' + ids[1]), false);
  }
  for (const mmr of [974, 1026, 1100]) assert.equal(re.test('r' + mmr + 'u' + ids[2]), false);
});

test('topic freshness uses selected topic ratings and never global or other topic ratings', () => {
  const nk = new Store(), input = preferenceInput({ mode: 'topic', globalMmr: 4000,
    topics: [{ index: 2, mmr: 1000 }, { index: 3, mmr: 2000 }], query: '+properties.scope:topic existing_proximity^3' });
  nk.history(ids[0], { version: 1, opponents: [{ userId: ids[1], completedAt: input.now - 10 }] });
  const result = augmentOpponentPreference(nk, logger, input), re = shouldPattern(result);
  assert.equal(re.test('|t2r1000u' + ids[2] + '|'), true);
  assert.equal(re.test('|t3r1975u' + ids[2] + '|'), true);
  assert.equal(re.test('|t2r1026u' + ids[2] + '|'), false);
  assert.equal(re.test('|t4r1000u' + ids[2] + '|'), false);
  assert.equal(re.test('|t2r1000u' + ids[1] + '|'), false);
});

test('missing/read-failed/malformed histories and query/property budgets preserve existing matching', () => {
  const input = preferenceInput(), nk = new Store();
  assert.equal(augmentOpponentPreference(nk, logger, input).query, input.query);
  nk.history(ids[0], { version: 1, opponents: [{ userId: ids[1], completedAt: input.now - 10 }] });
  const budget = augmentOpponentPreference(nk, logger, { ...input, maxQueryLength: input.query.length });
  assert.equal(budget.query, input.query);
  assert.equal(budget.applied, false);
  assert.deepEqual(augmentOpponentPreference(nk, logger, { ...input, maxPropertiesLength: 1 }).stringProperties, input.stringProperties);
  nk.storageRead = () => { throw Error('storage unavailable'); };
  const failed = augmentOpponentPreference(nk, logger, input);
  assert.equal(failed.query, input.query);
  assert.equal(failed.applied, false);
  assert.equal(failed.stringProperties.opponent_band, 'r1000u' + ids[0]);
  assert.deepEqual(augmentOpponentPreference(nk, logger, { ...input, mode: 'learning' }), { query: input.query, stringProperties: input.stringProperties, applied: false });
});

test('many-topic preferences share one UUID complement and preserve every selected rating band', () => {
  const nk = new Store(), input = preferenceInput({ mode: 'topic', topics: Array.from({ length: 64 }, (_, index) => ({ index, mmr: index * 131 + 25 })) });
  nk.history(ids[0], { version: 1, opponents: ids.slice(1, 4).map(userId => ({ userId, completedAt: input.now - 10 })) });
  const result = augmentOpponentPreference(nk, logger, input), re = shouldPattern(result);
  assert.equal(result.applied, true);
  for (const topic of input.topics) {
    for (const offset of [-25, 0, 25]) assert.equal(re.test('|t' + topic.index + 'r' + (topic.mmr + offset) + 'u' + ids[4] + '|'), true);
    for (const userId of ids.slice(1, 4)) assert.equal(re.test('|t' + topic.index + 'r' + topic.mmr + 'u' + userId + '|'), false);
    assert.equal(re.test('|t' + topic.index + 'r' + (topic.mmr + 26) + 'u' + ids[4] + '|'), false);
  }
  assert.equal(re.test('|t100r1000u' + ids[4] + '|'), false);
  assert.ok(result.query.length < 12000);
});

test('optional native-engine budgets fall back without changing admission or publishing history', () => {
  const nk = new Store(), input = preferenceInput({ mode: 'topic' });
  nk.history(ids[0], { version: 1, opponents: [{ userId: ids[1], completedAt: input.now - 10 }] });
  const oversized = augmentOpponentPreference(nk, logger, { ...input, rangePattern: () => '1'.repeat(12000) });
  nk.storageRead = () => { throw Error('Over-budget topic selections must not read history'); };
  const many = augmentOpponentPreference(nk, logger, { ...input, topics: Array.from({ length: 65 }, (_, index) => ({ index, mmr: 1000 })) });
  for (const result of [oversized, many]) {
    assert.equal(result.query, input.query);
    assert.equal(result.applied, false);
    assert.ok(result.stringProperties.opponent_band.includes(ids[0]));
    assert.equal(JSON.stringify(result.stringProperties).includes(ids[1]), false);
  }
});

test('paired rating effects write private histories and receipts in one transaction, including draws', () => {
  for (const score of [0, 0.5, 1]) {
    const nk = new Store(), now = Date.now() - 100;
    const results = applyRankedResult(nk, logger, 'paired-' + score, 'science', participants(now, true, score));
    assert.equal(nk.writes.length, 1);
    for (const i of [0, 1]) {
      const row = nk.rows.get(nk.rowId({ collection: 'player_data', userId: ids[i], key }));
      assert.equal(row.permissionRead, 0);
      assert.equal(row.permissionWrite, 0);
      assert.deepEqual(row.value.opponents, [{ userId: ids[1 - i], completedAt: now }]);
      assert.equal(results[ids[i]].ordinaryRanked, true);
      assert.equal(results[ids[i]].completedAt, now);
      assert.equal(nk.value(ids[i], 'ranked:paired-' + score, 'effect_receipts').opponentId, ids[1 - i]);
    }
    const committed = nk.counter;
    applyRankedResult(nk, logger, 'paired-' + score, 'science', participants(Date.now(), true, score));
    assert.equal(nk.counter, committed, 'replayed completion does not refresh history');
  }
});

test('late rating settlement preserves history order; unclassified/tournament/unrated inputs stay excluded', () => {
  const nk = new Store(), now = Date.now() - 100;
  nk.history(ids[0], { version: 1, opponents: [{ userId: ids[2], completedAt: now }] });
  applyRankedResult(nk, logger, 'late', 'science', participants(now - 5000));
  assert.deepEqual(nk.value(ids[0]).opponents.map(row => row.userId), [ids[2], ids[1]]);
  for (const ordinaryRanked of [undefined, false]) {
    const excluded = new Store(), input = participants(now, ordinaryRanked);
    input.forEach(row => { row.ordinaryRanked = ordinaryRanked; });
    applyRankedResult(excluded, logger, 'excluded-' + ordinaryRanked, 'science', input);
    assert.equal(excluded.value(ids[0]), undefined);
    assert.equal(excluded.value(ids[1]), undefined);
  }
  const oneSided = new Store(), inputs = participants(now);
  inputs[1].ordinaryRanked = false;
  applyRankedResult(oneSided, logger, 'one-sided', 'science', inputs);
  assert.equal(oneSided.value(ids[0]), undefined);
});

test('lost acknowledgement and version retries never duplicate histories or rating gains', () => {
  const nk = new Store(), write = nk.storageWrite.bind(nk), now = Date.now() - 100;
  let fail = true;
  nk.storageWrite = rows => { const result = write(rows); if (fail) { fail = false; throw Error('lost ack'); } return result; };
  const receipt = applyRankedResult(nk, logger, 'lost-ack', 'science', participants(now));
  assert.equal(receipt[ids[0]].globalChange, 30);
  assert.equal(nk.value(ids[0], 'global_mmr').mmr, 1030);
  assert.deepEqual(nk.value(ids[0]).opponents, [{ userId: ids[1], completedAt: now }]);
  assert.equal(nk.writes.length, 1);
});

test('settlement records played forfeits and draws but excludes unstarted and nonordinary modes', () => {
  const { endMatch } = require(path.join(build, 'match-helpers.js'));
  const { resolveMatchRatingPolicyFromCategories } = require(path.join(build, 'rating-policy.js'));
  function state(overrides = {}) {
    return { phase: 'question', category: 'science', matchId: 'history-settlement', tickRate: 10,
      questionStartTick: 0, matchStartTick: 0, timePerQuestionMs: 15000, currentQuestionIndex: 0,
      questionsAsked: 1, revealedQuestionCount: 1,
      ratingPolicy: resolveMatchRatingPolicyFromCategories({ science: { id: 'science', ratingPolicy: 'global' } }, 'science', 'ranked'),
      questions: [{ id: 'q1', questionText: 'Fixture', options: ['Correct', 'Wrong'], correctIndex: 0 }],
      players: Object.fromEntries(ids.slice(0, 2).map((id, i) => [id, { oderId: id, username: id,
        score: i ? 0 : 100, mmr: 1000, globalMmr: 1000, rd: 50, globalRd: 50,
        volatility: 0.06, globalVolatility: 0.06, answers: [{ questionIndex: 0, answerIndex: i, correct: !i, timeMs: 1000 }],
        streak: i ? 0 : 1, answeredCurrent: true, connected: true }])), ...overrides };
  }
  const dispatcher = { broadcastMessage() {} };
  for (const scenario of ['completed', 'draw', 'forfeit', 'surrender', 'unstarted', 'cancelled', 'tournament', 'challenge', 'rematch', 'practice', 'learning', 'bot']) {
    const nk = new Store(), match = state({ matchId: 'history-settlement-' + scenario });
    let reason;
    if (scenario === 'draw') match.players[ids[1]].score = match.players[ids[0]].score;
    if (scenario === 'forfeit' || scenario === 'surrender') reason = scenario;
    if (scenario === 'unstarted') { match.questionsAsked = match.revealedQuestionCount = 0; reason = 'forfeit'; }
    if (scenario === 'cancelled') reason = 'terminated';
    if (scenario === 'tournament') match.isTournament = true;
    if (scenario === 'challenge') match.isChallenge = true;
    if (scenario === 'rematch') match.isRematch = true;
    if (scenario === 'practice') match.practiceMode = true;
    if (scenario === 'learning') match.ratingPolicy = resolveMatchRatingPolicyFromCategories({ science: { id: 'science', ratingPolicy: 'learning' } }, 'science', 'ranked');
    if (scenario === 'bot') { match.botMatch = true; match.players[ids[1]].isBot = true; }
    endMatch(match, 150, dispatcher, nk, logger, reason === 'forfeit' || reason === 'surrender' ? ids[0] : undefined, reason);
    const expected = ['completed', 'draw', 'forfeit', 'surrender'].includes(scenario);
    for (const [index, id] of ids.slice(0, 2).entries()) {
      if (expected) {
        assert.deepEqual(nk.value(id).opponents, [{ userId: ids[1 - index], completedAt: match.completedAtMs }], scenario);
        assert.equal(match.lastMatchEnd.mmrChanges[id].ordinaryRanked, true);
        if (reason) assert.equal(match.lastMatchEnd.mmrChanges[id].qualifying, false, 'played forfeits need not be qualifying to affect variety');
      } else assert.equal(nk.value(id), undefined, scenario);
    }
  }
});
