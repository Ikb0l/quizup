import { readQuestionImage } from './question-images';
import { addConductIncident, assertRankedConduct, conductSnapshot, conductStatus, disconnectRemainingMs, getConductPolicy, isConductMatch, observeAfkRound, observeConductClock, publishConduct } from './ranked-conduct';
import { getSelectionPolicy, SelectionContext, readSelectionHistory, reserveQuestionHistory } from './question-selection';
import { releaseMatchQuestionCatalogue } from './question-catalogue';
import { assertPlayerProvisioningReady } from './auth-telegram';
import { invalidateConfigCache, invalidateCategoriesCache, invalidateRankTiersCache } from './config';
import { validateQuestionText, validateQuestionOptions, parseQuestionCorrectIndex } from './question-content';
import { freezeProgressionContext, freezeProgressionQuestions } from './progression/sources';
import { advanceOvertime, createOvertimeRules, getMatchStageMetadata, initializeMatchQuestions, matchScoresTied, OVERTIME_MAX_EXTRA_QUESTIONS } from './match-overtime';
import { resolveMatchMode, resolveMatchRatingPolicy, resolveMatchRatingPolicyFromCategories, validateMatchRatingPolicy } from './rating-policy';
import {
  getCategoryTypeByKey,
  getCategoriesFromDb,
  getDefaultCategoryKey,
  getQuestionCountCaps,
  getQuestionsPerMatchForCategory,
  getResolvedMatchPacingForMode,
  getResolvedMatchFeedback,
  getTimePerQuestionMs,
  isValidCategoryFromDb,
} from './config';
import { GAME_CONFIG, QUESTION_HISTORY_MAX, normalizeCategory } from './constants';
import { clearPlayerGameState, playerOwnsAnotherLiveMatch, setPlayerGameState } from './friends';
import {
  acceptMediaReadiness,
  canOfferRematch,
  endMatch,
  flushProgressionTournamentResult,
  handleAnswer,
  maybeAnswerAsBot,
  randomizeOptionsForQuestions,
  revealAnswer,
  selectQuestions,
  selectQuestionsFromList,
  sendMatchStateSnapshot,
  startQuestion,
  startQuestionWithMedia,
  startRoundIntro,
  publishQuestionOptions,
} from './match-helpers';
import { getRankTierKeyForMmr } from './mmr';
import { rankedResetEpoch } from './ranked-reset';
import { prepareSeasonMatchAdmission } from './season-match-integration';
import { persistCompletedMatchArchive } from './match-history';
import { getLeaderboardIdentities } from './leaderboard-identities';
import { decodeData, getStorageValueByKey, resolveDisplayName } from './utils';

var MIN_MATCH_QUESTIONS = 1;
var SYSTEM_HARD_MATCH_QUESTIONS = 1000;
var MIN_MATCH_TIME_PER_QUESTION_MS = 5000;
var MAX_MATCH_TIME_PER_QUESTION_MS = 200000;
var WAITING_TIMEOUT_MS_DEFAULT = 60000;
var WAITING_TIMEOUT_MS_CHALLENGE_OR_TOURNAMENT = 120000;
var MAX_SPECTATORS_PER_MATCH = 200;
// Nakama invokes every authoritative match loop at this rate. All phase durations
// below are converted from milliseconds or seconds through state.tickRate.
var MATCH_TICK_RATE = 5;

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return Math.floor(value);
}

function getPresenceSessionId(presence: nkruntime.Presence): string {
  var withSessionId = presence as nkruntime.Presence & { sessionId?: string; session_id?: string };
  var sessionId = withSessionId.sessionId || withSessionId.session_id || '';
  return typeof sessionId === 'string' ? sessionId : '';
}

function hasActiveSessions(sessionMap: {[key: string]: boolean} | null | undefined): boolean {
  if (!sessionMap) return false;
  for (var sessionId in sessionMap) {
    if (sessionMap[sessionId]) {
      return true;
    }
  }
  return false;
}

function isExpectedMatchPlayer(state: any, userId: string): boolean {
  var expectedPlayers = Array.isArray(state?.expectedPlayers) ? state.expectedPlayers : [];
  return expectedPlayers.indexOf(userId) !== -1;
}

function clearSpectatorStateForUser(state: any, userId: string): boolean {
  var changed = false;
  if (state?.spectators && state.spectators[userId]) {
    delete state.spectators[userId];
    changed = true;
  }
  if (state?.spectatorSessions && state.spectatorSessions[userId]) {
    delete state.spectatorSessions[userId];
    changed = true;
  }
  if (state?.pendingSpectators && state.pendingSpectators[userId]) {
    delete state.pendingSpectators[userId];
    changed = true;
  }
  if (changed) {
    state.spectatorCountDirty = true;
  }
  return changed;
}

// MATCH HANDLER FUNCTIONS - Using named function declarations
// ============================================================================

export function matchInit(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  params: {[key: string]: string}
): {state: nkruntime.MatchState, tickRate: number, label: string} {
  // New games freeze the currently committed configuration on every node.
  invalidateConfigCache();
  invalidateCategoriesCache();
  invalidateRankTiersCache();
  var category = normalizeCategory(params.category || '');
  var parentCategory = normalizeCategory(params.parentCategory || '');
  var frozenCategoryRows = params.isTournament === 'true' && params.tournamentId && category
    ? nk.sqlQuery('SELECT 1 FROM tournament_question_snapshots WHERE tournament_id=$1 AND category=$2 LIMIT 1', [params.tournamentId, category]) : [];
  var hasFrozenCategory = Array.isArray(frozenCategoryRows) && frozenCategoryRows.length > 0;
  if (category && !hasFrozenCategory && !isValidCategoryFromDb(nk, logger, category)) {
    throw new Error('Selected topic is no longer available');
  }
  if (!category) {
    var defaultCategory = getDefaultCategoryKey(nk, logger);
    category = defaultCategory || '';
  }
  if (parentCategory && !hasFrozenCategory && !isValidCategoryFromDb(nk, logger, parentCategory)) {
    throw new Error('Selected parent topic is no longer available');
  }
  var botMatch = params.bot === 'true';
  var practiceMode = params.practice === 'true';
  var isChallenge = params.isChallenge === 'true';
  var isTournament = params.isTournament === 'true';
  var resetEpoch = 0;
  if (!practiceMode && !botMatch && !isChallenge) {
    var resetControl = rankedResetEpoch(nk);
    if (resetControl.active) throw new Error('Ranked matches are paused for maintenance');
    resetEpoch = resetControl.epoch;
  }
  var tournamentId = params.tournamentId || null;
  var tournamentMatchId = params.tournamentMatchId || null;
  var tournamentRoundNumber = parseInt(params.tournamentRound || '1', 10);
  if (!Number.isFinite(tournamentRoundNumber) || tournamentRoundNumber < 1) {
    tournamentRoundNumber = 1;
  }
  var tournamentPlayer1UserId = params.tournamentPlayer1UserId || null;
  var tournamentPlayer2UserId = params.tournamentPlayer2UserId || null;
  var tournamentPlayer1IsBot = params.tournamentPlayer1IsBot === 'true';
  var tournamentPlayer2IsBot = params.tournamentPlayer2IsBot === 'true';
  var botDisplayName = params.botDisplayName || 'Quiz Bot';
  var botDifficultyProfile: any = null;
  if (params.botDifficultyProfile) {
    try {
      botDifficultyProfile = JSON.parse(params.botDifficultyProfile);
    } catch (_e) {
      botDifficultyProfile = null;
    }
  }
  var allowSpectators = params.allowSpectators === 'true';
  var expectedPlayers: string[] = [];
  var selectionPolicy = getSelectionPolicy(nk, logger);
  var tournamentSelection: SelectionContext | undefined;

  // Track expected players whenever they are provided.
  var seenExpectedPlayers: {[key: string]: boolean} = {};
  if (params.player1 && !seenExpectedPlayers[params.player1]) {
    expectedPlayers.push(params.player1);
    seenExpectedPlayers[params.player1] = true;
  }
  if (params.player2 && !seenExpectedPlayers[params.player2]) {
    expectedPlayers.push(params.player2);
    seenExpectedPlayers[params.player2] = true;
  }

  logger.debug('Initializing match for category: ' + category + (isChallenge ? ' (challenge match)' : ''));

  // Load game settings from database at match creation time
  var categoryType = getCategoryTypeByKey(nk, logger, category);
  var questionCountCaps = getQuestionCountCaps(nk, logger);
  var categoryQuestionCap = categoryType === 'vocabulary'
    ? questionCountCaps.vocabularyMax
    : questionCountCaps.normalMax;
  categoryQuestionCap = clampInt(categoryQuestionCap, MIN_MATCH_QUESTIONS, questionCountCaps.systemHardMax);
  var runtimeQuestionCap = clampInt(categoryQuestionCap, MIN_MATCH_QUESTIONS, SYSTEM_HARD_MATCH_QUESTIONS);
  var questionsPerMatch = getQuestionsPerMatchForCategory(nk, logger, category);
  var categorySettings = getCategoriesFromDb(nk, logger)[category];
  var configuredSeconds = categorySettings && categorySettings.useGlobalAnswerTime === false && Number(categorySettings.timePerQuestion);
  var timePerQuestionMs = configuredSeconds && configuredSeconds >= 5 && configuredSeconds <= 200 ? configuredSeconds * 1000 : getTimePerQuestionMs(nk, logger);
  questionsPerMatch = clampInt(questionsPerMatch, MIN_MATCH_QUESTIONS, runtimeQuestionCap);
  timePerQuestionMs = clampInt(timePerQuestionMs, MIN_MATCH_TIME_PER_QUESTION_MS, MAX_MATCH_TIME_PER_QUESTION_MS);
  var pacingMode: 'ranked' | 'practice' | 'tournament' = isTournament
    ? 'tournament'
    : (practiceMode ? 'practice' : 'ranked');
  var matchPacing = getResolvedMatchPacingForMode(nk, logger, pacingMode);
  matchPacing.feedback = getResolvedMatchFeedback(nk, logger, isChallenge ? 'friend' : pacingMode);
  var countdownSeconds = clampInt(matchPacing.countdownSeconds, 0, 15);
  var revealDelayMs = clampInt(matchPacing.revealDelayMs, 0, 60000);
  var questionPoolQuestions: any[] | null = null;
  var overtimeEnabled = params.overtimeEnabled === 'true' && !practiceMode && !botMatch && !isChallenge;
  var tournamentUnrated = params.tournamentUnrated === 'true';
  var tournamentOperationsEnabled = false;
  var tournamentDisconnectGraceMs = GAME_CONFIG.DISCONNECT_GRACE_MS;
  var frozenRatingCategories: {[category: string]: any} | null = null;

  // If tournament match, prefer tournament-specific settings
  if (isTournament && tournamentId) {
    try {
      var tournamentSettings = nk.sqlQuery(
        `SELECT question_count, time_per_question_ms, question_pool_ids, content_frozen_at, overtime_enabled, match_rating_mode,
          frozen_rating_categories::text AS frozen_rating_categories,
          (SELECT policy::text FROM tournament_operations o WHERE o.tournament_id=tournaments.id AND o.enabled) operations_policy,
          (SELECT pacing::text FROM tournament_operations o WHERE o.tournament_id=tournaments.id AND o.enabled) operations_pacing
          FROM tournaments WHERE id = $1`,
        [tournamentId]
      );
      var settingRows = Array.isArray(tournamentSettings) ? tournamentSettings : [];
      if (settingRows.length > 0) {
        var row = settingRows[0];
        if (row.operations_policy) {
          var operationsPolicy = typeof row.operations_policy === 'string' ? JSON.parse(row.operations_policy) : row.operations_policy;
          tournamentOperationsEnabled = true;
          if (row.operations_pacing) {
            var frozenPacing = typeof row.operations_pacing === 'string' ? JSON.parse(row.operations_pacing) : row.operations_pacing;
            matchPacing = Object.assign({},matchPacing,frozenPacing);
            countdownSeconds = clampInt(matchPacing.countdownSeconds,0,15);
            revealDelayMs = clampInt(matchPacing.revealDelayMs,0,60000);
          }
          tournamentDisconnectGraceMs = Math.max(30000,Math.min(600000,Number(operationsPolicy.disconnectSeconds) * 1000 || 60000));
        }
        overtimeEnabled = row.overtime_enabled === true && !botMatch;
        tournamentUnrated = row.match_rating_mode === 'unrated';
        if (row.content_frozen_at) {
          if (row.frozen_rating_categories == null) {
            // Legacy events started before the policy schema explicitly keep
            // their original global+topic rules, even after topic archival.
            frozenRatingCategories = {};
            frozenRatingCategories[category] = { id: category, categoryKey: category,
              parentId: null, ratingPolicy: 'global', ratingPolicyVersion: 1 };
          } else {
            frozenRatingCategories = typeof row.frozen_rating_categories === 'string'
              ? JSON.parse(row.frozen_rating_categories) : row.frozen_rating_categories;
            if (!frozenRatingCategories || typeof frozenRatingCategories !== 'object'
              || Array.isArray(frozenRatingCategories)) throw new Error('Frozen tournament rating rules are invalid');
          }
        }
        var qc = row.question_count ? parseInt(row.question_count) : 0;
        if (Number.isFinite(qc) && qc > 0) {
          var clampedQc = clampInt(qc, MIN_MATCH_QUESTIONS, row.content_frozen_at ? SYSTEM_HARD_MATCH_QUESTIONS : runtimeQuestionCap);
          if (clampedQc !== qc) {
            logger.warn(
              'Clamped tournament question_count from '
              + qc
              + ' to '
              + clampedQc
              + ' for match '
              + tournamentMatchId
              + ' (category='
              + category
              + ', categoryType='
              + categoryType
              + ', cap='
              + runtimeQuestionCap
              + ')'
            );
          }
          questionsPerMatch = clampedQc;
        }
        var tpp = row.time_per_question_ms ? parseInt(row.time_per_question_ms) : 0;
        if (Number.isFinite(tpp) && tpp > 0) {
          var clampedTpp = clampInt(tpp, MIN_MATCH_TIME_PER_QUESTION_MS, MAX_MATCH_TIME_PER_QUESTION_MS);
          if (clampedTpp !== tpp) {
            logger.warn('Clamped tournament time_per_question_ms from ' + tpp + ' to ' + clampedTpp + ' for match ' + tournamentMatchId);
          }
          timePerQuestionMs = clampedTpp;
        }

        // Optional: Load question pool (by IDs) if provided, restricted to the match category.
        var poolRaw = row.question_pool_ids;
        var poolIds: string[] = [];
        if (Array.isArray(poolRaw)) {
          for (var pi = 0; pi < poolRaw.length; pi++) {
            if (typeof poolRaw[pi] === 'string' && poolRaw[pi].length > 0) {
              poolIds.push(poolRaw[pi]);
            }
          }
        } else if (typeof poolRaw === 'string') {
          // PostgreSQL may return uuid[] as "{uuid,uuid}"
          var trimmed = poolRaw.trim();
          if (trimmed.length > 2 && trimmed[0] === '{' && trimmed[trimmed.length - 1] === '}') {
            var inner = trimmed.slice(1, -1);
            if (inner.trim().length > 0) {
              var parts = inner.split(',');
              for (var ps = 0; ps < parts.length; ps++) {
                var v = parts[ps].replace(/"/g, '').trim();
                if (v) poolIds.push(v);
              }
            }
          }
        }

        // Hard cap to avoid overly large SQL IN clauses in runtime.
        var MAX_POOL_IDS = 1000;
        if (poolIds.length > MAX_POOL_IDS) {
          poolIds = poolIds.slice(0, MAX_POOL_IDS);
        }

        if (poolIds.length > 0 || row.content_frozen_at) {
          try {
            var paramsList: any[] = [category];
            var placeholders: string[] = [];
            for (var p = 0; p < poolIds.length; p++) {
              placeholders.push('$' + (paramsList.length + 1));
              paramsList.push(poolIds[p]);
            }

            var qRowsResult = row.content_frozen_at ? nk.sqlQuery(
              'SELECT (jsonb_populate_record(NULL::questions, content || jsonb_build_object(\'selection_key\',question_selection_key(content)))).* FROM tournament_question_snapshots WHERE tournament_id=$1 AND category=$2 ORDER BY question_id', [tournamentId, category]) : nk.sqlQuery(
              `SELECT id, category, difficulty, question_text, options, correct_index, explanation, source_reference, question_type, passage_text, image::text AS image,selection_key,family_key,learning_objective,option_order,revision
               FROM questions
               WHERE is_active = true
                 AND category = $1
                 AND id IN (${placeholders.join(',')})`,
              paramsList
            );
            var qRows: any[] = Array.isArray(qRowsResult) ? qRowsResult : [];
            if (tournamentOperationsEnabled) {
              var unusedRows = nk.sqlQuery('SELECT tournament_operations_unused_questions($1::uuid)::text ids', [tournamentMatchId]);
              var unused = Array.isArray(unusedRows) && unusedRows.length ? JSON.parse(String(unusedRows[0].ids)) : [];
              var unusedIds: {[key: string]: boolean} = {};
              unused.forEach(function(id: string) { unusedIds[id] = true; });
              qRows = qRows.filter(function(q: any) { return unusedIds[q.id] === true; });
            }

            function parseOptions(optionsValue: any): any[] | null {
              var options = optionsValue;
              try {
                if (Array.isArray(options) && options.length > 0 && typeof options[0] === 'number') {
                  options = JSON.parse(decodeData(new Uint8Array(options)));
                } else if (typeof options === 'string') {
                  options = JSON.parse(options);
                }
              } catch {
                return null;
              }
              return Array.isArray(options) ? options : null;
            }

            var loaded: any[] = [];
            var replayExcludedIds: {[id: string]: boolean} = {};
            var replayExcludedContent: {[key: string]: boolean} = {};
            if (params.tournamentExcludedQuestionIds) {
              var replayExcluded = JSON.parse(params.tournamentExcludedQuestionIds);
              if (!Array.isArray(replayExcluded) || replayExcluded.length > 3000
                || replayExcluded.some(function(id: any) { return typeof id !== 'string'; })) {
                throw new Error('Invalid tiebreak question exclusions');
              }
              replayExcluded.forEach(function(id: string) { replayExcludedIds[id] = true; });
              qRows.forEach(function(q: any) { if (replayExcludedIds[q.id] && q.selection_key) replayExcludedContent[q.selection_key] = true; });
            }
            for (var qi = 0; qi < qRows.length; qi++) {
              var qRow = qRows[qi];
              if (replayExcludedIds[qRow.id] || replayExcludedContent[qRow.selection_key]) continue;
              var opts = parseOptions(qRow.options);
              if (!opts || opts.length < 2 || opts.length > 6) continue;
              var correctIndex = typeof qRow.correct_index === 'number'
                ? qRow.correct_index
                : parseInt(qRow.correct_index, 10);
              if (!Number.isFinite(correctIndex) || correctIndex < 0 || correctIndex >= opts.length) continue;

              try { validateQuestionText(qRow.question_text); validateQuestionOptions(opts); } catch (_) { continue; }
              if (!Number.isInteger(correctIndex)) continue;
              loaded.push({
                id: qRow.id,
                category: qRow.category,
                difficulty: qRow.difficulty,
                questionText: qRow.question_text,
                options: opts,
                correctIndex: correctIndex,
                explanation: qRow.explanation || '',
                sourceReference: qRow.source_reference || '',
                questionType: qRow.question_type || 'mcq',
                passageText: qRow.passage_text || '',
                image: readQuestionImage(qRow.image),
                selectionKey: qRow.selection_key || '', familyKey: qRow.family_key || '',
                learningObjective: qRow.learning_objective || '', optionOrder: qRow.option_order || 'shuffle', revision: Number(qRow.revision || 1),
              });
            }

            var tournamentNeeded = questionsPerMatch + (overtimeEnabled ? OVERTIME_MAX_EXTRA_QUESTIONS : 0);
            if (loaded.length >= tournamentNeeded) {
              if (selectionPolicy.version === 2) tournamentSelection = { policy: selectionPolicy,
                history: readSelectionHistory(nk, logger, expectedPlayers, category, questionsPerMatch, selectionPolicy) };
              // Waiting fixtures can live for two minutes. Retain only this
              // game's bounded reserve, never a full frozen bank per runtime.
              questionPoolQuestions = selectQuestionsFromList(category, loaded, nk, logger,
                tournamentSelection ? [] : getRecentQuestionIds(nk, logger, expectedPlayers, category), tournamentNeeded, false, tournamentSelection);
              if (questionPoolQuestions.length !== tournamentNeeded) throw new Error('Not enough unique tournament questions');
              logger.debug('Reserved ' + questionPoolQuestions.length + ' tournament questions for category ' + category);
            } else {
              throw new Error('Configured tournament question pool has no valid questions');
            }
          } catch (poolError) {
            throw poolError;
          }
        }
      }
    } catch (settingsError) {
      throw new Error('Tournament settings unavailable: ' + settingsError);
    }
  }

  var matchId = (ctx as any).matchId || '';
  var state = {
    selectionPolicy: selectionPolicy,
    questionSelectionDiagnostics: tournamentSelection && tournamentSelection.diagnostics,
    questionExposures: {},
    phase: 'waiting',
    players: {} as {[key: string]: any},
    questionSequenceClients: {} as {[sessionId: string]: nkruntime.Presence},
    category: category,
    parentCategory: parentCategory || null,
    matchId: matchId,
    questions: [] as unknown as any[],
    overtime: createOvertimeRules(questionsPerMatch, overtimeEnabled),
    overtimeReserveQuestions: [] as any[],
    currentQuestionIndex: 0,
    questionsAsked: 0,
    revealedQuestionCount: 0,
    questionStartTick: 0,
    phaseStartTick: 0,
    lastQuestion: null,
    lastReveal: null,
    lastMatchEnd: null,
    progressionContext: freezeProgressionContext(nk, logger, tournamentMatchId),
    botMatch: botMatch,
    practiceMode: practiceMode,
    resetEpoch: resetEpoch,
    botId: botMatch ? 'bot_' + matchId : null,
    tickRate: MATCH_TICK_RATE,
    isChallenge: isChallenge,
    challengeId: params.challengeId || null,
    expectedPlayers: expectedPlayers,
    // Tournament tracking
    isTournament: isTournament,
    tournamentId: tournamentId,
    tournamentMatchId: tournamentMatchId,
    tournamentGameOrdinal: Number(params.tournamentGameOrdinal) || null,
    tournamentOwnsRuntime: !!params.tournamentStartToken,
    tournamentOperationsEnabled: tournamentOperationsEnabled,
    tournamentDisconnectGraceMs: tournamentDisconnectGraceMs,
    tournamentRound: tournamentRoundNumber,
    tournamentPlayer1UserId: tournamentPlayer1UserId,
    tournamentPlayer2UserId: tournamentPlayer2UserId,
    tournamentPlayer1IsBot: tournamentPlayer1IsBot,
    tournamentPlayer2IsBot: tournamentPlayer2IsBot,
    botDisplayName: botDisplayName,
    botDifficultyProfile: botDifficultyProfile,
    allowSpectators: allowSpectators,
    spectators: {} as {[key: string]: any},
    playerSessions: {} as {[key: string]: {[key: string]: boolean}},
    spectatorSessions: {} as {[key: string]: {[key: string]: boolean}},
    pendingSpectators: {} as {[key: string]: boolean},
    rematchCreated: false,
    rematchId: null as string | null,
    // Game settings loaded from DB
    questionsPerMatch: questionsPerMatch,
    timePerQuestionMs: timePerQuestionMs,
    countdownSeconds: countdownSeconds,
    revealDelayMs: revealDelayMs,
    questionReadMs: matchPacing.questionReadMs ?? 2000,
    roundIntroMs: matchPacing.roundIntroMs ?? 1200,
    matchPacing: matchPacing,
    // Optional tournament question pool (preloaded at match init)
    questionPoolQuestions: questionPoolQuestions,
    questionPoolQuestionsReserved: questionPoolQuestions !== null,
  };
  var unratedTournamentGame = tournamentUnrated || botMatch || tournamentPlayer1IsBot || tournamentPlayer2IsBot;
  if (!isTournament && resolveMatchMode(state) === 'ranked' && params.ratingPolicy !== undefined) {
    // Only the server's allocator creates these params. A policy edit between
    // allocation and init cannot change the impact already promised in queue.
    var admittedPolicy = validateMatchRatingPolicy(JSON.parse(params.ratingPolicy), category);
    if (!admittedPolicy) throw new Error('Allocated match rating policy is missing');
    (state as any).ratingPolicy = admittedPolicy;
  } else {
    (state as any).ratingPolicy = frozenRatingCategories
      ? resolveMatchRatingPolicyFromCategories(frozenRatingCategories, category, resolveMatchMode(state), unratedTournamentGame)
      : resolveMatchRatingPolicy(nk, logger, category, resolveMatchMode(state), unratedTournamentGame);
  }

  if (isConductMatch(state)) {
    (state as any).conductPolicy = getConductPolicy(nk, logger);
    (state as any).conductAcknowledged = {};
    (state as any).conductNextCooldown = {};
    expectedPlayers.forEach(function(id) {
      assertRankedConduct(nk, id, (state as any).ratingPolicy.mode);
      (state as any).conductNextCooldown[id] = conductStatus(nk, id, (state as any).conductPolicy).nextCooldownSeconds;
    });
  }

  if (isChallenge && params.challengeId) {
    var challengeClaim = nk.sqlExec(`UPDATE pending_challenges SET runtime_match_id=$1
      WHERE id=$2 AND status='pending' AND expires_at>NOW() AND runtime_match_id IS NULL
      AND EXISTS(SELECT 1 FROM runtime_locks WHERE lock_key=$3 AND owner=$4 AND expires_at>NOW())`,
      [matchId, params.challengeId, params.challengeLeaseKey, params.challengeLeaseOwner]);
    if (!challengeClaim.rowsAffected) throw new Error('Challenge start ownership expired');
  }

  if (isTournament && tournamentMatchId && params.tournamentStartToken) {
    var association = nk.sqlExec(`WITH ops_event_lock AS MATERIALIZED (SELECT id FROM tournaments WHERE id=(SELECT tournament_id FROM tournament_matches WHERE id=$2) FOR UPDATE)
      UPDATE tournament_matches SET nakama_match_id=$1,last_activity_at=NOW()
      WHERE tournament_matches.tournament_id IN(SELECT id FROM ops_event_lock) AND id=$2 AND status='in_progress' AND nakama_match_id=$3
      AND EXISTS(SELECT 1 FROM tournaments WHERE id=tournament_matches.tournament_id AND status='in_progress')`,
      [matchId, tournamentMatchId, params.tournamentStartToken]);
    if (!association.rowsAffected) throw new Error('Tournament start ownership expired');
  }

  return {
    state: state,
    tickRate: MATCH_TICK_RATE,
    label: JSON.stringify({
      category: category,
      parentCategory: parentCategory || null,
      status: 'waiting',
      activity: 'waiting',
      isChallenge: isChallenge,
      isTournament: isTournament,
      isPractice: practiceMode,
    }),
  };
}

export function matchJoinAttempt(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  dispatcher: nkruntime.MatchDispatcher,
  tick: number,
  state: nkruntime.MatchState,
  presence: nkruntime.Presence,
  metadata: {[key: string]: string}
): {state: nkruntime.MatchState, accept: boolean, rejectMessage?: string} | null {
  logger.debug('matchJoinAttempt: userId=' + presence.userId + ', phase=' + state.phase +
    ', isChallenge=' + state.isChallenge + ', isTournament=' + state.isTournament);
  var returningPlayer = state.players?.[presence.userId];
  if (isConductMatch(state) && state.phase !== 'waiting' && state.phase !== 'ended'
    && returningPlayer && !returningPlayer.connected && disconnectRemainingMs(state, returningPlayer, tick) <= 0) {
    return {state:state,accept:false,rejectMessage:'Reconnect allowance has expired'};
  }

  if (state.challengeId && state.phase !== 'ended') {
    var activeChallenge = nk.sqlQuery(`SELECT id FROM pending_challenges WHERE id=$1 AND status='accepted' AND runtime_match_id=$2`,
      [state.challengeId, state.matchId]);
    if (!Array.isArray(activeChallenge) || !activeChallenge.length) return { state: state, accept: false, rejectMessage: 'Challenge acceptance is pending' };
  }
  if (state.isTournament && state.tournamentMatchId && state.phase !== 'ended') {
    var ownership = nk.sqlQuery(`SELECT tm.id, t.allow_spectators FROM tournament_matches tm JOIN tournaments t ON t.id=tm.tournament_id
      WHERE tm.id=$1 AND tm.nakama_match_id=$2 AND tm.status='in_progress' AND t.status IN ('in_progress','paused')`,
      [state.tournamentMatchId, state.matchId]);
    if (!Array.isArray(ownership) || !ownership.length) return { state: state, accept: false, rejectMessage: 'Tournament match is no longer active' };
    // A pause-time edit applies to new admissions and reconnects immediately.
    // Spectators already connected can finish watching this game.
    if (ownership[0].allow_spectators !== undefined) {
      state.allowSpectators = ownership[0].allow_spectators === true || ownership[0].allow_spectators === 't';
    }
  }

  // Old clients discard a second QUESTION for the same ordinal. Only opted-in
  // sessions receive the reading packet; every session receives released choices.
  var acceptJoin = function () {
    if (!state.questionSequenceClients) state.questionSequenceClients = {};
    var sessionId = getPresenceSessionId(presence);
    if (sessionId && metadata && metadata.questionSequenceVersion === '2') {
      state.questionSequenceClients[sessionId] = presence;
    } else if (sessionId) {
      delete state.questionSequenceClients[sessionId];
    }
    return { state: state, accept: true };
  };

  var expectedPlayers = Array.isArray(state.expectedPlayers) ? state.expectedPlayers : [];
  var isExpectedPlayer = expectedPlayers.indexOf(presence.userId) !== -1;
  var existingPlayer = !!(state.players && state.players[presence.userId]);
  if (state.phase === 'ended' && !state.completionOwnershipReleased) {
    return { state: state, accept: false, rejectMessage: 'Match result is still pending' };
  }
  if (state.phase === 'ended' && !existingPlayer) {
    return { state: state, accept: false, rejectMessage: 'Match already ended' };
  }
  var spectatorOnly = !existingPlayer && !isExpectedPlayer && (
    (state.spectators && state.spectators[presence.userId]) ||
    (metadata && (metadata.role === 'spectator' || metadata.spectator === 'true' || metadata.spectator === '1'))
  );
  if (!spectatorOnly && state.phase !== 'ended') {
    try {
      if (playerOwnsAnotherLiveMatch(nk, presence.userId, state.matchId)) {
        return { state: state, accept: false, rejectMessage: 'Player already owns another match' };
      }
    } catch (_) {
      return { state: state, accept: false, rejectMessage: 'Player match status is temporarily unavailable' };
    }
  }
  if (!spectatorOnly) {
    try { assertPlayerProvisioningReady(nk, presence.userId); }
    catch (_) { return { state: state, accept: false, rejectMessage: 'ACCOUNT_PROVISIONING_PENDING: Please sign in again to complete account setup' }; }
  }


  // Allow rejoin if player already in match
  if (state.players && state.players[presence.userId]) {
    // For tournament matches verify the participant hasn't been
    // forfeited / eliminated / disqualified since the match started.
    // The normal forfeit flow (replaceParticipantInPendingOrReadyMatchWithBot
    // + autoReportTournamentResult) should have already cleaned up, but
    // if it failed silently a stale in_progress match could otherwise
    // let the player back in.
    if (state.isTournament && state.tournamentMatchId) {
      var participantCheck = nk.sqlQuery(
        `SELECT tp.status FROM tournament_participants tp
         JOIN tournament_matches tm ON (tm.player1_participant_id = tp.id OR tm.player2_participant_id = tp.id)
         WHERE tm.id = $1 AND tp.user_id = $2`,
        [state.tournamentMatchId, presence.userId]
      );
      var checkRows = Array.isArray(participantCheck) ? participantCheck : [];
      if (checkRows.length > 0) {
        var pStatus = String(checkRows[0].status || '');
        if (pStatus === 'forfeited' || pStatus === 'eliminated' || pStatus === 'disqualified') {
          logger.info('Rejecting rejoin for ' + presence.userId + ' — participant status: ' + pStatus);
          return { state: state, accept: false, rejectMessage: 'You have been ' + pStatus + ' from this tournament' };
        }
      }
    }
    logger.debug('Player ' + presence.userId + ' rejoining match');
    return acceptJoin();
  }

  if (isExpectedPlayer && clearSpectatorStateForUser(state, presence.userId)) {
    logger.debug('Converted expected tournament player from spectator state to player join: ' + presence.userId);
  }

  // Allow rejoin if spectator already in match
  if (state.spectators && state.spectators[presence.userId]) {
    if (!state.allowSpectators || state.phase === 'ended') {
      return { state: state, accept: false, rejectMessage: 'Spectators not allowed' };
    }
    logger.debug('Spectator ' + presence.userId + ' rejoining match');
    return acceptJoin();
  }

  var wantsSpectator = metadata &&
    (metadata.role === 'spectator' || metadata.spectator === 'true' || metadata.spectator === '1');
  if (wantsSpectator && isExpectedPlayer) {
    logger.debug('Ignoring spectator metadata for expected tournament player: ' + presence.userId);
  } else if (wantsSpectator) {
    if (!state.allowSpectators) {
      logger.warn('Spectator join not allowed, rejecting ' + presence.userId);
      return { state: state, accept: false, rejectMessage: 'Spectators not allowed' };
    }
    if (state.phase === 'ended') {
      logger.warn('Match ended, rejecting spectator ' + presence.userId);
      return { state: state, accept: false, rejectMessage: 'Match already ended' };
    }
    var connectedSpectators = getConnectedSpectatorCount(state);
    var pendingSpectatorsCount = 0;
    if (state.pendingSpectators) {
      for (var pendingSpectatorId in state.pendingSpectators) {
        if (state.pendingSpectators[pendingSpectatorId]) {
          pendingSpectatorsCount++;
        }
      }
    }
    if ((connectedSpectators + pendingSpectatorsCount) >= MAX_SPECTATORS_PER_MATCH) {
      logger.warn('Spectator limit reached, rejecting ' + presence.userId);
      return { state: state, accept: false, rejectMessage: 'Spectator limit reached' };
    }
    if (!state.pendingSpectators) {
      state.pendingSpectators = {};
    }
    state.pendingSpectators[presence.userId] = true;
    return acceptJoin();
  }

  var playerCount = Object.keys(state.players || {}).length;
  var maxPlayers = (state.botMatch || state.practiceMode) ? 1 : 2;

  if (playerCount >= maxPlayers) {
    logger.warn('Match is full, rejecting ' + presence.userId);
    return { state: state, accept: false, rejectMessage: 'Match is full' };
  }

  // Restrict join to expected players when provided
  if (expectedPlayers.length > 0 && !isExpectedPlayer) {
    logger.warn('Match restricted to expected players, rejecting ' + presence.userId);
    return { state: state, accept: false, rejectMessage: 'Not authorized for this match' };
  }

  // For matches in progress, allow expected players to join even during countdown
  if (state.phase !== 'waiting') {
    if (isExpectedPlayer) {
      logger.debug('Allowing expected player to join: ' + presence.userId);
      return acceptJoin();
    }
    logger.warn('Match already started, rejecting ' + presence.userId);
    return { state: state, accept: false, rejectMessage: 'Match already started' };
  }

  return acceptJoin();
}

export function matchJoin(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  dispatcher: nkruntime.MatchDispatcher,
  tick: number,
  state: nkruntime.MatchState,
  presences: nkruntime.Presence[]
): {state: nkruntime.MatchState} | null {
  if (!state.players) {
    state.players = {};
  }
  if (!state.spectators) {
    state.spectators = {};
  }
  if (!state.playerSessions) {
    state.playerSessions = {};
  }
  if (!state.spectatorSessions) {
    state.spectatorSessions = {};
  }
  if (!state.pendingSpectators) {
    state.pendingSpectators = {};
  }

  var categoryId = state.category || 'prophets';
  var rejoinPresences: nkruntime.Presence[] = [];
  var spectatorPresences: nkruntime.Presence[] = [];
  var newPlayerPresences: nkruntime.Presence[] = [];
  var spectatorChanged = state.spectatorCountDirty === true;
  state.spectatorCountDirty = false;

  // Matches share the same public names and avatars as profiles and rankings.
  var publicIdentities: { [id: string]: { name: string; avatarUrl: string; customCoverUrl?: string; countryCode?: string | null } } = {};
  try {
    publicIdentities = getLeaderboardIdentities(nk, presences.map(function (presence) { return presence.userId; }));
  } catch (error) {
    logger.warn('Could not load public match identities: ' + error);
  }

  for (var i = 0; i < presences.length; i++) {
    var presence = presences[i];
    // A join accepted just before settlement may arrive after ownership was
    // released. Do not add a new player to a completed game.
    if (state.phase === 'ended' && !state.players[presence.userId]) continue;
    var cachedIdentity = state.players[presence.userId] || state.spectators[presence.userId];
    var publicIdentity = publicIdentities[presence.userId] || {
      name: cachedIdentity?.username || resolveDisplayName({ userId: presence.userId } as nkruntime.User, null, {}),
      avatarUrl: cachedIdentity?.avatarUrl || '',
    };
    var sessionId = getPresenceSessionId(presence);
    logger.debug('Player joined: ' + presence.userId);

    if (isExpectedMatchPlayer(state, presence.userId) && clearSpectatorStateForUser(state, presence.userId)) {
      spectatorChanged = true;
      logger.debug('Cleared spectator state for expected tournament player during join: ' + presence.userId);
    }

    var existingSpectator = state.spectators[presence.userId];
    if (existingSpectator) {
      if (!state.spectatorSessions[presence.userId]) {
        state.spectatorSessions[presence.userId] = {};
      }
      if (sessionId) {
        state.spectatorSessions[presence.userId][sessionId] = true;
      }
      var wasSpectatorConnected = !!existingSpectator.connected;
      existingSpectator.connected = true;
      existingSpectator.lastDisconnectTick = null;
      existingSpectator.username = publicIdentity.name;
      spectatorPresences.push(presence);
      if (!wasSpectatorConnected) {
        spectatorChanged = true;
      }
      continue;
    }

    if (state.pendingSpectators[presence.userId]) {
      delete state.pendingSpectators[presence.userId];
      if (!state.spectatorSessions[presence.userId]) {
        state.spectatorSessions[presence.userId] = {};
      }
      if (sessionId) {
        state.spectatorSessions[presence.userId][sessionId] = true;
      }
      state.spectators[presence.userId] = {
        userId: presence.userId,
        username: publicIdentity.name,
        connected: true,
        lastDisconnectTick: null,
      };
      spectatorPresences.push(presence);
      spectatorChanged = true;
      continue;
    }

    // Participation is recorded only after an authenticated real player joins.
    if (state.progressionContext && state.isTournament && state.tournamentId) {
      try {
        nk.sqlExec(`UPDATE tournament_participants SET checked_in_at=COALESCE(checked_in_at,NOW())
          WHERE tournament_id=$1 AND user_id=$2 AND is_bot=false`, [state.tournamentId, presence.userId]);
      } catch (_) { logger.warn('Tournament progression check-in could not be recorded'); }
    }

    var existingPlayer = state.players[presence.userId];
    if (existingPlayer) {
      // Admission and membership can land on different ticks. Recheck before
      // clearing the disconnect clock so a late join cannot reset its budget.
      if (state.phase !== 'ended' && isConductMatch(state) && !existingPlayer.connected
          && disconnectRemainingMs(state, existingPlayer, tick) <= 0) {
        dispatcher.matchKick([presence]);
        continue;
      }
      if (state.phase !== 'ended') {
        try { setPlayerGameState(nk, presence.userId, 'playing', state.matchId); }
        catch (error) {
          logger.warn('Rejecting joined player with conflicting match ownership: ' + error);
          try { if (typeof dispatcher.matchKick === 'function') dispatcher.matchKick([presence]); }
          catch (_) { /* The join was not added to authoritative player state. */ }
          continue;
        }
      }
      if (!state.playerSessions[presence.userId]) {
        state.playerSessions[presence.userId] = {};
      }
      if (sessionId) {
        state.playerSessions[presence.userId][sessionId] = true;
      }
      if (typeof existingPlayer.lastDisconnectTick === 'number') {
        existingPlayer.totalDisconnectedTicks = (existingPlayer.totalDisconnectedTicks || 0) + (tick - existingPlayer.lastDisconnectTick);
      }
      existingPlayer.connected = true;
      existingPlayer.lastDisconnectTick = null;
      existingPlayer.username = publicIdentity.name;
      existingPlayer.avatarUrl = publicIdentity.avatarUrl;
      existingPlayer.customCoverUrl = publicIdentity.customCoverUrl || '';
      existingPlayer.countryCode = publicIdentity.countryCode || null;
      rejoinPresences.push(presence);
      continue;
    }

    // Load player's global and category MMR from storage
    var playerCategoryMmr = {
      mmr: GAME_CONFIG.STARTING_MMR,
      rd: GAME_CONFIG.STARTING_RD,
      volatility: GAME_CONFIG.STARTING_VOLATILITY,
    };
    var playerGlobalMmr = {
      mmr: GAME_CONFIG.STARTING_MMR,
      rd: GAME_CONFIG.STARTING_RD,
      volatility: GAME_CONFIG.STARTING_VOLATILITY,
    };

    try {
      var reads: nkruntime.StorageReadRequest[] = [
        { collection: 'player_data', key: 'global_mmr', userId: presence.userId },
        { collection: 'player_data', key: 'category_mmr', userId: presence.userId },
      ];
      var results = nk.storageRead(reads);
      var globalMmrValue = getStorageValueByKey(results, 'global_mmr');
      if (globalMmrValue) {
        playerGlobalMmr.mmr = globalMmrValue.mmr ?? GAME_CONFIG.STARTING_MMR;
        playerGlobalMmr.rd = globalMmrValue.rd || GAME_CONFIG.STARTING_RD;
        playerGlobalMmr.volatility = globalMmrValue.volatility || GAME_CONFIG.STARTING_VOLATILITY;
      }

      var categoryMmr = getStorageValueByKey(results, 'category_mmr');
      if (categoryMmr && categoryMmr[categoryId]) {
        playerCategoryMmr.mmr = categoryMmr[categoryId].mmr ?? GAME_CONFIG.STARTING_MMR;
        playerCategoryMmr.rd = categoryMmr[categoryId].rd || GAME_CONFIG.STARTING_RD;
        playerCategoryMmr.volatility = categoryMmr[categoryId].volatility || GAME_CONFIG.STARTING_VOLATILITY;
      }

    } catch (error) {
      throw new Error('Player rating unavailable; retry joining the match');
    }

    try { setPlayerGameState(nk, presence.userId, 'playing', state.matchId); }
    catch (error) {
      logger.warn('Rejecting joined player with conflicting match ownership: ' + error);
      try { if (typeof dispatcher.matchKick === 'function') dispatcher.matchKick([presence]); }
      catch (_) { /* The join was not added to authoritative player state. */ }
      continue;
    }
    state.players[presence.userId] = {
      oderId: presence.userId,
      username: publicIdentity.name,
      mmr: playerCategoryMmr.mmr,
      rd: playerCategoryMmr.rd,
      volatility: playerCategoryMmr.volatility,
      globalMmr: playerGlobalMmr.mmr,
      globalRd: playerGlobalMmr.rd,
      globalVolatility: playerGlobalMmr.volatility,
      avatarUrl: publicIdentity.avatarUrl,
      customCoverUrl: publicIdentity.customCoverUrl || '',
      countryCode: publicIdentity.countryCode || null,
      score: 0,
      streak: 0,
      answers: [],
      connected: true,
      lastDisconnectTick: null,
      answeredCurrent: false,
      isBot: false,
    };
    if (!state.playerSessions[presence.userId]) {
      state.playerSessions[presence.userId] = {};
    }
    if (sessionId) {
      state.playerSessions[presence.userId][sessionId] = true;
    }

    logger.debug('Player ' + presence.username + ' joined with category MMR: ' + playerCategoryMmr.mmr +
      ' (global: ' + playerGlobalMmr.mmr + ')');

    // Track new players joining after the waiting phase so they get a state snapshot.
    if (state.phase !== 'waiting') {
      newPlayerPresences.push(presence);
    }
  }

  if (state.isTournament && state.tournamentMatchId) {
    try {
      nk.sqlExec(
        `UPDATE tournament_matches SET last_activity_at = NOW() WHERE id = $1`,
        [state.tournamentMatchId]
      );
    } catch (error) {
      logger.warn('Failed to update tournament match activity (join): ' + error);
    }
  }

  if (state.botMatch && Object.keys(state.players).length === 1) {
    ensureBotPlayer(state, logger);
  }

  state.conductPresences = state.conductPresences || {};
  presences.forEach(function(presence) {
    if (!state.playerSessions[presence.userId]?.[presence.sessionId]) return;
    state.conductPresences[presence.sessionId] = presence;
    state.conductAcknowledged = state.conductAcknowledged || {};
    state.conductAcknowledged[presence.userId] = true;
  });
  publishConduct(state, tick, dispatcher);
  // Broadcast player joined
  var playerList = [];
  for (var oderId in state.players) {
    var p = state.players[oderId];
    playerList.push({
      oderId: p.oderId,
      username: p.username,
      mmr: p.mmr,
      rankTier: getRankTierKeyForMmr(nk, logger, p.mmr),
      connected: p.connected,
      avatarUrl: p.avatarUrl || '',
      customCoverUrl: p.customCoverUrl || '',
      countryCode: p.countryCode || null,
      isBot: p.isBot === true,
    });
  }
  dispatcher.broadcastMessage(1, JSON.stringify({ players: playerList, mode: resolveMatchMode(state), category: state.category, parentCategory: state.parentCategory || null,
    ...getMatchStageMetadata(state), ratingPolicy: state.ratingPolicy || null }));

  var realPlayerIds = getRealPlayerIds(state.players);
  var readyToStart = (state.botMatch || state.practiceMode)
    ? realPlayerIds.length === 1
    : realPlayerIds.length === 2 && realPlayerIds.every(function(id) { return state.players[id].connected; });

  // Start countdown if we have enough players
  if (state.phase === 'waiting' && readyToStart) {
    var selectionContext: SelectionContext | undefined;
    var policy = state.selectionPolicy || { version: 1 };
    if (policy.version === 2) {
      try {
        // A reserved tournament pool may mix fresh regulation candidates with
        // older overtime reserves. Keep history when choosing the regulation
        // subset, and include completions committed since this pool was reserved.
        selectionContext = { policy: policy,
          history: readSelectionHistory(nk, logger, realPlayerIds, state.category, state.questionsPerMatch, policy) };
      } catch (error) {
        logger.warn('Match admission deferred: ' + error);
        endMatch(state, tick, dispatcher, nk, logger, null, 'insufficient_questions'); return { state: state };
      }
    }
    var excludeIds = state.questionPoolQuestionsReserved || selectionContext ? [] : getRecentQuestionIds(nk, logger, realPlayerIds, state.category);
    var requestedQuestions = state.questionsPerMatch + (state.overtime && state.overtime.enabled ? OVERTIME_MAX_EXTRA_QUESTIONS : 0);
    var selectedQuestions: any[] = [];
    try {
      selectedQuestions = (state.questionPoolQuestions && Array.isArray(state.questionPoolQuestions) && state.questionPoolQuestions.length > 0)
        ? selectQuestionsFromList(state.category, state.questionPoolQuestions, nk, logger, excludeIds, requestedQuestions, false, selectionContext)
        : selectQuestions(state.category, nk, logger, excludeIds, requestedQuestions, false, selectionContext);
    } catch (error) { logger.warn('Question selection unavailable: ' + error); }
    finally { if (selectionContext) releaseMatchQuestionCatalogue(state.category); }
    if (selectionContext && !state.questionSelectionDiagnostics) state.questionSelectionDiagnostics = selectionContext.diagnostics;
    if (!Array.isArray(selectedQuestions) || selectedQuestions.length < requestedQuestions) {
      logger.error(
        'Cannot start match due to zero available real questions'
        + ' (matchId=' + (state.matchId || '')
        + ', category=' + state.category
        + ', requested=' + requestedQuestions
        + ', pool=' + (state.questionPoolQuestions ? state.questionPoolQuestions.length : 0)
        + ')'
      );
      endMatch(state, tick, dispatcher, nk, logger, null, 'insufficient_questions');
      return { state: state };
    }
    if (state.overtime && state.overtime.enabled) {
      // Keep regulation's existing difficulty mix. Reserving fifteen extra
      // items must not turn a seven-question regulation game into an arbitrary
      // prefix of a larger shuffled bank.
      var regulation = selectQuestionsFromList(state.category, selectedQuestions, nk, logger, [], state.questionsPerMatch, false,
        selectionContext ? { policy: policy, history: selectionContext.history } : undefined);
      var regulationIds: {[id: string]: boolean} = {};
      regulation.forEach(function(question: any) { regulationIds[question.id] = true; });
      selectedQuestions = regulation.concat(selectedQuestions.filter(function(question: any) { return !regulationIds[question.id]; }));
    }
    try { initializeMatchQuestions(state, randomizeOptionsForQuestions(selectedQuestions)); }
    catch (error) {
      logger.error('Cannot freeze match question identities: ' + error);
      endMatch(state, tick, dispatcher, nk, logger, null, 'insufficient_questions');
      return { state: state };
    }
    try { reserveQuestionHistory(nk, state, selectedQuestions); }
    catch (error) {
      logger.warn('Question history reservation failed: ' + error);
      endMatch(state, tick, dispatcher, nk, logger, null, 'insufficient_questions'); return { state: state };
    }
    // The selected questions are now independent copies. The tournament pool is
    // no longer needed and would otherwise be retained in every match state and
    // duplicated in the durable completion snapshot.
    state.questionPoolQuestions = null;
    freezeProgressionQuestions(state, nk, logger);
    try { prepareSeasonMatchAdmission(state, nk); }
    catch (error) {
      logger.warn('Season admission unavailable before play: ' + error);
      endMatch(state, tick, dispatcher, nk, logger, null, 'configuration_unavailable');
      return { state: state };
    }
    publishMatchActivity(state, dispatcher, logger, 'playing');
    var countdownSeconds = clampInt(state.countdownSeconds, 0, 15);
    if (countdownSeconds <= 0) {
      logger.debug('Match ready, starting immediately (no countdown)');
      startRoundIntro(state, tick, dispatcher, logger, nk);
    } else {
      state.phase = 'countdown';
      state.phaseStartTick = tick;
      logger.debug('Match ready, starting countdown (' + countdownSeconds + 's)');
      dispatcher.broadcastMessage(
        2,
        JSON.stringify({
          countdown: countdownSeconds,
          serverTimeMs: Date.now(),
          startsAtMs: Date.now(),
          endsAtMs: Date.now() + countdownSeconds * 1000,
          category: state.category,
          parentCategory: state.parentCategory || null,
          matchPacing: state.matchPacing || null,
          mode: resolveMatchMode(state),
          ratingPolicy: state.ratingPolicy || null,
          season: state.seasonPublic || null,
          ...getMatchStageMetadata(state),
        })
      );
    }
  }

  if (rejoinPresences.length > 0 && state.phase !== 'waiting') {
    for (var j = 0; j < rejoinPresences.length; j++) {
      sendMatchStateSnapshot(state, tick, dispatcher, rejoinPresences[j]);
    }
  }

  if (newPlayerPresences.length > 0 && state.phase !== 'waiting') {
    for (var j = 0; j < newPlayerPresences.length; j++) {
      sendMatchStateSnapshot(state, tick, dispatcher, newPlayerPresences[j]);
    }
  }

  if (spectatorPresences.length > 0 && state.phase !== 'waiting') {
    for (var k = 0; k < spectatorPresences.length; k++) {
      sendMatchStateSnapshot(state, tick, dispatcher, spectatorPresences[k]);
    }
  }

  if (spectatorChanged) {
    updateTournamentSpectatorCount(nk, logger, state);
  }

  return { state: state };
}

export function matchLeave(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  dispatcher: nkruntime.MatchDispatcher,
  tick: number,
  state: nkruntime.MatchState,
  presences: nkruntime.Presence[]
): {state: nkruntime.MatchState} | null {
  if (!state.playerSessions) {
    state.playerSessions = {};
  }
  if (!state.spectatorSessions) {
    state.spectatorSessions = {};
  }

  var spectatorChanged = false;
  for (var i = 0; i < presences.length; i++) {
    var presence = presences[i];
    var sessionId = getPresenceSessionId(presence);
    if (state.questionSequenceClients && sessionId) delete state.questionSequenceClients[sessionId];
    logger.debug('Player left: ' + presence.userId);
    if (state.spectators && state.spectators[presence.userId]) {
      var spectatorSessionMap = state.spectatorSessions[presence.userId] || {};
      if (sessionId) {
        delete spectatorSessionMap[sessionId];
      } else {
        spectatorSessionMap = {};
      }
      state.spectatorSessions[presence.userId] = spectatorSessionMap;

      if (hasActiveSessions(spectatorSessionMap)) {
        continue;
      }

      if (state.spectators[presence.userId].connected) {
        state.spectators[presence.userId].connected = false;
        state.spectators[presence.userId].lastDisconnectTick = tick;
        spectatorChanged = true;
      }
      continue;
    }
    if (state.players && state.players[presence.userId]) {
      var playerSessionMap = state.playerSessions[presence.userId] || {};
      if (sessionId) {
        delete playerSessionMap[sessionId];
      } else {
        playerSessionMap = {};
      }
      state.playerSessions[presence.userId] = playerSessionMap;
      if (state.conductPresences) delete state.conductPresences[sessionId];

      if (hasActiveSessions(playerSessionMap)) {
        continue;
      }

      if (!state.players[presence.userId].connected) continue;
      state.players[presence.userId].connected = false;
      state.players[presence.userId].conductOpportunity = null;
      state.players[presence.userId].lastDisconnectTick = tick;
      dispatcher.broadcastMessage(3, JSON.stringify({ userId: presence.userId, oderId: presence.userId }));
    }
  }

  if (state.isTournament && state.tournamentMatchId) {
    try {
      nk.sqlExec(
        `UPDATE tournament_matches SET last_activity_at = NOW() WHERE id = $1`,
        [state.tournamentMatchId]
      );
    } catch (error) {
      logger.warn('Failed to update tournament match activity (leave): ' + error);
    }
  }

  if (spectatorChanged) {
    updateTournamentSpectatorCount(nk, logger, state);
  }

  if (state.phase === 'waiting') {
    // Keep waiting matches alive so reconnect grace and timeout logic in matchLoop can resolve safely.
    return { state: state };
  }

  var connectedCount = 0;
  for (var oderId in state.players) {
    if (state.players[oderId].connected) connectedCount++;
  }
  if (connectedCount === 0) {
    // Keep match alive so matchLoop can end it consistently (e.g. all_disconnected after grace).
    // Pending archives retain the normal end grace even if everyone leaves.
    if (state.phase === 'ended' && !state.completionPending && !state.archivePayload && !state.pendingProgressionTournamentResult) {
      return null;
    }
    return { state: state };
  }

  return { state: state };
}

export function checkForDisconnectForfeit(
  state: any,
  tick: number,
  dispatcher: nkruntime.MatchDispatcher,
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger
): boolean {
  if (!state.players || state.phase === 'waiting' || state.phase === 'ended') {
    return false;
  }

  var connectedIds: string[] = [];
  var disconnectedIds: string[] = [];
  for (var oderId in state.players) {
    if (state.players[oderId].connected) {
      connectedIds.push(oderId);
    } else {
      disconnectedIds.push(oderId);
    }
  }

  // No disconnected players
  if (disconnectedIds.length === 0) {
    return false;
  }

  var ticksPerSecond = state.tickRate || 10;
  var disconnectGraceMs = state.isTournament ? Number(state.tournamentDisconnectGraceMs) || GAME_CONFIG.DISCONNECT_GRACE_MS : GAME_CONFIG.DISCONNECT_GRACE_MS;
  var graceTicks = Math.ceil((disconnectGraceMs / 1000) * ticksPerSecond);
  var totalGraceCapTicks = Math.ceil((Math.max(180000,disconnectGraceMs * 3) / 1000) * ticksPerSecond);

  // Check if any player has exceeded the TOTAL accumulated disconnect cap
  // (prevents disconnect/reconnect cycling abuse — 14 s disconnect, 1 s reconnect, repeat).
  function playerExceededTotalCap(playerId: string): boolean {
    var totalDisc = state.players[playerId]?.totalDisconnectedTicks;
    return typeof totalDisc === 'number' && totalDisc >= totalGraceCapTicks;
  }

  // Case 1: One player connected, one or more disconnected - forfeit after grace period
  if (connectedIds.length === 1) {
    for (var i = 0; i < disconnectedIds.length; i++) {
      var disconnectedId = disconnectedIds[i];
      var lastDisconnectTick = state.players[disconnectedId].lastDisconnectTick;
      var pastIndividualGrace = typeof lastDisconnectTick === 'number' && (tick - lastDisconnectTick) >= graceTicks;
      var pastTotalCap = playerExceededTotalCap(disconnectedId);
      var expired = isConductMatch(state) ? disconnectRemainingMs(state, state.players[disconnectedId], tick) <= 0 : pastIndividualGrace || pastTotalCap;
      if (expired) {
        var winnerId = connectedIds[0];
        var reason = pastTotalCap && !pastIndividualGrace ? 'total_disconnect_cap' : 'disconnect_grace';
        logger.info('Forfeit due to disconnect (' + reason + '). Winner: ' + winnerId + ' disconnectedId: ' + disconnectedId);
        endMatch(state, tick, dispatcher, nk, logger, winnerId, 'forfeit');
        return true;
      }
    }
  }

  // Case 2: All players disconnected - end match as draw after grace period
  if (connectedIds.length === 0 && disconnectedIds.length > 0) {
    var allPastGrace = true;
    for (var i = 0; i < disconnectedIds.length; i++) {
      var disconnectedId = disconnectedIds[i];
      var lastDisconnectTick = state.players[disconnectedId].lastDisconnectTick;
      var pastIndividualGrace = typeof lastDisconnectTick === 'number' && (tick - lastDisconnectTick) >= graceTicks;
      var pastTotalCap = playerExceededTotalCap(disconnectedId);
      var expired = isConductMatch(state) ? disconnectRemainingMs(state, state.players[disconnectedId], tick) <= 0 : pastIndividualGrace || pastTotalCap;
      if (!expired) {
        allPastGrace = false;
        break;
      }
    }
    if (allPastGrace) {
      if (isConductMatch(state)) {
        var ordered = disconnectedIds.slice().sort(function(a,b) { return state.players[a].lastDisconnectTick - state.players[b].lastDisconnectTick; });
        // Only the earlier disconnect has an independent connected witness.
        // Near-simultaneous losses are ambiguous (mobile/provider/server outage).
        if (ordered.length === 2 && state.players[ordered[1]].lastDisconnectTick - state.players[ordered[0]].lastDisconnectTick >= ticksPerSecond * 10) {
          addConductIncident(state, ordered[0], 'disconnect');
        }
      }
      logger.info('All players disconnected past grace period. Ending match as draw.');
      endMatch(state, tick, dispatcher, nk, logger, null, 'all_disconnected');
      return true;
    }
  }

  return false;
}

export function getRealPlayerIds(players: {[key: string]: any}): string[] {
  var ids: string[] = [];
  for (var oderId in players) {
    if (!players[oderId].isBot) {
      ids.push(oderId);
    }
  }
  return ids;
}

export function getRecentQuestionIds(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger,
  playerIds: string[],
  category: string
): string[] {
  // Skip recent question tracking for performance under high load
  // The question cache already provides good randomization
  // This avoids 2+ storage reads per match start
  if (playerIds.length === 0) {
    return [];
  }

  // For performance, only do recent question tracking for single player (bot matches)
  // PvP matches will just get random questions from cache
  if (playerIds.length > 1) {
    return [];
  }

  var exclude: {[key: string]: boolean} = {};

  try {
    var reads: nkruntime.StorageReadRequest[] = [];
    for (var i = 0; i < playerIds.length; i++) {
      reads.push({ collection: 'player_data', key: 'recent_questions', userId: playerIds[i] });
    }
    var results = nk.storageRead(reads);
    for (var j = 0; j < results.length; j++) {
      var value = results[j]?.value || {};
      var recentList = value[category] || [];
      for (var k = 0; k < recentList.length; k++) {
        exclude[recentList[k]] = true;
      }
    }
  } catch (error) {
    // Silently ignore - recent question tracking is not critical
    return [];
  }

  var excludeIds: string[] = [];
  for (var id in exclude) {
    excludeIds.push(id);
  }
  if (excludeIds.length > QUESTION_HISTORY_MAX) {
    excludeIds = excludeIds.slice(0, QUESTION_HISTORY_MAX);
  }
  return excludeIds;
}

export function ensureBotPlayer(state: any, logger: nkruntime.Logger): void {
  if (!state.botMatch || !state.botId) {
    return;
  }
  if (state.players[state.botId]) {
    return;
  }

  var humanMmr = GAME_CONFIG.STARTING_MMR;
  for (var oderId in state.players) {
    if (!state.players[oderId].isBot) {
      humanMmr = state.players[oderId].mmr || humanMmr;
      break;
    }
  }

  var botDisplayName = typeof state.botDisplayName === 'string' ? state.botDisplayName.trim() : '';
  if (!botDisplayName) {
    botDisplayName = 'Quiz Bot';
  }

  state.players[state.botId] = {
    oderId: state.botId,
    username: botDisplayName,
    mmr: humanMmr,
    rd: GAME_CONFIG.STARTING_RD,
    volatility: GAME_CONFIG.STARTING_VOLATILITY,
    score: 0,
    streak: 0,
    answers: [],
    connected: true,
    answeredCurrent: false,
    isBot: true,
  };

  logger.debug('Bot player added to match: ' + state.botId);
}

export function matchLoop(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  dispatcher: nkruntime.MatchDispatcher,
  tick: number,
  state: nkruntime.MatchState,
  messages: nkruntime.MatchMessage[]
): {state: nkruntime.MatchState} | null {
  observeConductClock(state);
  var ticksPerSecond = state.tickRate || 10;
  var ticksSincePhaseStart = tick - (state.phaseStartTick || 0);
  // Use settings from state (loaded from DB at match init), fall back to GAME_CONFIG defaults
  var timePerQuestionMs = state.timePerQuestionMs || GAME_CONFIG.TIME_PER_QUESTION_MS;
  var questionTimeLimit = timePerQuestionMs / 1000;
  if (!Number.isFinite(questionTimeLimit) || questionTimeLimit <= 0) {
    questionTimeLimit = GAME_CONFIG.TIME_PER_QUESTION_MS / 1000;
  }
  var revealDelayMs = Number(state.phase === 'reveal' && state.activeRevealDelayMs != null ? state.activeRevealDelayMs : state.revealDelayMs);
  if (!Number.isFinite(revealDelayMs) || revealDelayMs < 0) {
    revealDelayMs = GAME_CONFIG.TIME_BETWEEN_QUESTIONS_MS;
  }
  var revealDelayTicks = Math.max(0, Math.ceil((revealDelayMs / 1000) * ticksPerSecond));
  var endGraceTicks = Math.ceil((GAME_CONFIG.MATCH_END_GRACE_MS / 1000) * ticksPerSecond);

  if (state.tournamentOwnsRuntime && state.phase !== 'ended' && tick % (ticksPerSecond * 15) === 0) {
    try {
      var heartbeat = nk.sqlExec(`UPDATE tournament_matches SET last_activity_at=NOW()
        WHERE id=$1 AND nakama_match_id=$2 AND status='in_progress'
        AND EXISTS(SELECT 1 FROM tournaments WHERE id=tournament_matches.tournament_id AND status IN ('in_progress','paused'))`,
        [state.tournamentMatchId, state.matchId]);
      if (!heartbeat.rowsAffected) endMatch(state, tick, dispatcher, nk, logger, null, 'tournament_cancelled');
    } catch (error) { logger.warn('Tournament heartbeat will retry: ' + error); }
  }

  // Process messages
  for (var i = 0; i < messages.length; i++) {
    var message = messages[i];
    if (message.opCode === 12) {
      try {
        var syncDataString = decodeData(message.data);
        var syncData = JSON.parse(syncDataString || '{}');
        var nowMs = Date.now();
        dispatcher.broadcastMessage(
          13,
          JSON.stringify({
            clientTimeMs: syncData.clientTimeMs || 0,
            serverReceiveTimeMs: nowMs,
            serverSendTimeMs: nowMs,
          }),
          [message.sender]
        );
      } catch (error) {
        logger.error('Error processing time sync: ' + error);
      }
      continue;
    }
    if (message.opCode === 24) {
      if (state.spectators && state.spectators[message.sender.userId]) continue;
      if (state.phase === 'media_ready' && tick >= state.mediaDeadlineTick) {
        endMatch(state, tick, dispatcher, nk, logger, null, 'media_unavailable');
        continue;
      }
      try {
        var mediaData = JSON.parse(decodeData(message.data) || '{}');
        var mediaStatus = acceptMediaReadiness(state, message.sender.userId, mediaData.status,
          mediaData.questionNumber, mediaData.questionId);
        if (mediaStatus === 'ready') startQuestion(state, tick, dispatcher, logger, nk);
        else if (mediaStatus === 'failed') endMatch(state, tick, dispatcher, nk, logger, null, 'media_unavailable');
      } catch (mediaError) { logger.warn('Invalid essential media acknowledgement: ' + mediaError); }
      continue;
    }
    if (message.opCode === 10) {
      if (state.spectators && state.spectators[message.sender.userId]) {
        continue;
      }
      try {
        var dataString = decodeData(message.data);
        var data = JSON.parse(dataString);
        if (!Number.isInteger(data.questionNumber) || typeof data.questionId !== 'string' || !data.questionId) continue;
        handleAnswer(state, message.sender.userId, data.answerIndex, tick, dispatcher, logger,
          data.questionNumber, data.questionId, message.receiveTimeMs);
      } catch (error) {
        logger.error('Error processing answer: ' + error);
      }
    }
    // OpCode 14 = Surrender - immediate forfeit
    if (message.opCode === 14) {
      if (state.spectators && state.spectators[message.sender.userId]) {
        continue;
      }
      logger.info('Player surrendered: ' + message.sender.userId);
      // Find the opponent (winner)
      var surrenderingPlayerId = message.sender.userId;
      var winnerId: string | null = null;
      for (var oderId in state.players) {
        if (oderId !== surrenderingPlayerId) {
          winnerId = oderId;
          break;
        }
      }
      if ((winnerId || state.practiceMode) && state.players[surrenderingPlayerId] && state.phase !== 'ended') {
        addConductIncident(state, surrenderingPlayerId, 'surrender');
        endMatch(state, tick, dispatcher, nk, logger, winnerId, 'surrender');
        return { state: state };
      }
    }

    // OpCode 40 = Rematch Request
    if (message.opCode === 40) {
      if (state.spectators && state.spectators[message.sender.userId]) {
        continue;
      }
      if (state.phase === 'ended') {
        var requesterId = message.sender.userId;
        if (!state.players[requesterId] || !canOfferRematch(state) ||
            !state.lastMatchEnd || !state.lastMatchEnd.rematchAvailable ||
            Date.now() >= state.lastMatchEnd.rematchExpiresAt) {
          dispatcher.broadcastMessage(43, JSON.stringify({ reason: 'unavailable' }), [message.sender]);
          continue;
        }
        logger.info('Rematch requested by: ' + requesterId);

        // Initialize rematch tracking if not exists
        if (!state.rematchRequests) {
          state.rematchRequests = {};
          state.rematchRequestTime = Date.now();
        }

        // Record the request
        state.rematchRequests[requesterId] = true;

        // Notify other players about the rematch request
        dispatcher.broadcastMessage(
          41, // OpCode 41 = Rematch Request Received
          JSON.stringify({
            requesterId: requesterId,
            requesterUsername: state.players[requesterId]?.username || 'Unknown',
          }),
          null,
          message.sender // Exclude the sender
        );

        // Check if all human players have requested rematch
        var allHumansRequested = true;
        var humanPlayerIds: string[] = [];
        for (var oderId in state.players) {
          if (oderId !== state.botId) {
            humanPlayerIds.push(oderId);
            if (!state.rematchRequests[oderId]) {
              allHumansRequested = false;
            }
          }
        }

        if (allHumansRequested && humanPlayerIds.length === 2) {
          if (state.rematchCreated && state.rematchId) {
            dispatcher.broadcastMessage(
              42,
              JSON.stringify({
                matchId: state.rematchId,
                category: state.category,
                alreadyCreated: true,
              }),
              [message.sender]
            );
            continue;
          }

          logger.info('All players requested rematch, creating new match');
          state.rematchCreated = true;

          // Create a new match with the same settings
          try {
            var newMatchId = nk.matchCreate('quiz_match', {
              category: state.category || 'general',
              parentCategory: state.parentCategory || '',
              isChallenge: 'true',
              isRematch: 'true',
              originalMatchId: state.matchId || '',
              player1: humanPlayerIds[0] || '',
              player2: humanPlayerIds[1] || '',
            });
            state.rematchId = newMatchId;

            // Notify all players about the new match
            dispatcher.broadcastMessage(
              42, // OpCode 42 = Rematch Match Created
              JSON.stringify({
                matchId: newMatchId,
                category: state.category,
                alreadyCreated: false,
              })
            );

            logger.info('Rematch match created: ' + newMatchId);
          } catch (error) {
            state.rematchCreated = false;
            state.rematchId = null;
            logger.error('Error creating rematch: ' + error);
            dispatcher.broadcastMessage(
              43, // OpCode 43 = Rematch Failed
              JSON.stringify({ error: 'Failed to create rematch' })
            );
          }
        }
      }
    }
  }

  if (checkForDisconnectForfeit(state, tick, dispatcher, nk, logger)) {
    return { state: state };
  }

  if (state.phase === 'question') {
    publishQuestionOptions(state, tick, dispatcher);
    maybeAnswerAsBot(state, tick, dispatcher, logger);
  }

  // Phase transitions
  if (state.phase === 'waiting') {
    var waitingTimeoutMs = (state.isChallenge || state.isTournament)
      ? WAITING_TIMEOUT_MS_CHALLENGE_OR_TOURNAMENT
      : WAITING_TIMEOUT_MS_DEFAULT;
    var waitingTimeoutTicks = Math.ceil((waitingTimeoutMs / 1000) * ticksPerSecond);
    if (ticksSincePhaseStart >= waitingTimeoutTicks) {
      var expectedPlayers = Array.isArray(state.expectedPlayers) ? state.expectedPlayers : [];
      var normalizedExpectedPlayers: string[] = [];
      var expectedSeen: {[key: string]: boolean} = {};
      for (var ep = 0; ep < expectedPlayers.length; ep++) {
        var expectedId = expectedPlayers[ep];
        if (typeof expectedId !== 'string' || expectedId.length === 0 || expectedSeen[expectedId]) {
          continue;
        }
        expectedSeen[expectedId] = true;
        normalizedExpectedPlayers.push(expectedId);
      }
      if (normalizedExpectedPlayers.length !== expectedPlayers.length) {
        state.expectedPlayers = normalizedExpectedPlayers;
      }
      expectedPlayers = normalizedExpectedPlayers;

      var waitingGraceTicks = Math.ceil(((state.isTournament ? Number(state.tournamentDisconnectGraceMs) || GAME_CONFIG.DISCONNECT_GRACE_MS : GAME_CONFIG.DISCONNECT_GRACE_MS) / 1000) * ticksPerSecond);

      var connectedExpectedIds: string[] = [];
      var missingExpectedCount = 0;
      var expectedPendingGrace = false;
      var expectedDisconnectedPastGrace = false;
      for (var ex = 0; ex < expectedPlayers.length; ex++) {
        var expectedUserId = expectedPlayers[ex];
        var expectedPlayer = state.players ? state.players[expectedUserId] : null;
        if (expectedPlayer && expectedPlayer.connected) {
          connectedExpectedIds.push(expectedUserId);
          continue;
        }

        if (expectedPlayer && typeof expectedPlayer.lastDisconnectTick === 'number') {
          if ((tick - expectedPlayer.lastDisconnectTick) >= waitingGraceTicks) {
            expectedDisconnectedPastGrace = true;
          } else {
            expectedPendingGrace = true;
          }
          continue;
        }

        missingExpectedCount++;
      }

      var clearExpectedPlayers = function() {
        for (var cp = 0; cp < expectedPlayers.length; cp++) {
          if (expectedPlayers[cp]) {
            clearPlayerGameState(nk, expectedPlayers[cp], state.matchId);
          }
        }
      };

      if (
        expectedPlayers.length >= 2
        && connectedExpectedIds.length === 1
        && !expectedPendingGrace
        && (missingExpectedCount > 0 || expectedDisconnectedPastGrace)
      ) {
        if (!isConductMatch(state)) clearExpectedPlayers();
        logger.info('Waiting timeout reached. Recording no-show for ' + connectedExpectedIds[0]);
        endMatch(state, tick, dispatcher, nk, logger, connectedExpectedIds[0], 'no_show');
      } else if (expectedPendingGrace) {
        // Reconnect grace is still active for at least one expected player; keep waiting.
      } else {
        clearExpectedPlayers();
        logger.info('Waiting timeout reached. Ending match without result.');
        endMatch(state, tick, dispatcher, nk, logger, null, 'waiting_timeout');
      }
    }
  } else if (state.phase === 'countdown') {
    var countdownSeconds = Number(state.countdownSeconds);
    if (!Number.isFinite(countdownSeconds) || countdownSeconds < 0) {
      countdownSeconds = 3;
    }
    if (ticksSincePhaseStart >= ticksPerSecond * countdownSeconds) {
      startRoundIntro(state, tick, dispatcher, logger, nk);
    }
  } else if (state.phase === 'round_intro') {
    if (ticksSincePhaseStart >= Math.ceil((state.roundIntroMs || 0) * ticksPerSecond / 1000)) {
      startQuestionWithMedia(state, tick, dispatcher, logger, nk);
    }
  } else if (state.phase === 'season_start') {
    startQuestion(state, tick, dispatcher, logger, nk);
  } else if (state.phase === 'media_ready') {
    if (tick >= state.mediaDeadlineTick) endMatch(state, tick, dispatcher, nk, logger, null, 'media_unavailable');
  } else if (state.phase === 'question') {
    var questionStartTick = Number(state.questionStartTick);
    if (!Number.isFinite(questionStartTick)) {
      // Recover from any corrupted/missing questionStartTick so timeout still advances.
      var phaseStartTick = Number(state.phaseStartTick);
      questionStartTick = Number.isFinite(phaseStartTick) ? phaseStartTick : tick;
      state.questionStartTick = questionStartTick;
    }
    var questionTime = (tick - questionStartTick) / ticksPerSecond;
    var questionTimedOut = !Number.isFinite(questionTime) || questionTime >= questionTimeLimit
      || (Number.isFinite(state.answerDeadlineMs) && Date.now() >= state.answerDeadlineMs);
    var allAnswered = true;
    for (var oderId in state.players) {
      if (!state.players[oderId].answeredCurrent) {
        allAnswered = false;
        break;
      }
    }
    if (questionTimedOut || allAnswered) {
      revealAnswer(state, tick, dispatcher, logger);
      var afkPlayers = observeAfkRound(state, tick, dispatcher);
      if (afkPlayers.length === 1) {
        var activeOpponent = Object.keys(state.players).find(function(id) { return id !== afkPlayers[0] && state.players[id].connected; });
        if (activeOpponent) {
          addConductIncident(state, afkPlayers[0], 'afk');
          endMatch(state, tick, dispatcher, nk, logger, activeOpponent, 'afk');
        }
      }
    }
  } else if (state.phase === 'reveal') {
    if (ticksSincePhaseStart >= revealDelayTicks) {
      state.currentQuestionIndex++;
      if (state.currentQuestionIndex >= state.questions.length) {
        var overtimeTransition = advanceOvertime(state);
        if (overtimeTransition === 'started') {
          freezeProgressionQuestions(state, nk, logger);
          startRoundIntro(state, tick, dispatcher, logger);
        } else if (overtimeTransition === 'unavailable') {
          endMatch(state, tick, dispatcher, nk, logger, null, 'insufficient_questions');
        } else if (state.isTournament && matchScoresTied(state)) {
          state.tiebreakRequired = true;
          endMatch(state, tick, dispatcher, nk, logger, null, 'tiebreak_required');
        } else endMatch(state, tick, dispatcher, nk, logger);
      } else {
        startRoundIntro(state, tick, dispatcher, logger);
      }
    }
  } else if (state.phase === 'ended') {
    if (state.completionPending && Date.now() >= (state.completionRetryAt || 0)) endMatch(state, tick, dispatcher, nk, logger);
    persistCompletedMatchArchive(state, nk, logger, tick);
    flushProgressionTournamentResult(state, nk, logger);
    var pendingProgression = state.completionPending || (state.progressionContext && (state.archivePayload || state.pendingProgressionTournamentResult));
    var recoveryGraceTicks = pendingProgression ? Math.max(endGraceTicks, state.tickRate * 300) : endGraceTicks;
    if (ticksSincePhaseStart >= recoveryGraceTicks) {
      if (state.archivePayload) logger.error('Match archive could not be saved before expiry: ' + state.matchId);
      return null;
    }
  }

  return { state: state };
}

export function getConnectedSpectatorCount(state: any): number {
  if (!state || !state.spectators) return 0;
  var count = 0;
  for (var userId in state.spectators) {
    if (state.spectators[userId]?.connected) {
      count++;
    }
  }
  return count;
}

export function updateTournamentSpectatorCount(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger,
  state: any
): void {
  if (!state || !state.isTournament || !state.tournamentMatchId) {
    return;
  }
  try {
    var count = getConnectedSpectatorCount(state);
    nk.sqlExec(
      `UPDATE tournament_matches SET spectator_count = $1 WHERE id = $2 AND nakama_match_id = $3`,
      [count, state.tournamentMatchId, state.matchId]
    );
  } catch (error) {
    logger.warn('Failed to update spectator count: ' + error);
  }
}

export function matchTerminate(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  dispatcher: nkruntime.MatchDispatcher,
  tick: number,
  state: nkruntime.MatchState,
  graceSeconds: number
): {state: nkruntime.MatchState} | null {
  logger.info('Match terminated. graceSeconds=' + graceSeconds);
  var wasCompleted = !!state.completionAccepted || !!state.lastMatchEnd;
  if (!wasCompleted || state.completionPending) {
    endMatch(state, tick, dispatcher, nk, logger, null, wasCompleted ? undefined : 'terminated');
  }
  if (state.lastMatchEnd) {
    state.archiveNextRetryTick = 0;
    persistCompletedMatchArchive(state, nk, logger, tick);
    state.progressionReportRetryAt = 0;
    flushProgressionTournamentResult(state, nk, logger);
  }
  if (!wasCompleted && state.isTournament && state.tournamentMatchId) {
    var humansJoined = Object.keys(state.players || {}).some(function(id) { return !state.players[id].isBot; });
    if (humansJoined || !state.botMatch || graceSeconds !== 0) {
      try {
        if (state.tournamentOperationsEnabled) {
          nk.sqlQuery('SELECT tournament_operations_runtime_lost($1::uuid,$2)', [state.tournamentMatchId,state.matchId]);
          return { state: state };
        }
        nk.sqlExec(`WITH ops_event_lock AS MATERIALIZED (SELECT id FROM tournaments WHERE id=(SELECT tournament_id FROM tournament_matches WHERE id=$1) FOR UPDATE)
      UPDATE tournament_matches SET status='ready',nakama_match_id=NULL,
          started_at=NULL,spectator_count=0,ready_at=NOW()
          WHERE tournament_matches.tournament_id IN(SELECT id FROM ops_event_lock) AND id=$1 AND nakama_match_id=$2 AND status='in_progress'
          AND EXISTS(SELECT 1 FROM tournaments WHERE id=tournament_matches.tournament_id AND status IN ('in_progress','paused'))`,
          [state.tournamentMatchId, state.matchId]);
      } catch (error) { logger.warn('Tournament runtime release will retry: ' + error); }
    }
  }

  return { state: state };
}

export function matchSignal(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  dispatcher: nkruntime.MatchDispatcher,
  tick: number,
  state: nkruntime.MatchState,
  data: string
): {state: nkruntime.MatchState, data?: string} | null {
  if (data && data[0] === '{') {
    var control = JSON.parse(data);
    if (control.type === 'player_control' && (isExpectedMatchPlayer(state, control.userId) || state.players?.[control.userId])) {
      if (control.action === 'ack' && state.phase !== 'ended') {
        state.conductAcknowledged = state.conductAcknowledged || {};
        state.conductAcknowledged[control.userId] = true;
      }
      if (control.action === 'leave' && state.phase !== 'ended') {
        addConductIncident(state, control.userId, 'surrender');
        var winner = Object.keys(state.players || {}).find(function(id) { return id !== control.userId; }) || null;
        endMatch(state, tick, dispatcher, nk, logger, winner, state.questionsAsked > 0 || !isConductMatch(state) ? 'surrender' : 'no_show');
      }
      if (control.action === 'leave' && state.phase === 'ended' && !state.completionOwnershipReleased) {
        // An HTTP response is the client's permission to discard recovery.
        // Do not acknowledge a leave while its durable effects are still pending.
        endMatch(state, tick, dispatcher, nk, logger);
        if (!state.completionOwnershipReleased) return { state: state,
          data: JSON.stringify({ ...conductSnapshot(state, tick, control.userId), leavePending: true }) };
      }
      return { state: state, data: JSON.stringify(conductSnapshot(state, tick, control.userId)) };
    }
    if (control.type === 'discard_unjoined_match' && state.phase === 'waiting' && Object.keys(state.players || {}).length === 0) return null;
  }
  if (data === 'cancel_tournament' && state.isTournament) {
    endMatch(state, tick, dispatcher, nk, logger, null, 'tournament_cancelled');
    return { state: state, data: 'cancelled' };
  }
  if (data === 'discard_unjoined_tournament' && state.isTournament && state.phase === 'waiting'
      && Object.keys(state.players || {}).length === 0) return null;
  if (data === 'discard_unjoined_match' && state.phase === 'waiting'
      && Object.keys(state.players || {}).length === 0) return null;
  if (data === 'discard_unjoined_challenge' && state.isChallenge && state.phase === 'waiting'
      && Object.keys(state.players || {}).length === 0) {
    return null;
  }
  return { state: state, data: 'ok' };
}

// ============================================================================
import { publishMatchActivity } from './topic-activity';
