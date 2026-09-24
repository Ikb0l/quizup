const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Client } = require('pg');
const { autoReportTournamentResult } = require('../../build/main/tournament-advance.js');

const disposableUrl = process.env.TOURNAMENT_TEST_DATABASE_URL;
const enabled = process.env.TOURNAMENT_SQL_TESTS === '1' && Boolean(disposableUrl);
const logger = { info() {}, warn() {}, error() {}, debug() {} };

// Opt-in against a disposable copy of the application schema. All fixture
// writes run inside a transaction that is rolled back after each case.
test('accepted results preserve disciplinary status in both bracket formats',
  { skip: !enabled }, async (t) => {
    const db = new Client({ connectionString: disposableUrl });
    await db.connect();
    try {
      for (const format of ['single_elimination', 'double_elimination']) {
        for (const removedStatus of ['disqualified', 'forfeited']) {
          await t.test(`${format} ${removedStatus}`, async () => {
            await db.query('BEGIN');
            try {
              const eventId = randomUUID();
              const matchId = randomUUID();
              const winnerParticipantId = randomUUID();
              const removedParticipantId = randomUUID();
              const winnerUserId = randomUUID();
              const removedUserId = randomUUID();
              const category = `result_${randomUUID().slice(0, 8)}`;
              await db.query('INSERT INTO users(id,username) VALUES($1,$3),($2,$4)',
                [winnerUserId, removedUserId, `result_${winnerUserId}`, `result_${removedUserId}`]);
              await db.query("INSERT INTO categories(category_key,name) VALUES($1,'Result fixture')", [category]);
              // Synthetic result fixtures have no playable content bank.
              await db.query('SET LOCAL session_replication_role = replica');
              await db.query(`INSERT INTO tournaments
                (id,name,format,bracket_size,category,question_count,registration_start,registration_end,
                 tournament_start,status,created_by,total_rounds)
                VALUES($1,'Result acceptance fixture',$2,8,$3,1,NOW()-INTERVAL '2 hours',
                  NOW()+INTERVAL '1 hour',NOW()+INTERVAL '2 hours','in_progress',$4,3)`,
                [eventId, format, category, winnerUserId]);
              await db.query('SET LOCAL session_replication_role = origin');
              await db.query(`INSERT INTO tournament_participants
                (id,tournament_id,user_id,mmr_at_registration,status,seed_number)
                VALUES($1,$3,$4,1000,'active',1),($2,$3,$5,1000,'active',2)`,
                [winnerParticipantId, removedParticipantId, eventId, winnerUserId, removedUserId]);
              await db.query(`INSERT INTO tournament_matches
                (id,tournament_id,round_number,match_number,bracket_type,
                 player1_participant_id,player2_participant_id,status,best_of)
                VALUES($1,$2,1,1,'winners',$3,$4,'in_progress',1)`,
                [matchId, eventId, winnerParticipantId, removedParticipantId]);
              await db.query('UPDATE tournament_participants SET status=$1 WHERE id=$2',
                [removedStatus, removedParticipantId]);

              let acceptance;
              const applyAuditedResult = async (statement) => {
                const receipt = await db.query(
                  `SELECT execute_admin_mutation($1::uuid,NULL,$2::uuid,1,$3,$4,$5::jsonb,true,NULL) AS result`,
                  [winnerUserId, randomUUID(), 'report_tournament_match_result',
                    statement.text, JSON.stringify(statement.values)]);
                return Number(receipt.rows[0].result.rowsAffected);
              };
              const match = {
                id: matchId, tournament_id: eventId, round_number: 1, match_number: 1,
                player1_participant_id: winnerParticipantId,
                player2_participant_id: removedParticipantId,
                player1_id: winnerUserId, player2_id: removedUserId,
                player1_status: 'active', player2_status: removedStatus,
                status: 'in_progress', tournament_status: 'in_progress',
                best_of: 1, format, bracket_type: 'winners', total_rounds: 3,
              };
              // Simulate a runtime that read the participant before moderation.
              // The acceptance statement must recheck the winner under a row lock.
              match.player2_status = 'active';
              autoReportTournamentResult({ sqlQuery(sql, params) {
                if (sql.includes('WITH event_state AS MATERIALIZED')) {
                  acceptance = { text: sql, values: params };
                  return [];
                }
                return [match];
              } }, logger, matchId, removedUserId, 0, 9, false, true, true, undefined, 2);
              assert.ok(acceptance);
              assert.equal(await applyAuditedResult(acceptance), 0);
              assert.equal((await db.query('SELECT status FROM tournament_matches WHERE id=$1',
                [matchId])).rows[0].status, 'in_progress');

              match.player2_status = removedStatus;
              acceptance = null;
              autoReportTournamentResult({ sqlQuery(sql, params) {
                if (sql.includes('WITH event_state AS MATERIALIZED')) {
                  acceptance = { text: sql, values: params };
                  return [];
                }
                return [match];
              } }, logger, matchId, winnerUserId, 0, 0, false, true, true, undefined, 1);
              assert.ok(acceptance);
              assert.equal(await applyAuditedResult(acceptance), 1);
              const participant = (await db.query(
                'SELECT status, losses_count, matches_played FROM tournament_participants WHERE id=$1',
                [removedParticipantId])).rows[0];
              assert.equal(participant.status, removedStatus);
              assert.equal(Number(participant.matches_played), 1);
              assert.equal(Number(participant.losses_count), format === 'double_elimination' ? 1 : 0);
              const result = (await db.query(
                'SELECT status,winner_participant_id FROM tournament_matches WHERE id=$1', [matchId])).rows[0];
              assert.equal(result.status, 'completed');
              assert.equal(result.winner_participant_id, winnerParticipantId);
            } finally {
              await db.query('ROLLBACK');
            }
          });
        }
      }
      await t.test('audited bot result accepts integer score accounting', async () => {
        await db.query('BEGIN');
        try {
          const actor = randomUUID();
          const eventId = randomUUID();
          const matchId = randomUUID();
          const bot1 = randomUUID();
          const bot2 = randomUUID();
          const profile = randomUUID();
          const category = `bots_${randomUUID().slice(0, 8)}`;
          await db.query('INSERT INTO users(id,username) VALUES($1,$2)', [actor, `bot_actor_${actor}`]);
          await db.query("INSERT INTO categories(category_key,name) VALUES($1,'Bot result fixture')", [category]);
          await db.query('SET LOCAL session_replication_role = replica');
          await db.query(`INSERT INTO tournaments
            (id,name,format,bracket_size,category,question_count,registration_start,registration_end,
             tournament_start,status,created_by,total_rounds)
            VALUES($1,'Bot result fixture','single_elimination',8,$2,1,NOW()-INTERVAL '2 hours',
              NOW()+INTERVAL '1 hour',NOW()+INTERVAL '2 hours','in_progress',$3,3)`,
            [eventId, category, actor]);
          await db.query('SET LOCAL session_replication_role = origin');
          await db.query('INSERT INTO tournament_bot_profiles(id,bot_key,display_name) VALUES($1,$2,$3)',
            [profile, `test_${profile}`, 'Test Bot']);
          await db.query(`INSERT INTO tournament_participants
            (id,tournament_id,user_id,mmr_at_registration,status,seed_number,is_bot,bot_profile_id)
            VALUES($1,$3,NULL,1000,'active',1,true,$4),($2,$3,NULL,1000,'active',8,true,$4)`,
            [bot1, bot2, eventId, profile]);
          await db.query(`INSERT INTO tournament_matches
            (id,tournament_id,round_number,match_number,bracket_type,
             player1_participant_id,player2_participant_id,status,best_of)
            VALUES($1,$2,1,1,'winners',$3,$4,'ready',1)`,
            [matchId, eventId, bot1, bot2]);
          const match = {
            id: matchId, tournament_id: eventId, round_number: 1, match_number: 1,
            player1_participant_id: bot1, player2_participant_id: bot2,
            player1_id: null, player2_id: null,
            player1_status: 'active', player2_status: 'active',
            player1_is_bot: true, player2_is_bot: true,
            player1_seed: 1, player2_seed: 8,
            status: 'ready', tournament_status: 'in_progress',
            best_of: 1, format: 'single_elimination', bracket_type: 'winners', total_rounds: 3,
          };
          let acceptance;
          autoReportTournamentResult({ sqlQuery(sql, params) {
            if (sql.includes('WITH event_state AS MATERIALIZED')) {
              acceptance = { text: sql, values: params };
              return [];
            }
            return [match];
          } }, logger, matchId, null, 10, 5, false, true, true, undefined, 1);
          assert.ok(acceptance);
          const receipt = await db.query(
            `SELECT execute_admin_mutation($1::uuid,NULL,$2::uuid,1,'start_tournament',
              $3,$4::jsonb,true,NULL) AS result`,
            [actor, randomUUID(), acceptance.text, JSON.stringify(acceptance.values)]);
          assert.equal(Number(receipt.rows[0].result.rowsAffected), 1);
          const result = (await db.query(
            'SELECT winner_participant_id,player1_score,player2_score FROM tournament_matches WHERE id=$1',
            [matchId])).rows[0];
          assert.deepEqual(result, { winner_participant_id: bot1, player1_score: 10, player2_score: 5 });
          const scores = (await db.query(
            'SELECT id,total_score FROM tournament_participants WHERE id IN ($1,$2) ORDER BY seed_number',
            [bot1, bot2])).rows;
          assert.deepEqual(scores.map((row) => Number(row.total_score)), [10, 5]);
        } finally {
          await db.query('ROLLBACK');
        }
      });
    } finally {
      await db.end();
    }
  });
