const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const selection = require('../../build/main/question-selection.js');
const { selectCatalogueQuestions, releaseMatchQuestionCatalogue, QUESTION_CATALOGUE } = require('../../build/main/question-catalogue.js');
const { randomizeOptionsForQuestion, updateRecentQuestions } = require('../../build/main/match-helpers.js');
const { rewardItemFingerprint } = require('../../build/main/progression/sources.js');
const logger = { debug() {}, info() {}, warn() {}, error() {} };
const hash = s => crypto.createHash('sha256').update(s).digest('hex');
const nk = { sha256Hash: hash };
const bank = (n, start = 0) => Array.from({ length: n }, (_, i) => ({ id: `q${i + start}`, questionText: `Question ${i + start}`,
  options: ['Alpha', 'Beta'], correctIndex: 0, difficulty: ['easy', 'medium', 'hard'][i % 3] }));
const context = (players = {}, policy = {}) => ({ policy: selection.normalizeSelectionPolicy(policy), history: { players, degraded: false } });
const exposure = (q, at) => ({ id: q.id, key: selection.playableQuestionIdentity(q, nk), at });
function seed(t, value = 73) { t.mock.method(Math, 'random', () => ((value = (value * 1664525 + 1013904223) >>> 0) / 4294967296)); }
function storage() {
  const data = new Map(); let calls = 0, writes = 0;
  const key = r => `${r.userId}:${r.collection}:${r.key}`;
  return { sha256Hash: hash, data, calls: () => calls, writes: () => writes,
    put(userId, name, value) { data.set(key({ userId, collection: 'player_data', key: name }), { userId, collection: 'player_data', key: name, value, version: '1' }); },
    storageRead(reads) { calls++; return reads.map(r => data.get(key(r))).filter(Boolean).map(r => structuredClone(r)); },
    storageWrite(records) {
      writes++;
      records.forEach(r => { const old = data.get(key(r)); if (r.version === '*' ? !!old : old?.version !== r.version) throw Error('conflict'); });
      records.forEach(r => data.set(key(r), { ...r, value: structuredClone(r.value), version: String(Number(data.get(key(r))?.version || 0) + 1) }));
    },
  };
}

test('two-player history is batched, symmetric, and does not truncate the second player', () => {
  const store = storage(), questions = bank(200);
  store.put('a', 'question_history:topic', { items: questions.slice(0, 80).map(q => exposure(q, 100)) });
  store.put('b', 'question_history:topic', { items: questions.slice(80, 160).map(q => exposure(q, 200)) });
  const history = selection.readSelectionHistory(store, logger, ['a', 'b'], 'topic', 15, context().policy);
  assert.equal(store.calls(), 1); assert.equal(history.players.a.length, 80); assert.equal(history.players.b.length, 80);
  const ctx = { ...context(), history };
  const result = selection.selectFairQuestions(questions, 30, nk, ctx);
  assert.ok(result.every(q => Number(q.id.slice(1)) >= 160)); assert.equal(ctx.diagnostics.repeated, 0);
});

test('legacy histories remain usable and read failures are visible or explicitly rejected', () => {
  const store = storage(); store.put('a', 'recent_questions', { topic: ['old-1', 'old-2'] });
  const value = selection.readSelectionHistory(store, logger, ['a'], 'topic', 15, context().policy);
  assert.deepEqual(value.players.a.map(e => e.id), ['old-1', 'old-2']);
  const broken = { storageRead() { throw Error('offline'); } };
  assert.equal(selection.readSelectionHistory(broken, logger, ['a', 'b'], 'topic', 15, context().policy).degraded, true);
  assert.throws(() => selection.readSelectionHistory(broken, logger, ['a'], 'topic', 15, context({}, { historyFailure: 'reject' }).policy), /temporarily unavailable/);
});

test('content identity respects case, images and passage but ignores explanation and shuffled choice order', () => {
  const q = bank(1)[0];
  assert.equal(selection.playableQuestionIdentity(q, nk), selection.playableQuestionIdentity({ ...q, options: ['Beta', 'Alpha'], correctIndex: 1, explanation: 'new' }, nk));
  for (const patch of [{ questionText: q.questionText.toLowerCase() }, { passageText: 'A passage' }, { image: { id: 'picture', alt: 'Map' } }, { optionOrder: 'fixed' }])
    assert.notEqual(selection.playableQuestionIdentity(q, nk), selection.playableQuestionIdentity({ ...q, ...patch }, nk));
  const ctx = context();
  const picked = selection.selectFairQuestions([q, { ...q, id: 'duplicate' }], 2, nk, ctx);
  assert.equal(picked.length, 1); assert.equal(ctx.diagnostics.reason, 'insufficient_unique_content');
});

test('returning from legacy selection merges its history and preserves it through completion', t => {
  let now = 1000; t.mock.method(Date, 'now', () => now);
  const store = storage(), questions = bank(4), policy = context().policy;
  store.put('a', 'question_history:topic', { items: [exposure(questions[0], 100)] });
  store.put('a', 'recent_questions', { topic: ['q0'] });
  updateRecentQuestions(store, logger, 'a', 'topic', ['q1', 'q2'], 'legacy-game');
  let history = selection.readSelectionHistory(store, logger, ['a'], 'topic', 15, policy);
  assert.deepEqual(history.players.a.map(e => e.id), ['q1', 'q2', 'q0']);
  assert.equal(history.players.a.find(e => e.id === 'q0').key, exposure(questions[0], 100).key);
  const ctx = { policy, history };
  assert.deepEqual(selection.selectFairQuestions(questions, 1, nk, ctx).map(q => q.id), ['q3']);
  const state = { matchId: 'return-to-fair', category: 'topic', questionsPerMatch: 15, selectionPolicy: policy,
    players: { a: { connected: true } }, questions: [questions[3]], currentQuestionIndex: 0 };
  selection.reserveQuestionHistory(store, state, [questions[3]]);
  now = 2000;
  history = selection.readSelectionHistory(store, logger, ['a'], 'topic', 15, policy);
  assert.equal(history.players.a.find(e => e.id === 'q1').at, 999, 'Repeated reads must not refresh imported legacy timestamps');
  selection.markQuestionExposure(state); selection.persistQuestionExposure(store, state, 'a');
  const saved = store.data.get('a:player_data:question_history:topic').value;
  assert.deepEqual(saved.items.map(e => e.id), ['q3', 'q1', 'q2', 'q0']);
  assert.deepEqual(saved.legacyIds, ['q3', 'q1', 'q2', 'q0']);
  now = 3000;
  updateRecentQuestions(store, logger, 'a', 'topic', ['q0'], 'second-legacy-game');
  assert.equal(selection.readSelectionHistory(store, logger, ['a'], 'topic', 15, policy).players.a[0].id, 'q0');
});

test('a late fair completion merges newly written legacy history without clearing newer reservations', () => {
  const store = storage(), q = bank(2), policy = context().policy;
  store.put('a', 'question_history:topic', { items: [exposure(q[0], 100)], legacyIds: ['q0'], pending: { matchId: 'newer', items: [], expiresAt: Date.now() + 60000 } });
  store.put('a', 'recent_questions', { topic: ['legacy-new', 'q0'] });
  selection.persistQuestionExposure(store, { matchId: 'late', category: 'topic', selectionPolicy: policy, questionsPerMatch: 15,
    questions: [q[1]], questionExposures: { a: { 0: 200 } } }, 'a');
  const saved = store.data.get('a:player_data:question_history:topic').value;
  assert.equal(saved.pending.matchId, 'newer');
  assert.equal(saved.items[0].id, 'legacy-new');
  assert.deepEqual(new Set(saved.items.map(e => e.id)), new Set(['q0', 'q1', 'legacy-new']));
});

test('fresh questions beat difficulty quota shortages and easy does not receive a fixed fallback preference', t => {
  seed(t);
  const questions = bank(300).map((q, i) => ({ ...q, difficulty: i < 150 ? 'easy' : 'medium' }));
  const ctx = context(); const result = selection.selectFairQuestions(questions, 15, nk, ctx);
  assert.equal(result.length, 15); assert.equal(ctx.diagnostics.reason, 'difficulty_shortage');
  let easy = 0, medium = 0;
  for (let i = 0; i < 400; i++) { const c = context(); selection.selectFairQuestions(questions, 15, nk, c); easy += c.diagnostics.actual[0] - 4; medium += c.diagnostics.actual[1] - 7; }
  assert.ok(easy > 400 && medium > 400, `fallback split ${easy}/${medium}`);
});

test('difficulty weights are exact when all buckets have enough fresh content', t => {
  seed(t); const ctx = context(); const result = selection.selectFairQuestions(bank(120), 15, nk, ctx);
  assert.equal(result.length, 15); assert.deepEqual(ctx.diagnostics.actual, [4, 7, 4]);
});

test('oldest necessary reuse is symmetric under player swap', t => {
  seed(t); const questions = bank(20).map(q => ({ ...q, difficulty: 'medium' }));
  const a = questions.slice(0, 10).map((q, i) => exposure(q, 100 + i));
  const b = questions.slice(10).map((q, i) => exposure(q, 200 + i));
  for (const players of [{ a, b }, { b, a }]) {
    const ctx = context(players); const picked = selection.selectFairQuestions(questions, 5, nk, ctx);
    assert.deepEqual(picked.map(q => q.id).sort(), questions.slice(0, 5).map(q => q.id).sort());
    assert.equal(ctx.diagnostics.repeated, 5);
  }
});

test('new IDs cannot bypass history for identical playable content', () => {
  const q = bank(1)[0], ctx = context({ a: [exposure(q, 100)] });
  selection.selectFairQuestions([{ ...q, id: 'new-id' }], 1, nk, ctx);
  assert.equal(ctx.diagnostics.repeated, 1);
});

test('families are spaced when possible and relaxed explicitly when the bank is small', () => {
  const questions = bank(30).map((q, i) => ({ ...q, familyKey: `family-${i % 15}` }));
  const ctx = context(), picked = selection.selectFairQuestions(questions, 15, nk, ctx);
  assert.equal(new Set(picked.map(q => q.familyKey)).size, 15);
  const small = context(); assert.equal(selection.selectFairQuestions(questions.slice(0, 20), 20, nk, small).length, 20);
  assert.equal(small.diagnostics.familyRelaxations, 5);
});

test('fixed choice order and correct answer survive without mutating the cache', () => {
  const q = { ...bank(1)[0], optionOrder: 'fixed' }, copy = randomizeOptionsForQuestion(q);
  assert.deepEqual(copy.options, q.options); assert.equal(copy.correctIndex, q.correctIndex); assert.notEqual(copy.options, q.options);
  const before = JSON.stringify(q); randomizeOptionsForQuestion({ ...q, optionOrder: 'shuffle' }); assert.equal(JSON.stringify(q), before);
});

test('family labels that match object property names are treated as ordinary labels', () => {
  const ctx = context(), questions = bank(3).map((q, i) => ({ ...q, familyKey: ['constructor', '__proto__', 'toString'][i] }));
  assert.equal(selection.selectFairQuestions(questions, 3, nk, ctx).length, 3);
  assert.equal(ctx.diagnostics.familyRelaxations, 0);
});

test('reservations cover interrupted games but only delivered questions become confirmed history', () => {
  const store = storage(), questions = bank(30), state = { matchId: 'match-a', category: 'topic', questionsPerMatch: 15,
    selectionPolicy: context().policy, questions: questions.slice(0, 15), players: { a: { connected: true }, b: { connected: false } }, currentQuestionIndex: 0 };
  selection.reserveQuestionHistory(store, state, questions);
  assert.equal(selection.readSelectionHistory(store, logger, ['a'], 'topic', 15, state.selectionPolicy).players.a.length, 30);
  selection.markQuestionExposure(state); state.currentQuestionIndex = 1; selection.markQuestionExposure(state, 'b');
  selection.persistQuestionExposure(store, state, 'a'); selection.persistQuestionExposure(store, state, 'b');
  const after = selection.readSelectionHistory(store, logger, ['a', 'b'], 'topic', 15, state.selectionPolicy);
  assert.deepEqual(after.players.a.map(e => e.id), ['q0']); assert.deepEqual(after.players.b.map(e => e.id), ['q1']);
  const count = store.writes(); selection.persistQuestionExposure(store, state, 'a'); assert.equal(store.writes(), count);
});

test('late completion does not clear a newer reservation or overwrite newer exposure time', () => {
  const store = storage(), q = bank(1)[0];
  store.put('a', 'question_history:topic', { items: [exposure(q, 200)], pending: { matchId: 'new', expiresAt: Date.now() + 60000, items: [], at: Date.now() } });
  const state = { matchId: 'old', category: 'topic', questionsPerMatch: 15, selectionPolicy: context().policy,
    questions: [q], questionExposures: { a: { 0: 100 } } };
  selection.persistQuestionExposure(store, state, 'a');
  const value = store.data.get('a:player_data:question_history:topic').value;
  assert.equal(value.items[0].at, 200); assert.equal(value.pending.matchId, 'new');
});

test('first exposure survives Nakama state maps that copy newly assigned objects', () => {
  const copied = new Proxy({}, { set(target, key, value) { target[key] = structuredClone(value); return true; } });
  const state = { selectionPolicy: context().policy, questions: bank(2), currentQuestionIndex: 0,
    players: { a: { connected: true }, b: { connected: true } }, questionExposures: copied };
  selection.markQuestionExposure(state);
  assert.ok(copied.a[0] > 0); assert.ok(copied.b[0] > 0);
  const first = copied.a[0]; selection.markQuestionExposure(state, 'a');
  assert.equal(copied.a[0], first);
});

test('history upgrade and a cancelled first game preserve legacy exclusions', () => {
  const store = storage(); store.put('a', 'recent_questions', { topic: ['legacy-a', 'legacy-b'] });
  const state = { matchId: 'cancelled', category: 'topic', questionsPerMatch: 15, selectionPolicy: context().policy,
    questions: [], questionExposures: {} };
  selection.persistQuestionExposure(store, state, 'a');
  assert.deepEqual(selection.readSelectionHistory(store, logger, ['a'], 'topic', 15, state.selectionPolicy).players.a.map(e => e.id), ['legacy-a', 'legacy-b']);
});

test('new image reward identities differ while text-only hashes keep compatibility', () => {
  const q = bank(1)[0];
  assert.equal(rewardItemFingerprint(q, nk), hash(JSON.stringify({ text: q.questionText, passage: '', type: 'mcq', options: ['Alpha', 'Beta'], answer: 'Alpha' })));
  assert.notEqual(rewardItemFingerprint({ ...q, image: { id: 'a' } }, nk), rewardItemFingerprint({ ...q, image: { id: 'b' } }, nk));
});

test('catalogue reaches questions beyond the old 1000 limit and fetches only selected bodies', t => {
  seed(t); Object.freeze(QUESTION_CATALOGUE); Object.keys(QUESTION_CATALOGUE.topics).forEach(k => delete QUESTION_CATALOGUE.topics[k]); Object.keys(QUESTION_CATALOGUE.content).forEach(k => delete QUESTION_CATALOGUE.content[k]); QUESTION_CATALOGUE.stats.bytes = 0;
  const questions = bank(1600).map(q => ({ ...q, selectionKey: `key-${q.id}`, revision: 1 }));
  let fetched = 0;
  const runtime = { ...nk, sqlQuery(sql, params) {
    if (sql.includes('question_bank_revisions')) return [{ revision: 1 }];
    if (sql.includes('SELECT id,difficulty')) return questions.map(q => ({ id: q.id, difficulty: q.difficulty, selection_key: q.selectionKey, revision: 1 }));
    if (sql.includes('reserve_public_questions')) return params[0].map(id => ({ id }));
    if (sql.includes('public_question_catalogue(ARRAY[$2]::text[],$1::uuid[])')) { fetched += params[0].length; return questions.filter(q => params[0].includes(q.id)).map(q => ({ id: q.id, category: 'topic', difficulty: q.difficulty,
      selection_key: q.selectionKey, revision: 1, question_text: q.questionText, options: q.options, correct_index: q.correctIndex })); }
    throw Error(sql);
  } };
  const ctx = context({ a: questions.slice(0, 1100).map(q => exposure(q, 100)) });
  const selected = selectCatalogueQuestions('topic', 30, runtime, logger, ctx);
  assert.equal(selected.length, 30); assert.ok(selected.every(q => Number(q.id.slice(1)) >= 1100)); assert.equal(fetched, 30);
  assert.equal(ctx.diagnostics.bankRevision, '1');
  releaseMatchQuestionCatalogue('topic');
  assert.equal(QUESTION_CATALOGUE.topics.topic, undefined); assert.equal(QUESTION_CATALOGUE.stats.bytes, 0);
  assert.equal(Object.keys(QUESTION_CATALOGUE.content).length, 0);
  assert.equal(selected.length, 30); assert.ok(selected.every(q => q.options.length === 2));
});

test('publication changing during catalogue selection retries instead of mixing revisions', () => {
  Object.keys(QUESTION_CATALOGUE.topics).forEach(k => delete QUESTION_CATALOGUE.topics[k]); Object.keys(QUESTION_CATALOGUE.content).forEach(k => delete QUESTION_CATALOGUE.content[k]); QUESTION_CATALOGUE.stats.bytes = 0;
  let revision = 1, bodies = 0;
  const runtime = { ...nk, sqlQuery(sql) {
    if (sql.includes('question_bank_revisions')) return [{ revision }];
    if (sql.includes('SELECT id,difficulty')) return [{ id: 'q', difficulty: 'easy', selection_key: 'key', revision }];
    if (sql.includes('reserve_public_questions')) return [{ id: 'q' }];
    bodies++; revision = 2;
    return [{ id: 'q', category: 'topic', question_text: 'Updated question', options: ['Yes','No'], correct_index: 0, selection_key: 'key', revision: 2 }];
  } };
  const selected = selectCatalogueQuestions('topic', 1, runtime, logger, context());
  assert.equal(bodies, 2); assert.equal(selected[0].revision, 2);
});

test('policy validation rejects unsafe limits and invalid weights', () => {
  for (const value of [{ version: 3 }, { historyGames: 0 }, { maxHistoryQuestions: 100000 }, { difficultyWeights: [0,0,0] }, { historyFailure: 'ignore' }])
    assert.throws(() => selection.normalizeSelectionPolicy(value));
});
