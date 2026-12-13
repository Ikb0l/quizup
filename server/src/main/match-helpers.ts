import { feedbackRevealWindow } from '../shared/match-feedback';
import { readQuestionImage } from './question-images';
import { applyStorageEffects } from './storage-effects';
import { decodeData } from './utils';
import { acceptMatchCompletion, saveMatchCompletion, saveMatchResultProjection, completionEffect } from './match-completion';
import { isReportableMatchOutcome } from './match-outcome';
import { prepareProgressionCompletion } from './progression/sources';
import { parseQuestionCorrectIndex, validateQuestionOptions, validateQuestionText } from './question-content';
import { buildParticipantReview } from './match-review';
import { persistCompletedMatchArchive } from './match-history';
import { getMmrCeiling, getMmrFloor, getQuestionCache, getQuestionsPerMatch, QUESTION_CACHE_MIN_SIZE, QUESTION_CACHE_TTL_MS } from './config';
import { BOT_CONFIG, GAME_CONFIG, QUESTION_HISTORY_MAX, normalizeCategory } from './constants';
import { clearPlayerGameState } from './friends';
import { buildMatchQuestionsData, applyRankedResult, refreshPlayerRatingLeaderboards, getRankTierKeyForMmr, recordMatchHistorySql, saveMatchHistory, updatePlayerStats, updatePracticeStats } from './mmr';
import { autoReportTournamentResult } from './tournament-advance';
import { rankedResetEpoch } from './ranked-reset';
import { checkRankedEligibility } from './ranked-eligibility';
import { markSeasonMatchStarted } from './seasons/matches';
import { pendingSeasonMatchResult } from './season-match-integration';
import { getMatchStageMetadata } from './match-overtime';
import { resolveMatchMode, validateMatchRatingPolicy } from './rating-policy';
import { prepareConductOutcome, settleConduct, publishConduct, beginAnswerOpportunity, isConductMatch } from './ranked-conduct';
import { SelectionContext, selectFairQuestions, markQuestionExposure, persistQuestionExposure, persistSelectionDiagnostics } from './question-selection';
import { selectCatalogueQuestions, invalidateQuestionCatalogue } from './question-catalogue';

// HELPER FUNCTIONS
// ============================================================================

/** Only completed earlier questions are public while a new question is open. */
export function confirmedMatchStreaks(state: any): {[userId: string]: number} {
  var result: {[userId: string]: number} = {};
  var start = state.overtime?.blockStartIndex || 0;
  for (var id in state.players) {
    var answers = (state.players[id].answers || []).filter(function(answer: any) {
      return answer.questionIndex >= start && answer.questionIndex < state.currentQuestionIndex;
    }).sort(function(a: any, b: any) { return a.questionIndex - b.questionIndex; });
    result[id] = answers.reduce(function(streak: number, answer: any) {
      return answer.correct && !answer.flagged ? (Number.isSafeInteger(answer.streakAfter) ? answer.streakAfter : streak + 1) : 0;
    }, 0);
  }
  return result;
}

export function buildQuestionPayload(state: any, tick: number): any {
  var question = state.questions[state.currentQuestionIndex];
  var scores: {[key: string]: number} = {};
  var answeredBy: {[key: string]: boolean} = {};
  var ticksPerSecond = state.tickRate || 10;
  var questionStartTick = typeof state.questionStartTick === 'number' ? state.questionStartTick : tick;
  var serverTimeMs = Date.now();
  var questionStartTimeMs = Number.isFinite(state.answersOpenAtMs)
    ? state.answersOpenAtMs : serverTimeMs + (questionStartTick - tick) * 1000 / ticksPerSecond;
  var questionShownTick = typeof state.questionShownTick === 'number' ? state.questionShownTick : questionStartTick;
  var questionShownAtMs = Number.isFinite(state.questionShownAtMs)
    ? state.questionShownAtMs : serverTimeMs + (questionShownTick - tick) * 1000 / ticksPerSecond;
  // A reconnect can arrive on the scheduled tick before choices are released.
  var answersAvailable = state.optionsBroadcast !== false && tick >= questionStartTick;
  var timeLimitMs = state.timePerQuestionMs || GAME_CONFIG.TIME_PER_QUESTION_MS;
  var questionType = question && (question.questionType || question.question_type) ? (question.questionType || question.question_type) : 'mcq';

  for (var oderId in state.players) {
    var player = state.players[oderId];
    // Answers are scored immediately, but their gain is private until reveal.
    // Reconnecting participants and spectators receive the same public score.
    var hiddenGain = state.phase === 'question' ? (player.answers || []).reduce(function(total: number, answer: any) {
      return total + (answer.questionIndex === state.currentQuestionIndex ? Number(answer.scoreGained) || 0 : 0);
    }, 0) : 0;
    scores[oderId] = player.score - hiddenGain;
    answeredBy[oderId] = !!state.players[oderId].answeredCurrent;
  }

  return {
    ...getMatchStageMetadata(state),
    mode: resolveMatchMode(state),
    ratingPolicy: state.ratingPolicy || null,
    season: state.seasonPublic || null,
    questionNumber: state.currentQuestionIndex + 1,
    totalQuestions: state.questions.length,
    category: state.category || null,
    matchPacing: state.matchPacing || null,
    question: {
      id: question.id,
      text: question.questionText,
      options: answersAvailable ? question.options : [],
      difficulty: question.difficulty,
      type: questionType,
      passage: question.passageText || question.passage_text || '',
      image: question.image || null,
    },
    timeLimit: Math.ceil(timeLimitMs / 1000),
    timeLimitMs: timeLimitMs,
    questionStartTimeMs: questionStartTimeMs,
    questionShownAtMs: questionShownAtMs,
    answersOpenAtMs: questionStartTimeMs,
    answerDeadlineMs: Number.isFinite(state.answerDeadlineMs) ? state.answerDeadlineMs : questionStartTimeMs + timeLimitMs,
    answersAvailable: answersAvailable,
    serverTimeMs: serverTimeMs,
    scores: scores,
    answeredBy: answeredBy,
    confirmedStreaks: confirmedMatchStreaks(state),
  };
}

export function buildRevealPayload(state: any): any {
  var question = state.questions[state.currentQuestionIndex];
  var playerResults: {[key: string]: any} = {};

  for (var oderId in state.players) {
    var player = state.players[oderId];
    var answer = null;
    for (var i = 0; i < player.answers.length; i++) {
      if (player.answers[i].questionIndex === state.currentQuestionIndex) {
        answer = player.answers[i];
        break;
      }
    }
    var scoreGained = 0;
    if (answer) {
      if (typeof answer.scoreGained === 'number') {
        scoreGained = answer.scoreGained;
      } else if (answer.correct) {
        scoreGained = 100 + calculateSpeedBonus(answer.timeMs) + calculateStreakBonus(answer.streakAfter || player.streak);
      }
    }
    playerResults[oderId] = {
      answerIndex: answer ? answer.answerIndex : null,
      correct: answer ? answer.correct : false,
      scoreGained: scoreGained,
      ...(answer && answer.scoreBreakdown ? { scoreBreakdown: answer.scoreBreakdown } : {}),
      totalScore: player.score,
      streak: player.streak,
      timeMs: answer ? answer.timeMs : null,
      ...(answer && answer.flagged ? { flagged: answer.flagged } : {}),
    };
  }

  return {
    ...getMatchStageMetadata(state),
    mode: resolveMatchMode(state),
    ratingPolicy: state.ratingPolicy || null,
    questionNumber: state.currentQuestionIndex + 1,
    category: state.category || null,
    matchPacing: state.matchPacing || null,
    correctIndex: question.correctIndex,
    ...(Number.isFinite(state.revealEndsAtMs) ? { revealEndsAtMs: state.revealEndsAtMs } : {}),
    explanation: question.explanation,
    playerResults: playerResults,
  };
}

function markTimeoutAnswers(state: any, tick: number): void {
  if (!state || !state.players) {
    return;
  }

  var timePerQuestionMs = state.timePerQuestionMs || GAME_CONFIG.TIME_PER_QUESTION_MS;
  for (var playerId in state.players) {
    var player = state.players[playerId];
    if (!player || player.answeredCurrent) {
      continue;
    }

    player.answeredCurrent = true;
    player.streak = 0;
    player.answers.push({
      blockLength: getMatchStageMetadata(state).blockLength,
      timeLimitMs: timePerQuestionMs,
      questionIndex: state.currentQuestionIndex,
      answerIndex: null,
      timeMs: timePerQuestionMs,
      correct: false,
      flagged: 'timeout',
      scoreGained: 0,
      scoreBreakdown: { base: 0, speed: 0, streak: 0, total: 0 },
      streakAfter: 0,
      timeout: true,
      serverTick: tick,
    });
  }
}

export function getBotAccuracy(difficulty: string): number {
  if (difficulty === 'easy') return BOT_CONFIG.ACCURACY_EASY;
  if (difficulty === 'hard') return BOT_CONFIG.ACCURACY_HARD;
  return BOT_CONFIG.ACCURACY_MEDIUM;
}

function clampNumber(value: number, minValue: number, maxValue: number): number {
  if (!Number.isFinite(value)) return minValue;
  if (value < minValue) return minValue;
  if (value > maxValue) return maxValue;
  return value;
}

function toNumber(value: any, fallback: number): number {
  var parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return parsed;
}

function pickWrongAnswerIndex(question: any, optionsCount: number, nearMissChance: number): number {
  var correctIndex = Number(question.correctIndex);
  var wrongIndexes: number[] = [];
  for (var i = 0; i < optionsCount; i++) {
    if (i !== correctIndex) {
      wrongIndexes.push(i);
    }
  }
  if (wrongIndexes.length === 0) {
    return 0;
  }

  var shouldNearMiss = Math.random() < nearMissChance;
  if (!shouldNearMiss || wrongIndexes.length === 1) {
    return wrongIndexes[Math.floor(Math.random() * wrongIndexes.length)];
  }

  var closestDistance = Number.MAX_SAFE_INTEGER;
  for (var j = 0; j < wrongIndexes.length; j++) {
    var distance = Math.abs(wrongIndexes[j] - correctIndex);
    if (distance < closestDistance) {
      closestDistance = distance;
    }
  }

  var nearMissIndexes: number[] = [];
  for (var k = 0; k < wrongIndexes.length; k++) {
    if (Math.abs(wrongIndexes[k] - correctIndex) === closestDistance) {
      nearMissIndexes.push(wrongIndexes[k]);
    }
  }
  if (nearMissIndexes.length === 0) {
    return wrongIndexes[Math.floor(Math.random() * wrongIndexes.length)];
  }
  return nearMissIndexes[Math.floor(Math.random() * nearMissIndexes.length)];
}

export function scheduleBotAnswer(state: any, tick: number, logger: nkruntime.Logger): void {
  if (!state.botMatch || !state.botId || !state.players[state.botId]) {
    return;
  }

  var bot = state.players[state.botId];
  var question = state.questions[state.currentQuestionIndex];
  if (!question) {
    return;
  }
  var optionsCount = Array.isArray(question.options) ? question.options.length : 0;
  if (optionsCount < 2) {
    return;
  }

  var timePerQuestionMs = state.timePerQuestionMs || GAME_CONFIG.TIME_PER_QUESTION_MS;
  var minDelay = Math.max(BOT_CONFIG.ANSWER_DELAY_MIN_MS, GAME_CONFIG.MIN_ANSWER_TIME_MS + 200);
  var maxDelay = Math.min(BOT_CONFIG.ANSWER_DELAY_MAX_MS, timePerQuestionMs - 500);

  var accuracy = getBotAccuracy(question.difficulty || 'medium');
  var nearMissChance = 0;
  var tournamentDifficulty = state.botDifficultyProfile && typeof state.botDifficultyProfile === 'object'
    ? state.botDifficultyProfile
    : null;
  if (tournamentDifficulty) {
    var tournamentRound = parseInt(String(state.tournamentRound || 1), 10);
    if (!Number.isFinite(tournamentRound) || tournamentRound < 1) {
      tournamentRound = 1;
    }
    var roundOffset = tournamentRound - 1;

    var minAccuracy = clampNumber(toNumber(tournamentDifficulty.minAccuracy, 0.65), 0.05, 0.995);
    var maxAccuracy = clampNumber(toNumber(tournamentDifficulty.maxAccuracy, 0.995), 0.1, 0.999);
    if (maxAccuracy < minAccuracy) {
      var tmp = minAccuracy;
      minAccuracy = maxAccuracy;
      maxAccuracy = tmp;
    }

    var baseAccuracy = clampNumber(
      toNumber(tournamentDifficulty.baseAccuracy, maxAccuracy),
      minAccuracy,
      maxAccuracy
    );
    var roundAccuracyBonus = clampNumber(toNumber(tournamentDifficulty.roundAccuracyBonus, 0), 0, 0.2);
    var difficultyAdjust = 0;
    var questionDifficulty = String(question.difficulty || '').toLowerCase();
    if (questionDifficulty === 'easy') {
      difficultyAdjust = 0.035;
    } else if (questionDifficulty === 'hard') {
      difficultyAdjust = -0.05;
    }
    accuracy = clampNumber(baseAccuracy + roundOffset * roundAccuracyBonus + difficultyAdjust, minAccuracy, maxAccuracy);

    var profileMinDelay = Math.floor(clampNumber(
      toNumber(tournamentDifficulty.minDelayMs, BOT_CONFIG.ANSWER_DELAY_MIN_MS),
      200,
      60000
    ));
    var profileMaxDelay = Math.floor(clampNumber(
      toNumber(tournamentDifficulty.maxDelayMs, BOT_CONFIG.ANSWER_DELAY_MAX_MS),
      200,
      90000
    ));
    var roundDelayReduction = Math.floor(clampNumber(
      toNumber(tournamentDifficulty.roundDelayReductionMs, 0),
      0,
      10000
    ));

    // Tournament delays begin when options open, after the reading phase.
    minDelay = profileMinDelay;
    var profileRoundMaxDelay = profileMaxDelay - roundOffset * roundDelayReduction;
    if (profileRoundMaxDelay < minDelay) {
      profileRoundMaxDelay = minDelay;
    }
    maxDelay = profileRoundMaxDelay;

    nearMissChance = clampNumber(toNumber(tournamentDifficulty.nearMissChance, 0.65), 0, 1);
  }

  var ticksPerSecond = state.tickRate || 10;
  // A shared bot profile can be slower than the timer for this category.
  // Bound both ends and leave room for rounding up to the next server tick.
  var lastAnswerTick = Math.max(1, Math.ceil(timePerQuestionMs * ticksPerSecond / 1000) - 1);
  maxDelay = Math.min(maxDelay, timePerQuestionMs - 250);
  minDelay = Math.min(minDelay, maxDelay);
  if (tournamentDifficulty) {
    // Keep the last possible tick within the configured maximum. If the
    // interval is narrower than one tick, round up from the minimum.
    var lastProfileTick = Math.max(Math.ceil(minDelay * ticksPerSecond / 1000), Math.floor(maxDelay * ticksPerSecond / 1000));
    lastAnswerTick = Math.min(lastAnswerTick, lastProfileTick);
  }
  var delayMs = minDelay + Math.random() * (maxDelay - minDelay);
  bot.botAnswerTick = tick + Math.min(lastAnswerTick, Math.max(1, Math.ceil(delayMs * ticksPerSecond / 1000)));

  var willBeCorrect = Math.random() < accuracy;
  if (willBeCorrect) {
    bot.botAnswerIndex = question.correctIndex;
  } else {
    bot.botAnswerIndex = pickWrongAnswerIndex(question, optionsCount, nearMissChance);
  }

  logger.debug('Bot scheduled answer at tick ' + bot.botAnswerTick);
}

export function maybeAnswerAsBot(
  state: any,
  tick: number,
  dispatcher: nkruntime.MatchDispatcher,
  logger: nkruntime.Logger
): void {
  if (!state.botMatch || !state.botId || !state.players[state.botId]) {
    return;
  }

  var bot = state.players[state.botId];
  if (bot.answeredCurrent) {
    return;
  }

  if (typeof bot.botAnswerTick === 'number' && tick >= bot.botAnswerTick) {
    var answerIndex = typeof bot.botAnswerIndex === 'number' ? bot.botAnswerIndex : 0;
    handleAnswer(state, bot.oderId, answerIndex, tick, dispatcher, logger);
  }
}

// Only explicitly revealed rounds are safe to restore during a running match.
// In particular, questionsAsked includes the current unanswered question.
function sendCompletedMatchReview(state: any, dispatcher: nkruntime.MatchDispatcher, presence: nkruntime.Presence): void {
  var questions = buildParticipantReview(state, presence.userId);
  for (var index = 0; index < questions.length; index += 10) {
    dispatcher.broadcastMessage(22, JSON.stringify({
      matchId: state.matchId, userId: presence.userId, questions: questions.slice(index, index + 10),
    }), [presence]);
  }
}

export function sendMatchStateSnapshot(
  state: any,
  tick: number,
  dispatcher: nkruntime.MatchDispatcher,
  presence: nkruntime.Presence
): void {
  if (state.phase === 'ended' && !state.completionOwnershipReleased) return;
  sendCompletedMatchReview(state, dispatcher, presence);
  publishConduct(state, tick, dispatcher, presence);

  var ticksPerSecond = state.tickRate || 10;

  if (state.phase === 'countdown') {
    var elapsedCountdown = (tick - (state.phaseStartTick || 0)) / ticksPerSecond;
    var configuredCountdown = Number(state.countdownSeconds);
    if (!Number.isFinite(configuredCountdown) || configuredCountdown < 0) {
      configuredCountdown = 3;
    }
    var countdownRemaining = Math.max(0, Math.ceil(configuredCountdown - elapsedCountdown));
    dispatcher.broadcastMessage(
      2,
      JSON.stringify({
        countdown: countdownRemaining,
        serverTimeMs: Date.now(),
        startsAtMs: Date.now() - elapsedCountdown * 1000,
        endsAtMs: Date.now() + (configuredCountdown - elapsedCountdown) * 1000,
        category: state.category,
        parentCategory: state.parentCategory || null,
        matchPacing: state.matchPacing || null,
        mode: resolveMatchMode(state),
        ratingPolicy: state.ratingPolicy || null,
        season: state.seasonPublic || null,
        ...getMatchStageMetadata(state),
        authoritativeSnapshot: true,
      }),
      [presence]
    );
    return;
  }

  if (state.phase === 'round_intro') {
    dispatcher.broadcastMessage(23, JSON.stringify({ ...buildRoundIntroPayload(state, tick), authoritativeSnapshot: true }), [presence]);
    return;
  }

  if (state.phase === 'media_ready') {
    dispatcher.broadcastMessage(23, JSON.stringify({ ...buildRoundIntroPayload(state, tick), authoritativeSnapshot: true }), [presence]);
    dispatcher.broadcastMessage(24, JSON.stringify(buildMediaPreflightPayload(state)), [presence]);
    return;
  }

  if (state.phase === 'question') {
    var questionPayload = buildQuestionPayload(state, tick);
    if (questionPayload.answersAvailable || !state.questionSequenceClients || state.questionSequenceClients[presence.sessionId]) {
      markQuestionExposure(state, presence.userId);
      dispatcher.broadcastMessage(20, JSON.stringify({ ...questionPayload, authoritativeSnapshot: true }), [presence]);
    }
    return;
  }

  if (state.phase === 'reveal') {
    markQuestionExposure(state, presence.userId);
    var questionPayloadForReveal = buildQuestionPayload(state, tick);
    dispatcher.broadcastMessage(20, JSON.stringify({ ...questionPayloadForReveal, authoritativeSnapshot: true }), [presence]);
    var revealPayload = state.lastReveal || buildRevealPayload(state);
    dispatcher.broadcastMessage(21, JSON.stringify({ ...revealPayload, authoritativeSnapshot: true }), [presence]);
    return;
  }

  if (state.phase === 'ended' && state.lastMatchEnd) {
    dispatcher.broadcastMessage(30, JSON.stringify(state.lastMatchEnd), [presence]);
  }
}

// Refresh question cache for a category (called on server init and periodically)
var QUESTION_REVISION_STORE: { revisions: { [category: string]: string } } = { revisions: {} };

export function refreshQuestionCache(
  category: string,
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger
): void {
  invalidateQuestionCatalogue(category);
  function getRows(result: any): any[] {
    if (Array.isArray(result)) return result;
    if (result && result.rows) return result.rows;
    return [];
  }

  try {
    var revisionRows = nk.sqlQuery('SELECT revision FROM question_bank_revisions WHERE category=$1', [category]);
    var revision = Array.isArray(revisionRows) && revisionRows.length ? String(revisionRows[0].revision) : '0';
    // Load all questions for category at once (much more efficient than per-match queries)
    var query = `SELECT id, category, difficulty, question_text, options, correct_index, explanation, source_reference, question_type, passage_text, image::text AS image,selection_key,family_key,learning_objective,option_order,revision
                 FROM public_question_catalogue(ARRAY[$1]::text[])
                 ORDER BY RANDOM()
                 LIMIT 1000`;
    var result = nk.sqlQuery(query, [category]);
    var rows = getRows(result);

    var questions: any[] = [];
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      var options = row.options;

      try {
        // Handle various formats that JSONB might be returned as
        if (Array.isArray(options) && options.length > 0 && typeof options[0] === 'number') {
          options = JSON.parse(decodeData(new Uint8Array(options)));
        } else if (typeof options === 'string') {
          options = JSON.parse(options);
        }
      } catch (parseError) {
        logger.warn('Invalid question options for id ' + row.id + ' (category ' + category + '): ' + parseError);
        continue;
      }

      if (!Array.isArray(options) || options.length < 2 || options.length > 6) {
        logger.warn('Skipping question with invalid options length for id ' + row.id + ' (category ' + category + '): ' + (Array.isArray(options) ? options.length : 'non_array'));
        continue;
      }

      try {
        validateQuestionText(row.question_text);
        validateQuestionOptions(options);
      } catch (contentError) {
        logger.warn('Skipping invalid question content for id ' + row.id);
        continue;
      }
      var correctIndex = parseQuestionCorrectIndex(row.correct_index);
      if (!Number.isFinite(correctIndex) || correctIndex < 0 || correctIndex >= options.length) {
        logger.warn('Skipping question with invalid correct_index for id ' + row.id + ' (category ' + category + '): ' + row.correct_index);
        continue;
      }

      questions.push({
        id: row.id,
        category: row.category,
        difficulty: row.difficulty,
        questionText: row.question_text,
        options: options,
        correctIndex: correctIndex,
        explanation: row.explanation || '',
        sourceReference: row.source_reference || '',
        questionType: row.question_type || 'mcq',
        passageText: row.passage_text || '',
        selectionKey: row.selection_key || '', familyKey: row.family_key || '', learningObjective: row.learning_objective || '',
        optionOrder: row.option_order || 'shuffle', revision: Number(row.revision || 1),
                image: readQuestionImage(row.image),
      });
    }

    getQuestionCache()[category] = {
      questions: questions,
      lastRefresh: Date.now(),
    };
    QUESTION_REVISION_STORE.revisions[category] = revision;
    logger.debug('Cached ' + questions.length + ' questions for category: ' + category);
  } catch (error) {
    delete getQuestionCache()[category];
    throw error;
  }
}

// Randomize answer options per match without mutating cached questions.
export function randomizeOptionsForQuestion(question: any): any {
  if (!question) return question;

  var copy: any = {};
  for (var key in question) {
    if (Object.prototype.hasOwnProperty.call(question, key)) {
      copy[key] = question[key];
    }
  }

  if (!Array.isArray(question.options)) {
    return copy;
  }

  var options = question.options.slice();
  if ((question.optionOrder || question.option_order) === 'fixed') { copy.options = options; return copy; }
  if (options.length < 2) {
    copy.options = options;
    return copy;
  }

  var indices: number[] = [];
  for (var i = 0; i < options.length; i++) {
    indices.push(i);
  }

  for (var j = indices.length - 1; j > 0; j--) {
    var k = Math.floor(Math.random() * (j + 1));
    var tmp = indices[j];
    indices[j] = indices[k];
    indices[k] = tmp;
  }

  var shuffledOptions: any[] = [];
  var originalCorrectIndex = typeof question.correctIndex === 'number'
    ? question.correctIndex
    : (typeof question.correct_index === 'number' ? question.correct_index : -1);
  var newCorrectIndex = -1;

  for (var m = 0; m < indices.length; m++) {
    var originalIndex = indices[m];
    shuffledOptions.push(options[originalIndex]);
    if (originalIndex === originalCorrectIndex) {
      newCorrectIndex = m;
    }
  }

  copy.options = shuffledOptions;
  if (newCorrectIndex >= 0) {
    copy.correctIndex = newCorrectIndex;
    copy.correct_index = newCorrectIndex;
  }

  return copy;
}

export function randomizeOptionsForQuestions(questions: any[]): any[] {
  var randomized: any[] = [];
  for (var i = 0; i < questions.length; i++) {
    randomized.push(randomizeOptionsForQuestion(questions[i]));
  }
  return randomized;
}

function normalizeQuestionDifficulty(value: any): 'easy' | 'medium' | 'hard' {
  if (value === 'easy' || value === 'hard') return value;
  return 'medium';
}

function shuffleInPlace(arr: any[]): any[] {
  for (var i = arr.length - 1; i > 0; i--) {
    var j = Math.floor(Math.random() * (i + 1));
    var temp = arr[i];
    arr[i] = arr[j];
    arr[j] = temp;
  }
  return arr;
}

function buildFallbackQuestions(category: string, questionsNeeded: number, reason: string): any[] {
  var fallbackQuestions: any[] = [];
  for (var i = 0; i < questionsNeeded; i++) {
    fallbackQuestions.push({
      id: 'fallback_' + i,
      category: category,
      difficulty: i < 2 ? 'easy' : i < 5 ? 'medium' : 'hard',
      questionText: 'Fallback question ' + (i + 1) + ' for ' + category,
      options: ['Option A', 'Option B', 'Option C', 'Option D'],
      correctIndex: 0,
      explanation: reason,
      sourceReference: '',
      questionType: 'mcq',
      passageText: '',
    });
  }
  return fallbackQuestions;
}

export function selectQuestionsFromList(
  category: string,
  allQuestions: any[],
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger,
  excludeIds?: string[],
  questionsNeededOverride?: number,
  allowSyntheticFallback: boolean = true,
  context?: SelectionContext
): any[] {
  category = normalizeCategory(category);
  var questionsNeeded = (typeof questionsNeededOverride === 'number' && questionsNeededOverride > 0)
    ? questionsNeededOverride
    : getQuestionsPerMatch(nk, logger);

  if (context && context.policy.version === 2) return selectFairQuestions(allQuestions || [], questionsNeeded, nk, context);

  if (!Array.isArray(allQuestions) || allQuestions.length === 0) {
    if (allowSyntheticFallback) {
      logger.warn('Question list empty for ' + category + ', using fallback questions');
      return buildFallbackQuestions(category, questionsNeeded, 'Question list empty - using fallback question.');
    }
    logger.warn('Question list empty for ' + category + ', returning no questions');
    return [];
  }

  // Select random questions from list, excluding recently seen ones
  var excludeSet: {[key: string]: boolean} = {};
  if (excludeIds && excludeIds.length > 0) {
    for (var e = 0; e < excludeIds.length; e++) {
      excludeSet[excludeIds[e]] = true;
    }
  }

  var easy: any[] = [];
  var medium: any[] = [];
  var hard: any[] = [];
  var uniqueQuestions: any[] = [];
  var uniqueIds: {[key: string]: boolean} = {};
  for (var uniqueIndex = 0; uniqueIndex < allQuestions.length; uniqueIndex++) {
    var uniqueQuestion = allQuestions[uniqueIndex];
    if (!uniqueQuestion || typeof uniqueQuestion.id !== 'string' || !uniqueQuestion.id || uniqueIds[uniqueQuestion.id]) continue;
    uniqueIds[uniqueQuestion.id] = true;
    uniqueQuestions.push(uniqueQuestion);
  }
  allQuestions = uniqueQuestions;

  for (var c = 0; c < allQuestions.length; c++) {
    var q = allQuestions[c];
    if (!q || excludeSet[q.id]) continue;
    var diff = normalizeQuestionDifficulty(q.difficulty);
    if (diff === 'easy') easy.push(q);
    else if (diff === 'hard') hard.push(q);
    else medium.push(q);
  }

  shuffleInPlace(easy);
  shuffleInPlace(medium);
  shuffleInPlace(hard);

  var easyCount = Math.round(questionsNeeded * 2 / 7);
  var hardCount = Math.round(questionsNeeded * 2 / 7);
  var mediumCount = questionsNeeded - easyCount - hardCount;

  var selected: any[] = [];
  for (var ei = 0; ei < easyCount && ei < easy.length; ei++) selected.push(easy[ei]);
  for (var mi = 0; mi < mediumCount && mi < medium.length; mi++) selected.push(medium[mi]);
  for (var hi = 0; hi < hardCount && hi < hard.length; hi++) selected.push(hard[hi]);

  var allAvailable = easy.concat(medium).concat(hard);
  var usedIds: {[key: string]: boolean} = {};
  for (var s = 0; s < selected.length; s++) {
    usedIds[selected[s].id] = true;
  }

  while (selected.length < questionsNeeded && allAvailable.length > 0) {
    var candidate = allAvailable.shift();
    if (candidate && !usedIds[candidate.id]) {
      selected.push(candidate);
      usedIds[candidate.id] = true;
    }
  }

  if (selected.length < questionsNeeded) {
    var seen = allQuestions.filter(function(question) { return question && !usedIds[question.id]; });
    shuffleInPlace(seen);
    for (var seenIndex = 0; seenIndex < seen.length && selected.length < questionsNeeded; seenIndex++) {
      if (!usedIds[seen[seenIndex].id]) { selected.push(seen[seenIndex]); usedIds[seen[seenIndex].id] = true; }
    }
  }

  if (allowSyntheticFallback) {
    while (selected.length < questionsNeeded) {
      selected.push({
        id: 'fallback_' + selected.length,
        category: category,
        difficulty: 'medium',
        questionText: 'Fallback question ' + (selected.length + 1),
        options: ['Option A', 'Option B', 'Option C', 'Option D'],
        correctIndex: 0,
        explanation: 'Not enough questions in pool.',
        sourceReference: '',
        questionType: 'mcq',
      });
    }
  }

  shuffleInPlace(selected);
  return selected;
}

// Select questions from cache (fast, no DB queries during match)
export function selectQuestions(
  category: string,
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger,
  excludeIds?: string[],
  questionsNeededOverride?: number,
  allowSyntheticFallback: boolean = true,
  context?: SelectionContext
): any[] {
  category = normalizeCategory(category);
  var now = Date.now();
  var cache = getQuestionCache()[category];
  var questionsNeeded = (typeof questionsNeededOverride === 'number' && questionsNeededOverride > 0)
    ? questionsNeededOverride
    : getQuestionsPerMatch(nk, logger);
  if (context && context.policy.version === 2) return selectCatalogueQuestions(category, questionsNeeded, nk, logger, context);
  var minRequired = Math.max(QUESTION_CACHE_MIN_SIZE, questionsNeeded);

  var revisions = nk.sqlQuery('SELECT revision FROM question_bank_revisions WHERE category=$1', [category]);
  var currentRevision = Array.isArray(revisions) && revisions.length ? String(revisions[0].revision) : '0';
  // Existing rounds retain their frozen questions; new rounds see committed edits.
  if (QUESTION_REVISION_STORE.revisions[category] !== currentRevision || !cache || cache.questions.length < minRequired ||
      (now - cache.lastRefresh) > QUESTION_CACHE_TTL_MS) {
    refreshQuestionCache(category, nk, logger);
    cache = getQuestionCache()[category];
  }

  // If cache is still empty, use fallback
  if (!cache || cache.questions.length === 0) {
    if (allowSyntheticFallback) {
      logger.warn('Question cache empty for ' + category + ', using fallback questions');
      return buildFallbackQuestions(category, questionsNeeded, 'Cache empty - using fallback question.');
    }
    logger.warn('Question cache empty for ' + category + ', returning no questions');
    return [];
  }

  // The legacy selector obeys the same live privacy fence as the v2 catalogue.
  // This also catches an identical private copy added in a different topic.
  var allowedRows = nk.sqlQuery('SELECT id FROM public_question_catalogue(NULL,$1::uuid[])', [cache.questions.map(function(q: any) { return q.id; })]);
  var allowed: {[id: string]: boolean} = {};
  (Array.isArray(allowedRows) ? allowedRows : []).forEach(function(row: any) { allowed[row.id] = true; });
  var selected = selectQuestionsFromList(category, cache.questions.filter(function(q: any) { return allowed[q.id]; }), nk, logger, excludeIds, questionsNeeded, allowSyntheticFallback);
  var realIds = selected.filter(function(q: any) { return String(q.id).indexOf('fallback_') !== 0; }).map(function(q: any) { return q.id; });
  if (realIds.length) {
    var reserved = nk.sqlQuery('SELECT id FROM reserve_public_questions($1::uuid[])', [realIds]);
    if (!Array.isArray(reserved) || reserved.length !== realIds.length) return [];
  }
  return selected;
}

export function updateRecentQuestions(nk: nkruntime.Nakama, logger: nkruntime.Logger,
  userId: string, category: string, questionIds: string[], matchId: string): void {
  applyStorageEffects(nk, [{ userId: userId, key: 'recent:' + matchId, reads: ['recent_questions'],
    apply: function(values) {
      var recent = values.recent_questions || {}, seen: { [id: string]: boolean } = {};
      recent[category] = questionIds.concat(recent[category] || []).filter(function(id) {
        if (!id || id.indexOf('fallback_') >= 0 || seen[id]) return false;
        seen[id] = true; return true;
      }).slice(0, QUESTION_HISTORY_MAX);
      return { values: { recent_questions: recent }, permissions: { recent_questions: 0 }, receipt: { matchId: matchId } };
    } }]);
}

export function updateQuestionAnalytics(nk: nkruntime.Nakama, logger: nkruntime.Logger, state: any): void {
  var players = Object.keys(state.players || {}).map(function(id) { return state.players[id]; })
    .filter(function(player) { return !player.isBot; });
  if (!players.length || !state.questionsAsked) return;
  var facts: any[] = [];
  (state.questions || []).slice(0, state.questionsAsked).forEach(function(question: any, index: number) {
    if (!question.id || question.id.indexOf('fallback_') >= 0) return;
    var correct = 0, totalTime = 0;
    players.forEach(function(player) {
      var answer = (player.answers || []).find(function(item: any) { return item.questionIndex === index; });
      if (answer && !answer.flagged) { totalTime += answer.timeMs || 0; if (answer.correct) correct++; }
      else totalTime += state.timePerQuestionMs || GAME_CONFIG.TIME_PER_QUESTION_MS;
    });
    facts.push({ id: question.id, shown: players.length, correct: correct, average: Math.round(totalTime / players.length) });
  });
  nk.sqlExec(`WITH receipt AS (
    INSERT INTO question_analytics_receipts(match_id) VALUES($1) ON CONFLICT DO NOTHING RETURNING match_id
  ), facts AS (SELECT * FROM jsonb_to_recordset($2::jsonb) AS q(id uuid,shown integer,correct integer,average integer)),
  locked AS MATERIALIZED (
    SELECT q.id FROM questions q JOIN facts f ON f.id=q.id CROSS JOIN receipt
    ORDER BY q.id FOR UPDATE OF q
  )
  UPDATE questions q SET times_shown=q.times_shown+f.shown,times_correct=q.times_correct+f.correct,
    average_answer_time_ms=((COALESCE(q.average_answer_time_ms,0)::bigint*q.times_shown)
      +(f.average::bigint*f.shown))/(q.times_shown::bigint+f.shown)
  FROM facts f,locked l WHERE q.id=f.id AND q.id=l.id`, [state.matchId, JSON.stringify(facts)]);
}

export function handleAnswer(
  state: any,
  playerId: string,
  answerIndex: number,
  tick: number,
  dispatcher: nkruntime.MatchDispatcher,
  logger: nkruntime.Logger,
  questionNumber?: number,
  questionId?: string,
  receiveTimeMs?: number
): void {
  // Anti-cheat: Verify game phase
  if (state.phase !== 'question') {
    logger.warn('ANTICHEAT: Player ' + playerId + ' tried to answer outside question phase');
    return;
  }

  var player = state.players[playerId];
  if (!player) {
    logger.warn('ANTICHEAT: Unknown player ' + playerId + ' tried to answer');
    return;
  }

  // Anti-cheat: Prevent multiple answers
  if (player.answeredCurrent) {
    logger.warn('ANTICHEAT: Player ' + playerId + ' tried to answer multiple times');
    return;
  }

  var question = state.questions[state.currentQuestionIndex];
  if (!question) {
    logger.error('No question found at index ' + state.currentQuestionIndex);
    return;
  }
  // A delayed answer must never be applied to the following round. Optional
  // fields preserve compatibility with existing clients and internal bot calls.
  if ((questionNumber !== undefined && questionNumber !== state.currentQuestionIndex + 1) ||
      (questionId !== undefined && questionId !== question.id)) {
    logger.warn('Ignoring answer for a stale question from ' + playerId);
    return;
  }
  var optionsCount = Array.isArray(question.options) ? question.options.length : 0;

  // Anti-cheat: Validate answer index is within valid range for this question
  if (typeof answerIndex !== 'number' || !Number.isInteger(answerIndex) || answerIndex < 0 || answerIndex >= optionsCount) {
    logger.warn('ANTICHEAT: Player ' + playerId + ' sent invalid answer index: ' + answerIndex + ' (options=' + optionsCount + ')');
    player.suspiciousActions = (player.suspiciousActions || 0) + 1;
    return;
  }

  // Nakama stamps a match message when its server receives it, before it can
  // wait in the match input/call queues. Keep bot/internal calls and malformed
  // metadata on the historical tick-based path.
  var nowMs = Date.now();
  var timePerQuestionMs = state.timePerQuestionMs || GAME_CONFIG.TIME_PER_QUESTION_MS;
  var maxQueuedAgeMs = Math.max(300000, timePerQuestionMs + 60000);
  var hasServerReceiveTime = typeof receiveTimeMs === 'number' && Number.isSafeInteger(receiveTimeMs)
    && receiveTimeMs > 0 && receiveTimeMs >= nowMs - maxQueuedAgeMs
    && receiveTimeMs <= nowMs + 1000 && Number.isFinite(state.answersOpenAtMs);
  var receivedAtMs = hasServerReceiveTime ? Math.min(receiveTimeMs as number, nowMs) : nowMs;
  var actualAnswersOpenAtMs = hasServerReceiveTime && Number.isFinite(state.optionsBroadcastAtMs)
    ? Math.max(state.answersOpenAtMs, state.optionsBroadcastAtMs) : state.answersOpenAtMs;

  // Reading is outside the answer window and never consumes an answer or score.
  // A slow tick cannot open options early, even if its scheduled wall-clock time
  // has passed; the client only learns those options after their broadcast.
  if (state.optionsBroadcast === false ||
      (hasServerReceiveTime ? receivedAtMs < actualAnswersOpenAtMs : tick < state.questionStartTick)) return;
  var timeMs = hasServerReceiveTime
    ? Math.max(0, receivedAtMs - actualAnswersOpenAtMs)
    : ((tick - state.questionStartTick) / state.tickRate) * 1000;

  // A configured reading phase exposes the question before options open. Instant
  // rounds have no such exposure window, so speed alone cannot reject an answer.
  var shownTick = typeof state.questionShownTick === 'number' ? state.questionShownTick : state.questionStartTick;
  var exposureMs = hasServerReceiveTime && Number.isFinite(state.questionShownAtMs)
    ? receivedAtMs - state.questionShownAtMs
    : ((tick - shownTick) / state.tickRate) * 1000;
  if ((state.questionReadMs || 0) > 0 && exposureMs < GAME_CONFIG.MIN_ANSWER_TIME_MS) {
    logger.warn('ANTICHEAT: Player ' + playerId + ' answered too quickly (' + timeMs + 'ms)');
    player.suspiciousActions = (player.suspiciousActions || 0) + 1;
    // Still mark as answered but with no score
    player.answeredCurrent = true;
    player.streak = 0;
    player.answers.push({
      blockLength: getMatchStageMetadata(state).blockLength,
      timeLimitMs: timePerQuestionMs,
      questionIndex: state.currentQuestionIndex,
      answerIndex: answerIndex,
      timeMs: timeMs,
      correct: false,
      flagged: 'too_fast',
      scoreGained: 0,
      scoreBreakdown: { base: 0, speed: 0, streak: 0, total: 0 },
      streakAfter: player.streak,
    });
    dispatcher.broadcastMessage(11, JSON.stringify({ userId: playerId, questionNumber: state.currentQuestionIndex + 1 }));
    return;
  }

  // Anti-cheat: Answer after time expired (with small tolerance for latency)
  var maxTimeMs = timePerQuestionMs; // Same deadline used by the authoritative phase transition
  if (timeMs >= maxTimeMs || (Number.isFinite(state.answerDeadlineMs) && receivedAtMs >= state.answerDeadlineMs)) {
    logger.warn('ANTICHEAT: Player ' + playerId + ' answered after time expired (' + timeMs + 'ms)');
    player.answeredCurrent = true;
    player.streak = 0;
    player.answers.push({
      blockLength: getMatchStageMetadata(state).blockLength,
      timeLimitMs: timePerQuestionMs,
      questionIndex: state.currentQuestionIndex,
      answerIndex: answerIndex,
      timeMs: timeMs,
      correct: false,
      flagged: 'too_slow',
      scoreGained: 0,
      scoreBreakdown: { base: 0, speed: 0, streak: 0, total: 0 },
      streakAfter: player.streak,
    });
    dispatcher.broadcastMessage(11, JSON.stringify({ userId: playerId, questionNumber: state.currentQuestionIndex + 1 }));
    return;
  }

  var correct = answerIndex === question.correctIndex;
  var newStreak = correct ? player.streak + 1 : 0;
  var baseScore = correct ? 100 : 0;
  var speedBonus = correct ? calculateSpeedBonus(timeMs) : 0;
  var streakBonus = correct ? calculateStreakBonus(newStreak) : 0;
  var totalScore = baseScore + speedBonus + streakBonus;

  var wasAfkWarned = player.afkMissedQuestions > 0;
  player.afkMissedQuestions = 0; player.afkAnswerMs = 0;
  if (wasAfkWarned) publishConduct(state, tick, dispatcher);
  player.answeredCurrent = true;
  player.score += totalScore;
  player.streak = newStreak;
  player.answers.push({
      blockLength: getMatchStageMetadata(state).blockLength,
      timeLimitMs: timePerQuestionMs,
    questionIndex: state.currentQuestionIndex,
    answerIndex: answerIndex,
    timeMs: timeMs,
    correct: correct,
    scoreGained: totalScore,
    scoreBreakdown: { base: baseScore, speed: speedBonus, streak: streakBonus, total: totalScore },
    streakAfter: newStreak,
  });

  logger.debug('Player ' + playerId + ' answered: ' + (correct ? 'correct' : 'wrong') + ', +' + totalScore + ' points (time: ' + Math.round(timeMs) + 'ms)');
  dispatcher.broadcastMessage(11, JSON.stringify({ userId: playerId, questionNumber: state.currentQuestionIndex + 1 }));
}

export function canOfferRematch(state: any): boolean {
  if (state.practiceMode || state.isTournament || state.botMatch || state.botId) return false;
  var players = Object.keys(state.players || {}).map(function(id) { return state.players[id]; });
  return players.length === 2 && players.every(function(player) { return !player.isBot && player.connected === true; });
}

export function calculateSpeedBonus(timeMs: number): number {
  var timeSeconds = timeMs / 1000;
  if (timeSeconds <= 3) return 50;
  if (timeSeconds <= 5) return 35;
  if (timeSeconds <= 8) return 20;
  if (timeSeconds <= 10) return 10;
  return 0;
}

export function calculateStreakBonus(streak: number): number {
  if (streak >= 5) return 60;
  if (streak >= 4) return 40;
  if (streak >= 3) return 25;
  if (streak >= 2) return 10;
  return 0;
}

export function buildRoundIntroPayload(state: any, tick: number): any {
  var now = Date.now(), rate = state.tickRate || 10;
  var startsAt = now + ((state.phaseStartTick || 0) - tick) * 1000 / rate;
  var scores: {[id: string]: number} = {};
  for (var id in state.players) scores[id] = state.players[id].score;
  return { ...getMatchStageMetadata(state), mode: resolveMatchMode(state), ratingPolicy: state.ratingPolicy || null,
    season: state.seasonPublic || null,
    questionNumber: state.currentQuestionIndex + 1, totalQuestions: state.questions.length,
    category: state.category, matchPacing: state.matchPacing || null, serverTimeMs: now,
    startsAtMs: startsAt, endsAtMs: startsAt + (state.roundIntroMs || 0), scores: scores, confirmedStreaks: confirmedMatchStreaks(state) };
}

export function startRoundIntro(state: any, tick: number, dispatcher: nkruntime.MatchDispatcher, logger: nkruntime.Logger, nk?: nkruntime.Nakama): void {
  // States created before this protocol keep their existing zero-intro pacing.
  if (!state.roundIntroMs || state.roundIntroMs <= 0) { startQuestionWithMedia(state, tick, dispatcher, logger, nk); return; }
  state.phase = 'round_intro';
  state.phaseStartTick = tick;
  dispatcher.broadcastMessage(23, JSON.stringify(buildRoundIntroPayload(state, tick)));
}

export function buildMediaPreflightPayload(state: any): any {
  var question = state.questions && state.questions[state.currentQuestionIndex];
  return { questionNumber: state.currentQuestionIndex + 1, questionId: question.id,
    imageId: question.image.id, waitLimitMs: 10000 };
}

function recordTournamentQuestionExposure(state: any, tick: number, dispatcher: nkruntime.MatchDispatcher,
  logger: nkruntime.Logger, nk?: nkruntime.Nakama): boolean {
  if (!state.tournamentOperationsEnabled) return true;
  if (!nk) throw new Error('Tournament question exposure requires authoritative persistence');
  var currentQuestion = state.questions && state.questions[state.currentQuestionIndex];
  var exposureKey = state.matchId + ':' + state.currentQuestionIndex + ':' + (currentQuestion && currentQuestion.id);
  if (state.lastRecordedTournamentExposure === exposureKey) return true;
  try {
    var exposure = nk.sqlQuery('SELECT tournament_operations_question($1::uuid,$2,$3::uuid) accepted',
      [state.tournamentMatchId,state.matchId,currentQuestion && currentQuestion.id]);
    if (!Array.isArray(exposure) || !exposure.length || exposure[0].accepted !== true) {
      endMatch(state,tick,dispatcher,nk,logger,null,'tournament_cancelled');
      return false;
    }
    state.lastRecordedTournamentExposure = exposureKey;
    return true;
  } catch (error) {
    logger.warn('Tournament question exposure unavailable: ' + error);
    try { nk.sqlQuery('SELECT tournament_operations_content_issue($1::uuid,$2,$3)',
      [state.tournamentMatchId,'Fresh tournament content could not be verified. Review the frozen question bank before recovering this game.',state.matchId]); } catch (_) { /* Recovery worker retries lost-runtime review. */ }
    endMatch(state,tick,dispatcher,nk,logger,null,'configuration_unavailable');
    return false;
  }
}

export function startQuestionWithMedia(state: any, tick: number, dispatcher: nkruntime.MatchDispatcher, logger: nkruntime.Logger, nk?: nkruntime.Nakama): void {
  var question = state.questions && state.questions[state.currentQuestionIndex];
  if (!question || !question.image || question.image.essential !== true) {
    startQuestion(state, tick, dispatcher, logger, nk);
    return;
  }
  if (!recordTournamentQuestionExposure(state,tick,dispatcher,logger,nk)) return;
  state.phase = 'media_ready';
  state.phaseStartTick = tick;
  state.mediaReady = {};
  state.mediaQuestionId = question.id;
  state.mediaDeadlineTick = tick + Math.ceil(10 * (state.tickRate || 10));
  dispatcher.broadcastMessage(23, JSON.stringify(buildRoundIntroPayload(state, tick)));
  dispatcher.broadcastMessage(24, JSON.stringify(buildMediaPreflightPayload(state)));
  logger.debug('Waiting for essential media for question ' + (state.currentQuestionIndex + 1));
}

export function acceptMediaReadiness(state: any, userId: string, status: string, questionNumber: number, questionId: string): string {
  if (state.phase !== 'media_ready' || questionNumber !== state.currentQuestionIndex + 1
      || questionId !== state.mediaQuestionId || !state.players || !state.players[userId]
      || state.players[userId].isBot || (status !== 'ready' && status !== 'failed')) return 'ignored';
  if (status === 'failed') return 'failed';
  state.mediaReady[userId] = true;
  for (var id in state.players) {
    if (!state.players[id].isBot && state.mediaReady[id] !== true) return 'waiting';
  }
  return 'ready';
}

export function publishQuestionOptions(state: any, tick: number, dispatcher: nkruntime.MatchDispatcher): void {
  if (state.phase !== 'question' || state.optionsBroadcast || tick < state.questionStartTick) return;
  var releasedAtMs = Date.now();
  // Joining a match can start reading between ticks. The scheduled tick may
  // arrive before the promised reading interval has elapsed.
  if (Number.isFinite(state.answersOpenAtMs) && releasedAtMs < state.answersOpenAtMs) return;
  if (Number.isFinite(state.answersOpenAtMs) && (releasedAtMs > state.answersOpenAtMs || tick > state.questionStartTick)) {
    // A late tick must not consume part of the configured answer window before
    // clients have received the options. Keep tick and wall-clock deadlines in sync.
    var scheduledStartTick = state.questionStartTick;
    state.questionStartTick = tick;
    state.answersOpenAtMs = releasedAtMs;
    state.answerDeadlineMs = releasedAtMs + (state.timePerQuestionMs || GAME_CONFIG.TIME_PER_QUESTION_MS);
    var bot = state.botMatch && state.botId && state.players && state.players[state.botId];
    if (bot && Number.isFinite(bot.botAnswerTick) && Number.isFinite(scheduledStartTick)) {
      bot.botAnswerTick = tick + Math.max(1, bot.botAnswerTick - scheduledStartTick);
    }
  }
  state.optionsBroadcast = true;
  state.optionsBroadcastAtMs = releasedAtMs;
  beginAnswerOpportunity(state);
  state.lastQuestion = buildQuestionPayload(state, tick);
  dispatcher.broadcastMessage(20, JSON.stringify(state.lastQuestion));
}

export function startQuestion(
  state: any,
  tick: number,
  dispatcher: nkruntime.MatchDispatcher,
  logger: nkruntime.Logger,
  nk?: nkruntime.Nakama
): void {
  // Recheck immediately before the first question, including media and season
  // start retries. Once a question is published, settle that game normally.
  if (!(state.questionsAsked > 0) && !state.isTournament && !state.practiceMode
    && !state.botMatch && !state.isChallenge && !state.isRematch
    && (!state.ratingPolicy || state.ratingPolicy.global || state.ratingPolicy.topic)
    && !Object.keys(state.players || {}).some(function(id) { return state.players[id].isBot; })) {
    if (!nk) throw new Error('Ranked admission requires authoritative persistence');
    var eligibility = checkRankedEligibility(nk, logger, Object.keys(state.players || {}));
    if (!eligibility.eligible) {
      state.conductSuppressed = true;
      state.rankedAdmissionError = { retryable: eligibility.retryable };
      // This reason is recognized by season acceptance as a pre-play
      // cancellation: it releases the reserved slot in the same transaction.
      endMatch(state, tick, dispatcher, nk, logger, null, 'cancelled');
      return;
    }
  }
  if (!recordTournamentQuestionExposure(state,tick,dispatcher,logger,nk)) return;
  if (state.seasonContext && !state.seasonStarted) {
    if (!nk) throw new Error('Season start requires authoritative persistence');
    if (Date.now() < (state.seasonStartRetryAt || 0)) return;
    try {
      markSeasonMatchStarted(nk, state.seasonContext);
      state.seasonStarted = true;
      delete state.seasonStartRetryAt;
      delete state.seasonStartFailedAt;
    } catch (error) {
      state.seasonStartFailedAt = state.seasonStartFailedAt || Date.now();
      state.seasonStartRetryAt = Date.now() + 1000;
      state.phase = 'season_start';
      if (Date.now() - state.seasonStartFailedAt >= 30000) {
        endMatch(state, tick, dispatcher, nk, logger, null, 'configuration_unavailable');
      } else logger.warn('Season start will retry before first question: ' + state.matchId + ': ' + error);
      return;
    }
  }
  if (typeof state.matchStartTick !== 'number') {
    state.matchStartTick = tick;
  }
  state.phase = 'question';
  var readMs = Number.isFinite(state.questionReadMs) ? Math.max(0, state.questionReadMs) : 0;
  state.questionShownTick = tick;
  state.questionStartTick = tick + Math.ceil(readMs * (state.tickRate || 10) / 1000);
  state.questionShownAtMs = Date.now();
  state.answersOpenAtMs = state.questionShownAtMs + (state.questionStartTick - tick) * 1000 / (state.tickRate || 10);
  state.answerDeadlineMs = state.answersOpenAtMs + (state.timePerQuestionMs || GAME_CONFIG.TIME_PER_QUESTION_MS);
  state.optionsBroadcast = readMs === 0;
  state.optionsBroadcastAtMs = state.optionsBroadcast ? state.questionShownAtMs : null;
  if (state.optionsBroadcast) beginAnswerOpportunity(state);
  state.phaseStartTick = tick;
  state.questionsAsked = Math.max(state.questionsAsked || 0, state.currentQuestionIndex + 1);
  markQuestionExposure(state);

  for (var oderId in state.players) {
    state.players[oderId].answeredCurrent = false;
  }

  logger.debug('Starting question ' + (state.currentQuestionIndex + 1));

  var questionPayload = buildQuestionPayload(state, tick);
  state.lastQuestion = questionPayload;
  state.lastReveal = null;
  scheduleBotAnswer(state, state.questionStartTick, logger);
  if (!questionPayload.answersAvailable && state.questionSequenceClients) {
    var recipients: nkruntime.Presence[] = [];
    for (var sessionId in state.questionSequenceClients) {
      var presence = state.questionSequenceClients[sessionId];
      var playerSessions = state.playerSessions && state.playerSessions[presence.userId];
      var spectatorSessions = state.spectatorSessions && state.spectatorSessions[presence.userId];
      if ((playerSessions && playerSessions[sessionId]) || (spectatorSessions && spectatorSessions[sessionId])) recipients.push(presence);
    }
    // An empty recipient list means broadcast to everyone in Nakama.
    if (recipients.length) dispatcher.broadcastMessage(20, JSON.stringify(questionPayload), recipients);
  } else {
    dispatcher.broadcastMessage(20, JSON.stringify(questionPayload));
  }
}

export function revealAnswer(
  state: any,
  tick: number,
  dispatcher: nkruntime.MatchDispatcher,
  logger: nkruntime.Logger
): void {
  // Normalize unanswered players so reveal/stats/history are consistent.
  markTimeoutAnswers(state, tick);
  state.phase = 'reveal';
  state.phaseStartTick = tick;
  logger.debug('Revealing answer for question ' + (state.currentQuestionIndex + 1));
  var revealPayload = buildRevealPayload(state);
  state.activeRevealDelayMs = feedbackRevealWindow(
    typeof state.revealDelayMs === 'number' ? state.revealDelayMs : GAME_CONFIG.TIME_BETWEEN_QUESTIONS_MS,
    state.matchPacing?.feedback, Object.keys(revealPayload.playerResults).map(function(id) { return revealPayload.playerResults[id]; }),
    getMatchStageMetadata(state).blockLength || state.questions.length);
  state.revealEndsAtMs = Date.now() + state.activeRevealDelayMs;
  revealPayload.revealEndsAtMs = state.revealEndsAtMs;
  state.lastReveal = revealPayload;
  state.revealedQuestionCount = Math.max(state.revealedQuestionCount || 0, state.currentQuestionIndex + 1);
  dispatcher.broadcastMessage(21, JSON.stringify(revealPayload));
}

function publishMatchResultOnce(state: any, dispatcher: nkruntime.MatchDispatcher): void {
  var revision = state.lastMatchEnd.resultRevision;
  if (state.recoveringCompletion || state.publishedResultRevision >= revision) return;
  try {
    dispatcher.broadcastMessage(30, JSON.stringify(state.lastMatchEnd));
    state.publishedResultRevision = revision;
  } catch (_) { /* The durable result remains available after socket loss. */ }
}

function releaseCompletedMatchPlayers(state: any, nk: nkruntime.Nakama): boolean {
  var released = true;
  Object.keys(state.players || {}).concat(state.expectedPlayers || []).filter(function(id, i, all) { return all.indexOf(id) === i; }).forEach(function(id) {
    if (!state.players[id]?.isBot && !clearPlayerGameState(nk, id, state.matchId)) released = false;
  });
  state.completionOwnershipReleased = released;
  return released;
}

export function endMatch(
  state: any, tick: number, dispatcher: nkruntime.MatchDispatcher,
  nk: nkruntime.Nakama, logger: nkruntime.Logger,
  forcedWinnerId?: string | null, endReason?: string
): void {
  if (state.ending || (state.phase === 'ended' && state.lastMatchEnd && !state.completionPending)) return;
  state.ending = true;
  try {
    if (state.completionRequest) {
      forcedWinnerId = state.completionRequest.forcedWinnerId;
      endReason = state.completionRequest.endReason;
      tick = state.completionRequest.tick;
    }
    state.phase = 'ended';
    publishMatchActivity(state, dispatcher, logger, 'ended');
    state.phaseStartTick = state.completionPhaseStartTick ?? tick;
    state.completionPhaseStartTick = state.phaseStartTick;
    // A match can end while still waiting for players. Its preload is not
    // needed for settlement or recovery and must not enter the durable intent.
    state.questionPoolQuestions = null;
    state.overtimeReserveQuestions = null;
    state.completionPending = false;
    state.completionRetryAt = Date.now() + 1000;
    var players: any[] = Object.keys(state.players || {}).map(function(id) { return state.players[id]; });
    var humans = players.filter(function(player) { return !player.isBot; });
    var hasBot = humans.length !== players.length;
    var askedCount = Math.min(state.questionsAsked || 0, (state.questions || []).length);
    var winnerId: string | null = forcedWinnerId ?? null;
    if (forcedWinnerId === undefined) {
      if (players.length === 1) winnerId = players[0].oderId;
      else if (players.length === 2) {
        winnerId = players[0].score > players[1].score ? players[0].oderId
          : players[1].score > players[0].score ? players[1].oderId : null;
        var naturalFinish = (state.revealedQuestionCount || 0) >= (state.questions || []).length;
        if (!hasBot && !naturalFinish) {
          var connected = players.filter(function(player) { return player.connected; });
          if (connected.length === 1) { winnerId = connected[0].oderId; endReason = 'forfeit'; }
          else if (!connected.length) { winnerId = null; endReason = 'all_disconnected'; }
        }
      }
    }
    // A connection lost before any question is played has the same policy as a never-joined opponent.
    if ((endReason === 'forfeit' || (endReason === 'surrender' && isConductMatch(state))) && askedCount === 0) endReason = 'no_show';
    if (state.conductSuppressed && ['forfeit', 'surrender', 'no_show', 'afk'].indexOf(endReason || '') >= 0) {
      // An observed server stall makes an abandonment result unreliable.
      // Cancel its rating effects as well as the conduct restriction.
      endReason = 'terminated';
    }
    if (!state.practiceMode && !state.botMatch && !state.isChallenge && !hasBot) {
      var resetControl = rankedResetEpoch(nk);
      if (resetControl.active || Number(state.resetEpoch || 0) !== resetControl.epoch) endReason = 'ranked_reset';
    }
    var cancelled = !isReportableMatchOutcome(endReason);
    if (cancelled) winnerId = null;
    // This durable intent precedes every independent effect and includes the
    // frozen winner, outcome policy and question/participant facts for recovery.
    if (!state.completionAccepted) prepareConductOutcome(state, endReason || 'completed', winnerId);
    acceptMatchCompletion(state, tick, nk, winnerId, endReason || 'completed');
    var conductCommitted = false;
    completionEffect(state, logger, 'abandonment', function() { settleConduct(state, nk); conductCommitted = true; });
    var finalScores: { [id: string]: number } = {}, playerStats: { [id: string]: any } = {};
    var mmrChanges: { [id: string]: any } = {};
    players.forEach(function(player) {
      var answers = player.answers || [], correct = 0, totalTime = 0, peak = 0, streak = 0;
      answers.forEach(function(answer: any) {
        if (answer.correct) {
          correct++;
          // New answers carry their authoritative streak, including the reset
          // at an overtime boundary. Older completion snapshots retain the
          // original consecutive-answer calculation.
          streak = Number.isInteger(answer.streakAfter) && answer.streakAfter >= 0 ? answer.streakAfter : streak + 1;
          peak = Math.max(peak, streak);
        } else streak = 0;
        totalTime += answer.timeMs || 0;
      });
      finalScores[player.oderId] = player.score;
      playerStats[player.oderId] = { correctAnswers: correct, totalAnswers: answers.length,
        averageTime: answers.length ? totalTime / answers.length : 0, longestStreak: peak };
      mmrChanges[player.oderId] = { oldMmr: player.mmr, newMmr: player.mmr, change: 0,
        globalOldMmr: player.globalMmr ?? player.mmr, globalNewMmr: player.globalMmr ?? player.mmr,
        globalChange: 0, newRankTier: getRankTierKeyForMmr(nk, logger, player.globalMmr ?? player.mmr) };
    });
    var mode = resolveMatchMode(state);
    var ratingPolicy = validateMatchRatingPolicy(state.ratingPolicy, state.category);
    var outcome = { winnerId: winnerId, finalScores: finalScores, playerStats: playerStats,
      mmrChanges: {}, reason: endReason || 'completed', category: state.category, mode: mode,
      ...(state.rankedAdmissionError ? { rankedAdmissionError: state.rankedAdmissionError } : {}),
      ratingPolicy: ratingPolicy || null, ...getMatchStageMetadata(state) };
    prepareProgressionCompletion(state, outcome, nk, logger);
    var rated = players.length === 2 && !hasBot && !state.isChallenge && !state.practiceMode && !cancelled
      && endReason !== 'no_show' && (!ratingPolicy || ratingPolicy.global || ratingPolicy.topic);
    if (rated) {
      var qualifyingGame = (!endReason || endReason === 'completed' || endReason === 'tiebreak_required')
        && askedCount >= 3 && (state.revealedQuestionCount || 0) >= (state.questions || []).length
        && humans.every(function(player) {
          var accepted: {[index: string]: boolean} = {};
          (player.answers || []).forEach(function(answer: any) {
            if (!answer || answer.flagged || answer.timeout === true
              || !Number.isInteger(answer.questionIndex) || answer.questionIndex < 0 || answer.questionIndex >= askedCount
              || !Number.isInteger(answer.answerIndex) || answer.answerIndex < 0) return;
            var question = state.questions[answer.questionIndex];
            if (question && Array.isArray(question.options) && answer.answerIndex < question.options.length) accepted[answer.questionIndex] = true;
          });
          return Object.keys(accepted).length >= Math.ceil(askedCount * 0.8);
        });
      humans.forEach(function(player) { mmrChanges[player.oderId].updateFailed = true; });
      completionEffect(state, logger, 'ratings', function() {
        var changes = applyRankedResult(nk, logger, state.matchId, state.category, humans.map(function(player) {
          var score = winnerId === player.oderId ? 1 : winnerId === null ? 0.5 : 0;
          var penalty = score === 0 && !state.isTournament && askedCount > 0
            && (endReason === 'surrender' || endReason === 'forfeit');
          var multiplier = penalty ? (ratingPolicy ? ratingPolicy.forfeitMultiplier
            : Math.max(1, Math.floor(GAME_CONFIG.RANKED_FORFEIT_LOSS_MULTIPLIER || 1))) : 1;
          return { userId: player.oderId, score: score, delta: GAME_CONFIG.RANKED_FIXED_MMR_DELTA * multiplier,
            categoryMmr: player.mmr, globalMmr: player.globalMmr ?? player.mmr,
            qualifying: qualifyingGame, completedAt: state.completedAtMs,
            ordinaryRanked: mode === 'ranked' && !state.isRematch && askedCount > 0 };
        }), ratingPolicy);
        Object.keys(changes).forEach(function(id) { mmrChanges[id] = changes[id]; });
      });
    }
    var ratingPending = humans.some(function(player) { return mmrChanges[player.oderId].updateFailed; });
    var matchEndPayload: any = null;
    // Ordinary ranked results only need conduct and ratings before they can be
    // shown. Publish after those critical commits, then finish history,
    // analytics, leaderboard projection and archival behind the result screen.
    if (!state.practiceMode && !state.isTournament) {
      matchEndPayload = Object.assign({}, outcome, { mmrChanges: mmrChanges,
        season: pendingSeasonMatchResult(state), ratingPending: ratingPending,
        matchId: state.matchId, resultRevision: ratingPending ? 0 : 1,
        rematchAvailable: !cancelled && canOfferRematch(state),
        rematchExpiresAt: !cancelled && canOfferRematch(state)
          ? state.completedAtMs + GAME_CONFIG.MATCH_END_GRACE_MS : undefined });
      state.lastMatchEnd = matchEndPayload;
      // Persist the durable result projection before exposing it to clients.
      saveMatchResultProjection(state, nk);
      if (conductCommitted && releaseCompletedMatchPlayers(state, nk)) {
        publishMatchResultOnce(state, dispatcher);
      }
    }
    var practiceSummary: any = null;
    // Do not freeze a history projection with guessed ratings while its commit
    // is still pending. A replay uses the immutable committed rating receipt.
    if (!ratingPending && (!cancelled || askedCount > 0)) humans.forEach(function(player) {
      var stats = playerStats[player.oderId], opponent = players.find(function(other) { return other.oderId !== player.oderId; });
      if (state.practiceMode && askedCount > 0) {
        completionEffect(state, logger, 'practice', function() {
          var totals = updatePracticeStats(nk, logger, player.oderId, state.category, player.score,
            stats.correctAnswers, askedCount, state.matchId);
          practiceSummary = { session: { score: player.score, correctAnswers: stats.correctAnswers,
            totalQuestions: askedCount, accuracy: Math.round(stats.correctAnswers / askedCount * 100) },
            overall: { sessionsPlayed: totals.overallSessionsPlayed, averageAccuracy: totals.overallAverageAccuracy },
            category: { categoryKey: state.category, bestScore: totals.categoryBestScore,
              sessionsPlayed: totals.categorySessionsPlayed, averageAccuracy: totals.categoryAverageAccuracy } };
        });
      } else if (!cancelled && endReason !== 'no_show' && opponent) {
        completionEffect(state, logger, 'history', function() {
          saveMatchHistory(nk, logger, player.oderId, { matchId: state.matchId, category: state.category,
            opponentId: opponent.oderId, opponentName: opponent.username, playerScore: player.score,
            opponentScore: opponent.score, result: !winnerId ? 'draw' : winnerId === player.oderId ? 'win' : 'loss',
            mmrChange: mmrChanges[player.oderId].change, newMmr: mmrChanges[player.oderId].newMmr,
            correctAnswers: stats.correctAnswers, totalQuestions: askedCount, timestamp: state.completedAtMs,
            isFriendChallenge: !!state.isChallenge, isBotMatch: hasBot });
        });
      }
      if (!state.practiceMode && askedCount > 0) completionEffect(state, logger, 'performance', function() {
        updatePlayerStats(nk, logger, player.oderId, stats.correctAnswers, stats.totalAnswers, stats.averageTime,
          player.streak, !cancelled && winnerId === player.oderId && stats.correctAnswers === askedCount,
          !cancelled && !!state.isChallenge && winnerId === player.oderId, state.matchId, stats.longestStreak);
      });
      if (!state.selectionPolicy || state.selectionPolicy.version !== 2) completionEffect(state, logger, 'recent:' + player.oderId, function() {
        updateRecentQuestions(nk, logger, player.oderId, state.category,
          (state.questions || []).slice(0, askedCount).map(function(question: any) { return question.id; }), state.matchId);
      });
    });
    // Exposure does not depend on ratings, XP or whether the player finished.
    completionEffect(state, logger, 'question-selection', function() { persistSelectionDiagnostics(nk, state, resolveMatchMode(state)); });
    humans.forEach(function(player) {
      if (state.selectionPolicy && state.selectionPolicy.version === 2) completionEffect(state, logger, 'exposure:' + player.oderId, function() {
        persistQuestionExposure(nk, state, player.oderId);
      });
    });
    if (!cancelled && endReason !== 'no_show' && !ratingPending && players.length === 2 && !hasBot) completionEffect(state, logger, 'analytics-history', function() {
      var p1 = players[0], p2 = players[1], r1 = mmrChanges[p1.oderId], r2 = mmrChanges[p2.oderId];
      recordMatchHistorySql(nk, logger, { matchId: state.matchId, category: state.category,
        player1Id: p1.oderId, player2Id: p2.oderId, player1Score: p1.score, player2Score: p2.score,
        winnerId: winnerId, player1MmrBefore: r1.globalOldMmr, player2MmrBefore: r2.globalOldMmr,
        player1MmrAfter: r1.globalNewMmr, player2MmrAfter: r2.globalNewMmr,
        questionsData: buildMatchQuestionsData(state, p1, p2),
        durationSeconds: Math.max(0, Math.round((tick - (state.matchStartTick || 0)) / (state.tickRate || 10))) });
    });
    completionEffect(state, logger, 'question-analytics', function() { updateQuestionAnalytics(nk, logger, state); });
    matchEndPayload = matchEndPayload || Object.assign({}, outcome, { mmrChanges: mmrChanges,
      season: pendingSeasonMatchResult(state),
      ratingPending: ratingPending, matchId: state.matchId, resultRevision: ratingPending || (state.practiceMode && state.completionPending) ? 0 : 1, rematchAvailable: !cancelled && canOfferRematch(state),
      rematchExpiresAt: !cancelled && canOfferRematch(state) ? state.completedAtMs + GAME_CONFIG.MATCH_END_GRACE_MS : undefined });
    if (practiceSummary) matchEndPayload.practiceSummary = practiceSummary;
    state.lastMatchEnd = matchEndPayload;
    if (ratingPending) state.archiveSaved = false;
    else {
      state.archiveNextRetryTick = 0;
      persistCompletedMatchArchive(state, nk, logger, tick);
    }
    // The final socket result and tournament report can both start another
    // game immediately. Release ownership before publishing either one.
    if (conductCommitted && (state.completionOwnershipReleased || releaseCompletedMatchPlayers(state, nk))) {
      publishMatchResultOnce(state, dispatcher);
    } else {
      state.completionPending = true;
      state.progressionReportRetryAt = Date.now() + 1000;
      logger.warn('Completed match ownership will retry before result publication: ' + state.matchId);
    }
    if (rated) humans.forEach(function(player) {
      completionEffect(state, logger, 'leaderboards', function() {
        refreshPlayerRatingLeaderboards(nk, logger, player.oderId, state.category, ratingPolicy);
      });
    });
  // Auto-report tournament match result if this is a tournament match
  if (state.isTournament && state.tournamentMatchId && !cancelled) {
    var tournamentPlayer1UserId = state.tournamentPlayer1UserId || null;
    var tournamentPlayer2UserId = state.tournamentPlayer2UserId || null;
    var tournamentPlayer1IsBot = state.tournamentPlayer1IsBot === true || state.tournamentPlayer1IsBot === 'true';
    var tournamentPlayer2IsBot = state.tournamentPlayer2IsBot === true || state.tournamentPlayer2IsBot === 'true';

    var botParticipants: any[] = [];
    for (var bp = 0; bp < players.length; bp++) {
      if (players[bp] && players[bp].isBot) {
        botParticipants.push(players[bp]);
      }
    }

    var getScoreByUserId = function(userId: string | null): number | null {
      if (!userId) return null;
      if (!state.players || !state.players[userId]) return null;
      return Number(state.players[userId].score) || 0;
    };

    var getBotScore = function(preferredBotId: string | null): number | null {
      if (!botParticipants.length) return null;
      if (preferredBotId) {
        for (var bi = 0; bi < botParticipants.length; bi++) {
          if (botParticipants[bi].oderId === preferredBotId) {
            return Number(botParticipants[bi].score) || 0;
          }
        }
      }
      return Number(botParticipants[0].score) || 0;
    };

    var runtimeBotId = state.botId || null;
    var player1Score = 0;
    var player2Score = 0;

    var mappedPlayer1Score = getScoreByUserId(tournamentPlayer1UserId);
    if (mappedPlayer1Score !== null) {
      player1Score = mappedPlayer1Score;
    } else if (tournamentPlayer1IsBot) {
      var botScore1 = getBotScore(runtimeBotId);
      player1Score = botScore1 !== null ? botScore1 : 0;
    } else if (players.length > 0) {
      player1Score = Number(players[0].score) || 0;
    }

    var mappedPlayer2Score = getScoreByUserId(tournamentPlayer2UserId);
    if (mappedPlayer2Score !== null) {
      player2Score = mappedPlayer2Score;
    } else if (tournamentPlayer2IsBot) {
      var botScore2 = getBotScore(runtimeBotId);
      player2Score = botScore2 !== null ? botScore2 : 0;
    } else if (players.length > 1) {
      player2Score = Number(players[1].score) || 0;
    }

    var reportWinnerId: string | null = null;
    if (winnerId) {
      var winnerPlayer = state.players ? state.players[winnerId] : null;
      if (winnerPlayer) {
        reportWinnerId = winnerPlayer.isBot ? null : winnerId;
      } else if (winnerId === tournamentPlayer1UserId || winnerId === tournamentPlayer2UserId) {
        reportWinnerId = winnerId;
      }
    }

    var winnerSlot: 1 | 2 | null = null;
    if (winnerId) {
      var winningPlayer = state.players[winnerId];
      if (winnerId === tournamentPlayer1UserId || (winningPlayer?.isBot && tournamentPlayer1IsBot)) winnerSlot = 1;
      else if (winnerId === tournamentPlayer2UserId || (winningPlayer?.isBot && tournamentPlayer2IsBot)) winnerSlot = 2;
    }
    state.pendingProgressionTournamentResult = {
      winnerId: reportWinnerId, winnerSlot: winnerSlot, player1Score: player1Score, player2Score: player2Score,
      ordinal: state.tournamentGameOrdinal || state.progressionContext?.tournamentGameOrdinal,
      runtimeId: state.matchId,
    };
    flushProgressionTournamentResult(state, nk, logger);
  }

    saveMatchCompletion(state, nk);
  } catch (error) {
    state.completionPending = true;
    logger.warn('Match completion will retry for ' + state.matchId + ': ' + error);
  } finally { state.ending = false; }
}

// Advancement must not overtake a retrying progression capture. Otherwise a
// tournament could freeze its achievement decision before its last game exists.
export function flushProgressionTournamentResult(state: any, nk: nkruntime.Nakama,
  logger: nkruntime.Logger): void {
  var pending = state.pendingProgressionTournamentResult;
  if (pending && state.lastMatchEnd && !isReportableMatchOutcome(state.lastMatchEnd.reason)) {
    state.pendingProgressionTournamentResult = null;
    return;
  }
  if (!pending || (state.progressionContext && !state.progressionCaptured) || Date.now() < (state.progressionReportRetryAt || 0)) return;
  if (!state.completionOwnershipReleased && !releaseCompletedMatchPlayers(state, nk)) {
    state.completionPending = true;
    state.progressionReportRetryAt = Date.now() + 1000;
    return;
  }
  state.progressionReportRetryAt = Date.now() + 1000;
  try {
    var result: any = nk.sqlQuery('SELECT status,series_game_count FROM tournament_matches WHERE id=$1', [state.tournamentMatchId]);
    if (!Array.isArray(result) || !result.length) return;
    // A prior call may have committed before its acknowledgement was lost.
    if (Number(result[0].series_game_count) >= pending.ordinal || result[0].status === 'completed' || result[0].status === 'bye') {
      state.pendingProgressionTournamentResult = null;
      return;
    }
    autoReportTournamentResult(nk, logger, state.tournamentMatchId, pending.winnerId,
      pending.player1Score, pending.player2Score, true, false, false, pending.ordinal, pending.winnerSlot, pending.runtimeId);
    state.pendingProgressionTournamentResult = null;
  } catch (error) {
    logger.warn('Tournament result waiting for durable completion: ' + state.tournamentMatchId);
  }
}
import { publishMatchActivity } from './topic-activity';
