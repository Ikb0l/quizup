// Domain fixture SQL mocks are isolated from the separately tested atomic audit adapter.
require('node:test').mock.method(require('../../build/main/admin-mutation-audit.js'), 'withAdminMutationAudit', nk => nk);
const test = require('node:test');
const assert = require('node:assert/strict');
const { withVerifiedAdmin } = require('../helpers/verified-admin');

const { rpcAdminStartTournament } = require('../../build/features/tournaments.js');

function createLogger() {
  return {
    info: () => {},
    warn: () => {},
    error: () => {},
    debug: () => {},
  };
}

class AdminStartFillPolicyMockNakama {
  constructor() {
    withVerifiedAdmin(this, 'admin1', 1);
    this.tournament = {
      id: 't1',
      status: 'registration',
      bracket_size: 32,
      format: 'single_elimination',
      seeding_mode: 'mmr',
      best_of_by_round: null,
      bot_policy: {},
    };
    this.participants = [
      {
        id: 'p1',
        tournament_id: 't1',
        user_id: 'u1',
        status: 'registered',
      },
      {
        id: 'p2',
        tournament_id: 't1',
        user_id: 'u2',
        status: 'registered',
      },
    ];
  }

  storageRead(reads) {
    if (!Array.isArray(reads) || reads.length === 0) return [];
    const key = reads[0].key;
    if (key === 'global_mmr' || key === 'telegram') {
      return [{ key, value: { telegramId: 1 } }];
    }
    return [];
  }

  sqlQuery(sql, params = []) {
    if (sql.includes('INSERT INTO runtime_locks')) return [{ owner: params[1] }];
    if (sql.includes('SELECT id, bracket_size, format') && sql.includes('tournament_start <= NOW()')) {
      return [];
    }

    if (sql.includes('SELECT config_value FROM game_config WHERE config_key = $1')) {
      return [];
    }

    if (sql.includes('SELECT status, bracket_size, format, seeding_mode, best_of_by_round, bot_policy')) {
      return [this.tournament];
    }

    if (sql.includes('SELECT COUNT(*) as total_count') &&
        sql.includes('FROM tournament_participants') &&
        sql.includes("status IN ('registered', 'checked_in')")) {
      const tournamentId = params[0];
      const count = this.participants.filter((p) => p.tournament_id === tournamentId && ['registered','checked_in'].includes(p.status)).length;
      return [{ total_count: String(count) }];
    }

    if (sql.includes('SELECT id, bot_key, display_name') && sql.includes('FROM tournament_bot_profiles')) {
      return [];
    }

    if (sql.includes("COUNT(*) FILTER (WHERE status IN ('registered', 'checked_in')) as registered_count")) {
      const tournamentId = params[0];
      const registeredCount = this.participants.filter((p) => p.tournament_id === tournamentId && ['registered','checked_in'].includes(p.status)).length;
      const totalCount = this.participants.filter((p) => p.tournament_id === tournamentId).length;
      return [{
        registered_count: String(registeredCount),
        total_count: String(totalCount),
      }];
    }

    return [];
  }

  sqlExec() {
    return { rowsAffected: 1 };
  }
}

test('rpcAdminStartTournament rejects underfilled bracket when bot fill policy is enabled', () => {
  const nk = new AdminStartFillPolicyMockNakama();
  const logger = createLogger();
  const ctx = {
    userId: 'admin1',
    env: {
      ADMIN_TELEGRAM_IDS: '1',
    },
  };

  assert.throws(() => {
    rpcAdminStartTournament(ctx, logger, nk, JSON.stringify({ tournamentId: 't1' }));
  }, /underfilled/i);
});


test('rpcAdminStartTournament keeps bot-fill minimums when starting from upcoming', () => {
  const nk = new AdminStartFillPolicyMockNakama();
  nk.tournament.status = 'upcoming';
  const ctx = { userId: 'admin1', env: { ADMIN_TELEGRAM_IDS: '1' } };

  assert.throws(() => {
    rpcAdminStartTournament(ctx, createLogger(), nk, JSON.stringify({ tournamentId: 't1' }));
  }, /underfilled/i);
});
