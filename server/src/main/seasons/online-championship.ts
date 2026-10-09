import { getCompetitionAdmissionsEnabled } from '../config';
import { seasonSql } from './db';

/** Durable handoff and result publication run even when nobody opens the UI. */
export function maintainOnlineChampionships(nk: nkruntime.Nakama, logger: nkruntime.Logger): number {
  try {
    var enabled = getCompetitionAdmissionsEnabled(nk);
    var result = seasonSql(nk, 'SELECT season_online_championship_maintenance(3,$1)::text AS result', [enabled]);
    return Number(result.processed) || 0;
  } catch (error) {
    logger.warn('Online championship maintenance will retry: ' + error);
    return 0;
  }
}
