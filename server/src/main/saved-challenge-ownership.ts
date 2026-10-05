// Saved attempts share the live game's CAS admission slot, but have no Nakama
// match runtime. The database deadline is their authoritative liveness check.
export const SAVED_CHALLENGE_OWNER_PREFIX = 'saved_challenge:';

export function savedChallengeOwnerId(value: any): string | null {
  var matchId = value && value.matchId;
  return typeof matchId === 'string' && matchId.indexOf(SAVED_CHALLENGE_OWNER_PREFIX) === 0
    ? matchId.slice(SAVED_CHALLENGE_OWNER_PREFIX.length) : null;
}

export function activeSavedChallengeId(nk: nkruntime.Nakama, userId: string): string | null {
  var result = nk.sqlQuery(`SELECT challenge_id::text AS challenge_id FROM saved_challenge_attempts
    WHERE user_id=$1 AND status='in_progress' AND completion_deadline_at>clock_timestamp()
    ORDER BY completion_deadline_at LIMIT 1`, [userId]);
  return Array.isArray(result) && result.length ? result[0].challenge_id : null;
}

export function savedChallengeOwnerIsActive(nk: nkruntime.Nakama, userId: string, value: any): boolean {
  var id = savedChallengeOwnerId(value);
  if (!id || value.phase === 'idle') return false;
  var result = nk.sqlQuery(`SELECT status,
    (status='in_progress' AND completion_deadline_at>clock_timestamp()) AS active
    FROM saved_challenge_attempts WHERE user_id=$1 AND challenge_id=$2`, [userId, id]);
  var attempt = Array.isArray(result) ? result[0] : null;
  if (attempt && attempt.status !== 'not_started') return attempt.active === true;
  // Covers the gap between reserving admission and committing the SQL attempt.
  // A terminal/expired durable attempt releases immediately even if its final
  // response was lost before the storage mirror could be cleared.
  return Number(value.reservationUntilMs) > Date.now();
}

export function assertNoSavedChallengeAttempt(nk: nkruntime.Nakama, userId: string, exceptId?: string | null): void {
  var active = activeSavedChallengeId(nk, userId);
  if (active && active !== exceptId) throw new Error('Finish your saved challenge before starting another game');
}

export function gameOwnerIsActive(nk: nkruntime.Nakama, userId: string, value: any): boolean {
  if (!value?.matchId || value.phase === 'idle') return false;
  if (savedChallengeOwnerId(value)) return savedChallengeOwnerIsActive(nk, userId, value);
  return typeof nk.matchGet !== 'function' || !!nk.matchGet(value.matchId);
}
