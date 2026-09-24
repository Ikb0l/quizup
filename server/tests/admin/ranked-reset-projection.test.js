const test = require('node:test');
const assert = require('node:assert/strict');
const { continueCoordinatedRankedReset } = require('../../build/main/ranked-reset.js');

test('failed leaderboard projection remains pending and Continue retries the same reset target', () => {
  const job = { id: 'job-1', epoch: 1, status: 'in_progress', stage: 'project_players',
    reason: 'Season transition', started_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    completed_at: null, error: null, failing_step: null, players_total: 1 };
  let projected = false, worker = null, failures = 1, tokenIndex = 0;
  const writes = [];
  const nk = {
    uuidv4: () => 'worker-' + ++tokenIndex,
    storageRead: () => [{ value: { firstName: 'Player' } }],
    sqlQuery(sql, params = []) {
      if (sql.includes('FROM ranked_reset_jobs j')) return [{ ...job, processed: 1, projected: Number(projected), boards_total: 0, boards_done: 0 }];
      if (sql.includes('claim_ranked_reset')) {
        if (worker) return [{ claimed: false }];
        worker = params[1]; job.status = 'in_progress'; job.error = null; return [{ claimed: true }];
      }
      if (sql.includes('assert_ranked_reset_owner')) {
        if (worker !== params[1]) throw new Error('LEASE_LOST'); return [{}];
      }
      if (sql.includes('FROM ranked_reset_targets WHERE job_id=$1 AND processed AND NOT projected')) return projected ? [] : [{ user_id: 'user-1' }];
      if (sql.includes("FROM storage WHERE collection='player_data'")) return [{ present: 1 }];
      if (sql.includes('FROM leaderboard_record') && sql.includes('owner_id=$1')) {
        const boards = new Set(writes.filter(write => write[1] === params[0] && write[3] === params[2]).map(write => write[0]));
        return [{ found: boards.size, correct: boards.size }];
      }
      if (sql.includes('mark_ranked_reset_projected')) { projected = true; return [{}]; }
      if (sql.includes('FROM ranked_reset_targets WHERE job_id=$1 AND NOT projected')) return projected ? [] : [{ pending: 1 }];
      if (sql.includes('set_ranked_reset_stage')) { job.stage = params[2]; return [{}]; }
      if (sql.includes('FROM ranked_reset_boards WHERE job_id=$1 AND NOT completed')) return [];
      if (sql.includes('finish_ranked_reset')) { job.stage = 'complete'; job.status = 'completed'; job.completed_at = new Date().toISOString(); worker = null; return [{}]; }
      if (sql.includes('release_ranked_reset')) {
        if (worker !== params[1]) throw new Error('LEASE_LOST');
        worker = null; if (params[2]) { job.status = 'retryable_failure'; job.error = params[2]; job.failing_step = params[3]; }
        return [{}];
      }
      throw new Error('Unexpected SQL: ' + sql);
    },
    leaderboardRecordWrite(board, user, name, score) {
      if (failures && board === 'weekly_mmr') { failures--; throw new Error('temporary leaderboard outage'); }
      writes.push([board, user, name, score]);
    },
  };
  const logger = { error() {}, warn() {} };
  const first = continueCoordinatedRankedReset(nk, logger, job.id);
  assert.equal(first.status, 'retryable_failure');
  assert.equal(first.failingStep, 'project_players');
  assert.equal(first.progress.playersProjected, 0);
  const second = continueCoordinatedRankedReset(nk, logger, job.id);
  assert.equal(second.stage, 'clear_category_boards');
  assert.equal(second.progress.playersProjected, 1);
  assert.deepEqual(writes.map(write => write[0]).slice(-4), ['global_mmr','daily_mmr','weekly_mmr','monthly_mmr']);
  const completed = continueCoordinatedRankedReset(nk, logger, job.id);
  assert.equal(completed.status, 'completed');
});
