// Domain fixture SQL mocks are isolated from the separately tested atomic audit adapter.
require('node:test').mock.method(require('../../build/main/admin-mutation-audit.js'), 'withAdminMutationAudit', nk => nk);
const test = require('node:test');
const assert = require('node:assert/strict');
const { withVerifiedAdmin } = require('../helpers/verified-admin');

const { rpcGetGameSettings, rpcAdminUpdateGameSettings } = require('../../build/main/game-settings.js');
const { CONFIG_CACHE_STORE } = require('../../build/main/config.js');

function createLogger() {
  return {
    info: () => {},
    warn: () => {},
    error: () => {},
    debug: () => {},
  };
}

class GameSettingsMockNakama {
  constructor() {
    withVerifiedAdmin(this, 'admin1', 1);
    this.config = new Map();
    this.revision = 0;
  }

  storageRead(reads) {
    if (!Array.isArray(reads) || reads.length === 0) return [];
    const key = reads[0].key;
    if (key === 'global_mmr' || key === 'telegram') {
      return [{ key, value: { telegramId: 1 } }];
    }
    return [];
  }

  sqlQuery(sql, params = []) {
    if (sql.includes('SELECT revision FROM game_settings_revision')) return [{ revision: this.revision }];
    if (sql.includes('SELECT apply_game_settings_revision')) {
      if (Number(params[0]) !== this.revision) throw new Error('GAME_SETTINGS_CONFLICT');
      for (const [key,value] of Object.entries(JSON.parse(params[1]))) this.config.set(key,value);
      return [{ revision: ++this.revision }];
    }
    if (sql.includes('SELECT config_value FROM game_config WHERE config_key = $1')) {
      const key = params[0];
      if (!this.config.has(key)) return [];
      return [{ config_value: this.config.get(key) }];
    }

    if (sql.includes('FROM user_bans')) {
      return [];
    }

    return [];
  }

  sqlExec(sql, params = []) {
    if (sql.includes('INSERT INTO game_config')) {
      let key = '';
      if (sql.includes("'question_counts'")) {
        key = 'question_counts';
      } else if (sql.includes("'time_per_question_ms'")) {
        key = 'time_per_question_ms';
      } else if (sql.includes("'flow_pacing_profiles'")) {
        key = 'flow_pacing_profiles';
      } else if (sql.includes("'bot_tournament_default_policy'")) {
        key = 'bot_tournament_default_policy';
      } else if (sql.includes("'bot_tournament_difficulty_profile'")) {
        key = 'bot_tournament_difficulty_profile';
      }

      if (key) {
        const raw = params[0];
        const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
        this.config.set(key, parsed);
      }
      return { rowsAffected: 1 };
    }

    if (sql.includes('INSERT INTO admin_audit_log')) {
      return { rowsAffected: 1 };
    }

    return { rowsAffected: 0 };
  }
}

test('admin tournament bot policy update is persisted and returned by get_game_settings', () => {
  CONFIG_CACHE_STORE.cache = {};

  const nk = new GameSettingsMockNakama();
  const logger = createLogger();
  const ctx = {
    userId: 'admin1',
    env: {
      ADMIN_TELEGRAM_IDS: '1',
    },
  };

  const newPolicy = {
    enabled: true,
    fillOnStart: true,
    replaceMissingBeforeMatch: true,
    botMmr: 1925,
    rewardCoinMultiplier: 0.45,
    skipMmrBonusWhenBotInfluenced: true,
    difficulty: {
      baseAccuracy: 0.91,
      minAccuracy: 0.74,
      maxAccuracy: 0.99,
      roundAccuracyBonus: 0.015,
      minDelayMs: 850,
      maxDelayMs: 2400,
      roundDelayReductionMs: 130,
      nearMissChance: 0.66,
    },
  };

  const updateRaw = rpcAdminUpdateGameSettings(
    ctx,
    logger,
    nk,
    JSON.stringify({
      expectedConfigRevision: 0,
      questionsPerMatch: 11,
      questionsPerMatchVocabulary: 45,
      timePerQuestion: 19,
      flowPacingProfiles: {
        rankedPreset: 'turbo',
        practicePreset: 'fast',
      },
      tournamentBotPolicy: newPolicy,
    })
  );
  const updatePayload = JSON.parse(updateRaw);
  assert.equal(updatePayload.success, true);

  CONFIG_CACHE_STORE.cache = {};
  const getRaw = rpcGetGameSettings(ctx, logger, nk, '{}');
  const getPayload = JSON.parse(getRaw);

  assert.equal(getPayload.questionsPerMatch, 11);
  assert.equal(getPayload.questionsPerMatchNormal, 11);
  assert.equal(getPayload.questionsPerMatchVocabulary, 45);
  assert.equal(getPayload.timePerQuestion, 19);
  assert.equal(getPayload.flowPacingProfiles.rankedPreset, 'turbo');
  assert.equal(getPayload.flowPacingProfiles.practicePreset, 'fast');
  assert.equal(getPayload.flowPacingProfiles.vocabPreset, undefined);
  assert.equal(getPayload.flowPacingResolved.ranked.preset, 'turbo');
  assert.equal(getPayload.flowPacingResolved.practice.preset, 'fast');
  assert.equal(getPayload.flowPacingResolved.vocabUi, undefined);
  assert.deepEqual(getPayload.tournamentBotPolicy, newPolicy);
});

test('partial bot settings updates preserve existing prize scaling and accept zero and false values', () => {
  CONFIG_CACHE_STORE.cache = {};
  const nk = new GameSettingsMockNakama();
  const logger = createLogger();
  const ctx = { userId: 'admin1', env: { ADMIN_TELEGRAM_IDS: '1' } };
  nk.config.set('bot_tournament_default_policy', { rewardCoinMultiplier: 0.5 });
  rpcAdminUpdateGameSettings(ctx, logger, nk, JSON.stringify({
    expectedConfigRevision: 0,
    tournamentBotPolicy: { enabled: false, fillOnStart: false, replaceMissingBeforeMatch: false,
      skipMmrBonusWhenBotInfluenced: false, botMmr: 0,
      difficulty: { nearMissChance: 0, roundDelayReductionMs: 0, roundAccuracyBonus: 0 } },
  }));
  const saved = JSON.parse(rpcGetGameSettings(ctx, logger, nk, '{}'));
  assert.equal(saved.tournamentBotPolicy.rewardCoinMultiplier, 0.5);
  assert.equal(saved.tournamentBotEnabled, false);
  assert.equal(saved.tournamentBotFillOnStart, false);
  assert.equal(saved.tournamentBotReplaceMissingBeforeMatch, false);
  assert.equal(saved.tournamentBotSkipMmrBonusWhenBotInfluenced, false);
  assert.equal(saved.tournamentBotMmr, 0);
  assert.equal(saved.tournamentBotNearMissChance, 0);
  assert.equal(saved.tournamentBotRoundAccuracyBonus, 0);
  assert.equal(saved.tournamentBotRoundDelayReductionMs, 0);
});

test('invalid partial bot edits leave the saved profile and revision intact', () => {
  CONFIG_CACHE_STORE.cache = {};
  const nk = new GameSettingsMockNakama();
  const logger = createLogger();
  const ctx = { userId: 'admin1', env: { ADMIN_TELEGRAM_IDS: '1' } };
  const update = (patch) => rpcAdminUpdateGameSettings(ctx, logger, nk,
    JSON.stringify({ expectedConfigRevision: nk.revision, ...patch }));
  update({ tournamentBotBaseAccuracy: 0.8, tournamentBotMinDelayMs: 400, tournamentBotMaxDelayMs: 600 });
  const saved = JSON.parse(rpcGetGameSettings(ctx, logger, nk, '{}'));
  assert.equal(saved.tournamentBotBaseAccuracy, 0.8);
  for (const patch of [
    { tournamentBotEnabled: 'false' },
    { tournamentBotMmr: 10001 },
    { tournamentBotPolicy: { difficulty: { minAccuracy: 0.81 } } },
    { tournamentBotMaxAccuracy: 0.79 },
    { tournamentBotRoundAccuracyBonus: 0.101 },
    { tournamentBotPolicy: { difficulty: { minDelayMs: 601 } } },
    { tournamentBotMaxDelayMs: 399 },
    { tournamentBotRoundDelayReductionMs: 0.5 },
    { tournamentBotNearMissChance: -0.01 },
  ]) {
    assert.throws(() => update(patch), /switch value|cannot exceed|Enter a/);
    assert.equal(nk.revision, 1);
  }
  const reloaded = JSON.parse(rpcGetGameSettings(ctx, logger, nk, '{}'));
  assert.deepEqual(reloaded.tournamentBotPolicy, saved.tournamentBotPolicy);
});

test('get_game_settings bypasses stale cache for strongly consistent keys', () => {
  const nk = new GameSettingsMockNakama();
  const logger = createLogger();
  const ctx = {
    userId: 'admin1',
    env: {
      ADMIN_TELEGRAM_IDS: '1',
    },
  };

  nk.config.set('question_counts', { default: 37 });
  nk.config.set('time_per_question_ms', 21000);
  nk.config.set('flow_pacing_profiles', {
    rankedPreset: 'balanced',
    practicePreset: 'turbo',
  });
  nk.config.set('bot_tournament_default_policy', {
    enabled: true,
    fillOnStart: true,
    replaceMissingBeforeMatch: true,
    botMmr: 2111,
    rewardCoinMultiplier: 0.41,
    skipMmrBonusWhenBotInfluenced: false,
  });
  nk.config.set('bot_tournament_difficulty_profile', {
    baseAccuracy: 0.83,
    minAccuracy: 0.65,
    maxAccuracy: 0.97,
    roundAccuracyBonus: 0.02,
    minDelayMs: 800,
    maxDelayMs: 2600,
    roundDelayReductionMs: 95,
    nearMissChance: 0.38,
  });

  const farFuture = Date.now() + 5 * 60 * 1000;
  CONFIG_CACHE_STORE.cache = {
    question_counts: { value: { default: 5 }, expiresAt: farFuture },
    time_per_question_ms: { value: 5000, expiresAt: farFuture },
    flow_pacing_profiles: {
      value: {
        rankedPreset: 'classic',
        practicePreset: 'classic',
      },
      expiresAt: farFuture,
    },
    bot_tournament_default_policy: {
      value: {
        enabled: false,
        fillOnStart: false,
        replaceMissingBeforeMatch: false,
        botMmr: 1000,
        rewardCoinMultiplier: 1,
        skipMmrBonusWhenBotInfluenced: true,
      },
      expiresAt: farFuture,
    },
    bot_tournament_difficulty_profile: {
      value: {
        baseAccuracy: 0.2,
        minAccuracy: 0.2,
        maxAccuracy: 0.2,
        roundAccuracyBonus: 0,
        minDelayMs: 100,
        maxDelayMs: 100,
        roundDelayReductionMs: 0,
        nearMissChance: 0,
      },
      expiresAt: farFuture,
    },
  };

  const getRaw = rpcGetGameSettings(ctx, logger, nk, '{}');
  const payload = JSON.parse(getRaw);

  assert.equal(payload.questionsPerMatch, 37);
  assert.equal(payload.questionsPerMatchNormal, 37);
  assert.equal(payload.questionsPerMatchVocabulary, 300);
  assert.equal(payload.timePerQuestion, 21);
  assert.equal(payload.flowPacingProfiles.rankedPreset, 'balanced');
  assert.equal(payload.flowPacingProfiles.practicePreset, 'turbo');
  assert.equal(payload.flowPacingProfiles.vocabPreset, undefined);
  assert.equal(payload.flowPacingResolved.ranked.preset, 'balanced');
  assert.equal(payload.flowPacingResolved.practice.preset, 'turbo');
  assert.equal(payload.flowPacingResolved.vocabUi, undefined);
  assert.equal(payload.tournamentBotPolicy.botMmr, 2111);
  assert.equal(payload.tournamentBotPolicy.skipMmrBonusWhenBotInfluenced, false);
  assert.equal(payload.tournamentBotPolicy.difficulty.baseAccuracy, 0.83);
  assert.equal(payload.tournamentBotPolicy.difficulty.nearMissChance, 0.38);
});

test('admin update rejects invalid flow pacing presets', () => {
  CONFIG_CACHE_STORE.cache = {};

  const nk = new GameSettingsMockNakama();
  const logger = createLogger();
  const ctx = {
    userId: 'admin1',
    env: {
      ADMIN_TELEGRAM_IDS: '1',
    },
  };

  assert.throws(() => {
    rpcAdminUpdateGameSettings(
      ctx,
      logger,
      nk,
      JSON.stringify({
        expectedConfigRevision: 0,
        flowPacingProfiles: {
          rankedPreset: 'warp',
          practicePreset: 'turbo',
        },
      })
    );
  }, /Ranked flow preset must be one of: classic, balanced, turbo/);
});

test('invalid match rules and notification fields never silently change a saved revision', () => {
  CONFIG_CACHE_STORE.cache = {};
  const nk = new GameSettingsMockNakama();
  const ctx = { userId: 'admin1', env: { ADMIN_TELEGRAM_IDS: '1' } };
  const update = patch => rpcAdminUpdateGameSettings(ctx, createLogger(), nk,
    JSON.stringify({ expectedConfigRevision: nk.revision, ...patch }));
  update({ timePerQuestion: 15, communityAlertsEnabled: true, telegramDispatchPerRun: 0,
    telegramMiniappDeeplinkBase: 'https://t.me/bk_test_bot?startapp={payload}' });
  const original = [...nk.config], revision = nk.revision;
  for (const invalid of [
    { questionsPerMatch: 2.5 }, { questionsPerMatchNormal: 10.9 }, { questions_per_match_vocabulary: 9.5 },
    { maxQuestionsPerMatchNormal: 2.2 }, { max_questions_per_match_vocabulary: 5.5 },
    { timePerQuestion: 10.05 }, { communityOnlineThreshold: 3.21 }, { community_online_cooldown_minutes: 1.5 },
    { communityDispatchBatchSize: 20.25 }, { telegram_dispatch_per_run: 0.01 }, { communityAlertsEnabled: 'maybe' },
    { telegramMiniappDeeplinkBase: 'bad link' }, { telegramMiniappDeeplinkBase: 'https://t.me/bot?startapp=fixed' },
    { telegramMiniappDeeplinkBase: 'https://t.me/bot?startapp={payload}&startapp={payload}' },
  ]) {
    assert.throws(() => update(invalid), /whole number|link|switch value|startapp/);
    assert.equal(nk.revision, revision);
    assert.deepEqual([...nk.config], original);
  }
});
