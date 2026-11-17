// Domain fixture SQL mocks are isolated from the separately tested atomic audit adapter.
require('node:test').mock.method(require('../../build/main/admin-mutation-audit.js'), 'withAdminMutationAudit', nk => nk);
const test = require('node:test');
const assert = require('node:assert/strict');
const { withVerifiedAdmin } = require('../helpers/verified-admin');
const { rpcAdminStartTournament } = require('../../build/features/tournaments.js');

const logger = { info() {}, warn() {}, error() {}, debug() {} };
const superAdmin = { userId: 'admin', env: { ADMIN_TELEGRAM_IDS: '1' } };
const payload = JSON.stringify({ tournamentId: 't-start' });

// Stateful SQL boundary adapter: the RPC, status synchronizer, permission checks,
// bot policy resolution and bracket generator all execute their production code.
class AdminStartNakama {
  constructor({
    status = 'registration',
    format = 'single_elimination',
    participantCount = 128,
    registrationClosed = true,
  } = {}) {
    withVerifiedAdmin(this, 'admin', 1);
    withVerifiedAdmin(this, 'ordinary-admin', 1);
    this.tournament = {
      id: 't-start',
      status,
      format,
      bracket_size: 128,
      seeding_mode: 'mmr',
      best_of_by_round: { winners: [1, 1, 1, 1, 1, 3, 5], losers: [1], grandFinal: 5 },
      bot_policy: { enabled: false, fillOnStart: false },
      registration_start: Date.now() - 7200000,
      registration_end: Date.now() + (registrationClosed ? -3600000 : 3600000),
      tournament_start: Date.now() + 7200000,
    };
    this.participants = Array.from({ length: participantCount }, (_, index) => ({
      id: `p${index + 1}`,
      user_id: `u${index + 1}`,
      status: 'registered',
      mmr_at_registration: 2000 - index,
      seed_number: null,
    }));
    this.matches = [];
    this.transactions = [];
    this.adminLevel = null;
    this.snapshot = null;
  }

  storageRead(reads) {
    return reads.map(({ key }) => ({ key, value: { telegramId: 1 } }));
  }

  sqlQuery(sql, params = []) {
    const query = sql.replace(/\s+/g, ' ').trim();
    if (query.startsWith('SELECT id FROM user_bans')) return [];
    if (query.startsWith('INSERT INTO runtime_locks') && params[0].startsWith('tournament_mutation:')) return this.mutationBusy ? [] : [{ owner: params[1] }];
    if (query.includes('initialize_tournament_bracket')) {
      const seeds = JSON.parse(params[1]);
      for (const seed of seeds) Object.assign(this.participants.find(p => p.id === seed.id), seed, { status: 'active' });
      this.matches = JSON.parse(params[2]);
      this.tournament.status = 'in_progress'; this.tournament.current_round = 1;
      return [{ initialized: true }];
    }
    if (query.includes('SELECT admin_level FROM admin_users')) {
      return this.adminLevel ? [{ admin_level: this.adminLevel }] : [];
    }
    if (query.includes('SELECT config_value FROM game_config')) return [];
    if (query.includes('SELECT id, bracket_size, format') && query.includes('tournament_start <= NOW()'))
      return [];
    if (query.includes("WHERE status = 'in_progress'") && query.includes('last_progression_at')) return [];
    if (query.includes('SELECT status, bracket_size, format'))
      return [{ ...this.tournament }];
    if (query.includes('SELECT seeding_mode, best_of_by_round')) return [{ ...this.tournament }];
    if (query.includes("COUNT(*) FILTER (WHERE status IN ('registered', 'checked_in')) as registered_count")) {
      return [
        {
          registered_count: this.participants.filter((p) => ['registered','checked_in'].includes(p.status)).length,
          total_count: this.participants.length,
        },
      ];
    }
    if (query.startsWith('SELECT 1 FROM tournament_matches'))
      return this.matches.length ? [{ exists: 1 }] : [];
    if (query.startsWith('SELECT COUNT(*) as match_count FROM tournament_matches'))
      return [{ match_count: this.matches.length }];
    if (query.includes('SELECT id, user_id, mmr_at_registration, seed_number')) {
      return this.participants.filter((p) => ['registered','checked_in'].includes(p.status)).map((p) => ({ ...p }));
    }
    if (query.startsWith('UPDATE tournaments') && query.includes('RETURNING id')) {
      const predicate = query.match(/WHERE id = \$1 AND status (?:IN \(([^)]+)\)|= ('[^']+')) RETURNING id/);
      assert.ok(predicate, 'The start transition must retain a conditional status guard');
      const allowedStatuses = [...(predicate[1] || predicate[2]).matchAll(/'([^']+)'/g)].map(
        (match) => match[1]
      );
      if (params[0] !== this.tournament.id || !allowedStatuses.includes(this.tournament.status)) return [];
      this.tournament.status = 'in_progress';
      this.tournament.current_round = 1;
      return [{ id: this.tournament.id }];
    }
    // Maintenance is already leased by the scheduler. It is outside this start
    // regression; keep the newly generated bracket available for assertions.
    if (query.startsWith('INSERT INTO runtime_locks') || query.startsWith('SELECT pg_sleep')) return [];
    throw new Error('Unhandled test query: ' + query);
  }

  sqlExec(sql, params = []) {
    const query = sql.replace(/\s+/g, ' ').trim();
    if (query.startsWith('DELETE FROM runtime_locks')) return { rowsAffected: 1 };
    if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(query)) {
      this.transactions.push(query);
      if (query === 'BEGIN')
        this.snapshot = structuredClone({
          tournament: this.tournament,
          participants: this.participants,
          matches: this.matches,
        });
      if (query === 'ROLLBACK' && this.snapshot) Object.assign(this, this.snapshot);
      if (query !== 'BEGIN') this.snapshot = null;
      return { rowsAffected: 1 };
    }
    if (query.includes("SET status = 'registration'") && query.includes("WHERE status = 'upcoming'")) {
      if (
        this.tournament.status === 'upcoming' &&
        this.tournament.registration_start <= Date.now() &&
        this.tournament.registration_end > Date.now()
      )
        this.tournament.status = 'registration';
      return { rowsAffected: 1 };
    }
    if (query.includes("SET status = 'upcoming'") && query.includes("WHERE status = 'registration'")) {
      if (
        this.tournament.status === 'registration' &&
        this.tournament.registration_end <= Date.now() &&
        this.tournament.tournament_start > Date.now()
      )
        this.tournament.status = 'upcoming';
      return { rowsAffected: 1 };
    }
    if (query.startsWith('UPDATE tournament_participants SET seed_number')) {
      const participant = this.participants.find((p) => p.id === params[1]);
      participant.seed_number = params[0];
      participant.status = 'active';
      return { rowsAffected: 1 };
    }
    if (query.startsWith('INSERT INTO tournament_matches')) {
      const type = query.match(/'(winners|losers|grand_final)'/)[1];
      this.matches.push(
        params.length === 8
          ? {
              bracket_type: type,
              round_number: 1,
              match_number: params[1],
              player1_participant_id: params[2],
              player2_participant_id: params[3],
              status: params[4],
              winner_participant_id: params[5],
              best_of: params[7],
            }
          : {
              bracket_type: type,
              round_number: params[1],
              match_number: type === 'grand_final' ? 1 : params[2],
              status: 'pending',
              best_of: type === 'grand_final' ? params[2] : params[3],
            }
      );
      return { rowsAffected: 1 };
    }
    if (query.startsWith('UPDATE tournaments SET last_progression_at')) return { rowsAffected: 1 };
    throw new Error('Unhandled test exec: ' + query);
  }
}

test('super admin can start a 128-player tournament after registration closes and before scheduled start', () => {
  const nk = new AdminStartNakama();
  const result = JSON.parse(rpcAdminStartTournament(superAdmin, logger, nk, payload));
  assert.equal(result.success, true);
  assert.equal(result.participantCount, 128);
  assert.equal(nk.tournament.status, 'in_progress');
  assert.equal(nk.tournament.current_round, 1);
  assert.equal(nk.matches.length, 127);
  assert.equal(nk.matches.filter((match) => match.status === 'ready').length, 64);
  assert.deepEqual(nk.transactions, []);
  assert.equal(nk.participants.filter((participant) => participant.status === 'active').length, 128);
  const openingPlayers = nk.matches
    .filter((match) => match.round_number === 1)
    .flatMap((match) => [match.player1_participant_id, match.player2_participant_id]);
  assert.equal(new Set(openingPlayers).size, 128);
  assert.equal(nk.matches.find((match) => match.round_number === 7).best_of, 5);
});

for (const status of ['registration', 'upcoming']) {
  test(`super admin may explicitly start from ${status} without changing scheduled dates`, () => {
    const nk = new AdminStartNakama({ status, registrationClosed: status === 'upcoming' });
    const dates = [
      nk.tournament.registration_start,
      nk.tournament.registration_end,
      nk.tournament.tournament_start,
    ];
    const result = JSON.parse(rpcAdminStartTournament(superAdmin, logger, nk, payload));
    assert.equal(result.success, true);
    assert.equal(nk.matches.length, 127);
    assert.deepEqual(
      [nk.tournament.registration_start, nk.tournament.registration_end, nk.tournament.tournament_start],
      dates
    );
  });
}

test('starting a closed-registration double-elimination event generates complete winners, losers and final brackets', () => {
  const nk = new AdminStartNakama({ status: 'upcoming', format: 'double_elimination' });
  const result = JSON.parse(rpcAdminStartTournament(superAdmin, logger, nk, payload));
  assert.equal(result.success, true);
  assert.equal(nk.tournament.status, 'in_progress');
  assert.equal(nk.matches.length, 254);
  assert.equal(nk.matches.filter((match) => match.bracket_type === 'winners').length, 127);
  assert.equal(nk.matches.filter((match) => match.bracket_type === 'losers').length, 126);
  assert.equal(nk.matches.filter((match) => match.bracket_type === 'grand_final').length, 1);
});

for (const status of ['paused', 'completed', 'cancelled']) {
  test(`super admin cannot start a ${status} event`, () => {
    const nk = new AdminStartNakama({ status });
    assert.throws(
      () => rpcAdminStartTournament(superAdmin, logger, nk, payload),
      new RegExp(`current status: ${status}`)
    );
    assert.equal(nk.tournament.status, status);
    assert.equal(nk.matches.length, 0);
    assert.equal(
      nk.participants.every((participant) => participant.status === 'registered'),
      true
    );
    assert.deepEqual(nk.transactions, []);
  });
}

test('repeating a successful start returns alreadyStarted without generating duplicate matches or reseeding', () => {
  const nk = new AdminStartNakama();
  rpcAdminStartTournament(superAdmin, logger, nk, payload);
  const matches = structuredClone(nk.matches);
  const participants = structuredClone(nk.participants);
  const result = JSON.parse(rpcAdminStartTournament(superAdmin, logger, nk, payload));
  assert.deepEqual(result, { success: true, alreadyStarted: true, tournamentId: 't-start' });
  assert.deepEqual(nk.matches, matches);
  assert.deepEqual(nk.participants, participants);
  assert.deepEqual(nk.transactions, []);
});

for (const participantCount of [0, 1]) {
  test(`upcoming start still requires at least two registered entrants (${participantCount} present)`, () => {
    const nk = new AdminStartNakama({ status: 'upcoming', participantCount });
    assert.throws(
      () => rpcAdminStartTournament(superAdmin, logger, nk, payload),
      /at least 2 admitted participants/
    );
    assert.equal(nk.tournament.status, 'upcoming');
    assert.equal(nk.matches.length, 0);
    assert.deepEqual(nk.transactions, []);
  });
}

test('ordinary admin cannot explicitly start an upcoming event', () => {
  const nk = new AdminStartNakama({ status: 'upcoming' });
  nk.adminLevel = 'admin';
  assert.throws(
    () => rpcAdminStartTournament({ userId: 'ordinary-admin', env: {} }, logger, nk, payload),
    /Super admin access required/
  );
  assert.equal(nk.tournament.status, 'upcoming');
  assert.equal(nk.matches.length, 0);
  assert.deepEqual(nk.transactions, []);
});

test('unauthenticated callers cannot start an upcoming event', () => {
  const nk = new AdminStartNakama({ status: 'upcoming' });
  assert.throws(() => rpcAdminStartTournament({ env: {} }, logger, nk, payload), /Authentication required/);
  assert.equal(nk.matches.length, 0);
  assert.deepEqual(nk.transactions, []);
});

test('starting a tournament never opens a transaction on the unpinned Nakama SQL pool', () => {
  const nk = new AdminStartNakama({ participantCount: 32 });
  const exec = nk.sqlExec.bind(nk);
  nk.sqlExec = (sql, params) => {
    assert.doesNotMatch(sql.trim(), /^(BEGIN|COMMIT|ROLLBACK)$/i,
      'Separate SQL calls can use different database connections');
    return exec(sql, params);
  };
  assert.equal(JSON.parse(rpcAdminStartTournament(superAdmin, logger, nk, payload)).success, true);
});


test('a concurrent tournament mutation prevents start before bot fill or bracket writes', () => {
 const nk = new AdminStartNakama(); nk.mutationBusy = true;
 assert.throws(() => rpcAdminStartTournament(superAdmin, logger, nk, payload), /being updated/);
 assert.equal(nk.matches.length, 0);
 assert.ok(nk.participants.every(p => ['registered','checked_in'].includes(p.status)));
 assert.deepEqual(nk.transactions, []);
});

test('an incomplete pre-start bracket is never acknowledged as successfully started', () => {
  const nk = new AdminStartNakama(); nk.matches = [{ id: 'partial' }];
  assert.throws(() => rpcAdminStartTournament(superAdmin, logger, nk, payload), /incomplete start/);
  assert.notEqual(nk.tournament.status, 'in_progress');
  assert.deepEqual(nk.matches, [{ id: 'partial' }]);
});
