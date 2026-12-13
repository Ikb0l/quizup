const test = require('node:test');
const assert = require('node:assert/strict');

const { rpcAbandonMatchStartup, rpcGetCategories, rpcStartBotMatch, rpcStartPracticeMatch } = require('../../build/main/rpc-core.js');
const { CATEGORIES_CACHE_STORE, CONFIG_CACHE_STORE } = require('../../build/main/config.js');

function createLogger() {
  return {
    info: () => {},
    warn: () => {},
    error: () => {},
    debug: () => {},
  };
}

class PracticeMatchMockNakama {
  constructor(options = {}) {
    this.lastModuleName = null;
    this.lastMatchCreateParams = null;
    this.categories = options.categories || [
      {
        id: 'cat_parent_science',
        category_key: 'science',
        name: 'Science',
        description: '',
        icon: '',
        icon_url: '',
        parent_id: null,
        category_type: 'normal',
        is_active: true,
        min_questions_required: 10,
        questions_per_match: 10,
        time_per_question: 15,
        display_order: 1,
      },
      {
        id: 'cat_child_astronomy',
        category_key: 'astronomy',
        name: 'Astronomy',
        description: '',
        icon: '',
        icon_url: '',
        parent_id: 'cat_parent_science',
        category_type: 'normal',
        is_active: true,
        min_questions_required: 10,
        questions_per_match: 10,
        time_per_question: 15,
        display_order: 2,
      },
    ];
    this.questionCounts = options.questionCounts || { astronomy: 10 };
    this.rawQuestionCounts = options.rawQuestionCounts || this.questionCounts;
    this.config = {};
    this.catalogueReads = 0;
  }

  sqlQuery(sql, params = []) {
    if (sql.includes('SELECT config_value FROM game_config WHERE config_key = $1')) {
      return params[0] in this.config ? [{ config_value: this.config[params[0]] }] : [];
    }
    if (sql.includes('public_question_catalogue(') || sql.includes('public_question_catalogue_counts(')) {
      this.catalogueReads++;
    }
    if (sql.includes('SELECT * FROM categories WHERE is_active = true')) {
      return this.categories;
    }
    if (sql.includes('public_question_catalogue_counts(')) {
      const requested = params[0] || Object.keys(this.questionCounts);
      return requested
        .filter(category => this.questionCounts[category] > 0)
        .map(category => ({
          category,
          total_count: this.rawQuestionCounts[category],
          count: this.rawQuestionCounts[category],
          unique_count: this.questionCounts[category],
          question_count: this.questionCounts[category],
          easy_count: this.rawQuestionCounts[category],
          medium_count: 0,
          hard_count: 0,
        }));
    }
    if (sql.includes('COUNT(*)::int AS question_count')) {
      return (params[0] || [])
        .filter((category) => this.questionCounts[category] > 0)
        .map((category) => ({ category, question_count: this.questionCounts[category] }));
    }
    if (sql.includes('COUNT(DISTINCT selection_key) AS unique_count')) {
      return Object.keys(this.questionCounts).map(category => ({ category,
        count: this.rawQuestionCounts[category], unique_count: this.questionCounts[category] }));
    }
    return [];
  }

  storageRead(requests) { return requests.some(r => r.key === 'provisioning') ? [{key:'provisioning',value:{status:'complete',schemaVersion:1}}] : []; }
  storageWrite() { return []; }

  matchCreate(moduleName, params) {
    this.lastModuleName = moduleName;
    this.lastMatchCreateParams = params || null;
    return 'm_practice_1';
  }
}

function resetCategoryCache() {
  CATEGORIES_CACHE_STORE.cache.value = null;
  CATEGORIES_CACHE_STORE.cache.expiresAt = 0;
  CONFIG_CACHE_STORE.cache = {};
}

test('rpcStartPracticeMatch creates solo practice match with required flags', () => {
  resetCategoryCache();
  const nk = new PracticeMatchMockNakama();
  const logger = createLogger();
  const ctx = { userId: 'user_1' };

  const raw = rpcStartPracticeMatch(
    ctx,
    logger,
    nk,
    JSON.stringify({
      parentCategory: 'science',
      subcategories: ['astronomy'],
      allInCategory: false,
    })
  );
  const payload = JSON.parse(raw);

  assert.equal(payload.matchId, 'm_practice_1');
  assert.equal(nk.lastModuleName, 'quiz_match');
  assert.ok(nk.lastMatchCreateParams);
  assert.equal(nk.lastMatchCreateParams.parentCategory, 'science');
  assert.equal(nk.lastMatchCreateParams.category, 'astronomy');
  assert.equal(nk.lastMatchCreateParams.practice, 'true');
  assert.equal(nk.lastMatchCreateParams.player1, 'user_1');
  assert.equal(nk.lastMatchCreateParams.allowSpectators, 'false');
});

test('rpcStartPracticeMatch picks child category when allInCategory is true', () => {
  resetCategoryCache();
  const nk = new PracticeMatchMockNakama();
  const logger = createLogger();
  const ctx = { userId: 'user_2' };

  rpcStartPracticeMatch(
    ctx,
    logger,
    nk,
    JSON.stringify({
      parentCategory: 'science',
      allInCategory: true,
    })
  );

  assert.ok(nk.lastMatchCreateParams);
  assert.equal(nk.lastMatchCreateParams.parentCategory, 'science');
  assert.equal(nk.lastMatchCreateParams.category, 'astronomy');
});

test('rpcStartPracticeMatch requires an authenticated user', () => {
  resetCategoryCache();
  const nk = new PracticeMatchMockNakama();
  const logger = createLogger();

  assert.throws(() => {
    rpcStartPracticeMatch(
      {},
      logger,
      nk,
      JSON.stringify({
        parentCategory: 'science',
        allInCategory: true,
      })
    );
  }, /User ID required/);
});

test('solo startup retries recover its first match and owner-scoped abandon releases only an unjoined match', () => {
  resetCategoryCache();
  const nk = new PracticeMatchMockNakama();
  const live = new Set();
  let state = null;
  let creates = 0;
  nk.matchCreate = () => { const id = `match_${++creates}`; live.add(id); return id; };
  nk.matchGet = id => live.has(id) ? { id } : null;
  nk.storageRead = requests => requests.some(r => r.key === 'provisioning')
    ? [{ key: 'provisioning', value: { status: 'complete', schemaVersion: 1 } }]
    : state ? [{ value: state, version: String(creates) }] : [];
  nk.storageWrite = writes => { state = writes[0].value; return []; };
  nk.matchSignal = (id, signal) => {
    assert.equal(signal, 'discard_unjoined_match');
    live.delete(id);
    throw new Error('match stopped');
  };
  const ctx = { userId: 'owner' }, logger = createLogger();
  const op = 'startup_1234567890';
  const request = JSON.stringify({ parentCategory: 'science', allInCategory: true, startupOperationId: op });
  const first = JSON.parse(rpcStartPracticeMatch(ctx, logger, nk, request)).matchId;
  assert.equal(JSON.parse(rpcStartPracticeMatch(ctx, logger, nk, request)).matchId, first);
  assert.equal(creates, 1);
  assert.equal(JSON.parse(rpcAbandonMatchStartup(ctx, logger, nk, JSON.stringify({ startupOperationId: 'other_1234567890' }))).abandoned, false);
  assert.ok(live.has(first));
  assert.equal(JSON.parse(rpcAbandonMatchStartup(ctx, logger, nk, JSON.stringify({ startupOperationId: op, matchId: first }))).abandoned, true);
  assert.equal(state.phase, 'idle');
  const second = JSON.parse(rpcStartPracticeMatch(ctx, logger, nk, JSON.stringify({ parentCategory: 'science', allInCategory: true, startupOperationId: 'startup_new_123456' }))).matchId;
  assert.notEqual(second, first);
  assert.equal(state.matchId, second);
  assert.equal(JSON.parse(rpcAbandonMatchStartup(ctx, logger, nk, JSON.stringify({ startupOperationId: op, matchId: first }))).abandoned, false);
  assert.equal(state.matchId, second);
});

test('startup cleanup cannot discard a match after a player joins', () => {
  resetCategoryCache();
  const nk = new PracticeMatchMockNakama();
  let state = null;
  nk.matchGet = id => id === 'm_practice_1' ? { id } : null;
  nk.storageRead = requests => requests.some(r => r.key === 'provisioning')
    ? [{ key: 'provisioning', value: { status: 'complete', schemaVersion: 1 } }]
    : state ? [{ value: state, version: '1' }] : [];
  nk.storageWrite = writes => { state = writes[0].value; return []; };
  nk.matchSignal = () => 'ok';
  const ctx = { userId: 'owner' }, logger = createLogger(), op = 'startup_1234567890';
  rpcStartPracticeMatch(ctx, logger, nk, JSON.stringify({ parentCategory: 'science', allInCategory: true, startupOperationId: op }));
  assert.equal(JSON.parse(rpcAbandonMatchStartup(ctx, logger, nk, JSON.stringify({ startupOperationId: op }))).abandoned, false);
  assert.equal(state.phase, 'matched');
});

test('all-subcategory practice and bot matches skip underfilled categories', () => {
  resetCategoryCache();
  const categories = [
    {
      id: 'cat_parent_science', category_key: 'science', name: 'Science', parent_id: null,
      category_type: 'normal', is_active: true, questions_per_match: 10, display_order: 1,
    },
    {
      id: 'cat_child_empty', category_key: 'empty', name: 'Empty', parent_id: 'cat_parent_science',
      category_type: 'normal', is_active: true, questions_per_match: 10, display_order: 2,
    },
    {
      id: 'cat_child_full', category_key: 'full', name: 'Full', parent_id: 'cat_parent_science',
      category_type: 'normal', is_active: true, questions_per_match: 10, display_order: 3,
    },
  ];
  const nk = new PracticeMatchMockNakama({ categories, questionCounts: { empty: 0, full: 10 } });
  const logger = createLogger();

  rpcStartPracticeMatch(
    { userId: 'user_practice' },
    logger,
    nk,
    JSON.stringify({ parentCategory: 'science', allInCategory: true })
  );
  assert.equal(nk.lastMatchCreateParams.category, 'full');

  rpcStartBotMatch(
    { userId: 'user_bot' },
    logger,
    nk,
    JSON.stringify({ parentCategory: 'science', allInCategory: true })
  );
  assert.equal(nk.lastMatchCreateParams.category, 'full');
  assert.equal(nk.lastMatchCreateParams.bot, 'true');
});

test('explicit underfilled subcategory is rejected before match creation', () => {
  resetCategoryCache();
  const nk = new PracticeMatchMockNakama({ questionCounts: { astronomy: 0 } });
  const logger = createLogger();

  assert.throws(() => {
    rpcStartPracticeMatch(
      { userId: 'user_empty' },
      logger,
      nk,
      JSON.stringify({
        parentCategory: 'science',
        subcategories: ['astronomy'],
        allInCategory: false,
      })
    );
  }, /No playable subcategories/);
  assert.equal(nk.lastMatchCreateParams, null);
});


test('public category timer matches the global admin timer and runtime upper bound', () => {
  for (const [configured, expected] of [[56000, 56], [120000, 120], [250000, 200]]) {
    resetCategoryCache();
    CONFIG_CACHE_STORE.cache = {};
    const nk = new PracticeMatchMockNakama();
    const query = nk.sqlQuery.bind(nk);
    nk.sqlQuery = (sql, params = []) => params[0] === 'time_per_question_ms'
      ? [{ config_value: configured }] : query(sql, params);
    const response = JSON.parse(rpcGetCategories({ userId: 'user_1' }, createLogger(), nk, '{}'));
    assert.ok(response.categories.length > 0);
    assert.ok(response.categories.every(category => category.timePerQuestion === expected));
  }
});

test('a warm topic list applies changed defaults and both caps before testing eligibility', () => {
  resetCategoryCache();
  const categories = ['normal', 'vocabulary'].flatMap(category_type => [null, 20].map(questions_per_match => {
    const id = category_type + (questions_per_match ? '_override' : '');
    return { id, category_key: id, category_type, min_questions_required: 1, questions_per_match };
  }));
  const nk = new PracticeMatchMockNakama({
    categories, questionCounts: { normal: 3, vocabulary: 12, normal_override: 12, vocabulary_override: 12 },
  });
  const read = () => Object.fromEntries(JSON.parse(rpcGetCategories({}, createLogger(), nk, '{}'))
    .categories.map(topic => [topic.id, topic.questionsPerMatch]));
  nk.config.question_counts = { default_normal: 2, max_normal: 4, default_vocabulary: 3, max_vocabulary: 5 };
  assert.deepEqual(read(), { normal: 2, normal_override: 4, vocabulary: 3, vocabulary_override: 5 });
  // Another runtime saves the settings. This runtime's catalogue is still cached.
  nk.config.question_counts = { default_normal: 5, max_normal: 7, default_vocabulary: 6, max_vocabulary: 8 };
  assert.deepEqual(read(), { normal_override: 7, vocabulary: 6, vocabulary_override: 8 });
  nk.config.question_counts = { default_normal: 3, max_normal: 3, default_vocabulary: 1, max_vocabulary: 2 };
  assert.deepEqual(read(), { normal: 3, normal_override: 3, vocabulary: 1, vocabulary_override: 2 });
});

for (const start of [rpcStartPracticeMatch, rpcStartBotMatch]) {
  test(`${start.name} checks the current default even before the next catalogue request`, () => {
    resetCategoryCache();
    const nk = new PracticeMatchMockNakama();
    nk.categories[1].questions_per_match = null;
    const launch = () => start({ userId: 'player' }, createLogger(), nk, JSON.stringify({ category: 'science' }));
    nk.config.question_counts = { default_normal: 10 };
    assert.equal(JSON.parse(rpcGetCategories({}, createLogger(), nk, '{}')).categories.length, 2);
    nk.config.question_counts = { default_normal: 11 };
    assert.throws(launch, /No playable subcategories/);
    assert.equal(nk.lastMatchCreateParams, null);
    nk.config.question_counts = { default_normal: 9 };
    assert.equal(JSON.parse(launch()).matchId, 'm_practice_1');
  });
}

test('public category timer honors only enabled valid topic overrides', () => {
  for (const [inherit, seconds, expected] of [[false, 45, 45], [true, 45, 25], [undefined, 45, 25], [false, 5, 5], [false, 200, 200], [false, 4, 25], [false, 201, 25]]) {
    resetCategoryCache();
    const nk = new PracticeMatchMockNakama();
    nk.categories[1].use_global_answer_time = inherit;
    nk.categories[1].time_per_question = seconds;
    const query = nk.sqlQuery.bind(nk);
    nk.sqlQuery = (sql, params = []) => params[0] === 'time_per_question_ms'
      ? [{ config_value: 25000 }] : query(sql, params);
    const categories = JSON.parse(rpcGetCategories({ userId: 'user_1' }, createLogger(), nk, '{}')).categories;
    assert.equal(categories.find(category => category.id === 'astronomy').timePerQuestion, expected);
    assert.equal(categories.find(category => category.id === 'science').timePerQuestion, 25);
  }
});

test('public topics use one fresh catalogue snapshot while preserving distinct eligibility and overtime counts', () => {
  resetCategoryCache();
  const nk = new PracticeMatchMockNakama({ questionCounts: { astronomy: 10 }, rawQuestionCounts: { astronomy: 25 } });
  const read = () => JSON.parse(rpcGetCategories({ userId: 'user_1' }, createLogger(), nk, '{}')).categories;
  const categories = read();
  assert.equal(nk.catalogueReads, 1);
  assert.deepEqual(categories.map(category => category.id), ['science', 'astronomy']);
  assert.equal(categories.find(category => category.id === 'astronomy').overtimeAvailable, true);
  // The next request must honor newly private/reserved or underfilled content.
  nk.questionCounts.astronomy = 9;
  assert.deepEqual(read(), []);
  assert.equal(nk.catalogueReads, 2);
});

test('catalogue read failures stay distinct from a legitimately empty question bank', () => {
  const empty = new PracticeMatchMockNakama({ questionCounts: {} });
  assert.deepEqual(JSON.parse(rpcGetCategories({}, createLogger(), empty, '{}')), { categories: [] });
  empty.sqlQuery = () => { throw new Error('Temporary outage'); };
  assert.throws(() => rpcGetCategories({}, createLogger(), empty, '{}'), /Topic catalogue unavailable/);
});
