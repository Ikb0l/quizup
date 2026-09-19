// A stale SQL timestamp is not proof that an authoritative runtime has died.
// A lookup failure is unknown, so recovery must preserve ownership and retry.
export function tournamentRuntimeMayExist(nk: nkruntime.Nakama, logger: nkruntime.Logger, matchId: string): boolean {
  if (!matchId || matchId.indexOf('__starting__:') === 0) return false;
  try {
    return !!nk.matchGet(matchId);
  } catch (error) {
    logger.warn('Tournament runtime lookup unavailable for ' + matchId + ': ' + error);
    return true;
  }
}
