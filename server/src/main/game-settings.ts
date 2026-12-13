import { gameNumberErrors, miniAppLinkError, type GameNumberErrors } from '../shared/game-setting-rules';
import { getConductPolicy, validateConductPolicy } from './ranked-conduct';
import { feedbackPolicyErrors } from '../shared/match-feedback';
import { withAdminMutationAudit } from './admin-mutation-audit';
import { requireAdmin, logAdminAction } from './admin';
import {
  getDbConfig,
  getMatchFeedbackPolicy,
  getFlowPacingProfiles,
  getFlowPacingResolved,
  getQuestionCountDefaults,
  getQuestionCountCaps,
  getQuestionsPerMatch,
  getQuestionsPerMatchByCategoryType,
  normalizeFlowPacingProfiles,
  getTimePerQuestionMs,
  invalidateConfigCache,
  isValidFlowRevealDelayMs,
  type FlowPacingProfiles,
} from './config';
import {
  normalizeTournamentBotPolicy,
  getGlobalTournamentBotPolicy,
  sanitizeTournamentBotPolicyOverride,
  TournamentBotPolicy,
} from './tournament-bots';

// GAME SETTINGS RPCs
// ============================================================================

function parseBoolean(value: any, fallback: boolean): boolean {
  if (value === true || value === 'true' || value === 1 || value === '1' || value === 't') return true;
  if (value === false || value === 'false' || value === 0 || value === '0' || value === 'f') return false;
  return fallback;
}

function parseIntNumber(value: any, fallback: number, minValue: number, maxValue: number): number {
  var parsed = typeof value === 'number' ? value : parseInt(String(value), 10);
  if (!Number.isFinite(parsed)) parsed = fallback;
  parsed = Math.floor(parsed);
  if (parsed < minValue) parsed = minValue;
  if (parsed > maxValue) parsed = maxValue;
  return parsed;
}

function stableSettingsJson(value: any): string {
  return JSON.stringify(value, function(_key, item) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
    var ordered: { [key: string]: any } = {};
    Object.keys(item).sort().forEach(function(key) {
      if (item[key] !== undefined) ordered[key] = item[key];
    });
    return ordered;
  });
}

function readQuestionCountsConfig(nk: nkruntime.Nakama, logger: nkruntime.Logger): any {
  var normalDefault = getQuestionsPerMatchByCategoryType(nk, logger, 'normal');
  var vocabularyDefault = getQuestionsPerMatchByCategoryType(nk, logger, 'vocabulary');
  return getDbConfig(nk, logger, 'question_counts', {
    default: normalDefault,
    default_normal: normalDefault,
    default_vocabulary: vocabularyDefault,
  });
}

function hasTournamentBotSettingsInput(request: any): boolean {
  if (!request || typeof request !== 'object') return false;
  var keys = [
    'tournamentBotPolicy',
    'tournament_bot_policy',
    'tournamentBotEnabled',
    'tournamentBotFillOnStart',
    'tournamentBotReplaceMissingBeforeMatch',
    'tournamentBotMmr',
    'tournamentBotSkipMmrBonusWhenBotInfluenced',
    'tournamentBotBaseAccuracy',
    'tournamentBotMinAccuracy',
    'tournamentBotMaxAccuracy',
    'tournamentBotRoundAccuracyBonus',
    'tournamentBotMinDelayMs',
    'tournamentBotMaxDelayMs',
    'tournamentBotRoundDelayReductionMs',
    'tournamentBotNearMissChance',
  ];
  for (var i = 0; i < keys.length; i++) {
    if (Object.prototype.hasOwnProperty.call(request, keys[i])) {
      return true;
    }
  }
  return false;
}

function hasFlowPacingSettingsInput(request: any): boolean {
  if (!request || typeof request !== 'object') return false;
  return (
    Object.prototype.hasOwnProperty.call(request, 'flowPacingProfiles')
    || Object.prototype.hasOwnProperty.call(request, 'flow_pacing_profiles')
  );
}

function readFlowPacingPayload(request: any): any {
  return request.flowPacingProfiles !== undefined
    ? request.flowPacingProfiles
    : request.flow_pacing_profiles;
}

function validateFlowPacingPayload(payload: any): void {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('Flow pacing profiles must be an object');
  }

  var hasRankedPreset = Object.prototype.hasOwnProperty.call(payload, 'rankedPreset');
  var hasPracticePreset = Object.prototype.hasOwnProperty.call(payload, 'practicePreset');
  var hasTournamentPreset = Object.prototype.hasOwnProperty.call(payload, 'tournamentPreset');
  var rankedPreset = hasRankedPreset ? String((payload as any).rankedPreset || '').trim().toLowerCase() : '';
  var practicePreset = hasPracticePreset ? String((payload as any).practicePreset || '').trim().toLowerCase() : '';
  var tournamentPreset = hasTournamentPreset ? String((payload as any).tournamentPreset || '').trim().toLowerCase() : '';

  if (hasRankedPreset && !(rankedPreset === 'classic' || rankedPreset === 'balanced' || rankedPreset === 'turbo')) {
    throw new Error('Ranked flow preset must be one of: classic, balanced, turbo');
  }
  if (hasPracticePreset && !(practicePreset === 'classic' || practicePreset === 'fast' || practicePreset === 'turbo')) {
    throw new Error('Practice flow preset must be one of: classic, fast, turbo');
  }
  if (
    hasTournamentPreset &&
    !(tournamentPreset === 'classic' || tournamentPreset === 'balanced' || tournamentPreset === 'fast' || tournamentPreset === 'turbo')
  ) {
    throw new Error('Tournament flow preset must be one of: classic, balanced, fast, turbo');
  }
  if (Object.prototype.hasOwnProperty.call(payload, 'revealDelayMs')
    && payload.revealDelayMs !== null
    && !isValidFlowRevealDelayMs(payload.revealDelayMs)) {
    throw new Error('Reveal delay must be a whole number from 0 to 10000 milliseconds or null');
  }
  for (var field of ['questionReadMs', 'roundIntroMs']) {
    if (Object.prototype.hasOwnProperty.call(payload, field) && payload[field] !== null && !isValidFlowRevealDelayMs(payload[field])) {
      throw new Error(field + ' must be a whole number from 0 to 10000 milliseconds or null');
    }
  }
}

function applyFlowPacingProfilesFromRequest(request: any, currentProfiles: FlowPacingProfiles): FlowPacingProfiles {
  var pacingPayload = readFlowPacingPayload(request);
  if (pacingPayload === undefined) {
    return currentProfiles;
  }
  validateFlowPacingPayload(pacingPayload);
  return normalizeFlowPacingProfiles(pacingPayload, currentProfiles);
}

function checkNumberErrors(errors: GameNumberErrors): void {
  const key = Object.keys(errors)[0] as keyof GameNumberErrors;
  if (key) throw new Error(key + ' — ' + errors[key]);
}

function applyTournamentBotSettingsFromRequest(request: any, current: TournamentBotPolicy): TournamentBotPolicy {
  const policy = request.tournamentBotPolicy ?? request.tournament_bot_policy ?? {};
  const difficulty = policy.difficulty ?? policy.difficultyProfile ?? policy.difficulty_profile ?? {};
  if (typeof policy !== 'object' || Array.isArray(policy) || typeof difficulty !== 'object' || Array.isArray(difficulty)) {
    throw new Error('Tournament bot settings must be an object');
  }
  // Resolve partial and legacy flat updates before comparing related limits.
  // Normalizing each fragment first could silently swap or clamp an invalid pair.
  const merged = { ...current.difficulty };
  for (const key of Object.keys(merged) as (keyof typeof merged)[]) {
    const flat = 'tournamentBot' + key[0].toUpperCase() + key.slice(1);
    if (request[flat] !== undefined) merged[key] = request[flat];
    else if (difficulty[key] !== undefined) merged[key] = difficulty[key];
  }
  const mmr = request.tournamentBotMmr !== undefined ? request.tournamentBotMmr :
    policy.botMmr !== undefined ? policy.botMmr : policy.bot_mmr !== undefined ? policy.bot_mmr : current.botMmr;
  checkNumberErrors(gameNumberErrors({ ...merged, botMmr: mmr }));
  const overrides = sanitizeTournamentBotPolicyOverride(policy);
  for (const key of ['enabled', 'fillOnStart', 'replaceMissingBeforeMatch', 'skipMmrBonusWhenBotInfluenced']) {
    const flat = 'tournamentBot' + key[0].toUpperCase() + key.slice(1);
    const snake = key.replace(/[A-Z]/g, char => '_' + char.toLowerCase());
    const value = request[flat] !== undefined ? request[flat] : policy[key] !== undefined ? policy[key] : policy[snake];
    if (value !== undefined) {
      if (typeof value !== 'boolean') throw new Error('Expected a switch value for ' + key);
      overrides[key] = value;
    }
  }
  return normalizeTournamentBotPolicy({ ...overrides, botMmr: mmr, difficulty: merged }, current);
}

export function rpcGetGameSettings(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  try {
    var revisionRows = nk.sqlQuery('SELECT revision FROM game_settings_revision WHERE singleton=true', []);
    if (!Array.isArray(revisionRows) || revisionRows.length !== 1) throw new Error('Game settings revision unavailable');
    var configRevision = Number(revisionRows[0].revision);
    if (!Number.isSafeInteger(configRevision)) throw new Error('Invalid game settings revision');
    var questionCountDefaults = getQuestionCountDefaults(nk, logger);
    var questionsPerMatch = getQuestionsPerMatch(nk, logger);
    var questionsPerMatchNormal = questionCountDefaults.normalDefault;
    var questionsPerMatchVocabulary = questionCountDefaults.vocabularyDefault;
    var questionCountCaps = getQuestionCountCaps(nk, logger);
    var timePerQuestionMs = getTimePerQuestionMs(nk, logger);
    var timePerQuestion = Math.round(timePerQuestionMs / 1000); // Convert to seconds for UI
    var flowPacingProfiles = getFlowPacingProfiles(nk, logger);
    var flowPacingResolved = getFlowPacingResolved(nk, logger);
    var tournamentBotPolicy = getGlobalTournamentBotPolicy(nk, logger);
    var communityAlertsEnabled = parseBoolean(
      getDbConfig(nk, logger, 'community_alerts_enabled', true as any),
      true
    );
    var communityOnlineThreshold = parseIntNumber(
      getDbConfig(nk, logger, 'community_online_threshold', 2 as any),
      2,
      1,
      1000000
    );
    var communityOnlineCooldownMinutes = parseIntNumber(
      getDbConfig(nk, logger, 'community_online_cooldown_minutes', 60 as any),
      60,
      1,
      1440
    );
    var communityDispatchBatchSize = parseIntNumber(
      getDbConfig(nk, logger, 'community_dispatch_batch_size', 200 as any),
      200,
      10,
      2000
    );
    var telegramDispatchPerRun = parseIntNumber(
      getDbConfig(nk, logger, 'telegram_dispatch_per_run', 25 as any),
      25,
      0,
      500
    );
    var telegramMiniappDeeplinkBase = String(
      getDbConfig(nk, logger, 'telegram_miniapp_deeplink_base', '' as any) || ''
    ).trim();

    logger.info(
      'get_game_settings: questionsPerMatchNormal='
      + questionsPerMatchNormal
      + ', questionsPerMatchVocabulary='
      + questionsPerMatchVocabulary
      + ', timePerQuestion='
      + timePerQuestion
    );

    return JSON.stringify({
      configRevision: configRevision,
      matchFeedback: getMatchFeedbackPolicy(nk, logger),
      rankedConductPolicy: getConductPolicy(nk, logger),
      questionsPerMatch: questionsPerMatch,
      questionsPerMatchNormal: questionsPerMatchNormal,
      questionsPerMatchVocabulary: questionsPerMatchVocabulary,
      maxQuestionsPerMatchNormal: questionCountCaps.normalMax,
      maxQuestionsPerMatchVocabulary: questionCountCaps.vocabularyMax,
      timePerQuestion: timePerQuestion,
      flowPacingProfiles: flowPacingProfiles,
      flowPacingResolved: flowPacingResolved,
      tournamentBotPolicy: tournamentBotPolicy,
      tournamentBotEnabled: tournamentBotPolicy.enabled,
      tournamentBotFillOnStart: tournamentBotPolicy.fillOnStart,
      tournamentBotReplaceMissingBeforeMatch: tournamentBotPolicy.replaceMissingBeforeMatch,
      tournamentBotMmr: tournamentBotPolicy.botMmr,
      tournamentBotSkipMmrBonusWhenBotInfluenced: tournamentBotPolicy.skipMmrBonusWhenBotInfluenced,
      tournamentBotBaseAccuracy: tournamentBotPolicy.difficulty.baseAccuracy,
      tournamentBotMinAccuracy: tournamentBotPolicy.difficulty.minAccuracy,
      tournamentBotMaxAccuracy: tournamentBotPolicy.difficulty.maxAccuracy,
      tournamentBotRoundAccuracyBonus: tournamentBotPolicy.difficulty.roundAccuracyBonus,
      tournamentBotMinDelayMs: tournamentBotPolicy.difficulty.minDelayMs,
      tournamentBotMaxDelayMs: tournamentBotPolicy.difficulty.maxDelayMs,
      tournamentBotRoundDelayReductionMs: tournamentBotPolicy.difficulty.roundDelayReductionMs,
      tournamentBotNearMissChance: tournamentBotPolicy.difficulty.nearMissChance,
      communityAlertsEnabled: communityAlertsEnabled,
      communityOnlineThreshold: communityOnlineThreshold,
      communityOnlineCooldownMinutes: communityOnlineCooldownMinutes,
      communityDispatchBatchSize: communityDispatchBatchSize,
      telegramDispatchPerRun: telegramDispatchPerRun,
      telegramMiniappDeeplinkBase: telegramMiniappDeeplinkBase,
    });
  } catch (error) {
    logger.error('Get game settings error: ' + error);
    throw error;
  }
}

// RPC: Admin update game settings
export function rpcAdminUpdateGameSettings(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  try {
    var admin = requireAdmin(ctx, nk, logger);
    var request = JSON.parse(payload || '{}');
    if (!Number.isSafeInteger(request.expectedConfigRevision) || request.expectedConfigRevision < 0) {
      throw new Error('Expected game settings revision required');
    }
    nk = withAdminMutationAudit(nk, ctx.userId || '', admin.telegramId, 'update_game_settings', request);
    invalidateConfigCache();
    var changes: { [key: string]: any } = {};
    if (request.matchFeedback !== undefined) {
      var feedbackErrors = feedbackPolicyErrors(request.matchFeedback);
      if (feedbackErrors.length) throw new Error(feedbackErrors.join(' '));
      changes.match_feedback = request.matchFeedback;
    }
    if (request.rankedConductPolicy !== undefined) changes.ranked_conduct_policy = validateConductPolicy(request.rankedConductPolicy);

    var questionsPerMatch = request.questionsPerMatch;
    var questionsPerMatchNormal = request.questionsPerMatchNormal;
    if (questionsPerMatchNormal === undefined) {
      questionsPerMatchNormal = request.questions_per_match_normal;
    }
    var questionsPerMatchVocabulary = request.questionsPerMatchVocabulary;
    if (questionsPerMatchVocabulary === undefined) {
      questionsPerMatchVocabulary = request.questions_per_match_vocabulary;
    }
    var maxQuestionsPerMatchNormal = request.maxQuestionsPerMatchNormal;
    if (maxQuestionsPerMatchNormal === undefined) {
      maxQuestionsPerMatchNormal = request.max_questions_per_match_normal;
    }
    var maxQuestionsPerMatchVocabulary = request.maxQuestionsPerMatchVocabulary;
    if (maxQuestionsPerMatchVocabulary === undefined) {
      maxQuestionsPerMatchVocabulary = request.max_questions_per_match_vocabulary;
    }
    var timePerQuestion = request.timePerQuestion;
    var communityAlertsEnabled = request.communityAlertsEnabled;
    if (communityAlertsEnabled === undefined) {
      communityAlertsEnabled = request.community_alerts_enabled;
    }
    var communityOnlineThreshold = request.communityOnlineThreshold;
    if (communityOnlineThreshold === undefined) {
      communityOnlineThreshold = request.community_online_threshold;
    }
    var communityOnlineCooldownMinutes = request.communityOnlineCooldownMinutes;
    if (communityOnlineCooldownMinutes === undefined) {
      communityOnlineCooldownMinutes = request.community_online_cooldown_minutes;
    }
    var communityDispatchBatchSize = request.communityDispatchBatchSize;
    if (communityDispatchBatchSize === undefined) {
      communityDispatchBatchSize = request.community_dispatch_batch_size;
    }
    var telegramDispatchPerRun = request.telegramDispatchPerRun;
    if (telegramDispatchPerRun === undefined) {
      telegramDispatchPerRun = request.telegram_dispatch_per_run;
    }
    var telegramMiniappDeeplinkBase = request.telegramMiniappDeeplinkBase;
    if (telegramMiniappDeeplinkBase === undefined) {
      telegramMiniappDeeplinkBase = request.telegram_miniapp_deeplink_base;
    }
    var flowPacingProfiles = readFlowPacingPayload(request);
    var hasTournamentBotInput = hasTournamentBotSettingsInput(request);
    var hasFlowPacingInput = hasFlowPacingSettingsInput(request);
    var hasQuestionCountInput = questionsPerMatch !== undefined
      || questionsPerMatchNormal !== undefined
      || questionsPerMatchVocabulary !== undefined
      || maxQuestionsPerMatchNormal !== undefined
      || maxQuestionsPerMatchVocabulary !== undefined;
    var hasCommunitySettingsInput = communityAlertsEnabled !== undefined
      || communityOnlineThreshold !== undefined
      || communityOnlineCooldownMinutes !== undefined
      || communityDispatchBatchSize !== undefined
      || telegramDispatchPerRun !== undefined
      || telegramMiniappDeeplinkBase !== undefined;

    if (questionsPerMatch !== undefined) checkNumberErrors(gameNumberErrors({ questionsPerMatchNormal: questionsPerMatch }));
    checkNumberErrors(gameNumberErrors({
      questionsPerMatchNormal, questionsPerMatchVocabulary, maxQuestionsPerMatchNormal,
      maxQuestionsPerMatchVocabulary, timePerQuestion, communityOnlineThreshold,
      communityOnlineCooldownMinutes, communityDispatchBatchSize, telegramDispatchPerRun,
    }));
    if (communityAlertsEnabled !== undefined && typeof communityAlertsEnabled !== 'boolean') {
      throw new Error('Expected a switch value for community alerts');
    }
    if (telegramMiniappDeeplinkBase !== undefined) {
      if (typeof telegramMiniappDeeplinkBase !== 'string') {
        throw new Error('Telegram Mini App deeplink base must be a string');
      }
      const problem = miniAppLinkError(telegramMiniappDeeplinkBase);
      if (problem) throw new Error(problem);
    }

    if (hasFlowPacingInput) {
      validateFlowPacingPayload(flowPacingProfiles);
    }

    // Get old values for audit
    var oldQuestionCounts = readQuestionCountsConfig(nk, logger);
    var oldQuestionCountDefaults = getQuestionCountDefaults(nk, logger);
    var oldQuestionsPerMatch = getQuestionsPerMatch(nk, logger);
    var oldQuestionsPerMatchNormal = oldQuestionCountDefaults.normalDefault;
    var oldQuestionsPerMatchVocabulary = oldQuestionCountDefaults.vocabularyDefault;
    var oldQuestionCountCaps = getQuestionCountCaps(nk, logger);
    var oldMaxQuestionsPerMatchNormal = oldQuestionCountCaps.normalMax;
    var oldMaxQuestionsPerMatchVocabulary = oldQuestionCountCaps.vocabularyMax;
    var oldTimePerQuestion = Math.round(getTimePerQuestionMs(nk, logger) / 1000);
    var oldFlowPacingProfiles = getFlowPacingProfiles(nk, logger);
    var oldMatchFeedback = getMatchFeedbackPolicy(nk, logger);
    var oldTournamentBotPolicy = getGlobalTournamentBotPolicy(nk, logger);
    var oldCommunityAlertsEnabled = parseBoolean(
      getDbConfig(nk, logger, 'community_alerts_enabled', true as any),
      true
    );
    var oldCommunityOnlineThreshold = parseIntNumber(
      getDbConfig(nk, logger, 'community_online_threshold', 2 as any),
      2,
      1,
      1000000
    );
    var oldCommunityOnlineCooldownMinutes = parseIntNumber(
      getDbConfig(nk, logger, 'community_online_cooldown_minutes', 60 as any),
      60,
      1,
      1440
    );
    var oldCommunityDispatchBatchSize = parseIntNumber(
      getDbConfig(nk, logger, 'community_dispatch_batch_size', 200 as any),
      200,
      10,
      2000
    );
    var oldTelegramDispatchPerRun = parseIntNumber(
      getDbConfig(nk, logger, 'telegram_dispatch_per_run', 25 as any),
      25,
      0,
      500
    );
    var oldTelegramMiniappDeeplinkBase = String(
      getDbConfig(nk, logger, 'telegram_miniapp_deeplink_base', '' as any) || ''
    ).trim();

    // Update question count config
    var updatedQuestionsPerMatch = oldQuestionsPerMatch;
    var updatedQuestionsPerMatchNormal = oldQuestionsPerMatchNormal;
    var updatedQuestionsPerMatchVocabulary = oldQuestionsPerMatchVocabulary;
    var updatedMaxQuestionsPerMatchNormal = oldMaxQuestionsPerMatchNormal;
    var updatedMaxQuestionsPerMatchVocabulary = oldMaxQuestionsPerMatchVocabulary;
    if (hasQuestionCountInput) {
      updatedQuestionsPerMatchNormal = questionsPerMatchNormal !== undefined
        ? parseIntNumber(questionsPerMatchNormal, oldQuestionsPerMatchNormal, 1, 1000)
        : (questionsPerMatch !== undefined
          ? parseIntNumber(questionsPerMatch, oldQuestionsPerMatchNormal, 1, 1000)
          : parseIntNumber(
            oldQuestionCounts && oldQuestionCounts.default_normal,
            oldQuestionsPerMatchNormal,
            1,
            1000
          ));
      updatedQuestionsPerMatchVocabulary = questionsPerMatchVocabulary !== undefined
        ? parseIntNumber(questionsPerMatchVocabulary, oldQuestionsPerMatchVocabulary, 1, 1000)
        : parseIntNumber(
          oldQuestionCounts && oldQuestionCounts.default_vocabulary,
          oldQuestionsPerMatchVocabulary,
          1,
          1000
        );
      updatedQuestionsPerMatch = updatedQuestionsPerMatchNormal;
      updatedMaxQuestionsPerMatchNormal = maxQuestionsPerMatchNormal !== undefined
        ? parseIntNumber(maxQuestionsPerMatchNormal, oldMaxQuestionsPerMatchNormal, 1, 1000)
        : parseIntNumber(oldQuestionCounts && oldQuestionCounts.max_normal, oldMaxQuestionsPerMatchNormal, 1, 1000);
      updatedMaxQuestionsPerMatchVocabulary = maxQuestionsPerMatchVocabulary !== undefined
        ? parseIntNumber(maxQuestionsPerMatchVocabulary, oldMaxQuestionsPerMatchVocabulary, 1, 1000)
        : parseIntNumber(oldQuestionCounts && oldQuestionCounts.max_vocabulary, oldMaxQuestionsPerMatchVocabulary, 1, 1000);
      if (updatedQuestionsPerMatchNormal > updatedMaxQuestionsPerMatchNormal) {
        throw new Error('Default questions for normal categories cannot exceed max normal questions');
      }
      if (updatedQuestionsPerMatchVocabulary > updatedMaxQuestionsPerMatchVocabulary) {
        throw new Error('Default questions for vocabulary categories cannot exceed max vocabulary questions');
      }
      var mergedQuestionCounts = oldQuestionCounts && typeof oldQuestionCounts === 'object'
        ? JSON.parse(JSON.stringify(oldQuestionCounts))
        : {};
      mergedQuestionCounts.default = updatedQuestionsPerMatch;
      mergedQuestionCounts.default_normal = updatedQuestionsPerMatchNormal;
      mergedQuestionCounts.default_vocabulary = updatedQuestionsPerMatchVocabulary;
      mergedQuestionCounts.max_normal = updatedMaxQuestionsPerMatchNormal;
      mergedQuestionCounts.max_vocabulary = updatedMaxQuestionsPerMatchVocabulary;
      changes.question_counts = mergedQuestionCounts;
    }

    // Update time per question (store as milliseconds for consistency)
    if (timePerQuestion !== undefined) {
      var timePerQuestionMs = timePerQuestion * 1000;
      changes.time_per_question_ms = timePerQuestionMs;
    }

    var updatedFlowPacingProfiles = oldFlowPacingProfiles;
    if (hasFlowPacingInput) {
      updatedFlowPacingProfiles = applyFlowPacingProfilesFromRequest(request, oldFlowPacingProfiles);
      changes.flow_pacing_profiles = updatedFlowPacingProfiles;
    }

    var updatedTournamentBotPolicy = oldTournamentBotPolicy;
    if (hasTournamentBotInput) {
      updatedTournamentBotPolicy = applyTournamentBotSettingsFromRequest(request, oldTournamentBotPolicy);
      changes.bot_tournament_default_policy = {
        enabled: updatedTournamentBotPolicy.enabled,
        fillOnStart: updatedTournamentBotPolicy.fillOnStart,
        replaceMissingBeforeMatch: updatedTournamentBotPolicy.replaceMissingBeforeMatch,
        botMmr: updatedTournamentBotPolicy.botMmr,
        rewardCoinMultiplier: updatedTournamentBotPolicy.rewardCoinMultiplier,
        skipMmrBonusWhenBotInfluenced: updatedTournamentBotPolicy.skipMmrBonusWhenBotInfluenced,
      };
      changes.bot_tournament_difficulty_profile = updatedTournamentBotPolicy.difficulty;
    }

    var updatedCommunityAlertsEnabled = oldCommunityAlertsEnabled;
    var updatedCommunityOnlineThreshold = oldCommunityOnlineThreshold;
    var updatedCommunityOnlineCooldownMinutes = oldCommunityOnlineCooldownMinutes;
    var updatedCommunityDispatchBatchSize = oldCommunityDispatchBatchSize;
    var updatedTelegramDispatchPerRun = oldTelegramDispatchPerRun;
    var updatedTelegramMiniappDeeplinkBase = oldTelegramMiniappDeeplinkBase;

    if (communityAlertsEnabled !== undefined) {
      updatedCommunityAlertsEnabled = parseBoolean(communityAlertsEnabled, oldCommunityAlertsEnabled);
      changes.community_alerts_enabled = updatedCommunityAlertsEnabled;
    }
    if (communityOnlineThreshold !== undefined) {
      updatedCommunityOnlineThreshold = parseIntNumber(communityOnlineThreshold, oldCommunityOnlineThreshold, 1, 1000000);
      changes.community_online_threshold = updatedCommunityOnlineThreshold;
    }
    if (communityOnlineCooldownMinutes !== undefined) {
      updatedCommunityOnlineCooldownMinutes = parseIntNumber(
        communityOnlineCooldownMinutes,
        oldCommunityOnlineCooldownMinutes,
        1,
        1440
      );
      changes.community_online_cooldown_minutes = updatedCommunityOnlineCooldownMinutes;
    }
    if (communityDispatchBatchSize !== undefined) {
      updatedCommunityDispatchBatchSize = parseIntNumber(
        communityDispatchBatchSize,
        oldCommunityDispatchBatchSize,
        10,
        2000
      );
      changes.community_dispatch_batch_size = updatedCommunityDispatchBatchSize;
    }
    if (telegramDispatchPerRun !== undefined) {
      updatedTelegramDispatchPerRun = parseIntNumber(telegramDispatchPerRun, oldTelegramDispatchPerRun, 0, 500);
      changes.telegram_dispatch_per_run = updatedTelegramDispatchPerRun;
    }
    if (telegramMiniappDeeplinkBase !== undefined) {
      updatedTelegramMiniappDeeplinkBase = String(telegramMiniappDeeplinkBase || '').trim();
      changes.telegram_miniapp_deeplink_base = updatedTelegramMiniappDeeplinkBase;
    }

    var saved: nkruntime.SqlQueryResult;
    try {
      saved = nk.sqlQuery('SELECT apply_game_settings_revision($1,$2::jsonb) AS revision', [
        request.expectedConfigRevision, stableSettingsJson(changes),
      ]);
    } catch (commitError) {
      if (String(commitError).indexOf('GAME_SETTINGS_CONFLICT') !== -1) {
        var currentRows = nk.sqlQuery('SELECT revision FROM game_settings_revision WHERE singleton=true', []);
        return JSON.stringify({ success: false, conflict: true,
          currentRevision: Array.isArray(currentRows) && currentRows.length ? Number(currentRows[0].revision) : null });
      }
      throw commitError;
    }
    if (!Array.isArray(saved) || saved.length !== 1 || !Number.isSafeInteger(Number(saved[0].revision))) {
      throw new Error('Game settings commit receipt unavailable');
    }
    var configRevision = Number(saved[0].revision);
    invalidateConfigCache();

    // Log audit
    logAdminAction(
      nk,
      logger,
      ctx.userId || '',
      admin.telegramId,
      'game_settings_update',
      'game_config',
      'global',
      {
        questionsPerMatch: oldQuestionsPerMatch,
        questionsPerMatchNormal: oldQuestionsPerMatchNormal,
        questionsPerMatchVocabulary: oldQuestionsPerMatchVocabulary,
        maxQuestionsPerMatchNormal: oldMaxQuestionsPerMatchNormal,
        maxQuestionsPerMatchVocabulary: oldMaxQuestionsPerMatchVocabulary,
        timePerQuestion: oldTimePerQuestion,
        flowPacingProfiles: oldFlowPacingProfiles,
        matchFeedback: oldMatchFeedback,
        tournamentBotPolicy: oldTournamentBotPolicy,
        communityAlertsEnabled: oldCommunityAlertsEnabled,
        communityOnlineThreshold: oldCommunityOnlineThreshold,
        communityOnlineCooldownMinutes: oldCommunityOnlineCooldownMinutes,
        communityDispatchBatchSize: oldCommunityDispatchBatchSize,
        telegramDispatchPerRun: oldTelegramDispatchPerRun,
        telegramMiniappDeeplinkBase: oldTelegramMiniappDeeplinkBase,
      },
      {
        questionsPerMatch: updatedQuestionsPerMatch,
        questionsPerMatchNormal: updatedQuestionsPerMatchNormal,
        questionsPerMatchVocabulary: updatedQuestionsPerMatchVocabulary,
        maxQuestionsPerMatchNormal: updatedMaxQuestionsPerMatchNormal,
        maxQuestionsPerMatchVocabulary: updatedMaxQuestionsPerMatchVocabulary,
        timePerQuestion: timePerQuestion !== undefined ? timePerQuestion : oldTimePerQuestion,
        flowPacingProfiles: updatedFlowPacingProfiles,
        matchFeedback: request.matchFeedback === undefined ? oldMatchFeedback : request.matchFeedback,
        tournamentBotPolicy: updatedTournamentBotPolicy,
        communityAlertsEnabled: updatedCommunityAlertsEnabled,
        communityOnlineThreshold: updatedCommunityOnlineThreshold,
        communityOnlineCooldownMinutes: updatedCommunityOnlineCooldownMinutes,
        communityDispatchBatchSize: updatedCommunityDispatchBatchSize,
        telegramDispatchPerRun: updatedTelegramDispatchPerRun,
        telegramMiniappDeeplinkBase: updatedTelegramMiniappDeeplinkBase,
      }
    );

    logger.info(
      'Game settings updated by admin ' +
      ctx.userId +
      ': questionsPerMatchNormal=' +
      updatedQuestionsPerMatchNormal +
      ', questionsPerMatchVocabulary=' +
      updatedQuestionsPerMatchVocabulary +
      ', maxQuestionsPerMatchNormal=' +
      updatedMaxQuestionsPerMatchNormal +
      ', maxQuestionsPerMatchVocabulary=' +
      updatedMaxQuestionsPerMatchVocabulary +
      ', timePerQuestion=' +
      timePerQuestion +
      ', flowPacingUpdated=' +
      hasFlowPacingInput +
      ', tournamentBotsUpdated=' +
      hasTournamentBotInput +
      ', questionCountSettingsUpdated=' +
      hasQuestionCountInput +
      ', communitySettingsUpdated=' +
      hasCommunitySettingsInput
    );

    return JSON.stringify({ success: true, configRevision: configRevision });
  } catch (error) {
    logger.error('Update game settings error: ' + error);
    throw error;
  }
}

// ============================================================================
