import { tryAcquireRuntimeLock, refreshRuntimeLock, releaseRuntimeLock } from './runtime-locks';

const leaseMs = 120000;

// Work is coalesced by event. Every pass reads the saved bracket, and only
// acknowledges the generation it read before starting that pass.
export function drainTournamentProgression(
  nk: nkruntime.Nakama, logger: nkruntime.Logger, tournamentId: string,
  progress: () => void
): boolean {
  var pending = nk.sqlQuery(`SELECT 1 FROM tournament_progression_work
    WHERE tournament_id=$1 AND requested_revision>completed_revision`, [tournamentId]);
  if (!Array.isArray(pending) || !pending.length) return false;
  var lock = tryAcquireRuntimeLock(nk, logger, 'tournament_progression:' + tournamentId, leaseMs);
  if (!lock) return true; // The durable request belongs to the current owner or a later tick.
  try {
    for (var pass = 0; pass < 8; pass++) {
      var rows = nk.sqlQuery(`SELECT w.requested_revision::text revision,t.status FROM tournament_progression_work w
        JOIN tournaments t ON t.id=w.tournament_id WHERE w.tournament_id=$1
        AND w.requested_revision>w.completed_revision AND t.status IN('in_progress','completed','cancelled')`, [tournamentId]);
      if (!Array.isArray(rows) || !rows.length) break;
      var revision = rows[0].revision;
      nk.sqlExec(`UPDATE tournament_progression_work SET attempts=attempts+1 WHERE tournament_id=$1`, [tournamentId]);
      if (rows[0].status === 'in_progress') progress();
      // A crashed or expired owner cannot acknowledge another worker's pass.
      if (!refreshRuntimeLock(nk, logger, lock, leaseMs)) throw new Error('Progression lease expired; retry required');
      nk.sqlExec(`UPDATE tournament_progression_work SET completed_revision=GREATEST(completed_revision,$2::bigint),
        completed_at=now(),last_error=NULL,attempts=0,available_at=now()
        WHERE tournament_id=$1 AND EXISTS(SELECT 1 FROM runtime_locks
          WHERE lock_key=$3 AND owner=$4 AND expires_at>now())`, [tournamentId, revision, lock.key, lock.owner]);
    }
  } catch (error) {
    nk.sqlExec(`UPDATE tournament_progression_work SET last_error=$2,
      available_at=now()+LEAST(60,GREATEST(2,attempts*2))*interval '1 second'
      WHERE tournament_id=$1 AND EXISTS(SELECT 1 FROM runtime_locks WHERE lock_key=$3 AND owner=$4 AND expires_at>now())`,
      [tournamentId, String(error).slice(0, 1000), lock.key, lock.owner]);
    logger.error('Tournament progression remains pending for ' + tournamentId + ': ' + error);
  } finally { releaseRuntimeLock(nk, logger, lock); }
  return true;
}

export function recoverPendingTournamentProgression(
  nk: nkruntime.Nakama, logger: nkruntime.Logger, progress: (eventId: string) => void
): void {
  var rows = nk.sqlQuery(`SELECT w.tournament_id FROM tournament_progression_work w
    JOIN tournaments t ON t.id=w.tournament_id
    WHERE w.requested_revision>w.completed_revision AND w.available_at<=now()
      AND t.status IN('in_progress','completed','cancelled')
    ORDER BY w.available_at,w.pending_since LIMIT 25`, []);
  if (!Array.isArray(rows)) return;
  for (var i = 0; i < rows.length; i++) {
    var eventId = rows[i].tournament_id;
    drainTournamentProgression(nk, logger, eventId, function() { progress(eventId); });
  }
}
