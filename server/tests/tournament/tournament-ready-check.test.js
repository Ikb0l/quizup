const test = require('node:test');
const assert = require('node:assert/strict');

const tournamentExperience = require('../../build/features/tournament-experience.js');
const tournamentMatchStart = require('../../build/main/tournament-match-start.js');

function createLogger() {
  return {
    info: () => {},
    warn: () => {},
    error: () => {},
    debug: () => {},
  };
}

class ReadyCheckMockNakama {
  constructor() {
    this.match = {
      id: 'm1',
      tournament_id: 't1',
      status: 'ready',
      nakama_match_id: null,
      started_at: null,
      ready_player1: true,
      ready_player2: false,
      ready_revision: 0,
      series_game_count: 0,
      player1_id: 'u1',
      player2_id: 'u2',
      p1_is_bot: false,
      p2_is_bot: false,
      p1_status: 'active',
      p2_status: 'active',
      p1_name: 'Ada',
      p2_name: 'Ben',
      tournament_status: 'in_progress',
    };
    this.notifications = [];
  }

  sqlQuery(sql, params = []) {
    if (sql.includes('UPDATE tournament_matches SET') && sql.includes('RETURNING ready_revision')) {
      const ownFlag = sql.includes('ready_player1 = $2') ? 'ready_player1' : 'ready_player2';
      if (this.match.status !== 'ready' || this.match[ownFlag] === params[1]) return [];
      this.match[ownFlag] = params[1];
      this.match.ready_revision += 1;
      return [{ ready_revision: this.match.ready_revision,
        series_game_count: this.match.series_game_count,
        ready_player1: this.match.ready_player1,
        ready_player2: this.match.ready_player2 }];
    }
    if (sql.includes('FROM tournament_matches tm') && sql.includes('tm.tournament_id = $2')) {
      return [{ ...this.match }];
    }
    if (sql.includes('SELECT ready_player1, ready_player2 FROM tournament_matches')) {
      return [{
        ready_player1: this.match.ready_player1,
        ready_player2: this.match.ready_player2,
      }];
    }
    if (sql.includes('INSERT INTO notifications')) {
      const payload = JSON.parse(params[4] || '{}');
      this.notifications.push({
        userId: params[0],
        type: params[1],
        title: params[2],
        body: params[3],
        payload,
      });
      return [{ id: `n${this.notifications.length}` }];
    }
    return [];
  }

  sqlExec(sql) {
    if (sql.includes('SET ready_player1 = true')) {
      this.match.ready_player1 = true;
      return { rowsAffected: 1 };
    }
    if (sql.includes('SET ready_player2 = true')) {
      this.match.ready_player2 = true;
      return { rowsAffected: 1 };
    }
    if (sql.includes('SET ready_player1 = false')) {
      this.match.ready_player1 = false;
      return { rowsAffected: 1 };
    }
    if (sql.includes('SET ready_player2 = false')) {
      this.match.ready_player2 = false;
      return { rowsAffected: 1 };
    }
    return { rowsAffected: 0 };
  }

  storageRead() {
    return [];
  }

  notificationSend() {}
}

test('rpcTournamentReadyCheck starts runtime match when second player readies', () => {
  const nk = new ReadyCheckMockNakama();
  const logger = createLogger();
  const originalStart = tournamentMatchStart.startTournamentRuntimeMatch;
  const startCalls = [];
  tournamentMatchStart.startTournamentRuntimeMatch = (_nk, _logger, matchId, options) => {
    startCalls.push({ matchId, options });
    return {
      matchId: 'nakama_live_1',
      tournamentMatchId: matchId,
      startedAt: '2026-06-13T00:00:00.000Z',
      alreadyInProgress: false,
    };
  };

  try {
    const raw = tournamentExperience.rpcTournamentReadyCheck(
      { userId: 'u2' },
      logger,
      nk,
      JSON.stringify({ tournamentId: 't1', matchId: 'm1', ready: true })
    );
    const payload = JSON.parse(raw);

    assert.equal(payload.success, true);
    assert.equal(payload.ready, true);
    assert.equal(payload.bothReady, true);
    assert.equal(payload.nakamaMatchId, 'nakama_live_1');
    assert.equal(startCalls.length, 1);
    assert.equal(startCalls[0].matchId, 'm1');
    assert.equal(startCalls[0].options.actorUserId, 'u2');
    assert.equal(startCalls[0].options.requireParticipantUser, true);
    assert.equal(nk.notifications.length, 1);
    assert.equal(nk.notifications[0].userId, 'u1');
    assert.equal(nk.notifications[0].payload.nakamaMatchId, 'nakama_live_1');
  } finally {
    tournamentMatchStart.startTournamentRuntimeMatch = originalStart;
  }
});

test('rpcTournamentReadyCheck cancel clears only cancelling player ready flag', () => {
  const nk = new ReadyCheckMockNakama();
  nk.match.ready_player1 = true;
  nk.match.ready_player2 = true;
  const logger = createLogger();

  const raw = tournamentExperience.rpcTournamentReadyCheck(
    { userId: 'u2' },
    logger,
    nk,
    JSON.stringify({ tournamentId: 't1', matchId: 'm1', ready: false })
  );
  const payload = JSON.parse(raw);

  assert.equal(payload.success, true);
  assert.equal(payload.ready, false);
  assert.equal(payload.cancelled, true);
  assert.equal(nk.match.ready_player1, true);
  assert.equal(nk.match.ready_player2, false);
});

test('ready notification uses revision returned by its transition despite a later change', () => {
  const nk = new ReadyCheckMockNakama();
  nk.match.ready_player1 = false;
  const query = nk.sqlQuery.bind(nk);
  nk.sqlQuery = (sql, params) => {
    const result = query(sql, params);
    if (sql.includes('SELECT ready_player1, ready_player2 FROM tournament_matches')) {
      nk.match.ready_revision = 2; // A cancellation committed before delivery.
    }
    return result;
  };
  tournamentExperience.rpcTournamentReadyCheck({ userId: 'u1' }, createLogger(), nk,
    JSON.stringify({ tournamentId: 't1', matchId: 'm1', ready: true }));
  assert.equal(nk.notifications[0].payload.readyRevision, 1);
});

test('rpcTournamentReadyCheck refuses forfeited player before bot-opponent start path', () => {
  const nk = new ReadyCheckMockNakama();
  nk.match.player2_id = null;
  nk.match.p2_is_bot = true;
  nk.match.p1_status = 'forfeited';
  const logger = createLogger();
  const originalStart = tournamentMatchStart.startTournamentRuntimeMatch;
  let startCalled = false;
  tournamentMatchStart.startTournamentRuntimeMatch = () => {
    startCalled = true;
    throw new Error('should not start');
  };

  try {
    assert.throws(() => {
      tournamentExperience.rpcTournamentReadyCheck(
        { userId: 'u1' },
        logger,
        nk,
        JSON.stringify({ tournamentId: 't1', matchId: 'm1', ready: true })
      );
    }, /status is: forfeited/);
    assert.equal(startCalled, false);
  } finally {
    tournamentMatchStart.startTournamentRuntimeMatch = originalStart;
  }
});

test('createTournamentNotification updates deduped ready-check event with runtime match id', () => {
  const logger = createLogger();
  const notificationSends = [];
  let insertCalls = 0;
  let updateParams = null;
  const nk = {
    storageRead: () => [],
    sqlQuery: (sql, params = []) => {
      if (sql.includes('INSERT INTO notifications')) {
        insertCalls += 1;
        return [];
      }
      if (sql.includes('UPDATE notifications')) {
        updateParams = params;
        return [{ id: 'n1' }];
      }
      return [];
    },
    notificationSend: (...args) => {
      notificationSends.push(args);
    },
  };

  tournamentExperience.createTournamentNotification(
    nk,
    logger,
    'u1',
    'tournament_ready_check',
    'Tournament Match Starting',
    'Both players are ready. Join the match now.',
    {
      tournamentId: 't1',
      matchId: 'm1',
      nakamaMatchId: 'nakama_live_1',
    },
    '/tournaments/t1'
  );

  assert.equal(insertCalls, 1);
  assert.ok(updateParams);
  assert.equal(updateParams[0], 'u1');
  assert.equal(updateParams[1], 'tournament_ready_check');
  assert.equal(updateParams[6], 't1');
  assert.equal(updateParams[7], 'm1');
  assert.equal(notificationSends.length, 1);
  assert.equal(notificationSends[0][2].nakamaMatchId, 'nakama_live_1');
});

test('readiness transitions and later series games each reach the opponent once', () => {
  let stored = null;
  const delivered = [];
  const nk = {
    storageRead: () => [],
    notificationSend: (_user, _title, data) => delivered.push(data),
    sqlQuery: (sql, params = []) => {
      if (sql.includes('INSERT INTO notifications')) {
        if (stored) return [];
        stored = JSON.parse(params[4]);
        return [{ id: 'n1' }];
      }
      if (sql.includes('UPDATE notifications')) {
        const next = JSON.parse(params[4]);
        const previousRevision = Number(stored.readyRevision ?? -1);
        if (Number(next.readyRevision) <= previousRevision) return [];
        stored = next;
        return [{ id: 'n1' }];
      }
      return [];
    },
  };
  const send = (readyRevision, opponentReady, gameOrdinal) =>
    tournamentExperience.createTournamentNotification(nk, createLogger(), 'u2',
      'tournament_ready_check', 'Ready state', 'Ready state',
      { tournamentId: 't1', matchId: 'm1', readyRevision, opponentReady, gameOrdinal });
  send(1, true, 1);
  send(1, true, 1);
  send(2, false, 1);
  send(2, false, 1);
  send(3, true, 1);
  send(4, true, 2);
  send(2, false, 1); // Delayed delivery from before the next series game.
  assert.deepEqual(delivered.map((data) => [data.readyRevision, data.opponentReady, data.gameOrdinal]),
    [[1, true, 1], [2, false, 1], [3, true, 1], [4, true, 2]]);
});

test('paused current action hides an unstarted game but permits a live rejoin', () => {
  const row = {
    tournament_id: 't1', tournament_name: 'Open', tournament_status: 'paused',
    participant_id: 'p1', participant_status: 'active',
    player1_participant_id: 'p1', player2_participant_id: 'p2',
    player2_is_bot: true, match_id: 'm1', match_status: 'ready',
  };
  const nk = {
    sqlQuery: (sql) => sql.includes('SELECT t.id as tournament_id') ? [row] : [],
    matchGet: () => ({ matchId: 'live1' }),
  };
  const action = () => JSON.parse(tournamentExperience.rpcGetCurrentTournamentAction(
    { userId: 'u1' }, createLogger(), nk, '{}')).action;
  assert.equal(action().kind, 'view');
  assert.equal(action().label, 'Tournament paused');
  row.match_status = 'in_progress';
  row.nakama_match_id = 'live1';
  assert.equal(action().kind, 'rejoin_match');
});

for (const botOpponent of [false, true]) {
  test(`ready check cancellation remains available during pause (${botOpponent ? 'bot' : 'human'} opponent)`, () => {
    const nk = new ReadyCheckMockNakama();
    nk.match.tournament_status = 'paused';
    nk.match.p2_is_bot = botOpponent;
    if (botOpponent) nk.match.player2_id = null;
    const response = JSON.parse(tournamentExperience.rpcTournamentReadyCheck(
      { userId: 'u1' }, createLogger(), nk,
      JSON.stringify({ tournamentId: 't1', matchId: 'm1', ready: false })
    ));
    assert.equal(response.cancelled, true);
    assert.equal(nk.match.ready_player1, false);
    assert.equal(nk.match.ready_player2, false);
  });

  test(`ready check recovers an existing runtime during pause (${botOpponent ? 'bot' : 'human'} opponent)`, () => {
    const nk = new ReadyCheckMockNakama();
    nk.match.tournament_status = 'paused';
    nk.match.status = 'in_progress';
    nk.match.nakama_match_id = 'runtime-existing';
    nk.match.p2_is_bot = botOpponent;
    if (botOpponent) nk.match.player2_id = null;
    const originalStart = tournamentMatchStart.startTournamentRuntimeMatch;
    tournamentMatchStart.startTournamentRuntimeMatch = () => { throw new Error('Must not create another runtime'); };
    try {
      const response = JSON.parse(tournamentExperience.rpcTournamentReadyCheck(
        { userId: 'u1' }, createLogger(), nk,
        JSON.stringify({ tournamentId: 't1', matchId: 'm1', ready: true })
      ));
      assert.equal(response.nakamaMatchId, 'runtime-existing');
      assert.equal(response.alreadyInProgress, true);
    } finally {
      tournamentMatchStart.startTournamentRuntimeMatch = originalStart;
    }
  });
}

test('ready check still refuses new readiness and initializing runtime during pause', () => {
  for (const status of ['ready', 'in_progress']) {
    const nk = new ReadyCheckMockNakama();
    nk.match.tournament_status = 'paused';
    nk.match.status = status;
    nk.match.nakama_match_id = status === 'in_progress' ? '__starting__:pending' : null;
    assert.throws(() => tournamentExperience.rpcTournamentReadyCheck(
      { userId: 'u2' }, createLogger(), nk,
      JSON.stringify({ tournamentId: 't1', matchId: 'm1', ready: true })
    ), /paused/);
    assert.equal(nk.match.ready_player2, false);
  }
});

test('a tied active fixture is returned as waiting for a tiebreak, never the next round',()=>{
  const row={tournament_id:'event',tournament_status:'in_progress',participant_id:'p1',participant_status:'active',
    player1_participant_id:'p1',player2_participant_id:'p2',match_id:'match',match_status:'tiebreak_pending'};
  const nk={sqlQuery(sql){if(sql.includes('SELECT t.id as tournament_id')){assert.match(sql,/tm.status IN \('ready', 'in_progress', 'tiebreak_pending'\)/);return[row];}return[];}};
  const action=()=>JSON.parse(tournamentExperience.rpcGetCurrentTournamentAction({userId:'user'},createLogger(),nk,'{}')).action;
  assert.equal(action().kind,'waiting_tiebreak');assert.equal(action().matchId,'match');assert.equal(action().nakamaMatchId,null);
  row.participant_status='eliminated';assert.equal(action().kind,'view_results');
});

test('current tournament action never calls admission with a missing match',()=>{
  let actionSql='';
  const row={tournament_id:'event',tournament_status:'in_progress',participant_id:'p1',participant_status:'eliminated',
    player1_participant_id:null,player2_participant_id:null,match_id:null,match_status:null};
  const nk={sqlQuery(sql){if(sql.includes('SELECT t.id as tournament_id')){actionSql=sql;return[row];}return[];}};
  const action=JSON.parse(tournamentExperience.rpcGetCurrentTournamentAction(
    {userId:'user'},createLogger(),nk,'{}')).action;
  assert.equal(action.kind,'view_results');
  assert.match(actionSql,/LEFT JOIN LATERAL \(\s*SELECT CASE WHEN tm\.id IS NULL THEN NULL::jsonb/);
  assert.equal((actionSql.match(/tournament_match_admission\(/g)||[]).length,1);
  assert.match(actionSql,/gate\.admission->>'state' IN\('ready','legacy','checkin_required'\)/);
});
