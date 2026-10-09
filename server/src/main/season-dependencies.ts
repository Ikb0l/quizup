import { requireAdminCapability } from './admin';
import { seasonRequest, seasonSql } from './seasons/db';

export function rpcAdminSeasonDependencyImpactV2(ctx: nkruntime.Context, logger: nkruntime.Logger,
  nk: nkruntime.Nakama, payload: string): string {
  requireAdminCapability(ctx, nk, logger, 'seasons.view');
  var request = seasonRequest(payload, ['kind', 'id']);
  if (['topic', 'rank', 'reward'].indexOf(request.kind) < 0 || typeof request.id !== 'string'
    || !request.id || request.id.length > 200) throw new Error('INVALID_SEASON_DEPENDENCY');
  return JSON.stringify(seasonSql(nk, 'SELECT season_dependency_impact($1,$2)::text AS result',
    [request.kind, request.id]));
}
