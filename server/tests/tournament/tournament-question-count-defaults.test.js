// Domain fixture SQL mocks are isolated from the separately tested atomic audit adapter.
require('node:test').mock.method(require('../../build/main/admin-mutation-audit.js'), 'withAdminMutationAudit', nk => nk);
const test = require('node:test');
const assert = require('node:assert/strict');
const { withVerifiedAdmin } = require('../helpers/verified-admin');

const { rpcAdminCreateTournament, rpcAdminUpdateTournament } = require('../../build/features/tournaments.js');
const { CATEGORIES_CACHE_STORE, CONFIG_CACHE_STORE } = require('../../build/main/config.js');

function createLogger() {
  return {
    info: () => {},
    warn: () => {},
    error: () => {},
    debug: () => {},
  };
}

class TournamentDefaultsMockNakama {
  constructor({ categories, config }) {
    withVerifiedAdmin(this, 'admin', 777);
    withVerifiedAdmin(this, 'admin_1', 777);
    this.categories = categories || [];
    this.config = config || new Map();
    this.insertTournamentParams = null;
  }

  storageRead(reads) {
    if (!Array.isArray(reads) || reads.length === 0) return [];
    return [{ key: reads[0].key, value: { telegramId: 777 } }];
  }

  sqlQuery(sql, params = []) {
    if (sql.includes('SELECT admin_level FROM admin_users')) {
      return [{ admin_level: 'admin' }];
    }
    if (sql.includes('SELECT * FROM categories WHERE is_active = true')) {
      return this.categories;
    }
    if (sql.includes('SELECT config_value FROM game_config WHERE config_key = $1')) {
      const key = params[0];
      if (!this.config.has(key)) return [];
      return [{ config_value: this.config.get(key) }];
    }
    if (sql.includes('INSERT INTO tournaments')) {
      this.insertTournamentParams = params;
      return [
        {
          id: 'tour_1',
          name: params[0],
          registration_start: params[9],
          registration_end: params[10],
          tournament_start: params[11],
        },
      ];
    }
    return [];
  }

  sqlExec() {
    return { rowsAffected: 1 };
  }
}

function resetCaches() {
  CONFIG_CACHE_STORE.cache = {};
  CATEGORIES_CACHE_STORE.cache.value = null;
  CATEGORIES_CACHE_STORE.cache.expiresAt = 0;
}

function createBasePayload(category) {
  return {
    name: 'Vocabulary Cup',
    description: 'Test tournament',
    format: 'single_elimination',
    bracketSize: 16,
    category,
    registrationStart: '2026-01-01T10:00:00.000Z',
    registrationEnd: '2026-01-01T11:00:00.000Z',
    tournamentStart: '2026-01-01T12:00:00.000Z',
  };
}

test('paused competition admissions reject new tournaments before creating audit or event records', () => {
  resetCaches();
  const nk=new TournamentDefaultsMockNakama({config:new Map([['competition_admissions_enabled',false]])});
  assert.throws(()=>rpcAdminCreateTournament({userId:'admin',env:{ADMIN_TELEGRAM_IDS:'777'}},createLogger(),nk,JSON.stringify(createBasePayload('physics'))),/temporarily paused/);
  assert.equal(nk.insertTournamentParams,null);
  resetCaches();
});

test('admin_create_tournament defaults questionCount from selected category effective setting', () => {
  resetCaches();
  const nk = new TournamentDefaultsMockNakama({
    categories: [
      {
        id: 'cat_vocab',
        category_key: 'vocab_elite',
        name: 'Vocabulary Elite',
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
      ['question_counts', { default: 7, default_normal: 7, default_vocabulary: 88, max_normal: 50, max_vocabulary: 300 }],
    ]),
  });
  const logger = createLogger();
  const ctx = { userId: 'admin_1', env: {} };

  const raw = rpcAdminCreateTournament(ctx, logger, nk, JSON.stringify(createBasePayload('vocab_elite')));
  const payload = JSON.parse(raw);

  assert.equal(payload.success, true);
  assert.ok(Array.isArray(nk.insertTournamentParams));
  assert.equal(nk.insertTournamentParams[7], 88);
});

test('admin_create_tournament uses category override when present', () => {
  resetCaches();
  const nk = new TournamentDefaultsMockNakama({
    categories: [
      {
        id: 'cat_vocab',
        category_key: 'vocab_override',
        name: 'Vocabulary Override',
        description: '',
        icon: '',
        icon_url: '',
        parent_id: null,
        category_type: 'vocabulary',
        is_active: true,
        min_questions_required: 10,
        questions_per_match: 42,
        time_per_question: 15,
        display_order: 1,
      },
    ],
    config: new Map([
      ['question_counts', { default: 7, default_normal: 7, default_vocabulary: 88, max_normal: 50, max_vocabulary: 300 }],
    ]),
  });
  const logger = createLogger();
  const ctx = { userId: 'admin_1', env: {} };

  const raw = rpcAdminCreateTournament(ctx, logger, nk, JSON.stringify(createBasePayload('vocab_override')));
  const payload = JSON.parse(raw);

  assert.equal(payload.success, true);
  assert.ok(Array.isArray(nk.insertTournamentParams));
  assert.equal(nk.insertTournamentParams[7], 42);
});

test('admin_create_tournament retains a zero rating ceiling and rejects invalid ranges', () => {
  resetCaches();
  const nk = new TournamentDefaultsMockNakama({});
  const logger = createLogger();
  const ctx = { userId: 'admin_1', env: {} };
  const zeroRange = { ...createBasePayload(null), minMmr: 0, maxMmr: 0 };
  assert.equal(JSON.parse(rpcAdminCreateTournament(ctx, logger, nk, JSON.stringify(zeroRange))).success, true);
  assert.equal(nk.insertTournamentParams[5], 0);
  assert.equal(nk.insertTournamentParams[6], 0);
  for (const range of [
    { minMmr: 1, maxMmr: 0 }, { minMmr: -1, maxMmr: 5 },
    { minMmr: 0, maxMmr: 10001 }, { minMmr: 0.5, maxMmr: 10 },
  ]) {
    assert.throws(() => rpcAdminCreateTournament(ctx, logger, nk,
      JSON.stringify({ ...createBasePayload(null), ...range })), /minMmr and maxMmr/);
  }
});

test('admin_update_tournament persists zero ceiling and validates merged range', () => {
  class UpdateNakama extends TournamentDefaultsMockNakama {
    constructor() { super({}); this.updateParams = null; }
    sqlQuery(sql, params = []) {
      if (sql.includes('INSERT INTO runtime_locks')) return [{ owner: params[1] }];
      if (sql.includes('SELECT status, bracket_size, format, seeding_mode, category')) {
        return [{ status: 'upcoming', bracket_size: 8, format: 'single_elimination',
          seeding_mode: 'mmr', category: null, progression_eligible: false,
          registration_start: '2026-10-01T00:00:00Z', min_mmr: 0, max_mmr: 10000 }];
      }
      if (sql.includes('UPDATE tournaments') && sql.includes('RETURNING id')) {
        this.updateParams = params;
        return [{ id: 'event_1' }];
      }
      return super.sqlQuery(sql, params);
    }
  }
  const nk = new UpdateNakama();
  const ctx = { userId: 'admin_1', env: { ADMIN_TELEGRAM_IDS: '777' } };
  const logger = createLogger();
  const response = JSON.parse(rpcAdminUpdateTournament(ctx, logger, nk,
    JSON.stringify({ tournamentId: 'event_1', maxMmr: 0, expectedRevision: 1 })));
  assert.equal(response.success, true);
  assert.equal(nk.updateParams[0], 0);
  for (const range of [{ minMmr: 1, maxMmr: 0 }, { maxMmr: -1 }, { minMmr: 10001 }]) {
    assert.throws(() => rpcAdminUpdateTournament(ctx, logger, nk,
      JSON.stringify({ tournamentId: 'event_1', expectedRevision: 1, ...range })), /minMmr and maxMmr/);
  }
});
