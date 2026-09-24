import { GAME_CONFIG, getLeaderboardDisplayName } from './constants';

function row(nk: nkruntime.Nakama, sql: string, params: any[] = []): any | null {
  var rows: any = nk.sqlQuery(sql, params);
  return rows && rows.length ? rows[0] : null;
}

export function rankedResetEpoch(nk: nkruntime.Nakama): { epoch: number; active: boolean } {
  if (typeof nk.sqlQuery !== 'function') return { epoch: 0, active: false };
  var state = row(nk, `SELECT
    COALESCE((SELECT epoch FROM ranked_reset_control WHERE singleton),-1) AS epoch,
    COALESCE((SELECT active FROM ranked_reset_control WHERE singleton),true) AS active`);
  if (!state) return { epoch: 0, active: false };
  return { epoch: Number(state.epoch), active: state.active === true };
}

export function findCoordinatedRankedResetStatus(nk: nkruntime.Nakama, jobId?: string): any | null {
  var job = row(nk, `SELECT id,epoch,status,stage,reason,started_at,updated_at,completed_at,error,failing_step,players_total,
    (SELECT COUNT(*)::int FROM ranked_reset_targets WHERE job_id=j.id AND processed) AS processed,
    (SELECT COUNT(*)::int FROM ranked_reset_targets WHERE job_id=j.id AND projected) AS projected,
    (SELECT COUNT(*)::int FROM ranked_reset_boards WHERE job_id=j.id) AS boards_total,
    (SELECT COUNT(*)::int FROM ranked_reset_boards WHERE job_id=j.id AND completed) AS boards_done
    FROM ranked_reset_jobs j WHERE ($1::uuid IS NULL OR id=$1) ORDER BY epoch DESC LIMIT 1`, [jobId || null]);
  if (!job) return null;
  var total = Number(job.players_total) || 0;
  return { jobId: job.id, epoch: Number(job.epoch), status: job.status, stage: job.stage,
    reason: job.reason, createdAt: Date.parse(job.started_at), updatedAt: Date.parse(job.updated_at),
    completedAt: job.completed_at ? Date.parse(job.completed_at) : null,
    totals: { players: total, categoryLeaderboards: Number(job.boards_total) || 0 },
    progress: { playersProcessed: Number(job.processed) || 0, playersTotal: total,
      playersProjected: Number(job.projected) || 0, categoryBoardsProcessed: Number(job.boards_done) || 0,
      categoryBoardsTotal: Number(job.boards_total) || 0, categoryRecordsDeleted: 0,
      matchHistoryRowsDeleted: 0 }, error: job.error || null, failingStep: job.failing_step || null };
}

export function coordinatedRankedResetStatus(nk: nkruntime.Nakama, jobId?: string): any {
  var status = findCoordinatedRankedResetStatus(nk, jobId);
  if (!status) throw new Error('No ranked reset job found');
  return status;
}

export function startCoordinatedRankedReset(nk: nkruntime.Nakama, userId: string, reason: string,
  boardIds: string[]): any {
  var id = nk.uuidv4();
  row(nk, 'SELECT begin_ranked_reset($1,$2,$3,$4::jsonb) AS result',
    [id, reason, userId, JSON.stringify(boardIds)]);
  return coordinatedRankedResetStatus(nk, id);
}

function assertOwner(nk: nkruntime.Nakama, id: string, token: string): void {
  // Every database checkpoint fences stale workers. External leaderboard writes
  // are idempotent; if a lease expires during one, the new worker repeats it.
  row(nk, 'SELECT assert_ranked_reset_owner($1,$2)', [id, token]);
}

export function continueCoordinatedRankedReset(nk: nkruntime.Nakama, logger: nkruntime.Logger,
  jobId: string): any {
  var current = coordinatedRankedResetStatus(nk, jobId);
  if (current.status === 'completed') return current;
  var token = nk.uuidv4();
  var claimed = row(nk, 'SELECT claim_ranked_reset($1,$2) AS claimed', [jobId, token]);
  if (!claimed || claimed.claimed !== true) return coordinatedRankedResetStatus(nk, jobId);
  var step = current.stage;
  try {
    if (step === 'drain_matches') {
      var activeMatches = nk.matchList(1000, true, undefined, undefined, undefined, undefined);
      if (!activeMatches || activeMatches.length === 0) {
        row(nk, 'SELECT set_ranked_reset_stage($1,$2,$3)', [jobId, token, 'reset_players']);
      }
    } else if (step === 'reset_players') {
      row(nk, 'SELECT apply_ranked_reset_batch($1,$2,$3) AS processed', [jobId, token, 100]);
      var unprocessed = row(nk, 'SELECT 1 AS pending FROM ranked_reset_targets WHERE job_id=$1 AND NOT processed LIMIT 1', [jobId]);
      if (!unprocessed) row(nk, 'SELECT set_ranked_reset_stage($1,$2,$3)', [jobId, token, 'project_players']);
    } else if (step === 'project_players') {
      var targets: any = nk.sqlQuery(`SELECT user_id FROM ranked_reset_targets WHERE job_id=$1 AND processed AND NOT projected
        ORDER BY user_id LIMIT 25`, [jobId]);
      for (var i = 0; i < targets.length; i++) {
        assertOwner(nk, jobId, token);
        var userId = String(targets[i].user_id);
        var exists = row(nk, "SELECT 1 AS present FROM storage WHERE collection='player_data' AND key='global_mmr' AND user_id=$1", [userId]);
        var globalBoards = ['global_mmr','daily_mmr','weekly_mmr','monthly_mmr'];
        if (exists) {
          var name = getLeaderboardDisplayName(nk, logger, userId, '');
          globalBoards.forEach(function(board) {
            nk.leaderboardRecordWrite(board, userId, name, GAME_CONFIG.STARTING_MMR);
          });
        } else {
          globalBoards.forEach(function(board) {
            nk.leaderboardRecordDelete(board, userId);
          });
        }
        var projection = row(nk, `SELECT count(*)::int AS found,
          count(*) FILTER (WHERE score=$3)::int AS correct FROM leaderboard_record
          WHERE owner_id=$1 AND leaderboard_id=ANY($2::text[])`, [userId, globalBoards, GAME_CONFIG.STARTING_MMR]);
        if (!projection || Number(projection.found) !== (exists ? globalBoards.length : 0)
          || Number(projection.correct) !== (exists ? globalBoards.length : 0)) {
          throw new Error('Global leaderboard projection did not reconcile for ' + userId);
        }
        row(nk, 'SELECT mark_ranked_reset_projected($1,$2,$3)', [jobId, token, userId]);
      }
      var unprojected = row(nk, 'SELECT 1 AS pending FROM ranked_reset_targets WHERE job_id=$1 AND NOT projected LIMIT 1', [jobId]);
      if (!unprojected) row(nk, 'SELECT set_ranked_reset_stage($1,$2,$3)', [jobId, token, 'clear_category_boards']);
    } else if (step === 'clear_category_boards') {
      var board = row(nk, 'SELECT board_id FROM ranked_reset_boards WHERE job_id=$1 AND NOT completed ORDER BY board_id LIMIT 1', [jobId]);
      if (board) {
        assertOwner(nk, jobId, token);
        var records = nk.leaderboardRecordsList(board.board_id, [], 200, undefined, 0);
        var values = records && records.records ? records.records : [];
        for (var j = 0; j < values.length; j++) {
          if (values[j].ownerId) nk.leaderboardRecordDelete(board.board_id, values[j].ownerId);
        }
        if (!values.length) {
          var count = row(nk, 'SELECT count(*)::int AS remaining FROM leaderboard_record WHERE leaderboard_id=$1', [board.board_id]);
          if (count && Number(count.remaining) > 0) {
            // Expired records may be omitted by the Nakama listing API.
            nk.sqlExec('DELETE FROM leaderboard_record WHERE leaderboard_id=$1', [board.board_id]);
            count = row(nk, 'SELECT count(*)::int AS remaining FROM leaderboard_record WHERE leaderboard_id=$1', [board.board_id]);
          }
          if (!count || Number(count.remaining) !== 0) throw new Error('Category leaderboard still has records: ' + board.board_id);
          row(nk, 'SELECT mark_ranked_reset_board($1,$2,$3)', [jobId, token, board.board_id]);
        }
      } else {
        row(nk, 'SELECT finish_ranked_reset($1,$2)', [jobId, token]);
        var checked = coordinatedRankedResetStatus(nk, jobId);
        if (checked.status !== 'completed') row(nk, 'SELECT release_ranked_reset($1,$2,NULL,NULL)', [jobId, token]);
        return checked;
      }
    }
    row(nk, 'SELECT release_ranked_reset($1,$2,NULL,NULL)', [jobId, token]);
  } catch (error) {
    logger.error('Coordinated ranked reset step ' + step + ' failed: ' + error);
    row(nk, 'SELECT release_ranked_reset($1,$2,$3,$4)', [jobId, token, String(error), step]);
  }
  return coordinatedRankedResetStatus(nk, jobId);
}
