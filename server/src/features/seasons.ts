import { getLeaderboardIdentities } from '../main/leaderboard-identities';
import { requireAdminCapability } from '../main/admin';
import { requireSuperAdminForFeatures } from './helpers';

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
  // Seasonal scoring and reward delivery have not shipped. Never advertise
  // a manually activated legacy row as a functioning competition.
  return JSON.stringify({ available: false, season: null, userRanking: null, topPlayers: [] });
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

    var whereClause = includeInactive ? 'WHERE removed_from_app_at IS NULL' : 'WHERE removed_from_app_at IS NULL AND is_active = true';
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

    return JSON.stringify({ available: false, seasons: seasons });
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

    // Historical standings remain readable by explicit identity only.
    if (!seasonId) return JSON.stringify({ available: false, leaderboard: [], total: 0 });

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

// Keep these RPCs explicit so older clients receive a truthful unavailable result.
export function rpcAdminCreateSeason(
  ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string
): string {
  requireAdminCapability(ctx, nk, logger, 'seasons.create');
  throw new Error('Season competition is not available yet');
}

export function rpcAdminEndSeason(
  ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string
): string {
  requireSuperAdminForFeatures(ctx, nk, logger);
  throw new Error('Season finalization and reward delivery are not available yet');
}

// Additive contracts; old clients continue receiving explicit unavailable above.
export { rpcGetSeasonOverviewV2, rpcGetSeasonRulesV2, rpcListSeasonStandingsV2,
  rpcListMySeasonResultsV2, rpcGetSeasonOutcomeV2, rpcListSeasonRewardsV2,
  rpcAckSeasonReceiptV2, rpcListUnseenSeasonRewardsV1 } from '../main/seasons/queries';
export { rpcAdminListSeasonsV2, rpcAdminGetSeasonV2, rpcAdminSaveSeasonV2,
  rpcAdminValidateSeasonV2, rpcAdminPreviewSeasonV2, rpcAdminPublishSeasonV2,
  rpcAdminSeasonOperationV2, rpcAdminPreviewSeasonCorrectionV2,
  rpcAdminListSeasonCasesV2, rpcAdminGetSeasonCaseV2, rpcAdminReviewSeasonCaseV2,
  rpcAdminCreateSeasonCaseV2, rpcAdminGetSeasonJobV2, rpcAdminListSeasonParticipantsV2,
  rpcAdminGetSeasonParticipantV2, rpcAdminListSeasonAuditV2 } from '../main/seasons/admin';
export { rpcSeasonMaintenanceV2 } from '../main/seasons/jobs';

export { rpcAdminGetSeasonControlV2, rpcAdminUpdateSeasonControlV2 } from '../main/seasons/admin';
export { rpcAdminListSeasonControlAuditV2 } from '../main/seasons/admin';
export { rpcGetSeasonChampionshipV1, rpcRespondSeasonChampionshipV1, rpcListSeasonChampionshipResultsV1, rpcListOwnChampionshipHonorsV1,
  rpcAdminGetSeasonChampionshipV1, rpcAdminSaveSeasonChampionshipV1, rpcAdminOperateSeasonChampionshipV1,
  rpcAdminListSeasonChampionshipCandidatesV1, rpcAdminReviewSeasonChampionshipCandidateV1,
  rpcAdminCheckInSeasonChampionshipV1, rpcAdminListSeasonChampionshipFulfillmentsV1,
  rpcAdminRecordSeasonChampionshipFulfillmentV1, rpcAdminListSeasonChampionshipAuditV1 } from '../main/seasons/championship';

export { rpcAdminSeasonSetupOptionsV1, rpcAdminGetSeasonWorkflowV1, rpcAdminReviewSeasonSetupV1, rpcAdminScheduleSeasonSetupV1, rpcAdminControlSeasonSeriesV1 } from '../main/seasons/workflow';
