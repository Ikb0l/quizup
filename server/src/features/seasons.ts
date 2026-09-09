import { getLeaderboardIdentities } from '../main/leaderboard-identities';
import { requireAdminCapability } from '../main/admin';
import { getAdminInfoForFeatures, logAdminActionFeatures, parseJsonb, requireAdminForFeatures, requireSuperAdminForFeatures } from './helpers';

function seasonEntries(nk: nkruntime.Nakama, rows: any[]): any[] {
  var identities = getLeaderboardIdentities(nk, rows.map(function(row) { return row.user_id; }));
  return rows.map(function(row) {
    return {
      rank: Number(row.rank), userId: row.user_id,
      displayName: identities[row.user_id]?.name || 'Player',
      avatarUrl: identities[row.user_id]?.avatarUrl || '',
      mmr: Number(row.mmr), peakMmr: Number(row.peak_mmr), gamesPlayed: Number(row.games_played),
      wins: Number(row.wins), losses: Number(row.losses),
    };
  });
}

// SEASONS RPCs
// ============================================================================

export function rpcGetCurrentSeason(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  try {
    // Get active season
    var seasonResult = nk.sqlQuery(
      `SELECT id, season_number, name, start_date, end_date, reward_config
       FROM seasons
       WHERE is_active = true AND NOW() BETWEEN start_date AND end_date
       LIMIT 1`
    );
    var seasonRows = Array.isArray(seasonResult) ? seasonResult : [];

    if (seasonRows.length === 0) {
      return JSON.stringify({
        season: null,
        userRanking: null,
        topPlayers: [],
      });
    }

    var season = seasonRows[0];
    var userRanking = null;

    // Get user's ranking if authenticated
    if (ctx.userId) {
      var rankResult = nk.sqlQuery(
        `SELECT sr.mmr, sr.peak_mmr, sr.games_played, sr.wins, sr.losses,
                (SELECT COUNT(*) + 1 FROM season_rankings sr2
                 WHERE sr2.season_id = sr.season_id AND sr2.mmr > sr.mmr) as rank
         FROM season_rankings sr
         WHERE sr.season_id = $1 AND sr.user_id = $2`,
        [season.id, ctx.userId]
      );
      var rankRows = Array.isArray(rankResult) ? rankResult : [];

      if (rankRows.length > 0) {
        userRanking = {
          mmr: parseInt(rankRows[0].mmr),
          peakMmr: parseInt(rankRows[0].peak_mmr),
          gamesPlayed: parseInt(rankRows[0].games_played),
          wins: parseInt(rankRows[0].wins),
          losses: parseInt(rankRows[0].losses),
          rank: parseInt(rankRows[0].rank),
        };
      }
    }

    var topResult = nk.sqlQuery(
      `SELECT sr.user_id, sr.mmr, sr.peak_mmr, sr.games_played, sr.wins, sr.losses,
              RANK() OVER (ORDER BY sr.mmr DESC) as rank
       FROM season_rankings sr
       WHERE sr.season_id = $1
       ORDER BY sr.mmr DESC, sr.user_id ASC LIMIT 10`, [season.id]
    );
    var topRows = Array.isArray(topResult) ? topResult : [];
    var topPlayers = seasonEntries(nk, topRows);

    return JSON.stringify({
      season: {
        id: season.id,
        seasonNumber: parseInt(season.season_number),
        name: season.name,
        startDate: season.start_date,
        endDate: season.end_date,
        rewardConfig: parseJsonb(season.reward_config, {}),
      },
      userRanking: userRanking,
      topPlayers: topPlayers,
    });
  } catch (error) {
    logger.error('Error getting current season: ' + error);
    throw error;
  }
}

// Admin: list seasons (active + historical)
export function rpcAdminListSeasons(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  try {
    requireAdminCapability(ctx, nk, logger, 'seasons.view');
    var request = JSON.parse(payload || '{}');
    var includeInactive = request.includeInactive !== false;

    var whereClause = includeInactive ? '' : 'WHERE is_active = true';
    var result = nk.sqlQuery(
      `SELECT id, season_number, name, start_date, end_date, is_active, rewards_distributed
       FROM seasons
       ${whereClause}
       ORDER BY start_date DESC`
    );
    var rows = Array.isArray(result) ? result : [];

    var seasons = rows.map(function(row: any) {
      return {
        id: row.id,
        seasonNumber: parseInt(row.season_number),
        name: row.name,
        startDate: row.start_date,
        endDate: row.end_date,
        isActive: row.is_active,
        rewardsDistributed: row.rewards_distributed,
      };
    });

    return JSON.stringify({ seasons: seasons });
  } catch (error) {
    logger.error('Error listing seasons: ' + error);
    throw error;
  }
}

export function rpcGetSeasonLeaderboard(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  try {
    var request = JSON.parse(payload || '{}');
    var seasonId = request.seasonId;
    var limitValue = Number(request.limit);
    var limit = Number.isFinite(limitValue) ? Math.floor(limitValue) : 50;
    if (limit < 1) limit = 1;
    if (limit > 100) limit = 100;

    var offsetValue = Number(request.offset);
    var offset = Number.isFinite(offsetValue) ? Math.max(0, Math.floor(offsetValue)) : 0;

    // If no seasonId, get current season
    if (!seasonId) {
      var currentResult = nk.sqlQuery(
        `SELECT id FROM seasons WHERE is_active = true AND NOW() BETWEEN start_date AND end_date LIMIT 1`
      );
      var currentRows = Array.isArray(currentResult) ? currentResult : [];
      if (currentRows.length > 0) {
        seasonId = currentRows[0].id;
      }
    }

    if (!seasonId) {
      return JSON.stringify({
        leaderboard: [],
        total: 0,
      });
    }

    var countResult = nk.sqlQuery(
      `SELECT COUNT(*) as total FROM season_rankings WHERE season_id = $1`,
      [seasonId]
    );
    var countRows = Array.isArray(countResult) ? countResult : [];
    var total = countRows.length > 0 ? parseInt(countRows[0].total) : 0;

    var result = nk.sqlQuery(
      `SELECT sr.user_id, sr.mmr, sr.peak_mmr, sr.games_played, sr.wins, sr.losses,
              RANK() OVER (ORDER BY sr.mmr DESC) as rank
       FROM season_rankings sr
       WHERE sr.season_id = $1
       ORDER BY sr.mmr DESC, sr.user_id ASC LIMIT $2 OFFSET $3`,
      [seasonId, limit, offset]
    );
    var rows = Array.isArray(result) ? result : [];
    var leaderboard = seasonEntries(nk, rows);

    return JSON.stringify({
      leaderboard: leaderboard,
      total: total,
      limit: limit,
      offset: offset,
    });
  } catch (error) {
    logger.error('Error getting season leaderboard: ' + error);
    throw error;
  }
}

export function rpcAdminCreateSeason(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  try {
    requireAdminCapability(ctx, nk, logger, 'seasons.create');
    var request = JSON.parse(payload || '{}');

    if (!request.name || !request.startDate || !request.endDate) {
      throw new Error('name, startDate, and endDate are required');
    }

    // Get next season number
    var numResult = nk.sqlQuery(`SELECT COALESCE(MAX(season_number), 0) + 1 as next FROM seasons`);
    var numRows = Array.isArray(numResult) ? numResult : [];
    var seasonNumber = numRows.length > 0 ? parseInt(numRows[0].next) : 1;

    var rewardConfig = request.rewardConfig || {
      grandmaster: { min_rank: 1, max_rank: 1 },
      master: { min_rank: 2, max_rank: 10 },
      diamond: { min_rank: 11, max_rank: 50 },
      platinum: { min_rank: 51, max_rank: 100 },
      gold: { min_rank: 101, max_rank: 500 },
      participant: { min_games: 10 },
    };

    var result = nk.sqlQuery(
      `INSERT INTO seasons (season_number, name, start_date, end_date, reward_config)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id`,
      [seasonNumber, request.name, request.startDate, request.endDate, JSON.stringify(rewardConfig)]
    );
    var rows = Array.isArray(result) ? result : [];

    return JSON.stringify({
      success: true,
      seasonId: rows.length > 0 ? rows[0].id : null,
      seasonNumber: seasonNumber,
    });
  } catch (error) {
    logger.error('Error creating season: ' + error);
    throw error;
  }
}

export function rpcAdminEndSeason(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  try {
    requireSuperAdminForFeatures(ctx, nk, logger);
    var adminInfo = getAdminInfoForFeatures(ctx, nk, logger);
    var request = JSON.parse(payload || '{}');

    if (!request.seasonId) {
      throw new Error('seasonId is required');
    }

    // A single database call owns the entire transaction. Nakama SQL calls use a pool.
    var result = nk.sqlQuery('SELECT * FROM finalize_quiz_season($1::uuid)', [request.seasonId]);
    var rows = Array.isArray(result) ? result : [];
    if (!rows.length) throw new Error('Could not confirm season finalization');
    var finalized = rows[0];
    if (!finalized.already_ended) {
      logAdminActionFeatures(nk, logger, adminInfo.adminId, adminInfo.telegramId,
        'end_season', 'season', request.seasonId, null,
        { seasonName: finalized.season_name, playersRanked: Number(finalized.players_ranked) });
    }
    return JSON.stringify({ success: true, seasonId: request.seasonId,
      playersRanked: Number(finalized.players_ranked), alreadyEnded: finalized.already_ended });
  } catch (error) {
    logger.error('Error ending season: ' + error);
    throw error;
  }
}

// ============================================================================
