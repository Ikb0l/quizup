import { getDbConfig } from './config';
import { applyStorageEffects } from './storage-effects';

export interface QuestionSelectionPolicy {
  version: 1 | 2;
  historyGames: number;
  maxHistoryQuestions: number;
  difficultyWeights: number[];
  shortage: 'fresh_first' | 'difficulty_first';
  historyFailure: 'allow' | 'reject';
}
export interface Exposure { id: string; key: string; family?: string; at: number; }
export interface SelectionHistory {
  players: { [userId: string]: Exposure[] };
  degraded: boolean;
}
export interface SelectionDiagnostics {
  version: number; requested: number; candidates: number; unique: number;
  freshAvailable: number; repeated: number; familyRelaxations: number;
  target: number[]; actual: number[]; historyDegraded: boolean;
  bankRevision?: string; reason?: string;
}
export interface SelectionContext {
  policy: QuestionSelectionPolicy;
  history: SelectionHistory;
  diagnostics?: SelectionDiagnostics;
}

export function normalizeSelectionPolicy(value: any): QuestionSelectionPolicy {
  value = value || {};
  function integer(key: string, fallback: number, min: number, max: number): number {
    var v = value[key] === undefined ? fallback : value[key];
    if (!Number.isInteger(v) || v < min || v > max) throw new Error('Invalid question selection setting: ' + key);
    return v;
  }
  var weights = value.difficultyWeights || [2, 3, 2];
  if (!Array.isArray(weights) || weights.length !== 3 || weights.some(function(n: any) {
    return !Number.isInteger(n) || n < 0 || n > 100;
  }) || weights.reduce(function(a: number, b: number) { return a + b; }, 0) === 0) throw new Error('Invalid difficulty weights');
  if (value.shortage !== undefined && ['fresh_first', 'difficulty_first'].indexOf(value.shortage) < 0) throw new Error('Invalid shortage policy');
  if (value.historyFailure !== undefined && ['allow', 'reject'].indexOf(value.historyFailure) < 0) throw new Error('Invalid history failure policy');
  return { version: integer('version', 2, 1, 2) as 1 | 2,
    historyGames: integer('historyGames', 10, 1, 50), maxHistoryQuestions: integer('maxHistoryQuestions', 1000, 50, 3000),
    difficultyWeights: weights.slice(), shortage: value.shortage || 'fresh_first', historyFailure: value.historyFailure || 'allow' };
}

export function getSelectionPolicy(nk: nkruntime.Nakama, logger: nkruntime.Logger): QuestionSelectionPolicy {
  return normalizeSelectionPolicy(getDbConfig(nk, logger, 'question_selection', { version: 1 }));
}

function clean(value: any): string { return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''; }
export function playableQuestionIdentity(question: any, nk: nkruntime.Nakama): string {
  if (question.selectionKey || question.selection_key) return question.selectionKey || question.selection_key;
  var options = (question.options || []).map(clean);
  var fixed = (question.optionOrder || question.option_order) === 'fixed';
  var image = question.image;
  if (typeof image === 'string') { try { image = JSON.parse(image); } catch (_) { image = null; } }
  var content = JSON.stringify([clean(question.questionText || question.question_text),
    clean(question.passageText || question.passage_text), question.questionType || question.question_type || 'mcq',
    image ? String(image.id || '') : '', image ? clean(image.alt) : '',
    fixed ? options : options.slice().sort(), options[question.correctIndex !== undefined ? question.correctIndex : question.correct_index], fixed]);
  // Production uses database-generated keys. This also supports old frozen pools
  // and isolated runtimes without attaching identity to mutable explanations.
  return 'local:' + (nk.sha256Hash ? nk.sha256Hash(content) : content);
}

export function questionFamily(question: any): string {
  return clean(question.familyKey || question.family_key);
}

export function difficultyTargets(count: number, weights: number[]): number[] {
  var total = weights.reduce(function(a, b) { return a + b; }, 0);
  var easy = Math.round(count * weights[0] / total), hard = Math.round(count * weights[2] / total);
  if (easy + hard > count) hard = count - easy;
  return [easy, count - easy - hard, hard];
}

export function historyKey(category: string): string { return 'question_history:' + category; }

function legacyExposureItems(value: any, category: string, now: number): Exposure[] {
  var list = value && value[category];
  return Array.isArray(list) ? list.filter(function(id: any) { return typeof id === 'string' && !!id; }).slice(0, 50)
    .map(function(id: string, index: number) { return { id: id, key: '', at: now - index - 1 }; }) : [];
}

function mergeExposureItems(items: Exposure[]): Exposure[] {
  var unique: {[key: string]: boolean} = {};
  return items.sort(function(a, b) { return b.at - a.at || a.id.localeCompare(b.id); }).filter(function(e) {
    if (unique['id:' + e.id] || (e.key && unique['key:' + e.key])) return false;
    unique['id:' + e.id] = true; if (e.key) unique['key:' + e.key] = true; return true;
  });
}

function mergeLegacyExposure(value: any, legacy: any, category: string, now: number): Exposure[] {
  var items: Exposure[] = Array.isArray(value.items) ? value.items.filter(function(e: any) {
    return e && typeof e.id === 'string' && typeof e.key === 'string' && Number.isFinite(e.at);
  }) : [];
  var legacyItems = legacyExposureItems(legacy, category, now);
  // Version 1 writes this projection during a selector rollback. A remembered
  // projection lets us import changes once without refreshing old timestamps on
  // every read. Older v2 records can infer their projection from their own items.
  var previous = Array.isArray(value.legacyIds) ? value.legacyIds : items.slice(0, 50).map(function(e) { return e.id; });
  var ids = legacyItems.map(function(e) { return e.id; });
  if (JSON.stringify(ids) === JSON.stringify(previous)) return items;
  var known: {[id: string]: Exposure} = {};
  items.forEach(function(e) { known[e.id] = e; });
  legacyItems = legacyItems.map(function(e) {
    var prior = known[e.id];
    return prior ? { ...prior, at: Math.max(e.at, prior.at) } : e;
  });
  // Legacy records do not contain exposure times. Treat their changed ordered
  // window conservatively as recent while retaining known content identities.
  return mergeExposureItems(legacyItems.concat(items));
}

export function readSelectionHistory(nk: nkruntime.Nakama, logger: nkruntime.Logger,
  playerIds: string[], category: string, questionCount: number, policy: QuestionSelectionPolicy): SelectionHistory {
  var result: SelectionHistory = { players: {}, degraded: false };
  var ids = playerIds.filter(function(id, index) { return playerIds.indexOf(id) === index; });
  if (!ids.length) return result;
  var limit = Math.min(policy.maxHistoryQuestions, Math.max(50, questionCount * policy.historyGames));
  try {
    var requests: nkruntime.StorageReadRequest[] = [];
    ids.forEach(function(id) {
      requests.push({ collection: 'player_data', key: historyKey(category), userId: id });
      requests.push({ collection: 'player_data', key: 'recent_questions', userId: id });
    });
    var records = nk.storageRead(requests), now = Date.now();
    ids.forEach(function(id) {
      var current = records.find(function(r) { return r.userId === id && r.key === historyKey(category); });
      var legacy = records.find(function(r) { return r.userId === id && r.key === 'recent_questions'; });
      var value = current && current.value || {};
      var items = mergeLegacyExposure(value, legacy && legacy.value, category, now).slice(0, limit);
      // A pending game is a temporary reservation, not confirmed exposure.
      // It covers a crash or delayed completion without counting unused reserves
      // as seen. A later completion cannot overwrite a newer reservation.
      var pending = value.pending;
      if (pending && pending.expiresAt > now && Array.isArray(pending.items)) {
        items = pending.items.map(function(e: Exposure) { return { ...e, at: pending.at }; }).concat(items);
      }
      result.players[id] = items;
    });
  } catch (error) {
    result.degraded = true;
    logger.warn('Question history unavailable for ' + category + ': ' + String(error));
    if (policy.historyFailure === 'reject') throw new Error('Question history temporarily unavailable; retry matchmaking');
  }
  return result;
}

export function reserveQuestionHistory(nk: nkruntime.Nakama, state: any, questions: any[]): void {
  if (!state.selectionPolicy || state.selectionPolicy.version !== 2 || state.questionHistoryReserved) return;
  var now = Date.now(), key = historyKey(state.category);
  var items = questions.map(function(q) { return { id: q.id, key: playableQuestionIdentity(q, nk), family: questionFamily(q), at: now }; });
  applyStorageEffects(nk, Object.keys(state.players).filter(function(id) { return !state.players[id].isBot; }).map(function(id) {
    return { userId: id, key: 'question-reserve:' + state.matchId, reads: [key, 'recent_questions'], apply: function(values: any) {
      var value = values[key] || {};
      var limit = Math.min(state.selectionPolicy.maxHistoryQuestions, Math.max(50, state.questionsPerMatch * state.selectionPolicy.historyGames));
      value.items = mergeLegacyExposure(value, values.recent_questions, state.category, now).slice(0, limit);
      value.legacyIds = legacyExposureItems(values.recent_questions, state.category, now).map(function(e) { return e.id; });
      value.pending = { matchId: state.matchId, items: items, at: now,
        expiresAt: now + Math.min(86400000, Math.max(1800000, questions.length * ((state.timePerQuestionMs || 15000) + 15000) + 300000)) };
      return { values: { [key]: value }, permissions: { [key]: 0 }, receipt: { matchId: state.matchId } };
    } };
  }));
  state.questionHistoryReserved = true;
}

export function markQuestionExposure(state: any, userId?: string): void {
  if (!state.selectionPolicy || state.selectionPolicy.version !== 2) return;
  var index = state.currentQuestionIndex, q = (state.questions || [])[index];
  if (!q) return;
  state.questionExposures = state.questionExposures || {};
  Object.keys(state.players || {}).forEach(function(id) {
    var player = state.players[id];
    if (player.isBot || (userId ? id !== userId : !player.connected)) return;
    var exposures = state.questionExposures[id] || {};
    if (!exposures[index]) exposures[index] = Date.now();
    // Nakama can expose state as a Go-backed map: assigning a new object copies
    // it. Populate before assigning so the first exposure survives that copy.
    state.questionExposures[id] = exposures;
  });
}

export function persistQuestionExposure(nk: nkruntime.Nakama, state: any, userId: string): void {
  var policy = state.selectionPolicy as QuestionSelectionPolicy;
  if (!policy || policy.version !== 2) return;
  var key = historyKey(state.category), seen = state.questionExposures && state.questionExposures[userId] || {};
  var items: Exposure[] = Object.keys(seen).map(function(index) {
    var q = state.questions[Number(index)];
    return { id: q.id, key: playableQuestionIdentity(q, nk), family: questionFamily(q), at: seen[index] };
  });
  var limit = Math.min(policy.maxHistoryQuestions, Math.max(50, state.questionsPerMatch * policy.historyGames));
  applyStorageEffects(nk, [{ userId: userId, key: 'question-exposure:' + state.matchId, reads: [key, 'recent_questions'],
    apply: function(values) {
      var value = values[key] || {};
      // Sort before deduplication: an old completion recovered late must never
      // move an older exposure ahead of a newer one.
      value.items = mergeExposureItems(items.concat(mergeLegacyExposure(value, values.recent_questions, state.category, Date.now()))).slice(0, limit);
      if (value.pending && value.pending.matchId === state.matchId) delete value.pending;
      var legacy = values.recent_questions || {};
      legacy[state.category] = value.items.slice(0, 50).map(function(e: Exposure) { return e.id; });
      value.legacyIds = legacy[state.category].slice();
      return { values: { [key]: value, recent_questions: legacy }, permissions: { [key]: 0, recent_questions: 0 }, receipt: { matchId: state.matchId } };
    } }]);
}

export function persistSelectionDiagnostics(nk: nkruntime.Nakama, state: any, mode: string): void {
  if (!state.selectionPolicy || state.selectionPolicy.version !== 2 || !state.questionSelectionDiagnostics) return;
  var keys: string[] = [], facts: any[] = [];
  (state.questions || []).forEach(function(q: any, index: number) {
    var shown = 0, correct = 0, answered = 0, time = 0;
    Object.keys(state.players || {}).forEach(function(id) {
      if (state.players[id].isBot || !state.questionExposures || !state.questionExposures[id] || !state.questionExposures[id][index]) return;
      shown++;
      var answer = (state.players[id].answers || []).find(function(a: any) { return a.questionIndex === index; });
      if (answer && !answer.flagged && Number.isInteger(answer.answerIndex)) {
        answered++; time += Math.max(0, answer.timeMs || 0); if (answer.correct) correct++;
      }
    });
    if (shown) { keys.push(playableQuestionIdentity(q, nk)); facts.push({ id: q.id, revision: q.revision || 1, shown: shown, correct: correct, answered: answered, time: time }); }
  });
  nk.sqlExec(`INSERT INTO question_selection_events(match_id,category,mode,policy,diagnostics,question_keys,created_at)
    VALUES($1,$2,$3,$4::jsonb,$5::jsonb,$6::text[],to_timestamp($7::double precision/1000)) ON CONFLICT(match_id) DO NOTHING`,
    [state.matchId, state.category, mode, JSON.stringify(state.selectionPolicy), JSON.stringify(state.questionSelectionDiagnostics), keys, state.completedAtMs || Date.now()]);
  nk.sqlExec(`WITH receipt AS (INSERT INTO question_revision_analytics_receipts(match_id) VALUES($1)
    ON CONFLICT DO NOTHING RETURNING match_id), facts AS (
    SELECT * FROM jsonb_to_recordset($2::jsonb) AS f(id uuid,revision integer,shown bigint,correct bigint,answered bigint,time bigint))
    INSERT INTO question_revision_analytics(question_id,revision,mode,shown,correct,answered,answer_time_ms)
    SELECT f.id,f.revision,$3,f.shown,f.correct,f.answered,f.time FROM facts f CROSS JOIN receipt ORDER BY f.id,f.revision
    ON CONFLICT(question_id,revision,mode) DO UPDATE SET shown=question_revision_analytics.shown+EXCLUDED.shown,
      correct=question_revision_analytics.correct+EXCLUDED.correct,answered=question_revision_analytics.answered+EXCLUDED.answered,
      answer_time_ms=question_revision_analytics.answer_time_ms+EXCLUDED.answer_time_ms`, [state.matchId, JSON.stringify(facts), mode]);
}

export function selectFairQuestions(all: any[], count: number, nk: nkruntime.Nakama, context: SelectionContext): any[] {
  var byId: {[id: string]: boolean} = {}, byContent: {[key: string]: boolean} = {};
  var recent: {[key: string]: number} = {};
  Object.keys(context.history.players).forEach(function(id) {
    context.history.players[id].forEach(function(e) {
      recent['id:' + e.id] = Math.max(recent['id:' + e.id] || 0, e.at);
      if (e.key) recent['key:' + e.key] = Math.max(recent['key:' + e.key] || 0, e.at);
    });
  });
  var candidates: any[] = [];
  all.forEach(function(q) {
    if (!q || !q.id || byId[q.id]) return;
    byId[q.id] = true;
    var identity = playableQuestionIdentity(q, nk);
    if (byContent[identity]) return;
    byContent[identity] = true;
    candidates.push({ q: q, family: questionFamily(q), at: Math.max(recent['id:' + q.id] || 0, recent['key:' + identity] || 0),
      difficulty: q.difficulty === 'easy' ? 0 : q.difficulty === 'hard' ? 2 : 1 });
  });
  for (var i = candidates.length - 1; i > 0; i--) {
    var j = Math.floor(Math.random() * (i + 1)), temp = candidates[i]; candidates[i] = candidates[j]; candidates[j] = temp;
  }
  // Stable sort retains the random order for equal recency. Input player order
  // never enters the comparison: the latest exposure of either player wins.
  candidates.forEach(function(c, index) { c.randomOrder = index; });
  candidates.sort(function(a, b) { return a.at - b.at || a.randomOrder - b.randomOrder; });
  var target = difficultyTargets(count, context.policy.difficultyWeights), actual = [0, 0, 0];
  var selected: any[] = [], families: {[key: string]: boolean} = Object.create(null), used: {[id: string]: boolean} = {};
  var diagnostics: SelectionDiagnostics = { version: 2, requested: count, candidates: all.length, unique: candidates.length,
    freshAvailable: candidates.filter(function(c) { return !c.at; }).length, repeated: 0, familyRelaxations: 0,
    target: target, actual: actual, historyDegraded: context.history.degraded };
  function take(freshOnly: boolean, quotas: boolean, relaxFamilies: boolean): void {
    candidates.forEach(function(c) {
      if (selected.length >= count || used[c.q.id] || (freshOnly && c.at) || (quotas && actual[c.difficulty] >= target[c.difficulty])) return;
      if (c.family && families[c.family] && !relaxFamilies) return;
      if (c.family && families[c.family]) diagnostics.familyRelaxations++;
      if (c.family) families[c.family] = true;
      used[c.q.id] = true; selected.push(c.q); actual[c.difficulty]++; if (c.at) diagnostics.repeated++;
    });
  }
  take(true, true, false);
  if (context.policy.shortage === 'fresh_first') { take(true, false, false); take(true, false, true); }
  take(false, true, false); take(false, false, false); take(false, false, true);
  if (selected.length < count) diagnostics.reason = 'insufficient_unique_content';
  else if (diagnostics.repeated) diagnostics.reason = 'recent_history_relaxed';
  else if (actual.some(function(n, index) { return n !== target[index]; })) diagnostics.reason = 'difficulty_shortage';
  for (var n = selected.length - 1; n > 0; n--) {
    var k = Math.floor(Math.random() * (n + 1)), item = selected[n]; selected[n] = selected[k]; selected[k] = item;
  }
  context.diagnostics = diagnostics;
  return selected;
}
