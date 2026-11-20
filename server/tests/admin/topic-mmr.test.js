const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { withVerifiedAdmin } = require('../helpers/verified-admin');
const admin = require('../../build/main/admin.js');

const logger = { debug() {}, info() {}, warn() {}, error() {} };
const actor = randomUUID();
const player = randomUUID();
const englishId = randomUUID();
const scienceId = randomUUID();
const newTopicId = randomUUID();
const parentId = randomUUID();
const ctx = { userId: actor, env: { ADMIN_TELEGRAM_IDS: '1' } };

function category(id, key, name, extra = {}) {
  return {
    id, category_key: key, name, description: '', icon: '', icon_url: '',
    parent_id: parentId, is_active: true, min_questions_required: 10,
    questions_per_match: 7, time_per_question: 15, display_order: 0,
    use_global_answer_time: true, category_type: 'normal', rating_policy: 'topic',
    rating_policy_version: 3, revision: 1, artwork_id: null, tournament_only: false,
    ...extra,
  };
}

function fixture() {
  const categories = [
    category(englishId, 'english_grammar', 'English Grammar'),
    category(scienceId, 'science', 'Science'),
    category(newTopicId, 'els30', 'ELS 30'),
  ];
  const records = new Map();
  const key = row => [row.collection, row.userId, row.key].join(':');
  const put = row => records.set(key(row), JSON.parse(JSON.stringify(row)));
  put({ collection: 'player_data', userId: player, key: 'global_mmr', version: '1',
    value: { mmr: 1700, peakMmr: 1800, rankTier: 'gold', telegramId: 55 } });
  put({ collection: 'player_data', userId: player, key: 'category_mmr', version: '1',
    value: {
      english_grammar: {
        mmr: 1200, peakMmr: 1400, rd: 75, volatility: 0.05, gamesPlayed: 12,
        wins: 7, losses: 4, draws: 1, qualification: { seasonId: 's1', games: 12, wins: 7 },
      },
      science: {
        mmr: 1450, peakMmr: 1500, rd: 60, volatility: 0.04, gamesPlayed: 20,
        wins: 11, losses: 9, draws: 0,
      },
    } });

  let storageWrites = 0;
  const leaderboardWrites = [];
  const projections = [];
  const nk = {
    storageRead(requests) {
      return requests.flatMap(request => records.has(key(request))
        ? [JSON.parse(JSON.stringify(records.get(key(request))))]
        : []);
    },
    storageWrite(writes) {
      for (const write of writes) {
        const current = records.get(key(write));
        if (write.version === '*' ? Boolean(current) : current && write.version !== current.version) {
          throw new Error('CAS conflict');
        }
      }
      storageWrites++;
      for (const write of writes) {
        const current = records.get(key(write));
        put({ ...write,
          version: String(Number(current?.version || 0) + 1) });
      }
    },
    accountGetId() {
      return { user: { displayName: 'Test Player', username: 'test_player' } };
    },
    leaderboardRecordWrite(board, userId, name, score) {
      leaderboardWrites.push({ board, userId, name, score });
    },
    matchGet() { return null; },
    sqlQuery(sql, params) {
      if (sql.includes('FROM categories WHERE id=$1')) {
        return categories.filter(row => row.id === params[0]);
      }
      if (sql.includes('FROM categories WHERE is_active = true')) return categories;
      if (sql.includes('private_question_catalogue()')) return categories.map(row => ({category:row.category_key,eligible:100}));
      if (sql.includes('public_question_catalogue')) {
        return (params[0] || []).map(categoryKey => ({ category: categoryKey, question_count: 100 }));
      }
      if (sql.includes('project_admin_topic_mmr_adjustment')) {
        projections.push(params);
        return [{ project_admin_topic_mmr_adjustment: true }];
      }
      return [];
    },
  };
  withVerifiedAdmin(nk, actor, 1);
  return {
    nk,
    categories,
    records,
    leaderboardWrites,
    projections,
    storageWrites: () => storageWrites,
    value(keyName) {
      return records.get(`player_data:${player}:${keyName}`)?.value;
    },
  };
}

function request(categoryId, operationId, extra = {}) {
  return {
    userId: player,
    categoryId,
    operationId,
    newMmr: 1500,
    reason: 'Verified correction',
    mode: 'adjust',
    ...extra,
  };
}

test('topic adjustment changes only the selected rating and projects topic leaderboards', () => {
  const state = fixture();
  const globalBefore = structuredClone(state.value('global_mmr'));
  const scienceBefore = structuredClone(state.value('category_mmr').science);
  const operationId = randomUUID();

  const result = JSON.parse(admin.rpcAdminUpdateUserTopicMmr(
    ctx, logger, state.nk, JSON.stringify(request(englishId, operationId)),
  ));

  assert.equal(result.success, true);
  assert.equal(result.ratingScope, 'topic');
  assert.equal(result.oldMmr, 1200);
  assert.equal(result.newMmr, 1500);
  assert.equal(result.projectionPending, false);
  const topic = state.value('category_mmr').english_grammar;
  assert.equal(topic.mmr, 1500);
  assert.equal(topic.peakMmr, 1500);
  assert.equal(topic.rd, 75);
  assert.equal(topic.volatility, 0.05);
  assert.equal(topic.gamesPlayed, 12);
  assert.equal(topic.wins, 7);
  assert.equal(topic.losses, 4);
  assert.equal(topic.draws, 1);
  assert.deepEqual(topic.qualification, { seasonId: 's1', games: 12, wins: 7 });
  assert.deepEqual(state.value('global_mmr'), globalBefore);
  assert.deepEqual(state.value('category_mmr').science, scienceBefore);
  assert.deepEqual(state.leaderboardWrites.map(row => row.board), [
    'category_english_grammar',
    'category_english_grammar_daily',
    'category_english_grammar_weekly',
    'category_english_grammar_monthly',
  ]);
  assert.ok(state.leaderboardWrites.every(row => row.score === 1500));
  assert.equal(state.projections.length, 1);
  assert.equal(state.projections[0][8], englishId);
  assert.equal(state.projections[0][9], 'english_grammar');
  assert.equal(state.projections[0][11], false);
});

test('topic adjustment replay is idempotent and operation identity cannot change', () => {
  const state = fixture();
  const operationId = randomUUID();
  const input = request(englishId, operationId);
  const submit = payload => admin.rpcAdminUpdateUserTopicMmr(
    ctx, logger, state.nk, JSON.stringify(payload),
  );

  const first = JSON.parse(submit(input));
  const writesAfterFirst = state.storageWrites();
  const second = JSON.parse(submit(input));
  assert.deepEqual(second, first);
  assert.equal(state.storageWrites(), writesAfterFirst);
  assert.equal(state.value('category_mmr').english_grammar.mmr, 1500);
  assert.throws(() => submit({ ...input, newMmr: 1600 }), /different adjustment/);
  assert.equal(state.value('category_mmr').english_grammar.mmr, 1500);
});

test('missing topic requires explicit initialization and preserves every other value', () => {
  const state = fixture();
  const operationId = randomUUID();
  const submit = payload => admin.rpcAdminUpdateUserTopicMmr(
    ctx, logger, state.nk, JSON.stringify(payload),
  );
  const before = structuredClone(state.value('category_mmr'));

  assert.throws(() => submit(request(newTopicId, operationId)), /initialize it first/);
  assert.deepEqual(state.value('category_mmr'), before);

  const initializeOperation = randomUUID();
  const result = JSON.parse(submit(request(newTopicId, initializeOperation, {
    mode: 'initialize', newMmr: 1750,
  })));
  assert.equal(result.initialized, true);
  assert.equal(result.oldMmr, 1000);
  assert.deepEqual(state.value('category_mmr').els30, {
    mmr: 1750, rd: 350, volatility: 0.06, gamesPlayed: 0, wins: 0, losses: 0,
    draws: 0, peakMmr: 1750,
  });
  assert.deepEqual(state.value('category_mmr').english_grammar, before.english_grammar);
  assert.deepEqual(state.value('category_mmr').science, before.science);
});

test('durable limits reject without writing a rating and permit a corrected operation', () => {
  const state = fixture();
  const operationId = randomUUID();
  const input = request(englishId, operationId, { newMmr: 3000 });
  const submit = payload => admin.rpcAdminUpdateUserTopicMmr(
    ctx, logger, state.nk, JSON.stringify(payload),
  );
  const before = structuredClone(state.value('category_mmr'));

  assert.throws(() => submit(input), /ADMIN_TOPIC_MMR_REJECTED: Maximum single adjustment/);
  assert.deepEqual(state.value('category_mmr'), before);
  assert.equal(state.storageWrites(), 1);
  assert.throws(() => submit(input), /ADMIN_TOPIC_MMR_REJECTED: Maximum single adjustment/);
  assert.equal(state.storageWrites(), 1);

  const corrected = JSON.parse(submit({ ...input, newMmr: 1600, operationId: randomUUID() }));
  assert.equal(corrected.newMmr, 1600);
  assert.equal(state.value('category_mmr').english_grammar.mmr, 1600);
});

test('active rated search blocks a topic adjustment before a receipt is created', () => {
  const state = fixture();
  state.records.set(`player_state:${player}:game_state`, {
    collection: 'player_state', userId: player, key: 'game_state', version: '1',
    value: {
      phase: 'searching',
      search: { topics: ['english_grammar'], mode: 'topic', expiresAt: Date.now() + 60000 },
    },
  });
  const operationId = randomUUID();
  assert.throws(() => admin.rpcAdminUpdateUserTopicMmr(
    ctx, logger, state.nk, JSON.stringify(request(englishId, operationId)),
  ), /active search/);
  assert.equal(state.records.has(
    `effect_receipts:${player}:mmr_adjust:${operationId}`,
  ), false);
});

test('a live match blocks manually changing its topic baseline', () => {
  const state = fixture();
  state.records.set(`player_state:${player}:game_state`, {
    collection: 'player_state', userId: player, key: 'game_state', version: '1',
    value: { phase: 'playing', matchId: 'live-match' },
  });
  state.nk.matchGet = () => ({ matchId: 'live-match' });
  const operationId = randomUUID();
  assert.throws(() => admin.rpcAdminUpdateUserTopicMmr(
    ctx, logger, state.nk, JSON.stringify(request(englishId, operationId)),
  ), /active match/);
  assert.equal(state.records.has(
    `effect_receipts:${player}:mmr_adjust:${operationId}`,
  ), false);
});

test('initialization rejects a container category that matchmaking cannot select directly', () => {
  const state = fixture();
  const containerId = randomUUID();
  state.categories.push(category(containerId, 'container', 'Container', {
    parent_id: null,
  }));
  state.categories.push(category(randomUUID(), 'container_child', 'Container Child', {
    parent_id: containerId,
  }));
  const operationId = randomUUID();
  assert.throws(() => admin.rpcAdminUpdateUserTopicMmr(
    ctx, logger, state.nk,
    JSON.stringify(request(containerId, operationId, { mode: 'initialize', newMmr: 1400 })),
  ), /cannot currently be selected/);
  assert.equal(state.value('category_mmr').container, undefined);
});

test('concurrent match rating write is re-read and its counters are preserved', () => {
  const state = fixture();
  const originalWrite = state.nk.storageWrite;
  let injected = false;
  state.nk.storageWrite = writes => {
    if (!injected && writes.some(write => write.key === 'category_mmr')) {
      injected = true;
      const record = state.records.get(`player_data:${player}:category_mmr`);
      record.version = String(Number(record.version) + 1);
      record.value.english_grammar.mmr = 1210;
      record.value.english_grammar.peakMmr = 1400;
      record.value.english_grammar.gamesPlayed = 13;
      record.value.english_grammar.wins = 8;
      throw new Error('CAS conflict');
    }
    return originalWrite(writes);
  };

  const result = JSON.parse(admin.rpcAdminUpdateUserTopicMmr(
    ctx, logger, state.nk, JSON.stringify(request(englishId, randomUUID())),
  ));
  assert.equal(result.oldMmr, 1210);
  assert.equal(state.value('category_mmr').english_grammar.mmr, 1500);
  assert.equal(state.value('category_mmr').english_grammar.gamesPlayed, 13);
  assert.equal(state.value('category_mmr').english_grammar.wins, 8);
});

test('a global receipt cannot be replayed as a topic operation for the same player', () => {
  const state = fixture();
  const operationId = randomUUID();
  admin.rpcAdminUpdateUserMmr(ctx, logger, state.nk, JSON.stringify({
    userId: player,
    newMmr: 1750,
    reason: 'Verified global correction',
    operationId,
  }));
  assert.throws(() => admin.rpcAdminUpdateUserTopicMmr(
    ctx, logger, state.nk, JSON.stringify(request(englishId, operationId)),
  ), /different adjustment/);
  assert.equal(state.value('category_mmr').english_grammar.mmr, 1200);
});

test('topic repair retries projections without writing either rating again', () => {
  const state = fixture();
  const operationId = randomUUID();
  admin.rpcAdminUpdateUserTopicMmr(ctx, logger, state.nk, JSON.stringify(request(englishId, operationId)));
  const writesAfterAdjustment = state.storageWrites();

  const ledgersBefore = state.projections.length;
  const after = JSON.parse(admin.rpcAdminRepairUserTopicMmrProjection(
    ctx, logger, state.nk, JSON.stringify({ userId: player, operationId }),
  ));
  assert.equal(after.projectionPending, false);
  assert.equal(state.storageWrites(), writesAfterAdjustment);
  assert.equal(state.projections.length, ledgersBefore + 1);
});

test('audit and leaderboard failures remain repair-only pending outcomes', () => {
  const state = fixture();
  const originalSql = state.nk.sqlQuery;
  const originalLeaderboard = state.nk.leaderboardRecordWrite;
  let auditUnavailable = true, leaderboardUnavailable = true;
  state.nk.sqlQuery = (sql, params) => {
    if (auditUnavailable && sql.includes('project_admin_topic_mmr_adjustment')) {
      throw new Error('audit unavailable');
    }
    return originalSql(sql, params);
  };
  state.nk.leaderboardRecordWrite = (...args) => {
    if (leaderboardUnavailable) throw new Error('leaderboard unavailable');
    return originalLeaderboard(...args);
  };
  const operationId = randomUUID();
  const applied = JSON.parse(admin.rpcAdminUpdateUserTopicMmr(
    ctx, logger, state.nk, JSON.stringify(request(englishId, operationId)),
  ));
  assert.equal(applied.projectionPending, true);
  assert.equal(applied.reportingPending, true);
  assert.equal(applied.leaderboardPending, true);
  assert.equal(state.value('category_mmr').english_grammar.mmr, 1500);
  const writesAfterAdjustment = state.storageWrites();

  auditUnavailable = false;
  leaderboardUnavailable = false;
  const repaired = JSON.parse(admin.rpcAdminRepairUserTopicMmrProjection(
    ctx, logger, state.nk, JSON.stringify({ userId: player, operationId }),
  ));
  assert.equal(repaired.projectionPending, false);
  assert.equal(state.storageWrites(), writesAfterAdjustment);
  assert.equal(state.projections.length, 1);
});

test('Admin user history exposes topic scope and its category snapshot', () => {
  const state = fixture();
  const originalSql = state.nk.sqlQuery;
  state.nk.sqlQuery = (sql, params) => {
    if (sql.includes('FROM mmr_adjustments m')) {
      return [{
        id: randomUUID(),
        user_id: player,
        adjusted_by: actor,
        adjusted_by_username: 'admin',
        adjusted_by_display_name: 'Test Admin',
        old_mmr: 1200,
        new_mmr: 1500,
        rating_scope: 'topic',
        category_id: englishId,
        category_key: 'english_grammar',
        category_name: 'English Grammar',
        is_initialization: false,
        policy_mode: 'topic',
        policy_version: 'english_grammar:3:topic',
        reason: 'Verified correction',
        created_at: '2026-10-24T00:00:00.000Z',
      }];
    }
    return originalSql(sql, params);
  };
  const history = JSON.parse(admin.rpcAdminGetUser(
    ctx, logger, state.nk, JSON.stringify({ userId: player }),
  )).user.mmrHistory;
  assert.deepEqual(history[0], {
    id: history[0].id,
    userId: player,
    adjustedBy: actor,
    adjustedByName: 'Test Admin',
    oldMmr: 1200,
    newMmr: 1500,
    ratingScope: 'topic',
    categoryId: englishId,
    categoryKey: 'english_grammar',
    categoryName: 'English Grammar',
    isInitialization: false,
    policyMode: 'topic',
    policyVersion: 'english_grammar:3:topic',
    reason: 'Verified correction',
    createdAt: '2026-10-24T00:00:00.000Z',
  });
});

test('Admin category rows expose the same playable-topic eligibility used by the selector', () => {
  const state = fixture();
  const result = JSON.parse(admin.rpcAdminListCategories(ctx, logger, state.nk, '{}'));
  const byKey = Object.fromEntries(result.categories.map(row => [row.categoryKey, row]));
  assert.equal(byKey.english_grammar.selectableAsTopic, true);
  assert.equal(byKey.els30.selectableAsTopic, true);
});
