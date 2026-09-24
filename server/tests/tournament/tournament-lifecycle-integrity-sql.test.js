const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');

const enabled = process.env.TOURNAMENT_SQL_TESTS === '1' && !!process.env.TOURNAMENT_TEST_DATABASE_URL;

async function fixture(client, status = 'registration', seeding = 'manual', count = 3) {
  const event = randomUUID();
  const participants = Array.from({ length: count }, () => randomUUID());
  // The disposable schema has no content bank or Nakama users. Skip fixture
  // triggers only while constructing synthetic rows; test calls run normally.
  await client.query('SET LOCAL session_replication_role = replica');
  await client.query(`INSERT INTO tournaments
    (id,name,format,bracket_size,registration_start,registration_end,tournament_start,created_by,status,seeding_mode)
    VALUES($1,'Lifecycle fixture','single_elimination',8,now()-interval '1 hour',now()+interval '1 hour',
           now()+interval '2 hours',$2,$3,$4)`, [event, randomUUID(), status, seeding]);
  for (const id of participants) {
    await client.query(`INSERT INTO tournament_participants(id,tournament_id,user_id,mmr_at_registration,status)
      VALUES($1,$2,$3,1000,'registered')`, [id, event, randomUUID()]);
  }
  await client.query('SET LOCAL session_replication_role = origin');
  return { event, participants };
}

test('tournament lifecycle SQL preserves history, serializes seeds, and ranks DQ entrants safely',
  { skip: !enabled }, async (t) => {
    const pool = new Pool({ connectionString: process.env.TOURNAMENT_TEST_DATABASE_URL, max: 3 });
    try {
      await t.test('linked history blocks deletion without removing matches or participants; retry deletes all', async () => {
        const c = await pool.connect();
        try {
          await c.query('BEGIN');
          const f = await fixture(c);
          await c.query(`INSERT INTO tournament_matches(tournament_id,round_number,match_number,status)
            VALUES($1,1,1,'ready')`, [f.event]);
          await c.query('SET LOCAL session_replication_role = replica');
          const history = randomUUID();
          await c.query(`INSERT INTO match_history
            (id,match_id,category,player1_id,player2_id,player1_score,player2_score,
             player1_mmr_before,player2_mmr_before,player1_mmr_after,player2_mmr_after,
             questions_data,duration_seconds,tournament_id)
            VALUES($1,$2,'fixture',$3,$4,1,0,1000,1000,1010,990,'[]',60,$5)`,
          [history, randomUUID(), randomUUID(), randomUUID(), f.event]);
          await c.query('SET LOCAL session_replication_role = origin');
          await c.query('SAVEPOINT blocked_delete');
          await assert.rejects(c.query('SELECT * FROM delete_unplayed_tournament($1)', [f.event]), /played or rewarded history/);
          await c.query('ROLLBACK TO SAVEPOINT blocked_delete');
          const kept = await c.query(`SELECT
            (SELECT count(*)::int FROM tournaments WHERE id=$1) event,
            (SELECT count(*)::int FROM tournament_participants WHERE tournament_id=$1) participants,
            (SELECT count(*)::int FROM tournament_matches WHERE tournament_id=$1) matches`, [f.event]);
          assert.deepEqual(kept.rows[0], { event: 1, participants: 3, matches: 1 });
          await c.query('DELETE FROM match_history WHERE id=$1', [history]);
          const deleted = await c.query('SELECT * FROM delete_unplayed_tournament($1)', [f.event]);
          assert.equal(deleted.rows[0].name, 'Lifecycle fixture');
          const after = await c.query(`SELECT
            (SELECT count(*)::int FROM tournaments WHERE id=$1) event,
            (SELECT count(*)::int FROM tournament_participants WHERE tournament_id=$1) participants,
            (SELECT count(*)::int FROM tournament_matches WHERE tournament_id=$1) matches`, [f.event]);
          assert.deepEqual(after.rows[0], { event: 0, participants: 0, matches: 0 });
          await c.query('ROLLBACK');
        } finally { await c.query('ROLLBACK').catch(() => {}); c.release(); }
      });

      await t.test('paused runtime and concurrent start prevent deletion', async () => {
        const c = await pool.connect();
        try {
          await c.query('BEGIN');
          const paused = await fixture(c, 'paused');
          await c.query(`INSERT INTO tournament_matches(tournament_id,round_number,match_number,status,nakama_match_id)
            VALUES($1,1,1,'in_progress','runtime')`, [paused.event]);
          await c.query('SAVEPOINT paused_delete');
          await assert.rejects(c.query('SELECT * FROM delete_unplayed_tournament($1)', [paused.event]), /Only an unplayed/);
          await c.query('ROLLBACK TO SAVEPOINT paused_delete');
          assert.equal((await c.query('SELECT count(*)::int n FROM tournament_matches WHERE tournament_id=$1', [paused.event])).rows[0].n, 1);
          await c.query('ROLLBACK');
        } finally { await c.query('ROLLBACK').catch(() => {}); c.release(); }

        const a = await pool.connect(); const b = await pool.connect();
        let event;
        try {
          await a.query('BEGIN');
          ({ event } = await fixture(a));
          await a.query('COMMIT');
          await a.query('BEGIN');
          await a.query('SELECT id FROM tournaments WHERE id=$1 FOR UPDATE', [event]);
          await b.query('BEGIN');
          const deletion = b.query('SELECT * FROM delete_unplayed_tournament($1)', [event]);
          await a.query('SET LOCAL session_replication_role = replica');
          await a.query("UPDATE tournaments SET status='in_progress' WHERE id=$1", [event]);
          await a.query('SET LOCAL session_replication_role = origin');
          await a.query('COMMIT');
          await assert.rejects(deletion, /Only an unplayed/);
          await b.query('ROLLBACK');
          assert.equal((await a.query('SELECT status FROM tournaments WHERE id=$1', [event])).rows[0].status, 'in_progress');
        } finally {
          await a.query('ROLLBACK').catch(() => {});
          await b.query('ROLLBACK').catch(() => {});
          if (event) {
            await a.query('DELETE FROM tournament_participants WHERE tournament_id=$1', [event]);
            await a.query('DELETE FROM tournaments WHERE id=$1', [event]);
          }
          a.release(); b.release();
        }
      });

      await t.test('conflicting assignments cannot share a seed; shuffle and stale start are safe', async () => {
        const a = await pool.connect(); const b = await pool.connect();
        let f;
        try {
          await a.query('BEGIN');
          f = await fixture(a, 'registration', 'random_opening_round');
          await a.query('COMMIT');
          await a.query('BEGIN');
          await a.query('SELECT * FROM assign_tournament_seed($1,$2,3)', [f.event, f.participants[0]]);
          await b.query('BEGIN');
          const competing = b.query('SELECT * FROM assign_tournament_seed($1,$2,3)', [f.event, f.participants[1]]);
          await a.query('COMMIT');
          await assert.rejects(competing, /already assigned/);
          await b.query('ROLLBACK');
          await a.query('SELECT * FROM assign_tournament_seed($1,$2,1)', [f.event, f.participants[0]]);
          await a.query('SELECT * FROM assign_tournament_seed($1,$2,2)', [f.event, f.participants[1]]);
          const swap = [
            { id: f.participants[0], seed_number: 2 },
            { id: f.participants[1], seed_number: 1 },
            { id: f.participants[2], seed_number: 3 },
          ];
          assert.equal((await a.query('SELECT * FROM shuffle_tournament_seeds($1,$2::jsonb)', [f.event, JSON.stringify(swap)])).rows[0].shuffled_count, 3);
          const snapshot = swap.map((p, i) => ({ ...p, expected_seed_number: i === 2 ? null : p.seed_number }));
          await a.query('SELECT * FROM assign_tournament_seed($1,$2,4)', [f.event, f.participants[2]]);
          await a.query('BEGIN');
          await a.query('SAVEPOINT stale_start');
          await assert.rejects(a.query('SELECT initialize_tournament_bracket($1,$2::jsonb,$3::jsonb)',
            [f.event, JSON.stringify(snapshot), JSON.stringify([{ round_number: 1, match_number: 1, bracket_type: 'winners', status: 'ready', best_of: 1 }])]),
          /entrants or seeds changed/);
          await a.query('ROLLBACK TO SAVEPOINT stale_start');
          assert.equal((await a.query('SELECT count(*)::int n FROM tournament_matches WHERE tournament_id=$1', [f.event])).rows[0].n, 0);
          await a.query('ROLLBACK');
        } finally {
          await a.query('ROLLBACK').catch(() => {});
          await b.query('ROLLBACK').catch(() => {});
          if (f) {
            await a.query('DELETE FROM tournament_participants WHERE tournament_id=$1', [f.event]);
            await a.query('DELETE FROM tournaments WHERE id=$1', [f.event]);
          }
          a.release(); b.release();
        }
      });

      await t.test('finalization leaves DQ unplaced and retains forfeit status', async () => {
        const c = await pool.connect();
        try {
          await c.query('BEGIN');
          const f = await fixture(c, 'in_progress');
          await c.query("UPDATE tournament_participants SET status='winner' WHERE id=$1", [f.participants[0]]);
          await c.query("UPDATE tournament_participants SET status='disqualified',final_placement=2 WHERE id=$1", [f.participants[1]]);
          await c.query("UPDATE tournament_participants SET status='forfeited' WHERE id=$1", [f.participants[2]]);
          await c.query('SELECT * FROM begin_tournament_finalization($1,NULL)', [f.event]);
          const rows = (await c.query('SELECT id,status,final_placement FROM tournament_participants WHERE tournament_id=$1', [f.event])).rows;
          const byId = Object.fromEntries(rows.map(r => [r.id, r]));
          assert.equal(byId[f.participants[0]].final_placement, 1);
          assert.equal(byId[f.participants[1]].status, 'disqualified');
          assert.equal(byId[f.participants[1]].final_placement, null);
          assert.equal(byId[f.participants[2]].status, 'forfeited');
          assert.equal(byId[f.participants[2]].final_placement, 2);
          await c.query('ROLLBACK');
        } finally { await c.query('ROLLBACK').catch(() => {}); c.release(); }
      });

      await t.test('full bracket accepts a replacement bot while retaining removed history and rejects an extra slot', async () => {
        const c = await pool.connect();
        try {
          await c.query('BEGIN');
          const f = await fixture(c, 'in_progress', 'manual', 8);
          for (let i = 0; i < 8; i++) {
            await c.query("UPDATE tournament_participants SET seed_number=$1,status='active' WHERE id=$2", [i + 1, f.participants[i]]);
          }
          assert.equal((await c.query('SELECT registered_count FROM tournaments WHERE id=$1', [f.event])).rows[0].registered_count, 8);
          await c.query("UPDATE tournament_participants SET status='disqualified' WHERE id=$1", [f.participants[0]]);
          assert.equal((await c.query('SELECT registered_count FROM tournaments WHERE id=$1', [f.event])).rows[0].registered_count, 7);
          const botProfile = randomUUID();
          await c.query('INSERT INTO tournament_bot_profiles(id,bot_key,display_name) VALUES($1,$2,$3)',
            [botProfile, `qa_${botProfile.replaceAll('-', '')}`, 'Test bot']);
          const replacement = randomUUID();
          await c.query(`INSERT INTO tournament_participants
            (id,tournament_id,user_id,seed_number,mmr_at_registration,status,is_bot,bot_profile_id)
            VALUES($1,$2,NULL,1,1000,'active',true,$3)`, [replacement, f.event, botProfile]);
          const after = (await c.query(`SELECT t.registered_count,
            (SELECT count(*)::int FROM tournament_participants WHERE tournament_id=$1) AS history_rows
            FROM tournaments t WHERE t.id=$1`, [f.event])).rows[0];
          assert.deepEqual(after, { registered_count: 8, history_rows: 9 });
          await c.query('SAVEPOINT extra_slot');
          await assert.rejects(c.query(`INSERT INTO tournament_participants
            (tournament_id,user_id,seed_number,mmr_at_registration,status,is_bot,bot_profile_id)
            VALUES($1,NULL,9,1000,'active',true,$2)`, [f.event, botProfile]), /registered_count_capacity/);
          await c.query('ROLLBACK TO SAVEPOINT extra_slot');
          await c.query('ROLLBACK');
        } finally { await c.query('ROLLBACK').catch(() => {}); c.release(); }
      });
    } finally { await pool.end(); }
  });
