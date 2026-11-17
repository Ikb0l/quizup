const test = require('node:test');
const assert = require('node:assert/strict');

const tournamentExperience = require('../../build/features/tournament-experience.js');
const tournamentBots = require('../../build/main/tournament-bots.js');
const tournamentAdvance = require('../../build/main/tournament-advance.js');

function createLogger() {
  return {
    info: () => {},
    warn: () => {},
    error: () => {},
    debug: () => {},
  };
}

class NoShowMockNakama {
  constructor(readyRows) {
    this.readyRows = (readyRows || []).map(row => ({
      ready_at: '2026-06-13T00:00:00.000Z', series_game_count: 0,
      status: 'ready', tournament_status: 'in_progress', ...row,
    }));
    this.currentRows = this.readyRows.map(row => ({ ...row }));
    this.forfeited = new Set();
    this.locks = new Set();
    this.execCalls = [];
    this.notificationRows = [];
    this.noShowQuerySql = '';
  }

  sqlQuery(sql, params = []) {
    if (sql.includes('SELECT tournament_operations_maintenance(')) return [{result:{}}];
    if (sql.includes('INSERT INTO runtime_locks')) {
      if (this.locks.has(params[0])) return [];
      this.locks.add(params[0]);
      return [{ owner: params[1] }];
    }
    if (sql.includes('UPDATE tournament_participants tp') && sql.includes('RETURNING tp.id')) {
      this.claimSql = sql;
      this.claimParams = params;
      const [matchId, tournamentId, readyAt, gameCount, ready1, ready2, p1, p2, absent1, absent2] = params;
      const row = this.currentRows.find(candidate => candidate.match_id === matchId);
      if (!row || row.tournament_id !== tournamentId || row.status !== 'ready' ||
          row.tournament_status !== 'in_progress' || row.ready_at !== readyAt ||
          row.series_game_count !== gameCount || row.ready_player1 !== ready1 || row.ready_player2 !== ready2 ||
          row.player1_participant_id !== p1 || row.player2_participant_id !== p2) return [];
      const absent = [absent1, absent2].filter(id => id && !this.forfeited.has(id));
      absent.forEach(id => this.forfeited.add(id));
      return absent.map(id => ({ id }));
    }
    // Only match the no-show forfeit query, not the dead-man's switch query.
    // The no-show query has the ready-window interval; keep the legacy
    // 180-second matcher so the regression assertion below can catch it.
    // The dead-man's switch has "INTERVAL '10 minutes'".
    if (sql.includes('FROM tournament_matches tm') && sql.includes("tm.status = 'ready'")
        && (sql.includes("INTERVAL '60 seconds'") || sql.includes("INTERVAL '180 seconds'"))) {
      this.noShowQuerySql = sql;
      if (this.afterScan) this.afterScan();
      return this.readyRows.map(row => ({ ...row }));
    }
    // Dead-man's switch query: always return empty in tests (not testing dead-man path)
    if (sql.includes('FROM tournament_matches tm') && sql.includes("tm.status = 'ready'")
        && sql.includes("INTERVAL '10 minutes'")) {
      return [];
    }
    if (sql.includes('FROM tournament_matches tm') && sql.includes("tm.status = 'in_progress'")) {
      return [];
    }
    if (sql.includes('INSERT INTO notifications')) {
      const id = `notif_${this.notificationRows.length + 1}`;
      this.notificationRows.push({ id: id });
      return [{ id: id }];
    }
    return [];
  }

  sqlExec(sql, params = []) {
    this.execCalls.push({ sql: sql, params: params });
    if (sql.includes('DELETE FROM runtime_locks')) this.locks.delete(params[0]);
    if (sql.includes('UPDATE tournament_participants') && sql.includes("status = 'forfeited'")) {
      this.forfeited.add(params[0]);
    }
    return { rowsAffected: 1 };
  }

  storageRead() {
    return [];
  }

  notificationSend() {}
}

class InactiveParticipantMatchMockNakama {
  constructor() {
    this.execCalls = [];
  }

  sqlQuery(sql) {
    if (sql.includes('p1.status IN') && sql.includes("tm.status IN ('ready', 'in_progress', 'tiebreak_pending')")) {
      return [{
        match_id: 'm_inactive',
        tournament_id: 't_inactive',
        match_status: 'in_progress',
        round_number: 2,
        match_number: 1,
        bracket_type: 'winners',
        player1_participant_id: 'p_forfeited',
        player2_participant_id: 'p_active',
        p1_user_id: 'u_forfeited',
        p2_user_id: 'u_active',
        p1_status: 'forfeited',
        p2_status: 'active',
        p1_seed: 1,
        p2_seed: 2,
      }];
    }
    return [];
  }

  sqlExec(sql, params = []) {
    this.execCalls.push({ sql, params });
    return { rowsAffected: 1 };
  }
}

test('resolvePlayableTournamentMatchesWithInactiveParticipants awards active opponent', () => {
  const nk = new InactiveParticipantMatchMockNakama();
  const logger = createLogger();
  const originalAutoReport = tournamentAdvance.autoReportTournamentResult;
  const autoReports = [];

  tournamentAdvance.autoReportTournamentResult = (_nk, _logger, matchId, winnerId, p1Score, p2Score, strict, forceSeriesComplete) => {
    autoReports.push({ matchId, winnerId, p1Score, p2Score, strict, forceSeriesComplete });
  };

  try {
    const resolved = tournamentExperience.resolvePlayableTournamentMatchesWithInactiveParticipants(nk, logger);
    assert.equal(resolved, 1);
  } finally {
    tournamentAdvance.autoReportTournamentResult = originalAutoReport;
  }

  assert.deepEqual(autoReports, [{
    matchId: 'm_inactive',
    winnerId: 'u_active',
    p1Score: 0,
    p2Score: 1,
    strict: true,
    forceSeriesComplete: true,
  }]);
  const reasonUpdate = nk.execCalls.find((call) =>
    call.sql.includes('UPDATE tournament_matches') &&
    call.params[0] === 'inactive_participant'
  );
  assert.ok(reasonUpdate, 'Expected inactive_participant reason update');
});

test('autoForfeitNoShowMatches handles double no-show by replacing both sides with bots', () => {
  const nk = new NoShowMockNakama([
    {
      match_id: 'm1',
      tournament_id: 't1',
      ready_player1: false,
      ready_player2: false,
      player1_participant_id: 'p1',
      player2_participant_id: 'p2',
      player1_user_id: 'u1',
      player2_user_id: 'u2',
      player1_is_bot: false,
      player2_is_bot: false,
    },
  ]);
  const logger = createLogger();

  const originalReplace = tournamentBots.replaceParticipantInPendingOrReadyMatchWithBot;
  const originalAutoReport = tournamentAdvance.autoReportTournamentResult;

  const replaceCalls = [];
  let autoReportCalled = false;

  tournamentBots.replaceParticipantInPendingOrReadyMatchWithBot = (_nk, _logger, tournamentId, participantId) => {
    replaceCalls.push({ tournamentId, participantId });
    return {
      replaced: true,
      wasInProgress: false,
      matchId: 'm1',
      botParticipantId: `bot_${participantId}`,
    };
  };
  tournamentAdvance.autoReportTournamentResult = () => {
    autoReportCalled = true;
  };

  try {
    tournamentExperience.autoForfeitNoShowMatches(nk, logger);
  } finally {
    tournamentBots.replaceParticipantInPendingOrReadyMatchWithBot = originalReplace;
    tournamentAdvance.autoReportTournamentResult = originalAutoReport;
  }

  assert.equal(autoReportCalled, false);
  assert.equal(replaceCalls.length, 2);
  assert.deepEqual(
    replaceCalls.map((c) => c.participantId).sort(),
    ['p1', 'p2']
  );

  assert.deepEqual([...nk.forfeited].sort(), ['p1', 'p2']);

  const reasonUpdate = nk.execCalls.find((call) =>
    call.sql.includes("SET forfeit_reason = 'double_no_show_replaced'")
  );
  assert.ok(reasonUpdate, 'Expected double_no_show_replaced reason update');
});

test('autoForfeitNoShowMatches uses the authoritative one-minute no-show windows', () => {
  const nk = new NoShowMockNakama([]);
  const logger = createLogger();

  tournamentExperience.autoForfeitNoShowMatches(nk, logger);

  assert.equal(tournamentExperience.READY_CHECK_TIMEOUT_MS, 60000);
  assert.equal(tournamentExperience.MATCH_NOSHOW_TIMEOUT_MS, 60000);
  assert.equal(tournamentExperience.MATCH_NOSHOW_HVH_TIMEOUT_MS, 60000);
  assert.match(nk.noShowQuerySql, /INTERVAL '60 seconds'/);
  assert.doesNotMatch(nk.noShowQuerySql, /INTERVAL '180 seconds'/);
});

test('autoForfeitNoShowMatches falls back to auto-resolve when replacement is unavailable', () => {
  const nk = new NoShowMockNakama([
    {
      match_id: 'm2',
      tournament_id: 't2',
      ready_player1: false,
      ready_player2: false,
      player1_participant_id: 'p11',
      player2_participant_id: 'p22',
      player1_user_id: 'u11',
      player2_user_id: 'u22',
      player1_is_bot: false,
      player2_is_bot: false,
    },
  ]);
  const logger = createLogger();

  const originalReplace = tournamentBots.replaceParticipantInPendingOrReadyMatchWithBot;
  const originalAutoReport = tournamentAdvance.autoReportTournamentResult;

  const replaceCalls = [];
  const autoReports = [];

  tournamentBots.replaceParticipantInPendingOrReadyMatchWithBot = (_nk, _logger, tournamentId, participantId) => {
    replaceCalls.push({ tournamentId, participantId });
    return {
      replaced: false,
      wasInProgress: false,
      matchId: 'm2',
      botParticipantId: null,
    };
  };
  tournamentAdvance.autoReportTournamentResult = (_nk, _logger, matchId, winnerId, p1Score, p2Score) => {
    autoReports.push({ matchId, winnerId, p1Score, p2Score });
  };

  try {
    tournamentExperience.autoForfeitNoShowMatches(nk, logger);
  } finally {
    tournamentBots.replaceParticipantInPendingOrReadyMatchWithBot = originalReplace;
    tournamentAdvance.autoReportTournamentResult = originalAutoReport;
  }

  assert.equal(replaceCalls.length, 2);
  assert.equal(autoReports.length, 1);
  // Both absent players leave a terminal empty branch; neither receives a win.
  assert.deepEqual(autoReports[0], {
    matchId: 'm2',
    winnerId: null,
    p1Score: 0,
    p2Score: 0,
  });

  const reasonUpdate = nk.execCalls.find((call) =>
    call.sql.includes("SET forfeit_reason='double_no_show'")
  );
  assert.ok(reasonUpdate, 'Expected double_no_show fallback reason update');
});

function noShowFixture(overrides = {}) {
  return {
    match_id: 'm1', tournament_id: 't1', ready_player1: true, ready_player2: false,
    player1_participant_id: 'p1', player2_participant_id: 'p2',
    player1_user_id: 'u1', player2_user_id: 'u2',
    player1_is_bot: false, player2_is_bot: false, ...overrides,
  };
}

function runNoShow(nk, replace = false) {
  const originalReplace = tournamentBots.replaceParticipantInPendingOrReadyMatchWithBot;
  const originalReport = tournamentAdvance.autoReportTournamentResult;
  const originalMaintenance = tournamentAdvance.runTournamentMaintenanceCycle;
  const replacements = [];
  const reports = [];
  tournamentBots.replaceParticipantInPendingOrReadyMatchWithBot = (_nk, _logger, tournamentId, participantId) => {
    replacements.push({ tournamentId, participantId });
    return { replaced: replace };
  };
  tournamentAdvance.autoReportTournamentResult = (_nk, _logger, matchId, winnerId, p1Score, p2Score, strict, forceSeriesComplete) => {
    reports.push({ matchId, winnerId, p1Score, p2Score, forceSeriesComplete });
  };
  tournamentAdvance.runTournamentMaintenanceCycle = () => {};
  try {
    tournamentExperience.autoForfeitNoShowMatches(nk, createLogger());
  } finally {
    tournamentBots.replaceParticipantInPendingOrReadyMatchWithBot = originalReplace;
    tournamentAdvance.autoReportTournamentResult = originalReport;
    tournamentAdvance.runTournamentMaintenanceCycle = originalMaintenance;
  }
  return { replacements, reports };
}

for (const [name, change] of [
  ['opponent readies', row => { row.ready_player2 = true; }],
  ['runtime starts', row => { row.status = 'in_progress'; }],
  ['tournament pauses', row => { row.tournament_status = 'paused'; }],
  ['ready check is cancelled', row => { row.ready_player1 = false; row.ready_at = null; }],
  ['later BO3 game gets a fresh window', row => { row.series_game_count = 1; row.ready_at = '2026-06-13T00:02:00.000Z'; }],
  ['later BO5 game reuses readiness flags', row => { row.series_game_count = 4; }],
  ['opponent is replaced', row => { row.player2_participant_id = 'p3'; }],
]) {
  test(`no-show scan cannot forfeit players after ${name}`, () => {
    const nk = new NoShowMockNakama([noShowFixture()]);
    nk.afterScan = () => change(nk.currentRows[0]);
    const result = runNoShow(nk);
    assert.deepEqual([...nk.forfeited], []);
    assert.deepEqual(result.replacements, []);
    assert.deepEqual(result.reports, []);
    assert.deepEqual(nk.notificationRows, []);
    assert.equal(nk.locks.size, 0);
  });
}

test('no-show processing defers while match-start owns the shared lock', () => {
  const nk = new NoShowMockNakama([noShowFixture()]);
  nk.locks.add('tournament_match_start:m1');
  const result = runNoShow(nk);
  assert.deepEqual([...nk.forfeited], []);
  assert.deepEqual(result.reports, []);
  assert.deepEqual(result.replacements, []);
});

for (const gameCount of [1, 4]) {
  test(`single no-show in later series game ${gameCount + 1} forfeits only the absent participant and ends the series`, () => {
    const nk = new NoShowMockNakama([noShowFixture({ series_game_count: gameCount })]);
    const result = runNoShow(nk);
    assert.deepEqual([...nk.forfeited], ['p2']);
    assert.deepEqual(result.reports, [{
      matchId: 'm1', winnerId: 'u1', p1Score: 1, p2Score: 0, forceSeriesComplete: true,
    }]);
    assert.equal(nk.locks.size, 0);
  });
}

test('repeated no-show scan cannot replace or report the same forfeited participant twice', () => {
  const nk = new NoShowMockNakama([noShowFixture()]);
  runNoShow(nk);
  const second = runNoShow(nk);
  assert.deepEqual(second.replacements, []);
  assert.deepEqual(second.reports, []);
});

test('ready bot with no user account receives the win when the human does not show', () => {
  const nk = new NoShowMockNakama([noShowFixture({ player1_is_bot: true, player1_user_id: null })]);
  const result = runNoShow(nk);
  assert.deepEqual([...nk.forfeited], ['p2']);
  assert.deepEqual(result.reports, [{
    matchId: 'm1', winnerId: null, p1Score: 1, p2Score: 0, forceSeriesComplete: true,
  }]);
});
