const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { Client } = require('pg');

test('ranked reset barrier, immutable targets, lease fencing and idempotent checkpoints on PostgreSQL',
  { skip: !process.env.RANKED_RESET_TEST_DATABASE_URL }, async t => {
    const url = process.env.RANKED_RESET_TEST_DATABASE_URL;
    const first = new Client({ connectionString: url }), second = new Client({ connectionString: url });
    await Promise.all([first.connect(), second.connect()]);
    const schema = 'reset_test_' + randomUUID().replaceAll('-', '');
    t.after(async () => {
      await first.query('DROP SCHEMA ' + schema + ' CASCADE');
      await Promise.all([first.end(), second.end()]);
    });
    await first.query('CREATE SCHEMA ' + schema);
    await Promise.all([first.query('SET search_path TO ' + schema + ',public'),
      second.query('SET search_path TO ' + schema + ',public')]);
    await first.query(`CREATE TABLE storage(collection text NOT NULL,key text NOT NULL,user_id uuid NOT NULL,
      value jsonb NOT NULL,version text NOT NULL,read integer NOT NULL DEFAULT 2,write integer NOT NULL DEFAULT 0,
      create_time timestamptz NOT NULL DEFAULT now(),update_time timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY(collection,key,user_id))`);
    await first.query(`CREATE TABLE tournaments(id uuid PRIMARY KEY,tournament_start timestamptz NOT NULL);
      CREATE TABLE tournament_reward_claims(tournament_id uuid NOT NULL,user_id uuid NOT NULL,
        reward_type text NOT NULL,grant_status text NOT NULL)`);
    await first.query('CREATE TABLE game_config(config_key text PRIMARY KEY,config_value jsonb NOT NULL)');
    await first.query(`CREATE TABLE player_match_archive(user_id uuid NOT NULL,match_id text NOT NULL,
      completed_at_ms bigint NOT NULL,mode text NOT NULL,summary jsonb NOT NULL,
      PRIMARY KEY(user_id,match_id))`);
    await first.query('CREATE TABLE leaderboard_record(leaderboard_id text NOT NULL,owner_id uuid NOT NULL,score bigint NOT NULL,PRIMARY KEY(leaderboard_id,owner_id))');
    await first.query(readFileSync(require.resolve('../../migrations/097_ranked_reset_epoch.sql'), 'utf8'));
    const users = [randomUUID(), randomUUID(), randomUUID()], actor = randomUUID(), jobs = [randomUUID(), randomUUID()];
    for (const user of users) {
      await first.query(`INSERT INTO storage(collection,key,user_id,value,version) VALUES
        ('player_data','global_mmr',$1,'{"mmr":1500,"gamesPlayed":8}','old'),
        ('player_data','category_mmr',$1,'{"science":{"mmr":1600}}','old')`, [user]);
    }
    const oldTournament = randomUUID();
    await first.query("INSERT INTO tournaments(id,tournament_start) VALUES($1,'2020-01-01')", [oldTournament]);
    await first.query("INSERT INTO tournament_reward_claims(tournament_id,user_id,reward_type,grant_status) VALUES($1,$2,'mmr_bonus','pending')", [oldTournament, users[0]]);
    const start = (client, job) => client.query('SELECT begin_ranked_reset($1,$2,$3,$4::jsonb) AS result',
      [job, 'Scheduled season reset', actor, JSON.stringify(['category_science'])]);
    await first.query("INSERT INTO game_config(config_key,config_value) VALUES('ranked_reset_job',$1::jsonb)", [JSON.stringify({ status: 'failed' })]);
    await assert.rejects(start(first, jobs[0]), /LEGACY_RANKED_RESET_REQUIRES_RECONCILIATION/);
    await first.query("DELETE FROM game_config WHERE config_key='ranked_reset_job'");
    const starts = await Promise.allSettled([start(first, jobs[0]), start(second, jobs[1])]);
    assert.equal(starts.filter(x => x.status === 'fulfilled').length, 1);
    assert.match(String(starts.find(x => x.status === 'rejected').reason), /RANKED_RESET_ALREADY_ACTIVE/);
    const job = starts[0].status === 'fulfilled' ? jobs[0] : jobs[1];
    assert.equal((await first.query('SELECT grant_status FROM tournament_reward_claims WHERE tournament_id=$1', [oldTournament])).rows[0].grant_status, 'void_reset');
    const cutoff = Number((await first.query('SELECT history_cutoff_ms FROM ranked_reset_control')).rows[0].history_cutoff_ms);
    await first.query(`INSERT INTO player_match_archive(user_id,match_id,completed_at_ms,mode,summary) VALUES
      ($1,'old-ranked',$2,'ranked','{}'),($1,'old-practice',$2,'practice','{}'),
      ($1,'new-ranked',$3,'ranked','{}'),($1,'voided-match',$3,'ranked','{"reason":"ranked_reset"}')`,
      [users[0], cutoff-1000, cutoff+1000]);
    const visible = async () => (await first.query(`SELECT match_id FROM player_match_archive WHERE user_id=$1 AND
      (mode <> 'ranked' OR (completed_at_ms >= (SELECT history_cutoff_ms FROM ranked_reset_control WHERE singleton)
      AND summary->>'reason' IS DISTINCT FROM 'ranked_reset')) ORDER BY match_id`, [users[0]])).rows.map(r => r.match_id);
    assert.deepEqual(await visible(), ['new-ranked','old-practice']);
    assert.equal((await first.query('SELECT count(*)::int AS n FROM ranked_reset_targets WHERE job_id=$1', [job])).rows[0].n, 3);
    await assert.rejects(first.query("UPDATE storage SET value='{}' WHERE key='global_mmr' AND user_id=$1", [users[0]]),
      /RANKED_RESET_MAINTENANCE/);
    await assert.rejects(first.query("INSERT INTO storage(collection,key,user_id,value,version) VALUES('player_data','global_mmr',$1,'{}','x')", [randomUUID()]),
      /RANKED_RESET_MAINTENANCE/);
    await first.query('DELETE FROM storage WHERE user_id=$1', [users[2]]);
    const token1 = randomUUID(), token2 = randomUUID();
    assert.equal((await first.query('SELECT claim_ranked_reset($1,$2) AS claimed', [job, token1])).rows[0].claimed, true);
    assert.equal((await second.query('SELECT claim_ranked_reset($1,$2) AS claimed', [job, token2])).rows[0].claimed, false);
    await first.query("UPDATE ranked_reset_jobs SET lease_until=now()-interval '1 second' WHERE id=$1", [job]);
    assert.equal((await second.query('SELECT claim_ranked_reset($1,$2) AS claimed', [job, token2])).rows[0].claimed, true);
    await assert.rejects(first.query('SELECT apply_ranked_reset_batch($1,$2,100)', [job, token1]), /RANKED_RESET_LEASE_LOST/);
    await first.query('SELECT set_ranked_reset_stage($1,$2,$3)', [job, token2, 'reset_players']);
    await first.query(`CREATE FUNCTION fail_rating_test() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.key='global_mmr' AND NEW.user_id::text=current_setting('bk.test_fail_user',true)
        THEN RAISE EXCEPTION 'INJECTED_STORAGE_FAILURE'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER fail_rating_test BEFORE UPDATE ON storage FOR EACH ROW EXECUTE FUNCTION fail_rating_test()`);
    await first.query("SELECT set_config('bk.test_fail_user',$1,false)", [users[1]]);
    await assert.rejects(first.query('SELECT apply_ranked_reset_batch($1,$2,100)', [job, token2]), /INJECTED_STORAGE_FAILURE/);
    assert.equal((await first.query('SELECT count(*)::int AS n FROM ranked_reset_targets WHERE job_id=$1 AND processed', [job])).rows[0].n, 0);
    assert.equal((await first.query("SELECT value->>'mmr' AS mmr FROM storage WHERE key='global_mmr' AND user_id=$1", [users[0]])).rows[0].mmr, '1500');
    await first.query('DROP TRIGGER fail_rating_test ON storage');
    assert.equal((await first.query('SELECT apply_ranked_reset_batch($1,$2,100) AS n', [job, token2])).rows[0].n, 3);
    assert.equal((await first.query('SELECT apply_ranked_reset_batch($1,$2,100) AS n', [job, token2])).rows[0].n, 0);
    const ratings = (await first.query("SELECT value FROM storage WHERE key='global_mmr' ORDER BY user_id")).rows;
    assert.deepEqual(ratings.map(x => [x.value.mmr, x.value.gamesPlayed]), [[1000,0],[1000,0]]);
    await assert.rejects(first.query('SELECT finish_ranked_reset($1,$2)', [job, token2]), /RANKED_RESET_PROJECTIONS_PENDING/);
    for (const user of users) await first.query('SELECT mark_ranked_reset_projected($1,$2,$3)', [job, token2, user]);
    await first.query('SELECT mark_ranked_reset_board($1,$2,$3)', [job, token2, 'category_science']);
    for (const user of users.slice(0, 2)) {
      await first.query(`INSERT INTO leaderboard_record(leaderboard_id,owner_id,score)
        SELECT board,$1,1000 FROM unnest(ARRAY['global_mmr','daily_mmr','weekly_mmr','monthly_mmr']) AS board`, [user]);
    }
    await first.query("UPDATE leaderboard_record SET score=1400 WHERE leaderboard_id='weekly_mmr' AND owner_id=$1", [users[0]]);
    await first.query('SELECT finish_ranked_reset($1,$2)', [job, token2]);
    assert.equal((await first.query('SELECT active FROM ranked_reset_control')).rows[0].active, true);
    assert.equal((await first.query('SELECT projected FROM ranked_reset_targets WHERE job_id=$1 AND user_id=$2', [job, users[0]])).rows[0].projected, false);
    await first.query("UPDATE leaderboard_record SET score=1000 WHERE leaderboard_id='weekly_mmr' AND owner_id=$1", [users[0]]);
    await first.query('SELECT mark_ranked_reset_projected($1,$2,$3)', [job, token2, users[0]]);
    await first.query("INSERT INTO leaderboard_record(leaderboard_id,owner_id,score) VALUES('category_science',$1,1500)", [users[0]]);
    await first.query('SELECT finish_ranked_reset($1,$2)', [job, token2]);
    assert.equal((await first.query('SELECT completed FROM ranked_reset_boards WHERE job_id=$1', [job])).rows[0].completed, false);
    await first.query("DELETE FROM leaderboard_record WHERE leaderboard_id='category_science'");
    await first.query('SELECT mark_ranked_reset_board($1,$2,$3)', [job, token2, 'category_science']);
    await first.query('SELECT finish_ranked_reset($1,$2)', [job, token2]);
    assert.equal((await first.query('SELECT active,epoch FROM ranked_reset_control')).rows[0].active, false);
    await first.query("INSERT INTO player_match_archive(user_id,match_id,completed_at_ms,mode,summary) VALUES($1,'late-old-replay',$2,'ranked','{}')", [users[0], cutoff-500]);
    assert.deepEqual(await visible(), ['new-ranked','old-practice']);
    await first.query("UPDATE storage SET value=$2::jsonb WHERE key='global_mmr' AND user_id=$1", [users[0], JSON.stringify({ mmr: 1010 })]);
    assert.equal((await first.query("SELECT value->>'mmr' AS mmr FROM storage WHERE key='global_mmr' AND user_id=$1", [users[0]])).rows[0].mmr, '1010');
  });
