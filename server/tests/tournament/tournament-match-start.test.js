const test = require('node:test');
const assert = require('node:assert/strict');

const { rpcStartTournamentMatch } = require('../../build/features/tournament-matches.js');
const { CATEGORIES_CACHE_STORE } = require('../../build/main/config.js');

function createLogger() {
  return {
    info: () => {},
    warn: () => {},
    error: () => {},
    debug: () => {},
  };
}

function maybeAcquireRuntimeLock(mock, sql, params = []) {
  if (!sql.includes('INSERT INTO runtime_locks')) return undefined;
  const key = String(params[0]);
  const owner = String(params[1]);
  if (mock.locks.has(key)) return [];
  mock.locks.add(key);
  if (mock.onAcquireLock) mock.onAcquireLock();
  return [{ owner }];
}

function maybeReleaseRuntimeLock(mock, sql, params = []) {
  if (!sql.includes('DELETE FROM runtime_locks')) return false;
  mock.locks.delete(String(params[0]));
  return true;
}

class MatchStartMockNakama {
  constructor(options = {}) {
    this.throwOnMatchCreate = !!options.throwOnMatchCreate;
    this.locks = new Set();
    this.createdMatchCounter = 0;
    this.lastMatchCreateParams = null;
    this.row = {
      id: 'tm1',
      tournament_id: 't1',
      round_number: options.roundNumber || 1,
      status: options.status || 'ready',
      nakama_match_id: options.nakamaMatchId || null,
      started_at: options.startedAt || null,
      match_idle_seconds: options.matchIdleSeconds !== undefined ? options.matchIdleSeconds : 0,
      ready_player1: options.readyPlayer1 !== undefined ? options.readyPlayer1 : true,
      ready_player2: options.readyPlayer2 !== undefined ? options.readyPlayer2 : true,
      player1_participant_id: 'p1',
      player2_participant_id: 'p2',
      match_category: null,
      player1_id: options.player1Id !== undefined ? options.player1Id : 'u1',
      player2_id: options.player2Id !== undefined ? options.player2Id : 'u2',
      player1_status: options.player1Status || 'active',
      player2_status: options.player2Status || 'active',
      player1_is_bot: options.player1IsBot === true,
      player2_is_bot: options.player2IsBot === true,
      player1_bot_key: options.player1BotKey || null,
      player2_bot_key: options.player2BotKey || null,
      player1_bot_name: options.player1BotName || null,
      player2_bot_name: options.player2BotName || null,
      tournament_category: 'science',
      question_count: 10,
      tournament_status: options.tournamentStatus || 'in_progress',
      allow_spectators: true,
      bot_policy: options.botPolicy || {},
      spectator_count: Number.isFinite(options.spectatorCount) ? Number(options.spectatorCount) : 0,
    };
  }

  sqlQuery(sql, params = []) {
    const runtimeLockRows = maybeAcquireRuntimeLock(this, sql, params);
    if (runtimeLockRows !== undefined) return runtimeLockRows;
    if (sql.includes('FROM categories') && sql.includes('WHERE is_active = true')) {
      return [{
        id: 'cat1',
        category_key: 'science',
        name: 'Science',
        parent_id: null,
        is_active: true,
      }];
    }
    if (sql.includes('pg_try_advisory_lock')) {
      const key = String(params[0]);
      if (this.locks.has(key)) return [{ acquired: false }];
      this.locks.add(key);
      return [{ acquired: true }];
    }
    if (sql.includes('pg_advisory_unlock')) {
      this.locks.delete(String(params[0]));
      return [{ pg_advisory_unlock: true }];
    }
    if (sql.includes('FROM tournament_matches tm') && sql.includes('JOIN tournaments t')) {
      return [{
        id: this.row.id,
        tournament_id: this.row.tournament_id,
        status: this.row.status,
        nakama_match_id: this.row.nakama_match_id,
        ready_player1: this.row.ready_player1,
        ready_player2: this.row.ready_player2,
          match_idle_seconds: this.row.match_idle_seconds,
          started_at: this.row.started_at,
          round_number: this.row.round_number,
          player1_participant_id: this.row.player1_participant_id,
          player2_participant_id: this.row.player2_participant_id,
          match_category: this.row.match_category,
          player1_id: this.row.player1_id,
          player2_id: this.row.player2_id,
          player1_status: this.row.player1_status,
          player2_status: this.row.player2_status,
          player1_is_bot: this.row.player1_is_bot,
          player2_is_bot: this.row.player2_is_bot,
          player1_bot_key: this.row.player1_bot_key,
          player2_bot_key: this.row.player2_bot_key,
          player1_bot_name: this.row.player1_bot_name,
          player2_bot_name: this.row.player2_bot_name,
          tournament_category: this.row.tournament_category,
          question_count: this.row.question_count,
          operations_enabled: this.row.operations_enabled,
          operations_state: this.row.operations_state,
          tournament_status: this.row.tournament_status,
          allow_spectators: this.row.allow_spectators,
          bot_policy: this.row.bot_policy,
        }];
    }
    if (sql.includes('SELECT status, nakama_match_id, started_at FROM tournament_matches WHERE id = $1')) {
      return [{
        status: this.row.status,
        nakama_match_id: this.row.nakama_match_id,
        started_at: this.row.started_at,
      }];
    }
    if (sql.includes('SELECT status, nakama_match_id, ready_player1, ready_player2, started_at')) {
      return [{
        status: this.row.status,
        nakama_match_id: this.row.nakama_match_id,
        ready_player1: this.row.ready_player1,
        ready_player2: this.row.ready_player2,
        started_at: this.row.started_at,
      }];
    }
    if (sql.includes('SELECT status, nakama_match_id, ready_player1, ready_player2') &&
        sql.includes('FROM tournament_matches WHERE id = $1')) {
      return [{
        status: this.row.status,
        nakama_match_id: this.row.nakama_match_id,
        ready_player1: this.row.ready_player1,
        ready_player2: this.row.ready_player2,
      }];
    }
    if (sql.includes('SELECT nakama_match_id FROM tournament_matches WHERE id = $1')) {
      return [{ nakama_match_id: this.row.nakama_match_id }];
    }
    if (sql.includes('SELECT status, nakama_match_id FROM tournament_matches WHERE id = $1')) {
      return [{ status: this.row.status, nakama_match_id: this.row.nakama_match_id }];
    }
    return [];
  }

  sqlExec(sql, params = []) {
    if (sql.includes('UPDATE tournament_matches m SET ready_player1=true, ready_player2=true')) {
      assert.equal(params[5], 'u1');
      if (this.row.status !== 'ready') return {rowsAffected: 0};
      this.row.ready_player1 = this.row.ready_player2 = true;
      return {rowsAffected: 1};
    }
    // The in-memory engine models the mutation; transaction locks are covered
    // against PostgreSQL by the operations/concurrency integration tests.
    sql = sql.replace(/^WITH ops_event_lock AS MATERIALIZED \([\s\S]*?\)\s*(?=UPDATE tournament_matches)/, '')
      .replace(/tournament_matches\.tournament_id IN\(SELECT id FROM ops_event_lock\) AND /g, '');
    if (maybeReleaseRuntimeLock(this, sql, params)) return { rowsAffected: 1 };
    if (/status\s*=\s*'in_progress'/i.test(sql) &&
        /nakama_match_id\s*=\s*\$1/i.test(sql) &&
        /nakama_match_id IS NULL/i.test(sql)) {
      if (this.onBeforeClaim) this.onBeforeClaim();
      if (sql.includes('t.id = tournament_matches.tournament_id') && this.row.tournament_status !== 'in_progress') {
        return { rowsAffected: 0 };
      }
      if (sql.includes('$5::boolean') && !params[4] && !(this.row.ready_player1 && this.row.ready_player2)) {
        return { rowsAffected: 0 };
      }
      if (this.row.nakama_match_id !== null) return { rowsAffected: 0 };
      this.row.status = 'in_progress';
      this.row.nakama_match_id = params[0];
      this.row.started_at = new Date().toISOString();
      this.row.spectator_count = 0;
      return { rowsAffected: 1 };
    }
    if (/status\s*=\s*'ready'/i.test(sql) && /nakama_match_id\s*=\s*NULL/i.test(sql)) {
      if (this.row.nakama_match_id !== params[1]) return { rowsAffected: 0 };
      this.row.status = 'ready';
      this.row.nakama_match_id = null;
      this.row.started_at = null;
      this.row.spectator_count = 0;
      return { rowsAffected: 1 };
    }
    if (/SET\s+nakama_match_id\s*=\s*\$1/i.test(sql) && /WHERE id = \$2 AND status = 'in_progress' AND nakama_match_id IN/i.test(sql.replace(/\s+/g, ' '))) {
      if (this.row.nakama_match_id !== params[2]) return { rowsAffected: 0 };
      this.row.nakama_match_id = params[0];
      this.row.status = 'in_progress';
      return { rowsAffected: 1 };
    }
    if (sql.includes('UPDATE tournament_matches SET category = $1 WHERE id = $2 AND category IS NULL')) {
      if (!this.row.match_category) this.row.match_category = params[0];
      return { rowsAffected: 1 };
    }
    return { rowsAffected: 0 };
  }

  matchCreate(_moduleName, params) {
    if (this.throwOnMatchCreate) {
      throw new Error('matchCreate failed');
    }
    this.createdMatchCounter += 1;
    this.lastMatchCreateParams = params || null;
    assert.equal(this.row.nakama_match_id, params.tournamentStartToken);
    // The authoritative matchInit commits the token -> runtime ID before matchCreate returns.
    this.row.nakama_match_id = `nm_${this.createdMatchCounter}`;
    return this.row.nakama_match_id;
  }

  storageWrite() {}
}

test('rpcStartTournamentMatch rolls back pre-claim when matchCreate fails', () => {
  CATEGORIES_CACHE_STORE.cache.value = null;
  CATEGORIES_CACHE_STORE.cache.expiresAt = 0;

  const nk = new MatchStartMockNakama({ throwOnMatchCreate: true, spectatorCount: 7 });
  const logger = createLogger();
  const ctx = { userId: 'u1' };

  assert.throws(() => {
    rpcStartTournamentMatch(ctx, logger, nk, JSON.stringify({ matchId: 'tm1' }));
  }, /matchCreate failed/);

  assert.equal(nk.row.status, 'ready');
  assert.equal(nk.row.nakama_match_id, null);
  assert.equal(nk.row.started_at, null);
  assert.equal(nk.row.spectator_count, 0);
});

test('a managed start racing an active claim queues both players until the same runtime is visible', () => {
  const nk = new MatchStartMockNakama({
    status: 'in_progress', nakamaMatchId: '__starting__:tm1:pending', startedAt: new Date().toISOString(),
  });
  nk.row.operations_enabled = true;
  nk.row.operations_state = 'in_progress';
  const start = userId => JSON.parse(rpcStartTournamentMatch({ userId }, createLogger(), nk, JSON.stringify({ matchId: 'tm1' })));
  const queued = { queued: true, matchId: null, tournamentMatchId: 'tm1' };
  nk.locks.add('tournament_match_start:tm1');
  assert.deepEqual(start('u1'), queued);
  nk.locks.clear();
  assert.deepEqual(start('u2'), queued);
  assert.throws(() => start('outsider'), /not a participant/);
  nk.row.operations_state = 'held';
  assert.throws(() => start('u1'), /unavailable: held/);
  nk.row.operations_state = 'in_progress';
  nk.row.nakama_match_id = 'nm_official';
  assert.equal(start('u1').matchId, 'nm_official');
  assert.equal(start('u2').matchId, 'nm_official');
  assert.equal(nk.createdMatchCounter, 0);
  assert.equal(nk.locks.size, 0);
});

test('rpcStartTournamentMatch recovers stale in-progress start token and launches match', () => {
  CATEGORIES_CACHE_STORE.cache.value = null;
  CATEGORIES_CACHE_STORE.cache.expiresAt = 0;

  const staleStartedAt = new Date(Date.now() - 3 * 60 * 1000).toISOString();
  const nk = new MatchStartMockNakama({
    status: 'in_progress',
    nakamaMatchId: '__starting__:tm1:stale',
    startedAt: staleStartedAt,
    spectatorCount: 9,
  });
  const logger = createLogger();
  const ctx = { userId: 'u1' };

  const raw = rpcStartTournamentMatch(ctx, logger, nk, JSON.stringify({ matchId: 'tm1' }));
  const payload = JSON.parse(raw);

  assert.equal(payload.alreadyInProgress, false);
  assert.equal(payload.matchId, 'nm_1');
  assert.equal(nk.row.status, 'in_progress');
  assert.equal(nk.row.nakama_match_id, 'nm_1');
  assert.equal(nk.row.spectator_count, 0);
});

test('rpcStartTournamentMatch returns existing live match without recreating', () => {
  CATEGORIES_CACHE_STORE.cache.value = null;
  CATEGORIES_CACHE_STORE.cache.expiresAt = 0;

  const nk = new MatchStartMockNakama({
    status: 'in_progress',
    nakamaMatchId: 'nm_existing',
    startedAt: new Date().toISOString(),
  });
  const logger = createLogger();
  const ctx = { userId: 'u1' };

  const raw = rpcStartTournamentMatch(ctx, logger, nk, JSON.stringify({ matchId: 'tm1' }));
  const payload = JSON.parse(raw);

  assert.equal(payload.alreadyInProgress, true);
  assert.equal(payload.matchId, 'nm_existing');
  assert.equal(nk.createdMatchCounter, 0);
});

test('rpcStartTournamentMatch requires both players ready for human-vs-human matches', () => {
  CATEGORIES_CACHE_STORE.cache.value = null;
  CATEGORIES_CACHE_STORE.cache.expiresAt = 0;

  const nk = new MatchStartMockNakama({
    readyPlayer1: false,
    readyPlayer2: false,
    player1Id: 'u1',
    player2Id: 'u2',
    player1IsBot: false,
    player2IsBot: false,
  });
  const logger = createLogger();
  const ctx = { userId: 'u1' };

  assert.throws(() => {
    rpcStartTournamentMatch(ctx, logger, nk, JSON.stringify({ matchId: 'tm1' }));
  }, /Both players must be ready before starting the match/);
  assert.equal(nk.createdMatchCounter, 0);
  assert.equal(nk.row.status, 'ready');
});

test('rpcStartTournamentMatch refuses inactive tournament participants', () => {
  CATEGORIES_CACHE_STORE.cache.value = null;
  CATEGORIES_CACHE_STORE.cache.expiresAt = 0;

  const nk = new MatchStartMockNakama({
    player1Status: 'forfeited',
    player1Id: 'u1',
    player2Id: null,
    player2IsBot: true,
  });
  const logger = createLogger();
  const ctx = { userId: 'u1' };

  assert.throws(() => {
    rpcStartTournamentMatch(ctx, logger, nk, JSON.stringify({ matchId: 'tm1' }));
  }, /inactive tournament participant/);
  assert.equal(nk.createdMatchCounter, 0);
  assert.equal(nk.row.status, 'ready');
});

test('rpcStartTournamentMatch starts bot-vs-human match without requiring both ready flags', () => {
  CATEGORIES_CACHE_STORE.cache.value = null;
  CATEGORIES_CACHE_STORE.cache.expiresAt = 0;

  const nk = new MatchStartMockNakama({
    readyPlayer1: true,
    readyPlayer2: false,
    player1Id: 'u1',
    player2Id: null,
    player1IsBot: false,
    player2IsBot: true,
    player2BotKey: 'atlas',
    player2BotName: 'Atlas Bot',
    botPolicy: { botMmr: 2345, difficulty: { minDelayMs: 250, maxDelayMs: 300 } },
  });
  const logger = createLogger();
  const ctx = { userId: 'u1' };

  const raw = rpcStartTournamentMatch(ctx, logger, nk, JSON.stringify({ matchId: 'tm1' }));
  const payload = JSON.parse(raw);

  assert.equal(payload.alreadyInProgress, false);
  assert.equal(payload.matchId, 'nm_1');
  assert.ok(nk.lastMatchCreateParams);
  assert.equal(nk.lastMatchCreateParams.bot, 'true');
  assert.equal(nk.lastMatchCreateParams.tournamentBotMmr, '2345');
  assert.equal(JSON.parse(nk.lastMatchCreateParams.botDifficultyProfile).minDelayMs, 250);
  assert.equal(nk.lastMatchCreateParams.tournamentPlayer2IsBot, 'true');
  assert.equal(nk.lastMatchCreateParams.player2, '');
  assert.match(nk.lastMatchCreateParams.botDisplayName, /^[A-Za-z]+(?: [A-Z]\.)? [A-Za-z]+$/);
  assert.equal(/bot/i.test(nk.lastMatchCreateParams.botDisplayName), false);
});

for (const [name, change, expectedError] of [
  ['participant forfeited while start waited', row => { row.player2_status = 'forfeited'; }, /inactive tournament participant/],
  ['event paused while start waited', row => { row.tournament_status = 'paused'; }, /paused|not in progress/],
  ['actor replaced while start waited', row => { row.player1_participant_id = 'p3'; row.player1_id = 'u3'; }, /no longer a participant|participants changed/],
]) {
  test(`rpcStartTournamentMatch revalidates ${name} after acquiring the start lock`, () => {
    const nk = new MatchStartMockNakama();
    nk.onAcquireLock = () => change(nk.row);
    assert.throws(() => rpcStartTournamentMatch(
      { userId: 'u1' }, createLogger(), nk, JSON.stringify({ matchId: 'tm1' })
    ), expectedError);
    assert.equal(nk.createdMatchCounter, 0);
    assert.equal(nk.row.nakama_match_id, null);
    assert.equal(nk.locks.size, 0, 'failed validation releases the start lock');
  });
}

test('rpcStartTournamentMatch allows reconnecting to an existing runtime during pause', () => {
  const nk = new MatchStartMockNakama({
    tournamentStatus: 'paused', status: 'in_progress', nakamaMatchId: 'nm_existing',
    startedAt: new Date().toISOString(),
  });
  const result = JSON.parse(rpcStartTournamentMatch(
    { userId: 'u1' }, createLogger(), nk, JSON.stringify({ matchId: 'tm1' })
  ));
  assert.equal(result.matchId, 'nm_existing');
  assert.equal(result.alreadyInProgress, true);
  assert.equal(nk.createdMatchCounter, 0);
});

for (const [name, change] of [
  ['pause', row => { row.tournament_status = 'paused'; }],
  ['human cancels readiness', row => { row.ready_player2 = false; }],
]) {
  test(`runtime claim rejects ${name} after the locked read`, () => {
    const nk = new MatchStartMockNakama();
    nk.onBeforeClaim = () => change(nk.row);
    assert.throws(() => rpcStartTournamentMatch(
      { userId: 'u1' }, createLogger(), nk, JSON.stringify({ matchId: 'tm1' })
    ), /Failed to claim/);
    assert.equal(nk.createdMatchCounter, 0);
    assert.equal(nk.row.status, 'ready');
    assert.equal(nk.row.nakama_match_id, null);
    assert.equal(nk.locks.size, 0);
  });
}

test('a lost start acknowledgement can be retried without allocating a second runtime', () => {
  const nk = new MatchStartMockNakama();
  const create = nk.matchCreate.bind(nk);
  nk.matchCreate = (module, params) => {
    create(module, params);
    throw new Error('Lost acknowledgement');
  };
  nk.matchGet = id => id === 'nm_1' ? {matchId: id} : null;
  const start = () => rpcStartTournamentMatch({userId:'u1'}, createLogger(), nk, JSON.stringify({matchId:'tm1'}));
  assert.throws(start, /Lost acknowledgement/);
  const recovered = JSON.parse(start());
  assert.equal(recovered.matchId, 'nm_1');
  assert.equal(recovered.alreadyInProgress, true);
  assert.equal(nk.createdMatchCounter, 1);
});

test('a direct Play against a bot persists a queued start when both slots are occupied', () => {
  const nk = new MatchStartMockNakama({readyPlayer1:false,readyPlayer2:false,player2IsBot:true,player2Id:null});
  nk.locks.add('tournament_start_slot:0');
  nk.locks.add('tournament_start_slot:1');
  const reply=JSON.parse(rpcStartTournamentMatch({userId:'u1'},createLogger(),nk,JSON.stringify({matchId:'tm1'})));
  assert.deepEqual(reply,{queued:true,matchId:null,tournamentMatchId:'tm1'});
  assert.deepEqual([nk.row.ready_player1,nk.row.ready_player2],[true,true]);
  assert.equal(nk.createdMatchCounter,0);
});
