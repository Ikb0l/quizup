const test = require('node:test');
const assert = require('node:assert/strict');

const { matchInit } = require('../../build/main/match-handlers.js');
const { CATEGORIES_CACHE_STORE, CONFIG_CACHE_STORE } = require('../../build/main/config.js');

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
    if(sql.includes('jsonb_populate_record(NULL::questions'))return Array.from({length:60},(_,i)=>({id:'frozen_'+i,category:'archived',difficulty:'easy',question_text:'Original question '+i,options:['Alpha','Beta'],correct_index:0,question_type:'mcq'}));
    return original(sql,params);
  };
  const result=matchInit({matchId:'frozen'},createLogger(),nk,{category:'archived',isTournament:'true',tournamentId:'event',tournamentMatchId:'round'});
  assert.equal(result.state.category,'archived');assert.equal(result.state.questionsPerMatch,60);assert.equal(result.state.timePerQuestionMs,11000);assert.equal(result.state.questionPoolQuestions.length,60);assert.equal(result.state.questionPoolQuestions[0].questionText,'Original question 0');
});
