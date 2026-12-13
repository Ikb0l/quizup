const test = require('node:test');
const assert = require('node:assert/strict');

const { matchInit } = require('../../build/main/match-handlers.js');
const { CATEGORIES_CACHE_STORE, CONFIG_CACHE_STORE, getQuestionsPerMatchForCategory } = require('../../build/main/config.js');

function createLogger() {
  return {
    info: () => {},
    warn: () => {},
    error: () => {},
    debug: () => {},
  };
}

class MatchInitMockNakama {
  constructor({ categories, config }) {
    this.categories = categories || [];
    this.config = config || new Map();
  }

  sqlQuery(sql, params = []) {
    if (sql.includes('SELECT * FROM categories WHERE is_active = true')) {
      return this.categories;
    }
    if (sql.includes('SELECT config_value FROM game_config WHERE config_key = $1')) {
      const key = params[0];
      if (!this.config.has(key)) return [];
      return [{ config_value: this.config.get(key) }];
    }
    return [];
  }
}

function resetCaches() {
  CONFIG_CACHE_STORE.cache = {};
  CATEGORIES_CACHE_STORE.cache.value = null;
  CATEGORIES_CACHE_STORE.cache.expiresAt = 0;
}

test('cached tournament defaults use current caps and the original topic override', () => {
  resetCaches();
  const nk = new MatchInitMockNakama({
    categories: [
      { id: 'n', category_key: 'science', category_type: 'normal', questions_per_match: null },
      { id: 'v', category_key: 'vocab', category_type: 'vocabulary', questions_per_match: 20 },
      { id: 'p', category_key: 'private', category_type: 'vocabulary', questions_per_match: 7, tournament_only: true },
    ],
  });
  const counts = () => nk.categories.map(topic => getQuestionsPerMatchForCategory(nk, createLogger(), topic.category_key));
  nk.config.set('question_counts', { default_normal: 2, default_vocabulary: 3, max_vocabulary: 5 });
  assert.deepEqual(counts(), [2, 5, 5]);
  nk.config.set('question_counts', { default_normal: 5, default_vocabulary: 6, max_vocabulary: 8 });
  assert.deepEqual(counts(), [5, 8, 7]);
});

test('matchInit prefers per-category questions_per_match override when present', () => {
  resetCaches();
  const nk = new MatchInitMockNakama({
    categories: [
      {
        id: 'cat_vocab',
        category_key: 'vocab_master',
        name: 'Vocabulary Master',
        description: '',
        icon: '',
        icon_url: '',
        parent_id: null,
        category_type: 'vocabulary',
        is_active: true,
        min_questions_required: 10,
        questions_per_match: 120,
        time_per_question: 15,
        display_order: 1,
      },
    ],
    config: new Map([
      ['question_counts', { default: 7, default_normal: 7, default_vocabulary: 80, max_normal: 50, max_vocabulary: 300 }],
      ['time_per_question_ms', 15000],
    ]),
  });
  const logger = createLogger();

  const initResult = matchInit({ matchId: 'm1' }, logger, nk, { category: 'vocab_master' });

  assert.equal(initResult.state.category, 'vocab_master');
  assert.equal(initResult.state.questionsPerMatch, 120);
});

test('matchInit falls back to category-type global default when override is null', () => {
  resetCaches();
  const nk = new MatchInitMockNakama({
    categories: [
      {
        id: 'cat_vocab',
        category_key: 'vocab_speed',
        name: 'Vocabulary Speed',
        description: '',
        icon: '',
        icon_url: '',
        parent_id: null,
        category_type: 'vocabulary',
        is_active: true,
        min_questions_required: 10,
        questions_per_match: null,
        time_per_question: 15,
        display_order: 1,
      },
    ],
    config: new Map([
      ['question_counts', { default: 7, default_normal: 7, default_vocabulary: 64, max_normal: 50, max_vocabulary: 300 }],
      ['time_per_question_ms', 15000],
    ]),
  });
  const logger = createLogger();

  const initResult = matchInit({ matchId: 'm2' }, logger, nk, { category: 'vocab_speed' });

  assert.equal(initResult.state.category, 'vocab_speed');
  assert.equal(initResult.state.questionsPerMatch, 64);
});

for (const inherited of [undefined, true, false]) {
  test(`answer timing preserves global inheritance (${String(inherited)})`, () => {
    resetCaches();
    const nk = new MatchInitMockNakama({ categories: [{ id:'timing', category_key:'timing', name:'Timing', category_type:'normal', is_active:true, questions_per_match:7, time_per_question:9, use_global_answer_time:inherited }], config:new Map([['time_per_question_ms',30000]]) });
    const result=matchInit({matchId:'timing'},createLogger(),nk,{category:'timing'});
    assert.equal(result.state.timePerQuestionMs,inherited===false?9000:30000);
  });
}
test('frozen tournament questions survive archived topics and later reductions to global caps',()=>{
  resetCaches();const nk=new MatchInitMockNakama({categories:[],config:new Map([['question_counts',{default_normal:7,max_normal:50,max_vocabulary:50}]])});
  const original=nk.sqlQuery.bind(nk);nk.sqlQuery=(sql,params)=>{
    if(sql.startsWith('SELECT 1 FROM tournament_question_snapshots'))return [{exists:1}];
    if(sql.includes('SELECT question_count, time_per_question_ms'))return [{question_count:60,time_per_question_ms:11000,question_pool_ids:[],content_frozen_at:'2026-09-20T00:00:00Z'}];
    if(sql.includes('SELECT question_id AS id'))return Array.from({length:60},(_,i)=>({id:'frozen_'+i,category:'archived',difficulty:'easy',selectionKey:'key_'+i}));
    if(sql.includes('jsonb_populate_record(NULL::questions'))return Array.from({length:60},(_,i)=>({id:'frozen_'+i,category:'archived',difficulty:'easy',selection_key:'key_'+i,question_text:'Original question '+i,options:['Alpha','Beta'],correct_index:0,question_type:'mcq'}));
    return original(sql,params);
  };
  const result=matchInit({matchId:'frozen'},createLogger(),nk,{category:'archived',isTournament:'true',tournamentId:'event',tournamentMatchId:'round'});
  assert.equal(result.state.category,'archived');assert.equal(result.state.questionsPerMatch,60);assert.equal(result.state.timePerQuestionMs,11000);assert.equal(result.state.questionPoolQuestions.length,60);
  for(const question of result.state.questionPoolQuestions) assert.equal(question.questionText,'Original question '+question.id.slice('frozen_'.length));
});

test('waiting overtime fixtures keep only a bounded unique reserve from frozen tournament content', () => {
  resetCaches();
  const nk = new MatchInitMockNakama({ categories: [{ id: 'science', category_key: 'science', name: 'Science', category_type: 'normal', is_active: true }], config: new Map() });
  const original = nk.sqlQuery.bind(nk);
  nk.sqlQuery = (sql, params) => {
    if (sql.includes('SELECT question_count, time_per_question_ms')) return [{ question_count: 7, time_per_question_ms: 15000,
      question_pool_ids: [], content_frozen_at: '2026-09-20T00:00:00Z', overtime_enabled: true }];
    if (sql.includes('SELECT question_id AS id')) return Array.from({length:800},(_,i)=>({id:`frozen_${i}`,category:'science',difficulty:'easy',selectionKey:'key_'+i}));
    if (sql.includes('jsonb_populate_record(NULL::questions')) return Array.from({ length: 800 }, (_, i) => ({
      id: `frozen_${i}`, category: 'science', difficulty: 'easy', selection_key:'key_'+i, question_text: `Frozen question ${i}`, options: ['Alpha', 'Beta'], correct_index: 0 }));
    return original(sql, params);
  };
  const result = matchInit({ matchId: 'bounded-frozen' }, createLogger(), nk, {
    category: 'science', isTournament: 'true', tournamentId: 'event', tournamentMatchId: 'round',
    tournamentExcludedQuestionIds: JSON.stringify(Array.from({ length: 22 }, (_, i) => `frozen_${i}`)),
  });
  assert.equal(result.state.overtime.enabled, true);
  assert.equal(result.state.questionPoolQuestions.length, 22);
  assert.equal(result.state.questionPoolQuestionsReserved, true);
  assert.equal(new Set(result.state.questionPoolQuestions.map(q => q.id)).size, 22);
  assert.ok(result.state.questionPoolQuestions.every(q => Number(q.id.slice(7)) >= 22));
  assert.equal(result.state.questions.length, 0, 'reserve is still private during ready checks');
});

test('a frozen tournament retains inherited topic-only rules after its topic is archived', () => {
  for (const override of ['topic_policy', 'unrated', 'bot']) {
    resetCaches();
    const nk = new MatchInitMockNakama({ categories: [], config: new Map() });
    const original = nk.sqlQuery.bind(nk);
    nk.sqlQuery = (sql, params) => {
      if (sql.startsWith('SELECT 1 FROM tournament_question_snapshots')) return [{ exists: 1 }];
      if (sql.includes('SELECT question_count, time_per_question_ms')) return [{ question_count: 7, time_per_question_ms: 15000,
        question_pool_ids: [], content_frozen_at: '2026-09-20T00:00:00Z', overtime_enabled: false,
        match_rating_mode: override === 'unrated' ? 'unrated' : 'topic_policy',
        frozen_rating_categories: JSON.stringify({ science: { id: 'science', categoryKey: 'science', parentId: 'parent', ratingPolicy: 'inherit', ratingPolicyVersion: 2 },
          school: { id: 'parent', categoryKey: 'school', parentId: null, ratingPolicy: 'topic', ratingPolicyVersion: 4 } }) }];
      if (sql.includes('SELECT question_id AS id')) return Array.from({length:10},(_,i)=>({id:`frozen_${i}`,category:'science',difficulty:'easy',selectionKey:'key_'+i}));
      if (sql.includes('jsonb_populate_record(NULL::questions')) return Array.from({ length: 10 }, (_, i) => ({ id: `frozen_${i}`,
        category: 'science', difficulty: 'easy', selection_key:'key_'+i, question_text: `Frozen question ${i}`, options: ['Alpha', 'Beta'], correct_index: 0 }));
      return original(sql, params);
    };
    const result = matchInit({ matchId: 'frozen-rules' }, createLogger(), nk, { category: 'science', isTournament: 'true', tournamentId: 'event', tournamentMatchId: 'round',
      ...(override === 'bot' ? { botMatch: 'true', tournamentPlayer2IsBot: 'true' } : {}) });
    assert.equal(result.state.ratingPolicy.mode, override === 'topic_policy' ? 'topic' : 'learning');
    assert.equal(result.state.ratingPolicy.global, false);
    assert.equal(result.state.ratingPolicy.topic, override === 'topic_policy');
    assert.equal(result.state.ratingPolicy.categoryPolicyVersion, 'science:2:inherit/school:4:topic');
  }
});

test('ranked init honors the allocator policy across an intervening admin edit and rejects malformed contracts', () => {
  const { resolveMatchRatingPolicyFromCategories } = require('../../build/main/rating-policy.js');
  resetCaches();
  const nk = new MatchInitMockNakama({ categories: [{ id: 'science', category_key: 'science', name: 'Science', category_type: 'normal', is_active: true, rating_policy: 'learning', rating_policy_version: 2 }], config: new Map() });
  const admitted = resolveMatchRatingPolicyFromCategories({ science: { id: 'science', categoryKey: 'science', ratingPolicy: 'global', ratingPolicyVersion: 1 } }, 'science', 'ranked');
  const state = matchInit({ matchId: 'allocated-rules' }, createLogger(), nk, { category: 'science', ratingPolicy: JSON.stringify(admitted) }).state;
  assert.equal(state.ratingPolicy.mode, 'global');
  assert.equal(state.ratingPolicy.categoryPolicyVersion, 'science:1:global');
  for (const ratingPolicy of ['null', '{}', '{', JSON.stringify({ ...admitted, category: 'other' }), JSON.stringify({ ...admitted, categoryPolicyVersion: '' })]) {
    assert.throws(() => matchInit({ matchId: 'invalid-rules' }, createLogger(), nk, { category: 'science', ratingPolicy }));
  }
});
