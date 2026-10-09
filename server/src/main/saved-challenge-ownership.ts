// Saved attempts are independent of live matchmaking. Recognize old storage
// owners so an upgraded server can replace them without blocking normal play.
const SAVED_CHALLENGE_OWNER_PREFIX = 'saved_challenge:';

export function savedChallengeOwnerId(value: any): string | null {
  var matchId = value && value.matchId;
  return typeof matchId === 'string' && matchId.indexOf(SAVED_CHALLENGE_OWNER_PREFIX) === 0
    ? matchId.slice(SAVED_CHALLENGE_OWNER_PREFIX.length) : null;
}

export function gameOwnerIsActive(nk: nkruntime.Nakama, value: any): boolean {
  if (!value?.matchId || value.phase === 'idle') return false;
  if (savedChallengeOwnerId(value)) return false;
  return typeof nk.matchGet !== 'function' || !!nk.matchGet(value.matchId);
}
