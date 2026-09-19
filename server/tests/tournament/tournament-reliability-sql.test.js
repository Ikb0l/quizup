const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Client } = require('pg');
const { autoReportTournamentResult } = require('../../build/main/tournament-advance');
const { tournamentRuntimeMayExist } = require('../../build/main/tournament-runtime');
const logger = { info() {}, warn() {}, error() {}, debug() {} };
const databaseUrl = process.env.TOURNAMENT_TEST_DATABASE_URL;
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;

for (const [description,lookup,expected] of [
  ['occupied runtime', () => ({ size: 2 }), true],
  ['temporarily empty runtime', () => ({ size: 0 }), true],
  ['missing runtime', () => null, false],
  ['lookup outage', () => { throw Error('unavailable'); }, true],
]) test(`tournament liveness preserves ${description}`, () => {
  assert.equal(tournamentRuntimeMayExist({ matchGet: lookup }, logger, 'runtime'), expected);
});

test('stale database activity repairs only a missing runtime and fences the scanned owner', () => {
  const { repairStuckTournamentMatchStarts } = require('../../build/features/tournament-experience');
  for (const live of [true, false]) {
    let lookups=0; const resets=[];
    const nk={
      matchGet() { lookups++; return live ? { size: 2 } : null; },
      sqlQuery(sql) {
        return sql.includes('as stale_seconds') ? [{ id:'match',nakama_match_id:'runtime',last_activity_at:'2026-01-01T00:00:00Z',p1_status:'active',p2_status:'active' }] : [];
      },
      sqlExec(sql,params) { if(sql.includes('nakama_match_id = $2')) resets.push({sql,params}); return {rowsAffected:1}; },
    };
    repairStuckTournamentMatchStarts(nk,logger);
    assert.equal(lookups,1);
    assert.equal(resets.length,live ? 0 : 1);
    if(!live) { assert.match(resets[0].sql,/last_activity_at = \$3/); assert.equal(resets[0].params[1],'runtime'); }
  }
});

// The real SQL tests use a dedicated disposable schema, never application rows.
// Enable with a PostgreSQL connection string; no Docker or provider is required.
test('PostgreSQL tournament reliability boundaries', { skip: !databaseUrl }, async t => {
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  const schema = `tournament_reliability_${process.pid}`;
  await client.query(`CREATE SCHEMA ${schema}; SET search_path TO ${schema},public`);
  try {
    await client.query(`
      CREATE TABLE tournaments(id uuid PRIMARY KEY,status text,paused_at timestamptz,updated_at timestamptz DEFAULT NOW(),
        registration_start timestamptz DEFAULT NOW()-INTERVAL '1 hour',registration_end timestamptz DEFAULT NOW()+INTERVAL '1 hour',
        min_mmr integer DEFAULT 0,max_mmr integer DEFAULT 10000,bracket_size integer DEFAULT 2,
        completed_at timestamptz,winner_id uuid);
      CREATE TABLE tournament_participants(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),tournament_id uuid REFERENCES tournaments(id),
        user_id uuid,mmr_at_registration integer,status text DEFAULT 'registered',final_placement integer,
        total_score integer DEFAULT 0,matches_won integer DEFAULT 0,matches_played integer DEFAULT 0,losses_count integer DEFAULT 0,
        bracket_position text DEFAULT 'winners',eliminated_at timestamptz,elimination_round integer,is_bot boolean DEFAULT false,
        bot_influenced boolean DEFAULT false,UNIQUE(tournament_id,user_id));
      CREATE TABLE tournament_matches(id uuid PRIMARY KEY,tournament_id uuid REFERENCES tournaments(id),status text,
        nakama_match_id text,player1_participant_id uuid,player2_participant_id uuid,winner_participant_id uuid,
        player1_score integer,player2_score integer,series_wins_player1 integer DEFAULT 0,series_wins_player2 integer DEFAULT 0,
        series_game_count integer DEFAULT 0,ready_player1 boolean,ready_player2 boolean,ready_at timestamptz,
        started_at timestamptz,completed_at timestamptz,last_activity_at timestamptz,spectator_count integer,forfeit_reason text);
      CREATE TABLE tournament_waitlist(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),tournament_id uuid,user_id uuid,mmr_at_join integer,
        position integer,status text DEFAULT 'waiting',created_at timestamptz DEFAULT NOW(),promoted_at timestamptz,UNIQUE(tournament_id,user_id));
      CREATE TABLE tournament_reward_claims(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),tournament_id uuid,user_id uuid,
        reward_key text,reward_type text,UNIQUE(tournament_id,user_id,reward_key,reward_type));
      CREATE TABLE user_wallets(user_id uuid PRIMARY KEY,coins integer,lifetime_coins_earned integer,updated_at timestamptz);
      CREATE TABLE coin_transactions(user_id uuid,amount integer,balance_after integer,transaction_type text,reference_type text,reference_id text,description text);
      CREATE TABLE badges(id uuid PRIMARY KEY,badge_key text,is_active boolean);
      CREATE TABLE user_badges(user_id uuid,badge_id uuid,earned_from text,earned_metadata jsonb,UNIQUE(user_id,badge_id));
    `);
    await client.query(fs.readFileSync(path.join(__dirname,'../../migrations/071_tournament_reliability.sql'),'utf8'));
    await client.query(`CREATE TRIGGER promotion AFTER DELETE ON tournament_participants FOR EACH ROW EXECUTE FUNCTION promote_first_waitlisted()`);
    async function reset() {
      await client.query(`TRUNCATE tournaments,tournament_participants,tournament_matches,tournament_waitlist,tournament_reward_claims,user_wallets,coin_transactions CASCADE`);
      await client.query(`INSERT INTO tournaments(id,status) VALUES($1,'in_progress');`,[id(1)]);
      await client.query(`INSERT INTO tournament_participants(id,tournament_id,user_id,status) VALUES($1,$3,$1,'active'),($2,$3,$2,'active')`,[id(2),id(3),id(1)]);
      await client.query(`INSERT INTO tournament_matches(id,tournament_id,status,nakama_match_id,player1_participant_id,player2_participant_id,ready_at)
        VALUES($1,$2,'in_progress','runtime',$3,$4,NOW()-INTERVAL '30 seconds')`,[id(4),id(1),id(2),id(3)]);
    }
    function acceptedSql(winnerSlot=1) {
      let statement;
      autoReportTournamentResult({ sqlQuery(sql,params) {
        if(sql.includes('WITH event_state AS MATERIALIZED')) { statement={text:sql,values:params}; return []; }
        return [{ id:id(4),tournament_id:id(1),player1_participant_id:id(2),player2_participant_id:id(3),
          player1_id:id(2),player2_id:null,player2_is_bot:true,best_of:1,series_game_count:0,status:'in_progress',
          tournament_status:'in_progress',format:'single_elimination',round_number:1,total_rounds:1,player1_seed:1,player2_seed:2 }];
      } },logger,id(4),null,100,0,false,false,true,1,winnerSlot,'runtime');
      assert.ok(statement); return statement;
    }
    await t.test('result acceptance rolls back all accounting, deduplicates ordinal, fences stale runtimes, and respects bot winning slot',async()=>{
      await reset();
      await client.query(`CREATE FUNCTION fail_accounting() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected accounting failure'; END $$;
        CREATE TRIGGER fail_accounting BEFORE UPDATE ON tournament_participants FOR EACH ROW EXECUTE FUNCTION fail_accounting()`);
      const statement=acceptedSql(2);
      await assert.rejects(client.query(statement),/injected accounting/);
      assert.equal((await client.query(`SELECT series_game_count FROM tournament_matches`)).rows[0].series_game_count,0);
      await client.query(`DROP TRIGGER fail_accounting ON tournament_participants`);
      const stale={text:statement.text,values:[...statement.values]}; stale.values[14]='old-runtime';
      assert.equal((await client.query(stale)).rowCount,0);
      assert.equal((await client.query(statement)).rowCount,1);
      assert.equal((await client.query(statement)).rowCount,0);
      const participants=(await client.query(`SELECT id,total_score,matches_won,matches_played,status FROM tournament_participants ORDER BY id`)).rows;
      assert.deepEqual(participants.map(p=>[p.total_score,p.matches_won,p.matches_played,p.status]),[[100,0,1,'eliminated'],[0,1,1,'active']]);
      assert.equal((await client.query(`SELECT winner_participant_id FROM tournament_matches`)).rows[0].winner_participant_id,id(3));
    });
    await t.test('coin payout failure leaves no claim or credit; successful replay grants exactly once',async()=>{
      await reset();
      await client.query(`ALTER TABLE coin_transactions ADD CONSTRAINT reject_credit CHECK(amount<0)`);
      const grant={text:`SELECT grant_tournament_sql_reward($1,$2,'1st','coins',50,'')`,values:[id(1),id(2)]};
      await assert.rejects(client.query(grant),/reject_credit/);
      assert.equal((await client.query(`SELECT * FROM user_wallets`)).rowCount,0);
      assert.equal((await client.query(`SELECT * FROM tournament_reward_claims`)).rowCount,0);
      await client.query(`ALTER TABLE coin_transactions DROP CONSTRAINT reject_credit`);
      await client.query(grant); await client.query(grant);
      assert.equal((await client.query(`SELECT coins FROM user_wallets`)).rows[0].coins,50);
      assert.equal((await client.query(`SELECT * FROM coin_transactions`)).rowCount,1);
    });
    await t.test('resume preserves remaining time, including readiness created during pause',async()=>{
      await reset();
      await client.query(`UPDATE tournaments SET status='paused',paused_at=NOW()-INTERVAL '10 minutes';
        UPDATE tournament_matches SET status='ready',ready_at=NOW()-INTERVAL '10 minutes 30 seconds'`);
      await client.query(`SELECT * FROM resume_tournament($1)`,[id(1)]);
      const age=(await client.query(`SELECT EXTRACT(EPOCH FROM NOW()-ready_at)::float AS age FROM tournament_matches`)).rows[0].age;
      assert.ok(age>=30&&age<32);
      assert.equal((await client.query(`SELECT * FROM resume_tournament($1)`,[id(1)])).rowCount,0);
    });
    await t.test('cancellation atomically closes live matches, participants and waitlist, and rejects late results',async()=>{
      await reset();
      await client.query(`INSERT INTO tournament_waitlist(tournament_id,user_id,position) VALUES($1,$2,1)`,[id(1),id(9)]);
      assert.equal((await client.query(`SELECT * FROM cancel_tournament($1)`,[id(1)])).rows[0].runtime_id,'runtime');
      assert.equal((await client.query(acceptedSql())).rowCount,0);
      assert.deepEqual((await client.query(`SELECT status FROM tournament_participants`)).rows.map(p=>p.status),['forfeited','forfeited']);
      assert.equal((await client.query(`SELECT status FROM tournament_waitlist`)).rows[0].status,'expired');
    });
    await t.test('concurrent waitlist allocation is unique, rejoin works, and promotion skips a no-op conflict',async()=>{
      await reset(); await client.query(`UPDATE tournaments SET status='registration'`);
      const second=new Client({connectionString:databaseUrl}); await second.connect();
      try {
        await second.query(`SET search_path TO ${schema},public`);
        const [a,b]=await Promise.all([client.query(`SELECT * FROM join_tournament_waitlist($1,$2,1000)`,[id(1),id(8)]),second.query(`SELECT * FROM join_tournament_waitlist($1,$2,1000)`,[id(1),id(9)])]);
        assert.notEqual(a.rows[0].position,b.rows[0].position);
        await client.query(`UPDATE tournament_waitlist SET status='withdrawn' WHERE user_id=$1`,[id(8)]);
        await client.query(`SELECT * FROM join_tournament_waitlist($1,$2,1000)`,[id(1),id(8)]);
        await client.query(`INSERT INTO tournament_waitlist(tournament_id,user_id,position) VALUES($1,$2,0)`,[id(1),id(3)]);
        await client.query(`DELETE FROM tournament_participants WHERE id=$1`,[id(2)]);
        assert.equal((await client.query(`SELECT * FROM tournament_participants`)).rowCount,2);
        assert.equal((await client.query(`SELECT status FROM tournament_waitlist WHERE user_id=$1`,[id(9)])).rows[0].status,'promoted');
      } finally { await second.end(); }
    });
    await t.test('completion persists placements together and cannot complete a cancelled event',async()=>{
      await reset();
      await client.query(`SELECT * FROM begin_tournament_finalization($1,$2)`,[id(1),id(2)]);
      assert.deepEqual((await client.query(`SELECT final_placement FROM tournament_participants ORDER BY id`)).rows.map(p=>p.final_placement),[1,2]);
      assert.equal((await client.query(`SELECT status FROM tournaments`)).rows[0].status,'completed');
      await reset(); await client.query(`SELECT * FROM cancel_tournament($1)`,[id(1)]);
      assert.equal((await client.query(`SELECT * FROM begin_tournament_finalization($1,$2)`,[id(1),id(2)])).rowCount,0);
    });
  } finally { await client.query(`DROP SCHEMA ${schema} CASCADE`); await client.end(); }
});
