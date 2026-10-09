const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { autoForfeitNoShowMatches } = require('../../build/features/tournament-experience.js');

// Opt-in: uses transaction-local tables that shadow the application tables.
// No live tournament rows are changed. The normal suite needs no Docker daemon.
const enabled = process.env.TOURNAMENT_SQL_TESTS === '1';
const ids = {
  tournament: '00000000-0000-4000-8000-000000000001',
  match: '00000000-0000-4000-8000-000000000002',
  p1: '00000000-0000-4000-8000-000000000003',
  p2: '00000000-0000-4000-8000-000000000004',
  p3: '00000000-0000-4000-8000-000000000005',
};

function executeSql(sql) {
  const options={input:sql,encoding:'utf8',timeout:15000};
  if(process.env.TOURNAMENT_TEST_DATABASE_URL) {
    const target=new URL(process.env.TOURNAMENT_TEST_DATABASE_URL);
    return execFileSync('psql',['-X','-qAt','-v','ON_ERROR_STOP=1'],{...options,env:{...process.env,PGHOST:target.hostname,PGPORT:target.port || '5432',PGUSER:decodeURIComponent(target.username),PGPASSWORD:decodeURIComponent(target.password),PGDATABASE:decodeURIComponent(target.pathname.slice(1))}});
  }
  return execFileSync('docker',['exec','-i','-e','PGPORT='+(process.env.TOURNAMENT_TEST_PGPORT || '5432'),process.env.TOURNAMENT_TEST_POSTGRES_CONTAINER || 'beneficial-knowledge-wsl-postgres','sh','-c','exec psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -X -qAt -v ON_ERROR_STOP=1'],options);
}
const timestamp = '2026-06-13T00:00:00.123456Z';
function quote(value) {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'boolean' || typeof value === 'number') return String(value);
  return "'" + String(value).replaceAll("'", "''") + "'";
}
function captureClaim(bothAbsent) {
  let claim;
  const nk = {
    sqlExec: () => ({ rowsAffected: 1 }),
    sqlQuery(sql, params = []) {
      if (sql.includes('SELECT tournament_operations_maintenance(')) return [{result:{}}];
      if (sql.includes('INSERT INTO runtime_locks')) return [{ owner: params[1] }];
      if (sql.includes('UPDATE tournament_participants tp')) { claim = { sql, params }; return []; }
      if (sql.includes('SELECT tm.id as match_id') && sql.includes("INTERVAL '60 seconds'")) {
        return [{
          match_id: ids.match, tournament_id: ids.tournament,
          player1_participant_id: ids.p1, player2_participant_id: ids.p2,
          player1_is_bot: false, player2_is_bot: false,
          ready_player1: !bothAbsent, ready_player2: false,
          ready_at: timestamp, series_game_count: 1,
        }];
      }
      return [];
    },
  };
  const logger = { info() {}, warn() {}, debug() {}, error(message) { throw new Error(message); } };
  autoForfeitNoShowMatches(nk, logger);
  assert.ok(claim, 'maintenance reached its atomic no-show claim');
  return claim;
}
const scenarios = [
  ['one absent', '', false, ['active', 'forfeited']],
  ['both absent', '', true, ['forfeited', 'forfeited']],
  ['opponent readied', 'UPDATE tournament_matches SET ready_player2=true;', false, ['active', 'active']],
  ['runtime started', "UPDATE tournament_matches SET status='in_progress';", false, ['active', 'active']],
  ['paused event', "UPDATE tournaments SET status='paused';", false, ['active', 'active']],
  ['cancelled ready window', 'UPDATE tournament_matches SET ready_at=NULL;', false, ['active', 'active']],
  ['later series game', 'UPDATE tournament_matches SET series_game_count=4;', false, ['active', 'active']],
  ['renewed ready window', "UPDATE tournament_matches SET ready_at=ready_at+INTERVAL '1 minute';", false, ['active', 'active']],
  ['replaced assignment', `UPDATE tournament_matches SET player2_participant_id='${ids.p3}';`, false, ['active', 'active']],
];
for (const [name, change, bothAbsent, statuses] of scenarios) {
  test(`PostgreSQL no-show claim: ${name}`, { skip: !enabled }, () => {
    const claim = captureClaim(bothAbsent);
    const execution = `EXECUTE no_show_claim (${claim.params.map(quote).join(', ')});`;
    const sql = `
      BEGIN;
      CREATE TEMP TABLE tournaments (id uuid PRIMARY KEY, status text);
      CREATE TEMP TABLE tournament_matches (
        id uuid PRIMARY KEY, tournament_id uuid, status text, ready_at timestamptz,
        series_game_count int, ready_player1 boolean, ready_player2 boolean,
        player1_participant_id uuid, player2_participant_id uuid
      );
      CREATE TEMP TABLE tournament_participants (
        id uuid PRIMARY KEY, tournament_id uuid, status text, eliminated_at timestamptz, is_bot boolean
      );
      INSERT INTO tournaments VALUES ('${ids.tournament}', 'in_progress');
      INSERT INTO tournament_matches VALUES (
        '${ids.match}', '${ids.tournament}', 'ready', '${timestamp}', 1,
        ${!bothAbsent}, false, '${ids.p1}', '${ids.p2}'
      );
      INSERT INTO tournament_participants VALUES
        ('${ids.p1}', '${ids.tournament}', 'active', NULL, false),
        ('${ids.p2}', '${ids.tournament}', 'active', NULL, false);
      PREPARE no_show_claim AS ${claim.sql};
      ${change}
      ${execution}
      ${execution}
      SELECT json_agg(status ORDER BY id) FROM tournament_participants;
      ROLLBACK;
    `;
    const output = executeSql(sql).trim().split('\n');
    assert.deepEqual(JSON.parse(output.at(-1)), statuses);
    assert.equal(output.length - 1, statuses.filter(status => status === 'forfeited').length,
      'the second claim returns no rows and cannot duplicate effects');
  });
}

function captureStartClaim() {
  const { startTournamentRuntimeMatch } = require('../../build/main/tournament-match-start.js');
  let claim;
  const row = {
    id: ids.match, tournament_id: ids.tournament, status: 'ready', nakama_match_id: null,
    player1_participant_id: ids.p1, player2_participant_id: ids.p2,
    player1_id: 'user1', player2_id: 'user2', player1_status: 'active', player2_status: 'active',
    player1_is_bot: false, player2_is_bot: false, ready_player1: true, ready_player2: true,
    tournament_status: 'in_progress', tournament_category: 'science', question_count: 3,
    bot_policy: { enabled: false },
  };
  const nk = {
    sqlQuery(sql, params = []) {
      if (sql.includes('INSERT INTO runtime_locks')) return [{ owner: params[1] }];
      if (sql.includes('FROM tournament_matches tm') && sql.includes('JOIN tournaments t')) return [{ ...row }];
      if (sql.includes('FROM categories') && sql.includes('WHERE is_active = true')) {
        return [{ id: 'cat1', category_key: 'science', name: 'Science', parent_id: null, is_active: true }];
      }
      return [];
    },
    sqlExec(sql, params = []) {
      if (sql.includes("status = 'in_progress'") && sql.includes('nakama_match_id IS NULL')) {
        claim = { sql, params };
        return { rowsAffected: 0 };
      }
      return { rowsAffected: 1 };
    },
    storageRead: () => [],
  };
  const logger = { info() {}, warn() {}, debug() {}, error() {} };
  assert.throws(() => startTournamentRuntimeMatch(nk, logger, ids.match, {
    actorUserId: 'user1', requireParticipantUser: true,
  }), /Failed to claim/);
  assert.ok(claim, 'runtime creation reached its atomic start claim');
  return claim;
}

for (const [name, change, expectedStatus] of [
  ['both humans ready', '', 'in_progress'],
  ['pause after locked read', "UPDATE tournaments SET status='paused';", 'ready'],
  ['cancel after locked read', 'UPDATE tournament_matches SET ready_player2=false;', 'ready'],
  ['forfeit after locked read', `UPDATE tournament_participants SET status='forfeited' WHERE id='${ids.p2}';`, 'ready'],
  ['replace after locked read', `UPDATE tournament_matches SET player2_participant_id='${ids.p3}';`, 'ready'],
]) {
  test(`PostgreSQL runtime start claim: ${name}`, { skip: !enabled }, () => {
    const claim = captureStartClaim();
    const sql = `
      BEGIN;
      CREATE TEMP TABLE tournaments (id uuid PRIMARY KEY, status text);
      CREATE TEMP TABLE tournament_matches (
        id uuid PRIMARY KEY, tournament_id uuid, status text, nakama_match_id text,
        started_at timestamptz, spectator_count int, last_activity_at timestamptz,
        ready_player1 boolean, ready_player2 boolean,
        player1_participant_id uuid, player2_participant_id uuid
      );
      CREATE TEMP TABLE tournament_participants (id uuid PRIMARY KEY, status text);
      INSERT INTO tournaments VALUES ('${ids.tournament}', 'in_progress');
      INSERT INTO tournament_matches VALUES (
        '${ids.match}', '${ids.tournament}', 'ready', NULL, NULL, 0, NULL,
        true, true, '${ids.p1}', '${ids.p2}'
      );
      INSERT INTO tournament_participants VALUES ('${ids.p1}', 'active'), ('${ids.p2}', 'active');
      PREPARE runtime_start_claim AS ${claim.sql};
      ${change}
      EXECUTE runtime_start_claim (${claim.params.map(quote).join(', ')});
      SELECT json_build_object('status', status, 'runtime', nakama_match_id) FROM tournament_matches;
      ROLLBACK;
    `;
    const output = executeSql(sql).trim();
    const result = JSON.parse(output);
    assert.equal(result.status, expectedStatus);
    assert.equal(result.runtime, expectedStatus === 'ready' ? null : claim.params[0]);
  });
}
