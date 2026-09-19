export function acceptMatchCompletion(state: any, tick: number, nk: nkruntime.Nakama,
  forcedWinnerId: string | null | undefined, endReason?: string): void {
  if (state.completionAccepted) return;
  if (!state.matchId) throw new Error('Cannot settle a match without an identity');
  state.completionRequest = state.completionRequest || { tick: tick,
    forcedWinnerId: forcedWinnerId, endReason: endReason };
  state.completedAtMs = state.completedAtMs || Date.now();
  var snapshot = JSON.parse(JSON.stringify(state));
  delete snapshot.ending;
  delete snapshot.completionPending;
  delete snapshot.lastMatchEnd;
  delete snapshot.archiveSaved;
  delete snapshot.archivePayload;
  snapshot.completionAccepted = true;
  nk.sqlExec(`INSERT INTO accepted_match_results(match_id,input)
    VALUES($1,$2::jsonb) ON CONFLICT(match_id) DO NOTHING`,
    [state.matchId, JSON.stringify({ state: snapshot, request: state.completionRequest })]);
  state.completionAccepted = true;
}

export function saveMatchCompletion(state: any, nk: nkruntime.Nakama): void {
  if (!state.completionAccepted || !state.lastMatchEnd) return;
  var complete = !state.completionPending && !!state.archiveSaved && !state.pendingProgressionTournamentResult;
  nk.sqlExec(`UPDATE accepted_match_results SET result=$2::jsonb,
    completed=completed OR $3, updated_at=NOW(), retry_at=NOW()+INTERVAL '5 seconds'
    WHERE match_id=$1 AND (NOT completed OR $3)`,
    [state.matchId, JSON.stringify(state.lastMatchEnd), complete]);
  state.completionPending = !complete;
}

export function completionEffect(state: any, logger: nkruntime.Logger, name: string, work: () => void): void {
  try { work(); }
  catch (error) {
    state.completionPending = true;
    logger.warn('Match effect pending [' + name + '] for ' + state.matchId + ': ' + error);
  }
}

export function recoverMatchCompletions(nk: nkruntime.Nakama, logger: nkruntime.Logger,
  settle: (state: any, tick: number, winner?: string | null, reason?: string) => void): number {
  var pending = nk.sqlQuery(`WITH candidates AS (
    SELECT match_id FROM accepted_match_results WHERE NOT completed AND retry_at<=NOW()
    ORDER BY retry_at LIMIT 5 FOR UPDATE SKIP LOCKED
  ) UPDATE accepted_match_results r SET retry_at=NOW()+INTERVAL '30 seconds',attempts=attempts+1
    FROM candidates c WHERE r.match_id=c.match_id RETURNING r.input::text AS input`);
  var recovered = 0;
  (Array.isArray(pending) ? pending : []).forEach(function(row: any) {
    try {
      var input = typeof row.input === 'string' ? JSON.parse(row.input) : row.input;
      var state = input.state, request = input.request;
      state.completionAccepted = true;
      state.completionPending = true;
      state.recoveringCompletion = true;
      settle(state, request.tick, request.forcedWinnerId, request.endReason);
      if (!state.completionPending) recovered++;
    } catch (error) { logger.warn('Accepted match completion will retry: ' + error); }
  });
  return recovered;
}


export function rpcGetMatchResult(ctx: nkruntime.Context, logger: nkruntime.Logger,
  nk: nkruntime.Nakama, payload: string): string {
  if (!ctx.userId) throw new Error('Authentication required');
  var request = JSON.parse(payload || '{}');
  if (typeof request.matchId !== 'string' || !request.matchId || request.matchId.length > 200) throw new Error('Invalid match identity');
  var rows = nk.sqlQuery(`SELECT result::text AS result,completed FROM accepted_match_results
    WHERE match_id=$1 AND input->'state'->'players' ? $2`, [request.matchId,ctx.userId]);
  if (!Array.isArray(rows) || !rows.length) return JSON.stringify({ accepted: false, pending: false, result: null });
  return JSON.stringify({ accepted: true, pending: !rows[0].completed,
    result: rows[0].result ? JSON.parse(rows[0].result) : null });
}
