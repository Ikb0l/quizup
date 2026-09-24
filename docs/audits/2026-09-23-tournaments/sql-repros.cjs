/* PASS means a defect is reproduced, except the explicitly named safety control.
 * Requires a DISPOSABLE database containing the application's schema only.
 * Never run against an application database. See README.md for setup.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const root = path.resolve(__dirname, '../../..');
const { Client } = require(path.join(root, 'server/node_modules/pg'));
const { autoReportTournamentResult } = require(path.join(root, 'server/build/main/tournament-advance'));
const logger = { info() {}, warn() {}, error() {}, debug() {} };
const source = fs.readFileSync(path.join(root, 'server/src/features/tournaments.ts'), 'utf8');
const url = process.env.TOURNAMENT_AUDIT_DATABASE_URL;
if (process.env.TOURNAMENT_AUDIT_DISPOSABLE !== '1' || !url) throw Error('Explicit disposable database opt-in is required');
const sqlOf = (pattern) => { const found = source.match(pattern); assert.ok(found); return found[1]; };
test('PostgreSQL with the actual application schema', async t => {
  const db = new Client({ connectionString: url });
  await db.connect();
  const u1 = randomUUID(), u2 = randomUUID(), category = `audit_${Date.now()}`;
  await db.query(`INSERT INTO users(id,username) VALUES($1,$3),($2,$4)`, [u1,u2,`audit_${u1}`,`audit_${u2}`]);
  await db.query(`INSERT INTO categories(category_key,name) VALUES($1,'Audit fixture')`, [category]);
  await db.query(`INSERT INTO questions(category,difficulty,question_text,options,correct_index) VALUES($1,'easy','Fixture question?','["A","B"]',0)`, [category]);
  async function fixture(status = 'in_progress') {
    const id = randomUUID(), p1 = randomUUID(), p2 = randomUUID(), match = randomUUID();
    await db.query(`INSERT INTO tournaments(id,name,format,bracket_size,category,question_count,registration_start,registration_end,tournament_start,status,created_by,total_rounds)
      VALUES($1,'Disposable audit','single_elimination',8,$2,1,NOW()-INTERVAL '2 hours',NOW()+INTERVAL '1 hour',NOW()+INTERVAL '2 hours',$3,$4,3)`, [id,category,status,u1]);
    await db.query(`INSERT INTO tournament_participants(id,tournament_id,user_id,mmr_at_registration,status,seed_number)
      VALUES($1,$3,$4,1000,'active',1),($2,$3,$5,1000,'active',2)`, [p1,p2,id,u1,u2]);
    await db.query(`INSERT INTO tournament_matches(id,tournament_id,round_number,match_number,player1_participant_id,player2_participant_id,status,best_of)
      VALUES($1,$2,1,1,$3,$4,'in_progress',1)`, [match,id,p1,p2]);
    return { id,p1,p2,match };
  }
  try {
    await t.test('T01: history FK rejects final deletion after matches and participants are already committed away', async () => {
      const f = await fixture('completed');
      await db.query(`INSERT INTO match_history(match_id,category,player1_id,player2_id,player1_score,player2_score,
        player1_mmr_before,player2_mmr_before,player1_mmr_after,player2_mmr_after,questions_data,duration_seconds,tournament_id)
        VALUES($1,$2,$3,$4,10,0,1000,1000,1000,1000,'[]',60,$5)`, [f.match,category,u1,u2,f.id]);
      const section = source.slice(source.indexOf('export function rpcAdminDeleteTournament('), source.indexOf('export function rpcAdminPauseTournament('));
      const statements = [...section.matchAll(/nk\.sqlExec\(`([^`]+)`/g)].map(m => m[1]);
      assert.equal(statements.length, 3);
      await db.query(statements[0], [f.id]);
      await db.query(statements[1], [f.id]);
      await assert.rejects(db.query(statements[2], [f.id]), e => e.code === '23503' && e.constraint === 'match_history_tournament_id_fkey');
      assert.equal((await db.query(`SELECT id FROM tournaments WHERE id=$1`, [f.id])).rowCount, 1);
      assert.equal((await db.query(`SELECT id FROM tournament_matches WHERE tournament_id=$1`, [f.id])).rowCount, 0);
      assert.equal((await db.query(`SELECT id FROM tournament_participants WHERE tournament_id=$1`, [f.id])).rowCount, 0);
    });
    await t.test('T12: simultaneous seed changes assign the same seed to two participants', async () => {
      const f = await fixture('registration');
      const statement = sqlOf(/nk\.sqlExec\(\s*`(UPDATE tournament_participants\s+SET seed_number = \$1[\s\S]+?)`/);
      const other = new Client({ connectionString: url }); await other.connect();
      try {
        await db.query('BEGIN'); await other.query('BEGIN');
        assert.equal((await db.query(statement,[3,f.p1,f.id])).rowCount,1);
        assert.equal((await other.query(statement,[3,f.p2,f.id])).rowCount,1);
        await db.query('COMMIT'); await other.query('COMMIT');
        assert.equal((await db.query(`SELECT id FROM tournament_participants WHERE tournament_id=$1 AND seed_number=3`,[f.id])).rowCount,2);
      } finally { await db.query('ROLLBACK'); await other.query('ROLLBACK'); await other.end(); }
    });
    await t.test('T05: accepted result overwrites disqualification with eliminated', async () => {
      const f = await fixture();
      await db.query(`UPDATE tournament_participants SET status='disqualified' WHERE id=$1`, [f.p2]);
      let statement;
      autoReportTournamentResult({ sqlQuery(sql,params) {
        if (sql.includes('WITH event_state AS MATERIALIZED')) { statement={text:sql,values:params}; return []; }
        return [{ id:f.match,tournament_id:f.id,player1_participant_id:f.p1,player2_participant_id:f.p2,
          player1_id:u1,player2_id:u2,status:'in_progress',tournament_status:'in_progress',best_of:1,
          format:'single_elimination',bracket_type:'winners',round_number:1,total_rounds:3 }];
      } },logger,f.match,u1,0,0,false,true);
      assert.ok(statement); assert.equal((await db.query(statement)).rowCount,1);
      assert.equal((await db.query(`SELECT status FROM tournament_participants WHERE id=$1`,[f.p2])).rows[0].status,'eliminated');
    });
    await t.test('T06: finalization assigns second place to a disqualified entrant', async () => {
      const f = await fixture();
      await db.query(`UPDATE tournament_participants SET status='disqualified' WHERE id=$1`, [f.p2]);
      await db.query(`SELECT * FROM begin_tournament_finalization($1,$2)`,[f.id,f.p1]);
      const p = (await db.query(`SELECT status,final_placement FROM tournament_participants WHERE id=$1`,[f.p2])).rows[0];
      assert.deepEqual(p,{ status:'disqualified', final_placement:2 });
    });
    await t.test('Safety control: withdrawal after draw assignment is rejected by the actual FK/NOT NULL constraints', async () => {
      const f = await fixture();
      const statement = sqlOf(/var deleteResult = nk\.sqlQuery\(\s*`([\s\S]+?)`/);
      await assert.rejects(db.query(statement,[f.id,u1]),e => e.code === '23502');
      assert.equal((await db.query(`SELECT id FROM tournament_participants WHERE id=$1`,[f.p1])).rowCount,1);
      assert.equal((await db.query(`SELECT tournament_id FROM tournament_matches WHERE id=$1`,[f.match])).rows[0].tournament_id,f.id);
    });
  } finally { await db.end(); }
});
