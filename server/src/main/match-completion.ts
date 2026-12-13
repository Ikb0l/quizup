import { acceptSeasonMatchCompletion, buildSeasonResultFacts } from './seasons/matches';

export function acceptMatchCompletion(state: any, tick: number, nk: nkruntime.Nakama,
  forcedWinnerId: string | null | undefined, endReason?: string): void {
  if (state.completionAccepted) return;
  if (!state.matchId) throw new Error('Cannot settle a match without an identity');
  state.completionRequest = state.completionRequest || { tick: tick,
    forcedWinnerId: forcedWinnerId, endReason: endReason };
  state.completedAtMs = state.completedAtMs || Date.now();
  // Recovery rebuilds progression from this durable snapshot. Pin its reward
  // clock here, before the live settlement can capture a source, so both paths
  // use the same immutable completion time and source hash.
  if (state.progressionContext && !state.progressionCompletedAtMs) {
    state.progressionCompletedAtMs = state.completedAtMs;
  }
  var snapshot = state.seasonAcceptanceInput
    ? state.seasonAcceptanceInput.state : JSON.parse(JSON.stringify(state));
  // Recovery only needs questions admitted into an actual stage. Unused
  // overtime copies must never become review, analytics or progression input.
  snapshot.overtimeReserveQuestions = null;
  delete snapshot.ending;
  delete snapshot.completionPending;
  delete snapshot.lastMatchEnd;
  delete snapshot.archiveSaved;
  delete snapshot.archivePayload;
  snapshot.completionAccepted = true;
  // Give live settlement time to finish before maintenance can claim its
  // durable intent. An explicit failed settlement advances retry_at to 5s.
  if (state.seasonContext) {
    // An acknowledgement can be lost after the transaction commits. Keep the
    // exact accepted input for retry instead of re-hashing changed retry timers.
    if (!state.seasonAcceptanceInput) {
      delete snapshot.seasonAcceptanceInput;
      state.seasonAcceptanceInput = { state: snapshot, request: state.completionRequest };
      state.seasonAcceptanceFacts = buildSeasonResultFacts(snapshot, forcedWinnerId, endReason);
    }
    acceptSeasonMatchCompletion(nk, state.matchId, state.seasonAcceptanceInput, state.seasonAcceptanceFacts);
    delete state.seasonAcceptanceInput;
    delete state.seasonAcceptanceFacts;
  } else {
    nk.sqlExec(`INSERT INTO accepted_match_results(match_id,input,retry_at)
      VALUES($1,$2::jsonb,NOW()+INTERVAL '30 seconds') ON CONFLICT(match_id) DO NOTHING`,
      [state.matchId, JSON.stringify({ state: snapshot, request: state.completionRequest })]);
  }
  state.completionAccepted = true;
}

// An early projection makes Results recoverable while history and analytics
// are still running. Only the final write can settle work or schedule a retry.
export function saveMatchResultProjection(state: any, nk: nkruntime.Nakama): void {
  if (!state.completionAccepted || !state.lastMatchEnd) return;
  nk.sqlExec(`UPDATE accepted_match_results SET result=$2::jsonb, updated_at=NOW()
    WHERE match_id=$1 AND NOT completed
      AND COALESCE((result->>'resultRevision')::integer,-1) < $3::integer`,
    [state.matchId, JSON.stringify(state.lastMatchEnd), state.lastMatchEnd.resultRevision]);
}

export function saveMatchCompletion(state: any, nk: nkruntime.Nakama): void {
  if (!state.completionAccepted || !state.lastMatchEnd) return;
  var complete = !state.completionPending && !!state.archiveSaved && !state.pendingProgressionTournamentResult;
  nk.sqlExec(`UPDATE accepted_match_results SET result=$2::jsonb,
    completed=completed OR $3, updated_at=NOW(), retry_at=NOW()+INTERVAL '5 seconds'
    WHERE match_id=$1 AND (NOT completed OR ($3 AND result IS DISTINCT FROM $2::jsonb))`,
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
  settle: (state: any, tick: number, winner?: string | null, reason?: string) => void,
  deadlineMs = Date.now() + 2000): number {
  var recovered = 0, claimed = 0;
  // Claim one at a time so a bounded RPC never leases work it cannot start.
  // A slow individual settlement remains durable and is retried on the next run.
  while (claimed < 5 && Date.now() < deadlineMs) {
    var pending = nk.sqlQuery(`WITH candidates AS (
      SELECT match_id FROM accepted_match_results WHERE NOT completed AND retry_at<=NOW()
      ORDER BY retry_at LIMIT 1 FOR UPDATE SKIP LOCKED
    ) UPDATE accepted_match_results r SET retry_at=NOW()+INTERVAL '30 seconds',attempts=attempts+1
      FROM candidates c WHERE r.match_id=c.match_id RETURNING r.input::text AS input`);
    if (!Array.isArray(pending) || !pending.length) break;
    claimed++;
    var row = pending[0];
    try {
      var input = typeof row.input === 'string' ? JSON.parse(row.input) : row.input;
      var state = input.state, request = input.request;
      // Intents accepted before the reward clock was frozen may already have
      // captured sources a few milliseconds after acceptance. Reuse that
      // durable clock; changing it would turn an idempotent replay into a
      // source-hash conflict. Match sources from one game must agree.
      if (state.progressionContext && !state.progressionCompletedAtMs) {
        var userIds = Object.keys(state.players || {}).filter(function(id) {
          return !state.players[id].isBot;
        });
        var clockResult = userIds.length ? nk.sqlQuery(`SELECT DISTINCT completed_at_ms FROM progression_sources
          WHERE user_id=ANY($1::uuid[]) AND match_id=$2 AND epoch_id=$3
            AND source_kind='match_completed' LIMIT 2`,
          [userIds, state.matchId, state.progressionContext.epochId]) : [];
        var clocks: any[] = Array.isArray(clockResult) ? clockResult : [];
        if (clocks.length > 1) throw new Error('Inconsistent captured progression completion clocks');
        state.progressionCompletedAtMs = clocks.length
          ? Number(clocks[0].completed_at_ms) : state.completedAtMs || Date.now();
      }
      state.completionAccepted = true;
      state.completionPending = true;
      state.recoveringCompletion = true;
      settle(state, request.tick, request.forcedWinnerId, request.endReason);
      if (!state.completionPending) recovered++;
    } catch (error) { logger.warn('Accepted match completion will retry: ' + error); }
  }
  return recovered;
}


export function rpcGetMatchResult(ctx: nkruntime.Context, logger: nkruntime.Logger,
  nk: nkruntime.Nakama, payload: string): string {
  if (!ctx.userId) throw new Error('Authentication required');
  var request = JSON.parse(payload || '{}');
  if (typeof request.matchId !== 'string' || !request.matchId || request.matchId.length > 200) throw new Error('Invalid match identity');
  // Reading recovery state must not join, acknowledge, surrender or restart a
  // match. A transport failure remains an error, never proof of its absence.
  // Check runtime first: it can finish between reads, but its durable intent
  // must be visible before we conclude that both runtime and result are absent.
  // Nakama requires UUID.node (an empty node is a relayed match). Invalid
  // legacy cache values are definitively not live, rather than lookup outages.
  var runtimeIdValid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\./i.test(request.matchId);
  var active = runtimeIdValid ? !!nk.matchGet(request.matchId) : false;
  var rows = nk.sqlQuery(`SELECT result::text AS result,completed FROM accepted_match_results
    WHERE match_id=$1 AND input->'state'->'players' ? $2`, [request.matchId,ctx.userId]);
  if (!Array.isArray(rows) || !rows.length) return JSON.stringify({ accepted: false, pending: false, active: active, result: null });
  return JSON.stringify({ accepted: true, pending: !rows[0].completed, active: active,
    result: rows[0].result ? JSON.parse(rows[0].result) : null });
}
