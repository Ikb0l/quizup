// Domain fixture SQL mocks are isolated from the separately tested atomic audit adapter.
require('node:test').mock.method(require('../../build/main/admin-mutation-audit.js'), 'withAdminMutationAudit', nk => nk);
const test = require('node:test');
const assert = require('node:assert/strict');
const { withVerifiedAdmin } = require('../helpers/verified-admin');
const {
  rpcAdminPauseTournament,
  rpcAdminResumeTournament,
} = require('../../build/features/tournaments.js');

const superAdmin = { userId: 'admin', env: { ADMIN_TELEGRAM_IDS: '1' } };
const payload = JSON.stringify({ tournamentId: 't-control' });

// Stateful persistence adapter. RPC permissions, status transitions, audit
// logging, maintenance, final winner recovery and placements are production code.
class AdminControlNakama {
  constructor({ status = 'in_progress', matchStatus = 'in_progress', missing = false, concurrentStatus = null } = {}) {
    withVerifiedAdmin(this, 'admin', 1);
    this.tournament = {
      id: 't-control', status, format: 'single_elimination', bracket_size: 2,
      total_rounds: 1, current_round: 1, rewards: {}, winner_id: null,
    };
    this.match = {
      id: 'final', status: matchStatus, round_number: 1, bracket_type: 'winners',
      nakama_match_id: matchStatus === 'in_progress' ? 'existing-runtime' : null,
      winner_participant_id: matchStatus === 'completed' ? 'p1' : null,
      ready_player1: false, ready_player2: false, series_game_count: matchStatus === 'completed' ? 3 : 1,
    };
    this.participants = [
      { id: 'p1', user_id: 'u1', status: 'active', total_score: 28, final_placement: null, elimination_round: null },
      { id: 'p2', user_id: 'u2', status: matchStatus === 'completed' ? 'eliminated' : 'active', total_score: 26, final_placement: null, elimination_round: 1 },
    ];
    this.missing = missing;
    this.concurrentStatus = concurrentStatus;
    this.adminLevel = 'admin';
    this.audits = [];
    this.locks = new Set();
    this.maintenanceCalls = 0;
    this.errors = [];
    this.logger = { info() {}, warn() {}, debug() {}, error: (message) => this.errors.push(message) };
  }

  storageRead(reads) {
    return reads.map(({ key }) => ({ key, value: { telegramId: 1 } }));
  }

  applyControlTransition(query) {
    if (this.concurrentStatus) {
      this.tournament.status = this.concurrentStatus;
      this.concurrentStatus = null;
    }
    const guardedStatus = query.match(/AND status = '([^']+)'/);
    if (guardedStatus && this.tournament.status !== guardedStatus[1]) return [];
    if (query.includes('NOT EXISTS') && this.match.status === 'in_progress') return [];
    this.tournament.status = query.match(/SET status = '([^']+)'/)[1];
    return [{ id: this.tournament.id }];
  }

  sqlQuery(sql, params = []) {
    if (sql.includes('SELECT cancel_empty_legacy_tournament')) return [{ cancelled: false }];
    if (sql.includes('SELECT 1 FROM tournament_operations WHERE')) return [];
    if (sql.includes('SELECT publication_version,publication_state FROM tournament_operations')) return [];
    if (sql.includes('SELECT tournament_operations_publish_snapshot(')) return [];
    if (sql.includes("to_regclass('progression_control')")) return [{ present: false }];
    if (sql.includes("grant_status = 'legacy_unknown'")) return [];

    if (sql.includes('resume_tournament')) return this.applyControlTransition("UPDATE tournaments SET status = 'in_progress' WHERE id = $1 AND status = 'paused'");
    if (sql.includes('begin_tournament_finalization')) {
      const event = this.tournament || this.events.find(e => e.id === params[0]);
      if (!event || !['in_progress', 'paused', 'completed'].includes(event.status)) return [];
      if (this.statusTransitionCount !== undefined && event.status !== 'completed') this.statusTransitionCount++;
      event.status = 'completed';
      const winner = this.participants.find(p => p.id === params[1]);
      if (winner) { winner.status = 'winner'; event.winner_id = winner.user_id; }
      this.participants.filter(p => !['winner','eliminated','forfeited','disqualified'].includes(p.status))
        .forEach(p => { p.status = 'eliminated'; });
      this.participants.slice().sort((a,b) => Number(b.status === 'winner')-Number(a.status === 'winner') ||
        (b.elimination_round ?? -Infinity)-(a.elimination_round ?? -Infinity) || b.total_score-a.total_score || a.id.localeCompare(b.id))
        .forEach((p,i) => { p.final_placement=i+1; });
      return [{ winner_id: event.winner_id }];
    }
    const query = sql.replace(/\s+/g, ' ').trim();
    if (query.startsWith('SELECT id FROM user_bans')) return [];
    if (query.startsWith('SELECT admin_level FROM admin_users')) return [{ admin_level: this.adminLevel }];
    if (query.startsWith('SELECT status FROM tournaments')) return this.missing ? [] : [{ status: this.tournament.status }];
    if (query.startsWith('UPDATE tournaments') && /SET status = '(paused|in_progress)'/.test(query))
      return this.applyControlTransition(query);
    if (query.startsWith('SELECT 1 FROM tournament_matches')) {
      const statuses = query.includes('status IN') ? ['in_progress', 'ready'] : ['in_progress'];
      return statuses.includes(this.match.status) ? [{ exists: 1 }] : [];
    }
    if (query.startsWith('INSERT INTO runtime_locks')) {
      if (this.locks.has(params[0])) return [];
      this.locks.add(params[0]);
      if (params[0].startsWith('tournament_maintenance:')) this.maintenanceCalls += 1;
      return [{ owner: params[1] }];
    }
    if (query.startsWith('UPDATE runtime_locks')) return this.locks.has(params[0]) ? [{ lock_key: params[0] }] : [];
    if (query.startsWith('SELECT config_value FROM game_config')) return [];
    if (query.startsWith('SELECT EXISTS ( SELECT 1 FROM tournament_participants WHERE tournament_id=$1 AND is_bot=true'))
      return [{ has_bots: this.participants.some((row) => row.tournament_id === params[0] && row.is_bot === true) }];
    if (query.startsWith('SELECT bot_policy FROM tournaments')) return [{ bot_policy: { enabled: false } }];
    if (query.startsWith('SELECT id, status, format, bracket_size') ||
        query.startsWith('SELECT status, total_rounds, rewards') ||
        query.startsWith('SELECT status, winner_id')) return [{ ...this.tournament }];
    if (query.startsWith('SELECT bracket_type, status, COUNT(*)'))
      return [{ bracket_type: 'winners', status: this.match.status, count: 1 }];
    if (query.startsWith('SELECT COUNT(*) as total'))
      return [{ total: '1', pending: ['completed', 'bye'].includes(this.match.status) ? '0' : '1' }];
    if (query.startsWith('SELECT winner_participant_id FROM tournament_matches'))
      return this.match.winner_participant_id ? [{ winner_participant_id: this.match.winner_participant_id }] : [];
    if (query.startsWith('SELECT user_id FROM tournament_participants'))
      return this.participants.filter((p) => p.id === params[0]).map((p) => ({ user_id: p.user_id }));
    if (query.startsWith('UPDATE tournaments') && query.includes("status = 'completed'")) {
      if (!['in_progress', 'paused'].includes(this.tournament.status)) return [];
      this.tournament.status = 'completed';
      this.tournament.winner_id = params[0];
      return [{ id: this.tournament.id }];
    }
    if (query.startsWith('SELECT id, user_id, status, elimination_round, total_score'))
      return this.participants.slice().sort((a, b) => Number(b.status === 'winner') - Number(a.status === 'winner'));
    if (query.startsWith('SELECT id, user_id, final_placement, is_bot, bot_influenced'))
      return this.participants.map((p) => ({ ...p, is_bot: false, bot_influenced: false }));
    // No bots or notification recipients in this focused transition fixture.
    if (query.includes('p1.is_bot = true') || query.startsWith('SELECT tp.user_id')) return [];
    throw new Error('Unhandled test query: ' + query);
  }

  sqlExec(sql, params = []) {
    if (sql.includes("finalization_completed_at")) return { rowsAffected: 1 };
    const query = sql.replace(/\s+/g, ' ').trim();
    if (query.startsWith('UPDATE tournaments') && query.includes("SET status = 'in_progress'")) {
      // Models the old unguarded resume, including a status changed since SELECT.
      this.applyControlTransition(query);
      return { rowsAffected: 1 };
    }
    if (query.startsWith('INSERT INTO admin_audit_log')) {
      this.audits.push({ action: params[2], before: JSON.parse(params[5]), after: JSON.parse(params[6]) });
      return { rowsAffected: 1 };
    }
    if (query.startsWith('DELETE FROM runtime_locks')) {
      this.locks.delete(params[0]);
      return { rowsAffected: 1 };
    }
    if (query.startsWith('UPDATE tournament_participants')) {
      if (query.includes("status = 'winner'")) {
        Object.assign(this.participants.find((p) => p.id === params[0]), { status: 'winner', final_placement: 1 });
      } else if (query.includes('final_placement = $1')) {
        this.participants.find((p) => p.id === params[1]).final_placement = params[0];
      } else if (query.includes("status = 'eliminated'")) {
        this.participants.filter((p) => !['winner', 'eliminated', 'forfeited', 'disqualified'].includes(p.status))
          .forEach((p) => { p.status = 'eliminated'; });
      } else {
        throw new Error('Unhandled participant update: ' + query);
      }
      return { rowsAffected: 1 };
    }
    throw new Error('Unhandled test exec: ' + query);
  }
}

test('admin pause permits an existing runtime to continue without modifying its game state', () => {
  const nk = new AdminControlNakama();
  const gameBefore = structuredClone(nk.match);
  const response = JSON.parse(rpcAdminPauseTournament(superAdmin, nk.logger, nk, payload));
  assert.deepEqual(response, { success: true, tournamentId: 't-control' });
  assert.equal(nk.tournament.status, 'paused');
  assert.deepEqual(nk.match, gameBefore);
  assert.deepEqual(nk.audits, [{ action: 'pause_tournament', before: { status: 'in_progress' }, after: { status: 'paused' } }]);
  assert.equal(nk.maintenanceCalls, 0);
  assert.deepEqual(nk.errors, []);
});

test('admin resume immediately reconciles a final completed during pause and preserves its scores', () => {
  const nk = new AdminControlNakama({ status: 'paused', matchStatus: 'completed' });
  const gameBefore = structuredClone(nk.match);
  const response = JSON.parse(rpcAdminResumeTournament(superAdmin, nk.logger, nk, payload));
  assert.deepEqual(response, { success: true, tournamentId: 't-control' });
  assert.equal(nk.tournament.status, 'completed');
  assert.equal(nk.tournament.winner_id, 'u1');
  assert.deepEqual(nk.participants.map((p) => p.final_placement), [1, 2]);
  assert.deepEqual(nk.match, gameBefore);
  assert.equal(nk.maintenanceCalls, 1);
  assert.equal(nk.audits.length, 1);
  assert.equal(nk.audits[0].action, 'resume_tournament');
  assert.deepEqual(nk.errors, []);
  assert.throws(() => rpcAdminResumeTournament(superAdmin, nk.logger, nk, payload), /Only paused tournaments/);
  assert.equal(nk.maintenanceCalls, 1);
  assert.equal(nk.audits.length, 1);
});

test('admin resume preserves an existing runtime and runs one maintenance pass', () => {
  const nk = new AdminControlNakama({ status: 'paused' });
  const gameBefore = structuredClone(nk.match);
  rpcAdminResumeTournament(superAdmin, nk.logger, nk, payload);
  assert.equal(nk.tournament.status, 'in_progress');
  assert.deepEqual(nk.match, gameBefore);
  assert.equal(nk.maintenanceCalls, 1);
  assert.equal(nk.audits.length, 1);
  assert.deepEqual(nk.errors, []);
});

for (const [action, rpc, allowedStatus, errorMessage] of [
  ['pause', rpcAdminPauseTournament, 'in_progress', /Only tournaments that are in progress/],
  ['resume', rpcAdminResumeTournament, 'paused', /Only paused tournaments/],
]) {
  for (const status of ['upcoming', 'registration', 'in_progress', 'paused', 'completed', 'cancelled']) {
    if (status === allowedStatus) continue;
    test(`admin ${action} rejects ${status} without mutation or audit`, () => {
      const nk = new AdminControlNakama({ status });
      assert.throws(() => rpc(superAdmin, nk.logger, nk, payload), errorMessage);
      assert.equal(nk.tournament.status, status);
      assert.equal(nk.audits.length, 0);
      assert.equal(nk.maintenanceCalls, 0);
    });
  }

  for (const changedStatus of ['cancelled', 'completed', action === 'pause' ? 'paused' : 'in_progress']) {
    test(`admin ${action} cannot overwrite concurrent ${changedStatus} after its status read`, () => {
      const nk = new AdminControlNakama({ status: allowedStatus, concurrentStatus: changedStatus, matchStatus: 'ready' });
      assert.throws(() => rpc(superAdmin, nk.logger, nk, payload), errorMessage);
      assert.equal(nk.tournament.status, changedStatus);
      assert.equal(nk.audits.length, 0);
      assert.equal(nk.maintenanceCalls, 0);
    });
  }

  test(`admin ${action} requires authentication and super-admin permission`, () => {
    const nk = new AdminControlNakama({ status: allowedStatus });
    assert.throws(() => rpc({}, nk.logger, nk, payload), /Authentication required/);
    assert.throws(() => rpc({ userId: 'admin', env: {} }, nk.logger, nk, payload), /Super admin access required/);
    assert.equal(nk.tournament.status, allowedStatus);
    assert.equal(nk.audits.length, 0);
    assert.equal(nk.maintenanceCalls, 0);
  });

  test(`admin ${action} rejects missing tournament ID and nonexistent tournament`, () => {
    const nk = new AdminControlNakama({ status: allowedStatus, missing: true });
    assert.throws(() => rpc(superAdmin, nk.logger, nk, '{}'), /tournamentId is required/);
    assert.throws(() => rpc(superAdmin, nk.logger, nk, payload), /Tournament not found/);
    assert.equal(nk.tournament.status, allowedStatus);
    assert.equal(nk.audits.length, 0);
  });
}
