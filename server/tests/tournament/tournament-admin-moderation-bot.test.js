const test = require('node:test');
const assert = require('node:assert/strict');
const { withVerifiedAdmin } = require('../helpers/verified-admin');
const { mock } = require('node:test');
const audit = require('../../build/main/admin-mutation-audit.js');
const bots = require('../../build/main/tournament-bots.js');
const advance = require('../../build/main/tournament-advance.js');

mock.method(audit, 'withAdminMutationAudit', nk => nk);
mock.method(bots, 'replaceParticipantInPendingOrReadyMatchWithBot', () => ({
  wasInProgress: true, matchId: 'match_1', replaced: false,
}));
const reports = [];
mock.method(advance, 'autoReportTournamentResult', (...args) => { reports.push(args); });
const { rpcAdminDisqualifyParticipant, rpcAdminForfeitParticipant } = require('../../build/features/tournaments.js');

const ctx = { userId: 'admin', env: { ADMIN_TELEGRAM_IDS: '1' } };
const logger = { info() {}, warn() {}, error() {}, debug() {} };

function moderationNakama(targetSlot) {
  return withVerifiedAdmin({
    storageRead() { return [{ value: { telegramId: 1 } }]; },
    sqlQuery(sql) {
      if (sql.includes('FROM tournament_participants tp') && sql.includes('JOIN tournaments t')) {
        return [{ id: 'target', user_id: 'human', status: 'active', is_bot: false,
          display_name: 'Player', tournament_status: 'in_progress', format: 'single_elimination' }];
      }
      if (sql.includes('FROM tournament_matches') && sql.includes('WHERE id = $1')) {
        return [{ player1_participant_id: targetSlot === 1 ? 'target' : 'bot',
          player2_participant_id: targetSlot === 2 ? 'target' : 'bot' }];
      }
      if (sql.includes('SELECT user_id FROM tournament_participants WHERE id')) return [{ user_id: null }];
      return [];
    },
    sqlExec() { return { rowsAffected: 1 }; },
  }, 'admin', 1);
}

for (const [action, rpc, targetSlot, winningSlot] of [
  ['disqualify', rpcAdminDisqualifyParticipant, 1, 2],
  ['forfeit', rpcAdminForfeitParticipant, 2, 1],
]) {
  test(`${action} in a live match awards the bot's exact slot`, () => {
    reports.length = 0;
    const nk = moderationNakama(targetSlot);
    const result = JSON.parse(rpc(ctx, logger, nk, JSON.stringify({ tournamentId: 'event_1', participantId: 'target' })));
    assert.equal(result.success, true);
    assert.equal(reports.length, 1);
    assert.equal(reports[0][2], 'match_1');
    assert.equal(reports[0][3], null);
    assert.equal(reports[0][10], winningSlot);
  });
}
