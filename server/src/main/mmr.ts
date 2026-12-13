import { clampMmr, getMmrCeiling, getMmrFloor, getRankTierForMmr } from './config';
import { buildLeaderboardId, GAME_CONFIG, getLeaderboardDisplayName } from './constants';
import { Glicko2Rating } from './glicko';
import { getStorageValueByKey, resolveAvatarUrl, resolveDisplayName } from './utils';
import { applyStorageEffects, StorageEffect } from './storage-effects';
import { MatchRatingPolicy, validateMatchRatingPolicy } from './rating-policy';
import { RECENT_RANKED_OPPONENTS_KEY, recordRecentRankedOpponent } from './opponent-preference';

const MAX_MATCH_HISTORY = 500;

export interface RankedResultInput {
  userId: string;
  score: number;
  delta: number;
  categoryMmr: number;
  globalMmr: number;
  qualifying?: boolean;
  completedAt?: number;
  // Only authoritative ordinary, started ranked results opt in. Tournament
  // and legacy/direct callers remain excluded unless explicitly classified.
  ordinaryRanked?: boolean;
}

// Both participants and both rating scopes commit together. Never overwrite a
// rating with the snapshot taken when the player joined the match.
export function applyRankedResult(nk: nkruntime.Nakama, logger: nkruntime.Logger,
  matchId: string, category: string, participants: RankedResultInput[], policy?: MatchRatingPolicy): { [id: string]: any } {
  policy = validateMatchRatingPolicy(policy, category);
  var updateGlobal = !policy || policy.global;
  var updateTopic = !policy || policy.topic;
  if (!updateGlobal && !updateTopic) return {};
  if (!matchId || !category || !Array.isArray(participants) || participants.length !== 2
    || participants.some(function(participant) {
      return !participant || typeof participant.userId !== 'string' || !participant.userId
        || [0, 0.5, 1].indexOf(participant.score) < 0
        || !Number.isSafeInteger(participant.delta) || participant.delta < 0
        || (policy && participant.delta !== GAME_CONFIG.RANKED_FIXED_MMR_DELTA)
        || (participant.completedAt !== undefined && (!Number.isSafeInteger(participant.completedAt) || participant.completedAt <= 0));
    }) || participants[0].userId === participants[1].userId
    || participants[0].score + participants[1].score !== 1) throw new Error('Invalid paired rating result');
  var ratingFloor = getMmrFloor(nk, logger), ratingCeiling = getMmrCeiling(nk, logger);
  var appliedAt = Date.now();
  var ordinaryRanked = participants.every(function(participant) { return participant.ordinaryRanked === true; });
  var effects: StorageEffect[] = participants.map(function(participant) {
    return { userId: participant.userId, key: 'ranked:' + matchId,
      reads: ['global_mmr', 'category_mmr', 'recent_activity', 'telegram', 'profile_overrides'].concat(ordinaryRanked ? [RECENT_RANKED_OPPONENTS_KEY] : []), apply: function(values: { [key: string]: any }) {
        var global = values.global_mmr || { mmr: participant.globalMmr,
          rd: GAME_CONFIG.STARTING_RD, volatility: GAME_CONFIG.STARTING_VOLATILITY };
        var categories = values.category_mmr || {};
        var topic = categories[category] || { mmr: participant.categoryMmr,
          rd: GAME_CONFIG.STARTING_RD, volatility: GAME_CONFIG.STARTING_VOLATILITY };
        var oldGlobal = global.mmr, oldTopic = topic.mmr;
        if (typeof oldGlobal !== 'number' || !Number.isFinite(oldGlobal) || oldGlobal < ratingFloor || oldGlobal > ratingCeiling
          || typeof oldTopic !== 'number' || !Number.isFinite(oldTopic) || oldTopic < ratingFloor || oldTopic > ratingCeiling) {
          throw new Error('Stored rating is invalid');
        }
        var delta = participant.score === 1 ? participant.delta : participant.score === 0 ? -participant.delta : 0;
        if (updateGlobal) global.mmr = clampMmr(nk, logger, oldGlobal + delta);
        if (updateTopic) topic.mmr = clampMmr(nk, logger, oldTopic + delta);
        var affected = (updateGlobal ? [global] : []).concat(updateTopic ? [topic] : []);
        var opponent = participants.find(function(other) { return other.userId !== participant.userId; });
        affected.forEach(function(value) {
          value.gamesPlayed = (value.gamesPlayed || 0) + 1;
          var counter = participant.score === 1 ? 'wins' : participant.score === 0 ? 'losses' : 'draws';
          value[counter] = (value[counter] || 0) + 1;
          value.peakMmr = Math.max(value.peakMmr || 0, value.mmr);
          if (policy && opponent && participant.qualifying !== false) {
            var prior = value.qualification;
            var qualification = prior && prior.seasonId === policy.seasonId ? prior
              : { seasonId: policy.seasonId, games: 0, wins: 0, opponents: {}, lastPlayedAt: 0 };
            qualification.games = (Number(qualification.games) || 0) + 1;
            qualification.wins = (Number(qualification.wins) || 0) + (participant.score === 1 ? 1 : 0);
            qualification.opponents = qualification.opponents || {};
            if (Object.prototype.hasOwnProperty.call(qualification.opponents, opponent.userId)
              || Object.keys(qualification.opponents).length < 64) {
              qualification.opponents[opponent.userId] = (Number(qualification.opponents[opponent.userId]) || 0) + 1;
            }
            // A delayed rating retry does not make an old game newly active,
            // nor move the activity clock backwards after a newer match.
            qualification.lastPlayedAt = Math.max(Number(qualification.lastPlayedAt) || 0, participant.completedAt || appliedAt);
            value.qualification = qualification;
            value.lastOpponentId = opponent.userId;
          }
        });
        if (updateGlobal) global.rankTier = getRankTierKeyForMmr(nk, logger, global.mmr);
        if (updateTopic) categories[category] = topic;
        var receipt = { oldMmr: oldTopic, newMmr: topic.mmr, change: topic.mmr - oldTopic,
          globalOldMmr: oldGlobal, globalNewMmr: global.mmr, globalChange: global.mmr - oldGlobal,
          newRankTier: global.rankTier || getRankTierKeyForMmr(nk, logger, oldGlobal), oldRankTier: getRankTierKeyForMmr(nk, logger, oldGlobal),
          appliedAt: appliedAt, completedAt: participant.completedAt || appliedAt, ordinaryRanked: ordinaryRanked,
          updateFailed: false, category: category,
          opponentId: opponent?.userId || null, result: participant.score === 1 ? 'win' : participant.score === 0 ? 'loss' : 'draw',
          ...(policy ? { ratingPolicy: policy, seasonId: policy.seasonId, qualifying: participant.qualifying !== false } : {}) };
        var updated: { [key: string]: any } = {};
        if (updateGlobal) updated.global_mmr = global;
        if (updateTopic) updated.category_mmr = categories;
        if (ordinaryRanked && opponent && participant.completedAt !== undefined) {
          updated[RECENT_RANKED_OPPONENTS_KEY] = recordRecentRankedOpponent(values[RECENT_RANKED_OPPONENTS_KEY],
            opponent.userId, participant.completedAt, appliedAt);
        }
        if (updateGlobal && global.mmr > oldGlobal && receipt.oldRankTier !== global.rankTier) {
          appendActivity(values, participant.userId, 'rank_up', receipt.appliedAt,
            { oldRank: receipt.oldRankTier, newRank: global.rankTier, mmr: global.mmr });
          updated.recent_activity = values.recent_activity;
        }
        return { values: updated, receipt: receipt, permissions: { [RECENT_RANKED_OPPONENTS_KEY]: 0 } };
      } };
  });
  var receipts = applyStorageEffects(nk, effects), changes: { [id: string]: any } = {};
  participants.forEach(function(participant, index) { changes[participant.userId] = receipts[index]; });
  return changes;
}

export { applyRankedAbandonment } from './ranked-conduct';

// A restored topic or a partial creation failure can leave a board missing
// until the next runtime restart. Only repair that specific write failure.
// Using SET keeps retries and simultaneous first results idempotent.
function projectTopicRating(nk: nkruntime.Nakama, userId: string, name: string, category: string, rating: number): void {
  var schedules: { [period: string]: string | undefined } = {
    all: undefined, daily: '0 0 * * *', weekly: '0 0 * * 1', monthly: '0 0 1 * *',
  };
  var score = Math.round(rating);
  Object.keys(schedules).forEach(function(period) {
    var id = buildLeaderboardId(category, period);
    try {
      nk.leaderboardRecordWrite(id, userId, name, score);
    } catch (error) {
      if (!/leaderboard not found/i.test(String(error))) throw error;
      nk.leaderboardCreate(id, true, 'desc', 'set', schedules[period]);
      nk.leaderboardRecordWrite(id, userId, name, score);
    }
  });
}

export function refreshPlayerRatingLeaderboards(nk: nkruntime.Nakama, logger: nkruntime.Logger,
  userId: string, category?: string, policy?: MatchRatingPolicy): void {
  var updateGlobal = !policy || policy.global, updateTopic = !policy || policy.topic;
  if (!updateGlobal && !updateTopic) return;
  var reads = [{ collection: 'player_data', key: 'global_mmr', userId: userId },
    { collection: 'player_data', key: 'category_mmr', userId: userId }];
  // Recheck after projection: a concurrent rating writer must never leave an
  // older score behind. Interrupted attempts remain pending in their receipt owner.
  for (var attempt = 0; attempt < 4; attempt++) {
    var values = nk.storageRead(reads);
    var global = getStorageValueByKey(values, 'global_mmr');
    if (!global) throw new Error('Rating unavailable for leaderboard projection');
    var name = getLeaderboardDisplayName(nk, logger, userId, '');
    (updateGlobal ? ['global_mmr','daily_mmr','weekly_mmr','monthly_mmr'] : []).forEach(function(board) {
      nk.leaderboardRecordWrite(board, userId, name, Math.round(global.mmr));
    });
    var topics = getStorageValueByKey(values, 'category_mmr') || {};
    if (updateTopic && category && topics[category]) {
      projectTopicRating(nk, userId, name, category, topics[category].mmr);
    }
    var latest = nk.storageRead(reads);
    // Storage reads may return records in a different order or with changed
    // metadata. Only a changed record version requires another projection.
    var unchanged = reads.every(function(read) {
      var before = values.find(function(row) { return row.collection === read.collection && row.key === read.key && row.userId === read.userId; });
      var after = latest.find(function(row) { return row.collection === read.collection && row.key === read.key && row.userId === read.userId; });
      return (before ? before.version : null) === (after ? after.version : null);
    });
    if (unchanged) return;
  }
  throw new Error('Concurrent rating changes require projection retry');
}

// Manual topic corrections are not match results. Project only the selected
// topic boards and leave every global/time-global board untouched.
export function refreshTopicRatingLeaderboards(nk: nkruntime.Nakama, logger: nkruntime.Logger,
  userId: string, category: string): void {
  if (!userId || !category) throw new Error('Topic leaderboard identity unavailable');
  var read = { collection: 'player_data', key: 'category_mmr', userId: userId };
  for (var attempt = 0; attempt < 4; attempt++) {
    var before = nk.storageRead([read])[0];
    var topics = before?.value;
    if (!topics || typeof topics !== 'object' || Array.isArray(topics) || !topics[category]
      || !Number.isFinite(topics[category].mmr)) {
      throw new Error('Topic rating unavailable for leaderboard projection');
    }
    var name = getLeaderboardDisplayName(nk, logger, userId, '');
    projectTopicRating(nk, userId, name, category, topics[category].mmr);
    var after = nk.storageRead([read])[0];
    if ((before?.version || null) === (after?.version || null)) return;
  }
  throw new Error('Concurrent topic rating changes require projection retry');
}

export function applyMmrBonusDelta(nk: nkruntime.Nakama, logger: nkruntime.Logger,
  userId: string, bonus: number, receiptKey: string): boolean {
  if (!Number.isFinite(bonus) || bonus < 0 || !receiptKey) throw new Error('Invalid rating bonus');
  try {
    applyStorageEffects(nk, [{ userId: userId, key: receiptKey, reads: ['global_mmr'],
      apply: function(values) {
        var global = values.global_mmr;
        if (!global || !Number.isFinite(global.mmr)) throw new Error('Rating unavailable for bonus');
        var before = global.mmr;
        global.mmr = clampMmr(nk, logger, before + Math.floor(bonus));
        global.peakMmr = Math.max(global.peakMmr || 0, global.mmr);
        global.rankTier = getRankTierKeyForMmr(nk, logger, global.mmr);
        return { values: { global_mmr: global }, receipt: { before: before, after: global.mmr, appliedAt: Date.now() } };
      } }]);
    refreshPlayerRatingLeaderboards(nk, logger, userId);
    return true;
  } catch (error) { logger.warn('Rating bonus will retry: ' + receiptKey + ': ' + error); return false; }
}

export function calculateFixedMmrRating(
  player: Glicko2Rating,
  score: number,
  logger: nkruntime.Logger,
  mmrDelta: number = GAME_CONFIG.RANKED_FIXED_MMR_DELTA,
  mmrFloor?: number,
  mmrCeiling?: number
): { newRating: Glicko2Rating; ratingChange: number } {
  var safeDelta = Number.isFinite(mmrDelta) ? Math.max(0, Math.floor(Math.abs(mmrDelta))) : 0;
  var minRating = typeof mmrFloor === 'number' ? mmrFloor : 100;
  var maxRating = typeof mmrCeiling === 'number' ? mmrCeiling : 10000;
  if (maxRating < minRating) {
    maxRating = minRating;
  }

  var targetRating = player.rating;
  if (score === 1) {
    targetRating = player.rating + safeDelta;
  } else if (score === 0) {
    targetRating = player.rating - safeDelta;
  }

  var newRatingValue = Math.min(maxRating, Math.max(minRating, targetRating));
  var ratingChange = newRatingValue - player.rating;
  logger.info(
    'Fixed ranked MMR calculation: '
    + player.rating
    + ' -> '
    + newRatingValue
    + ' (change: '
    + ratingChange
    + ', score: '
    + score
    + ', delta: '
    + safeDelta
    + ')'
  );

  return {
    newRating: {
      rating: newRatingValue,
      rd: player.rd,
      volatility: player.volatility,
    },
    ratingChange: ratingChange,
  };
}

export function getRankTierKeyForMmr(nk: nkruntime.Nakama, logger: nkruntime.Logger, mmr: number): string {
  var tier = getRankTierForMmr(nk, logger, mmr);
  return tier?.tierKey || 'bronze';
}

export function buildActivityDescription(activityType: string, data?: any): string {
  switch (activityType) {
    case 'match_win':
      return data?.category
        ? 'Won a match in ' + data.category
        : 'Won a match';
    case 'rank_up':
      return data?.newRank
        ? 'Ranked up to ' + data.newRank
        : 'Ranked up';
    case 'perfect_game':
      return data?.category
        ? 'Perfect game in ' + data.category
        : 'Perfect game';
    case 'win_streak':
      return data?.streak
        ? 'Reached a win streak of ' + data.streak
        : 'Reached a win streak';
    default:
      return 'New activity';
  }
}

function appendActivity(values: { [key: string]: any }, userId: string, type: string, timestamp: number, data: any): void {
  var activity = values.recent_activity || { activities: [] };
  var telegram = values.telegram || {};
  var profile = values.profile_overrides || {};
  activity.activities.unshift({ userId: userId, displayName: resolveDisplayName(undefined, telegram, profile),
    avatarUrl: resolveAvatarUrl(undefined, telegram, profile), type: type, timestamp: timestamp, data: data,
    description: buildActivityDescription(type, data) });
  activity.activities = activity.activities.sort(function(a: any, b: any) { return b.timestamp - a.timestamp; }).slice(0, 20);
  values.recent_activity = activity;
}

// Save match to player's history
export function saveMatchHistory(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger,
  playerId: string,
  matchData: {
    matchId: string;
    category: string;
    opponentId: string;
    opponentName: string;
    playerScore: number;
    opponentScore: number;
    result: 'win' | 'loss' | 'draw';
    mmrChange: number;
    newMmr: number;
    correctAnswers: number;
    totalQuestions: number;
    timestamp: number;
    isFriendChallenge?: boolean;
    isBotMatch?: boolean;
  }
): void {
  applyStorageEffects(nk, [{ userId: playerId, key: 'history:' + matchData.matchId,
    reads: ['match_history', 'recent_activity', 'telegram', 'profile_overrides'], apply: function(values) {
      var history = values.match_history || { matches: [] };
      history.matches = (history.matches || []).filter(function(match: any) { return match.matchId !== matchData.matchId; });
      history.matches.unshift(matchData);
      history.matches.sort(function(a: any, b: any) { return b.timestamp - a.timestamp; });
      history.matches = history.matches.slice(0, MAX_MATCH_HISTORY);
      var updated: { [key: string]: any } = { match_history: history };
      if (matchData.result === 'win') {
        appendActivity(values, playerId, 'match_win', matchData.timestamp, { category: matchData.category, matchId: matchData.matchId });
        if (matchData.totalQuestions > 0 && matchData.correctAnswers === matchData.totalQuestions) {
          appendActivity(values, playerId, 'perfect_game', matchData.timestamp, { category: matchData.category, matchId: matchData.matchId });
        }
        updated.recent_activity = values.recent_activity;
      }
      return { values: updated, permissions: { match_history: 0 },
        receipt: { matchId: matchData.matchId, recordedAt: matchData.timestamp } };
    } }]);
}

export function updatePracticeStats(
  nk: nkruntime.Nakama, logger: nkruntime.Logger, userId: string, category: string,
  sessionScore: number, sessionCorrectAnswers: number, sessionTotalQuestions: number,
  matchId: string
): any {
  return applyStorageEffects(nk, [{ userId: userId, key: 'practice:' + matchId,
    reads: ['practice_stats'], apply: function(values) {
      var stats = values.practice_stats || { sessionsPlayed: 0, totalQuestions: 0, totalCorrect: 0, categories: {} };
      stats.categories = stats.categories || {};
      var topic = stats.categories[category] || { sessionsPlayed: 0, totalQuestions: 0, totalCorrect: 0, bestScore: 0 };
      [stats, topic].forEach(function(value) {
        value.sessionsPlayed = (value.sessionsPlayed || 0) + 1;
        value.totalQuestions = (value.totalQuestions || 0) + sessionTotalQuestions;
        value.totalCorrect = (value.totalCorrect || 0) + sessionCorrectAnswers;
      });
      topic.bestScore = Math.max(topic.bestScore || 0, sessionScore);
      topic.lastPlayedAt = Date.now(); stats.updatedAt = topic.lastPlayedAt;
      stats.categories[category] = topic;
      return { values: { practice_stats: stats }, permissions: { practice_stats: 0 }, receipt: {
        overallSessionsPlayed: stats.sessionsPlayed,
        overallAverageAccuracy: stats.totalQuestions ? Math.round(stats.totalCorrect / stats.totalQuestions * 100) : 0,
        categorySessionsPlayed: topic.sessionsPlayed,
        categoryAverageAccuracy: topic.totalQuestions ? Math.round(topic.totalCorrect / topic.totalQuestions * 100) : 0,
        categoryBestScore: topic.bestScore,
      } };
    } }])[0];
}

export function buildMatchQuestionsData(state: any, player1: any, player2: any): any[] {
  var questions: any[] = [];
  var askedCount = typeof state.questionsAsked === 'number'
    ? state.questionsAsked
    : (state.questions ? state.questions.length : 0);

  for (var i = 0; i < askedCount; i++) {
    var question = state.questions && state.questions[i] ? state.questions[i] : null;
    if (!question) continue;

    var p1Answer = null;
    for (var a1 = 0; a1 < player1.answers.length; a1++) {
      if (player1.answers[a1].questionIndex === i) {
        p1Answer = player1.answers[a1];
        break;
      }
    }

    var p2Answer = null;
    for (var a2 = 0; a2 < player2.answers.length; a2++) {
      if (player2.answers[a2].questionIndex === i) {
        p2Answer = player2.answers[a2];
        break;
      }
    }

    questions.push({
      questionId: question.id || '',
      questionText: question.questionText || question.text || '',
      correctIndex: typeof question.correctIndex === 'number' ? question.correctIndex : (question.correct_index || 0),
      player1Answer: p1Answer ? p1Answer.answerIndex : null,
      player1TimeMs: p1Answer ? p1Answer.timeMs : null,
      player2Answer: p2Answer ? p2Answer.answerIndex : null,
      player2TimeMs: p2Answer ? p2Answer.timeMs : null,
    });
  }

  return questions;
}

export function recordMatchHistorySql(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger,
  data: {
    matchId: string;
    category: string;
    player1Id: string;
    player2Id: string;
    player1Score: number;
    player2Score: number;
    winnerId: string | null;
    player1MmrBefore: number;
    player2MmrBefore: number;
    player1MmrAfter: number;
    player2MmrAfter: number;
    questionsData: any[];
    durationSeconds: number;
  }
): void {
  try {
    nk.sqlExec(
      `WITH accepted AS (
         INSERT INTO match_history_receipts(match_id) VALUES($1)
         ON CONFLICT DO NOTHING RETURNING match_id
       ) INSERT INTO match_history
       (match_id, category, player1_id, player2_id, player1_score, player2_score, winner_id,
        player1_mmr_before, player2_mmr_before, player1_mmr_after, player2_mmr_after, questions_data, duration_seconds)
       SELECT $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13 FROM accepted`,
      [
        data.matchId,
        data.category,
        data.player1Id,
        data.player2Id,
        data.player1Score,
        data.player2Score,
        data.winnerId,
        data.player1MmrBefore,
        data.player2MmrBefore,
        data.player1MmrAfter,
        data.player2MmrAfter,
        JSON.stringify(data.questionsData || []),
        data.durationSeconds,
      ]
    );
  } catch (error) {
    throw error;
  }
}

// Update player performance stats
export function updatePlayerStats(
  nk: nkruntime.Nakama, logger: nkruntime.Logger, playerId: string,
  correctAnswers: number, totalAnswers: number, averageTime: number,
  currentStreak: number, isPerfectGame: boolean, isChallengeWin: boolean,
  matchId: string, peakStreak: number = currentStreak
): void {
  applyStorageEffects(nk, [{ userId: playerId, key: 'performance:' + matchId,
    reads: ['stats'], apply: function(values) {
      var stats = values.stats || { totalQuestions: 0, correctAnswers: 0,
        averageResponseTime: 0, longestStreak: 0, currentStreak: 0, perfectGames: 0, challengeWins: 0 };
      var oldTotal = stats.totalQuestions || 0;
      stats.totalQuestions = oldTotal + totalAnswers;
      stats.correctAnswers = (stats.correctAnswers || 0) + correctAnswers;
      if (stats.totalQuestions > 0) stats.averageResponseTime =
        ((stats.averageResponseTime || 0) * oldTotal + averageTime * totalAnswers) / stats.totalQuestions;
      stats.longestStreak = Math.max(stats.longestStreak || 0, peakStreak);
      stats.currentStreak = currentStreak;
      if (isPerfectGame && totalAnswers > 0) stats.perfectGames = (stats.perfectGames || 0) + 1;
      if (isChallengeWin) stats.challengeWins = (stats.challengeWins || 0) + 1;
      return { values: { stats: stats }, receipt: { appliedAt: Date.now() } };
    } }]);
}
