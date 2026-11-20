const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const enabled = process.env.COMPETITION_REMOVAL_SQL_TESTS === '1' && !!process.env.COMPETITION_REMOVAL_TEST_DATABASE_URL;
const actor = randomUUID();

async function synthetic(c, fn) {
  await c.query('SET LOCAL session_replication_role=replica');
  try { return await fn(); } finally { await c.query('SET LOCAL session_replication_role=origin'); }
}
async function tournament(c, { played = false, status = played ? 'cancelled' : 'registration', operations = false } = {}) {
  const id = randomUUID(), p1 = randomUUID(), p2 = randomUUID(), u1 = randomUUID(), u2 = randomUUID();
  await synthetic(c, async () => {
    await c.query(`INSERT INTO tournaments(id,name,format,bracket_size,registration_start,registration_end,tournament_start,created_by,status)
      VALUES($1,'Removal fixture','single_elimination',8,now()-interval '1 day',now()+interval '1 day',now()+interval '2 days',$2,$3)`, [id, actor, status]);
    for (const [p, u] of [[p1, u1], [p2, u2]]) await c.query(`INSERT INTO tournament_participants(id,tournament_id,user_id,mmr_at_registration,status) VALUES($1,$2,$3,1000,'registered')`, [p, id, u]);
    if (played) {
      await c.query(`INSERT INTO tournament_matches(tournament_id,round_number,match_number,player1_participant_id,player2_participant_id,status,series_game_count,started_at,completed_at)
        VALUES($1,1,1,$2,$3,'completed',1,now()-interval '1 minute',now())`, [id, p1, p2]);
      await c.query(`INSERT INTO match_history(match_id,category,player1_id,player2_id,player1_score,player2_score,player1_mmr_before,player2_mmr_before,player1_mmr_after,player2_mmr_after,questions_data,duration_seconds,tournament_id)
        VALUES($1,'fixture',$2,$3,1,0,1000,1000,1010,990,'[]',60,$4)`, [randomUUID(), u1, u2, id]);
    }
    if (operations) {
      await c.query(`INSERT INTO tournament_operations(tournament_id,policy,created_by) VALUES($1,tournament_operations_policy('{}'),$2)`, [id, actor]);
      await c.query(`INSERT INTO tournament_operation_receipts(operation_id,tournament_id,actor_id,action,request_hash,reason,before_data,response)
        VALUES($1,$2,$3,'configure','fixture','Initial fixture setup','{}','{}')`, [randomUUID(), id, actor]);
    }
  });
  return id;
}
async function season(c, { played = false } = {}) {
  const id = randomUUID(), user = randomUUID();
  await synthetic(c, async () => {
    await c.query(`INSERT INTO seasons(id,season_number,name,start_date,end_date,schema_version,lifecycle,rules_revision)
      VALUES($1,(SELECT coalesce(max(season_number),0)+1 FROM seasons),'Season removal fixture',now(),now()+interval '30 days',1,$2,1)`, [id, played ? 'cancelled' : 'draft']);
    await c.query(`INSERT INTO season_rule_revisions(season_id,revision,rules,rules_hash,published_at) VALUES($1,1,'{}','fixture',$2)`, [id, played ? new Date() : null]);
    await c.query(`INSERT INTO season_audit(season_id,operation_id,actor_id,action,reason) VALUES($1,$2,$3,'create','Fixture creation')`, [id, randomUUID(), actor]);
    if (played) {
      const admission = randomUUID(), source = randomUUID(), low = '00000000-0000-0000-0000-000000000001', high = '00000000-0000-0000-0000-000000000002';
      await c.query(`INSERT INTO season_match_admissions(id,season_id,match_id,user_low,user_high,topic_id,ordinal,facts_hash,context,pair_day,rated,admitted_at,completion_deadline,status)
        VALUES($1,$2,$3,$4,$5,$6,nextval('season_admission_ordinal'),'fixture','{}',current_date,true,now(),now()+interval '1 hour','applied')`, [admission, id, randomUUID(), low, high, randomUUID()]);
      await c.query(`INSERT INTO season_result_sources(id,season_id,admission_id,match_id,facts,facts_hash,completed_at,status,ordinary_receipt_verified)
        VALUES($1,$2,$3,$4,'{}','fixture',now(),'applied',true)`, [source, id, admission, randomUUID()]);
      await c.query(`INSERT INTO season_rating_ledger(season_id,source_id,user_id,before_rating,after_rating,delta,rated,qualified_credit,rules_revision)
        VALUES($1,$2,$3,1000,1010,10,true,true,1)`, [id, source, user]);
    }
  });
  return id;
}
async function waitlistedTournament(c, mode) {
  const id = randomUUID(), users = Array.from({ length: 10 }, () => randomUUID());
  const category = 'removal_' + id.replaceAll('-', '');
  await c.query("INSERT INTO categories(category_key,name,category_type,tournament_only) VALUES($1,$1,'normal',true)", [category]);
  await c.query(`INSERT INTO questions(category,difficulty,question_text,options,correct_index) SELECT $1,'easy','Removal fixture '||n,'["A","B","C","D"]',0 FROM generate_series(1,100)n`, [category]);
  for (const user of users) {
    await c.query('INSERT INTO users(id,username) VALUES($1,$2)', [user, 'removal_' + user.replaceAll('-', '')]);
    await c.query(`INSERT INTO storage(collection,key,user_id,value,version) VALUES('player_data','global_mmr',$1,'{"mmr":1500}','fixture')`, [user]);
  }
  const rules = { reservedSlots: mode === 'selected' ? 8 : 2, acceptBy: new Date(Date.now() + 3600000).toISOString(), checkInDeadline: new Date(Date.now() + 7200000).toISOString() };
  await c.query(`INSERT INTO tournaments(id,name,format,bracket_size,registration_start,registration_end,tournament_start,created_by,status,eligibility_mode,qualification_rules,min_mmr,max_mmr,category)
    VALUES($1,'Waitlist removal fixture','single_elimination',8,now()-interval '1 hour',now()+interval '3 hours',now()+interval '4 hours',$2,'registration',$3,$4,1000,2000,$5)`, [id, actor, mode, rules, category]);
  const invited = mode === 'selected' ? users.slice(0, 9) : users.slice(0, 3);
  await c.query("SELECT admin_tournament_invite($1,$2,$3::uuid[],'invite')", [id, actor, invited]);
  for (const user of invited) await c.query("SELECT tournament_invitation_respond($1,$2,'accept')", [id, user]);
  for (const user of mode === 'selected' ? invited : users) await c.query('SELECT tournament_invitation_register($1,$2,1500)', [id, user]);
  return id;
}
async function preview(c, kind, id, viewer = actor) { return (await c.query('SELECT competition_removal_preview($1,$2,$3) result', [viewer, kind, id])).rows[0].result; }
async function remove(c, p, viewer = actor, reason = 'Wrong event created for this fixture') { return (await c.query('SELECT competition_remove($1,$2,$3,$4) result', [viewer, p.previewId, p.name, reason])).rows[0].result; }
async function rejects(c, fn, pattern) {
  await c.query('SAVEPOINT expected_failure');
  await assert.rejects(fn, pattern);
  await c.query('ROLLBACK TO SAVEPOINT expected_failure');
}

test('reviewed competition removal is atomic and preserves accounting', { skip: !enabled }, async t => {
  const pool = new Pool({ connectionString: process.env.COMPETITION_REMOVAL_TEST_DATABASE_URL, max: 2 });
  async function fixture(name, fn) {
    await t.test(name, async () => {
      const c = await pool.connect();
      try { await c.query('BEGIN'); await fn(c); } finally { await c.query('ROLLBACK'); c.release(); }
    });
  }
  try {
    for (const mode of ['selected', 'mixed']) await fixture(`${mode} removal preserves reviewed reserves without promoting or notifying them`, async c => {
      const id = await waitlistedTournament(c, mode);
      const before = (await c.query('SELECT competition_removal_snapshot(\'tournament\',$1) data', [id])).rows[0].data;
      const notices = (await c.query("SELECT count(*)::int n FROM notifications WHERE data->>'tournamentId'=$1", [id])).rows[0].n;
      assert.equal(before.tournament_participants.length, 8);
      assert.equal(before.tournament_waitlist.filter(row => row.status === 'waiting').length, mode === 'selected' ? 1 : 2);
      const p = await preview(c, 'tournament', id); assert.equal(p.allowed, true, JSON.stringify(p.blockers));
      const result = await remove(c, p);
      assert.equal(result.success, true);
      assert.equal((await c.query('SELECT count(*)::int n FROM tournaments WHERE id=$1', [id])).rows[0].n, 0);
      assert.equal((await c.query("SELECT count(*)::int n FROM notifications WHERE data->>'tournamentId'=$1", [id])).rows[0].n, notices, 'removal must never announce a confirmed place');
      const saved = (await c.query('SELECT snapshot FROM competition_removal_receipts WHERE preview_id=$1', [p.previewId])).rows[0].snapshot;
      assert.deepEqual(saved, before, 'the immutable receipt keeps the original roster and waiting state');
      assert.deepEqual(await remove(c, p), result);
      assert.equal((await c.query("SELECT count(*)::int n FROM notifications WHERE data->>'tournamentId'=$1", [id])).rows[0].n, notices);
    });
    await fixture('unused configured tournament is actually deleted and its audit survives', async c => {
      const id = await tournament(c, { operations: true }); const p = await preview(c, 'tournament', id);
      assert.equal(p.allowed, true, JSON.stringify(p.blockers)); assert.equal(p.mode, 'delete');
      const result = await remove(c, p); assert.equal(result.success, true);
      assert.equal((await c.query('SELECT count(*)::int n FROM tournaments WHERE id=$1', [id])).rows[0].n, 0);
      assert.equal((await c.query('SELECT count(*)::int n FROM tournament_participants WHERE tournament_id=$1', [id])).rows[0].n, 0);
      assert.equal((await c.query('SELECT count(*)::int n FROM tournament_operation_receipts WHERE tournament_id=$1', [id])).rows[0].n, 1);
      await c.query('DELETE FROM competition_removal_previews WHERE id=$1', [p.previewId]);
      assert.deepEqual(await remove(c, p), result, 'exact retry is idempotent even after ephemeral preview cleanup');
      await rejects(c, () => remove(c, p, actor, 'Different retry reason'), /request changed/);
      await rejects(c, () => c.query('DELETE FROM competition_removal_receipts WHERE preview_id=$1', [p.previewId]), /APPEND_ONLY/);
    });
    await fixture('terminal classic played tournament keeps ordinary ratings and game facts', async c => {
      const id = await tournament(c, { played: true });
      const before = (await c.query('SELECT to_jsonb(h) data FROM match_history h WHERE tournament_id=$1', [id])).rows[0].data;
      const p = await preview(c, 'tournament', id); assert.equal(p.allowed, true, JSON.stringify(p.blockers)); assert.equal(p.played, true);
      await remove(c, p);
      const after = (await c.query('SELECT to_jsonb(h) data FROM match_history h WHERE id=$1', [before.id])).rows[0].data;
      assert.deepEqual(after, { ...before, tournament_id: null });
      const receipt = (await c.query('SELECT snapshot FROM competition_removal_receipts WHERE preview_id=$1', [p.previewId])).rows[0].snapshot;
      assert.deepEqual(receipt.match_history[0], before); assert.equal(receipt.tournament_matches.length, 1);
    });
    await fixture('reward receipts, live play and new dependencies block removal', async c => {
      const live = await tournament(c, { status: 'in_progress' }); assert.equal((await preview(c, 'tournament', live)).allowed, false);
      const id = await tournament(c, { played: true });
      const beforeReward = await preview(c, 'tournament', id);
      await c.query(`INSERT INTO tournament_competition_point_grants(tournament_id,user_id,reward_key,points) VALUES($1,$2,'winner',100)`, [id, randomUUID()]);
      await rejects(c, () => remove(c, beforeReward), /Competition changed/);
      const p = await preview(c, 'tournament', id); assert.equal(p.allowed, false); assert.ok(p.blockers.some(s => /points/.test(s)));
      await rejects(c, () => remove(c, p), /Removal blocked/);
      assert.equal((await c.query('SELECT count(*)::int n FROM tournaments WHERE id=$1', [id])).rows[0].n, 1);
      const other = await tournament(c); await c.query('CREATE TABLE removal_unknown_dependency(event_id uuid REFERENCES tournaments(id), evidence text)');
      await c.query("INSERT INTO removal_unknown_dependency VALUES($1,'future feature')", [other]);
      assert.equal((await preview(c, 'tournament', other)).allowed, false, 'unreviewed future dependency fails closed');
    });
    await fixture('JSON-linked completion and progression block late or unapplied results', async c => {
      const id = await tournament(c, { played: true });
      const matchId = (await c.query('SELECT id FROM tournament_matches WHERE tournament_id=$1', [id])).rows[0].id;
      const runtime = randomUUID();
      await c.query('INSERT INTO accepted_match_results(match_id,input) VALUES($1,$2)', [runtime, { state: { tournamentId: id, tournamentMatchId: matchId } }]);
      let p = await preview(c, 'tournament', id); assert.equal(p.allowed, false); assert.ok(p.blockers.some(s => /settlement/.test(s)));
      await c.query('UPDATE accepted_match_results SET completed=true WHERE match_id=$1', [runtime]);
      const source = randomUUID();
      await synthetic(c, async () => {
        await c.query(`INSERT INTO progression_sources(id,epoch_id,user_id,sequence,source_kind,logical_source_id,match_id,rules_version,catalogue_version,completed_at_ms,reward_day,source_hash,facts,status)
          VALUES($1,'fixture',$2,1,'match_completed',$3,$3,'xp-v1','identity-v1',1,current_date,'fixture',$4,'applied')`,
          [source, randomUUID(), runtime, { tournamentId: id, tournamentMatchId: matchId, tournamentReport: { ordinal: 2 } }]);
      });
      p = await preview(c, 'tournament', id); assert.equal(p.allowed, false); assert.ok(p.blockers.some(s => /unapplied tournament report/.test(s)));
      await synthetic(c, () => c.query("UPDATE progression_sources SET facts=jsonb_set(facts,'{tournamentReport,ordinal}','1') WHERE id=$1", [source]));
      p = await preview(c, 'tournament', id); assert.equal(p.allowed, true, JSON.stringify(p.blockers));
      // Explicit runtime cancellation is settled without bracket advancement.
      await synthetic(c, () => c.query("UPDATE progression_sources SET facts=jsonb_set(jsonb_set(facts,'{tournamentReport,ordinal}','2'),'{reason}','\"tournament_cancelled\"') WHERE id=$1", [source]));
      p = await preview(c, 'tournament', id); assert.equal(p.allowed, true, JSON.stringify(p.blockers));
      await remove(c, p);
      assert.equal((await c.query('SELECT count(*)::int n FROM progression_sources WHERE id=$1', [source])).rows[0].n, 1);
      assert.equal((await c.query('SELECT completed FROM accepted_match_results WHERE match_id=$1', [runtime])).rows[0].completed, true);
    });
    await fixture('cancelled bot-only runtime must finish its current accepted result before removal', async c => {
      const id = await tournament(c, { status: 'cancelled' }), match = randomUUID();
      await synthetic(c, async () => {
        await c.query('UPDATE tournament_participants SET is_bot=true,user_id=NULL,bot_profile_id=gen_random_uuid() WHERE tournament_id=$1', [id]);
        await c.query(`INSERT INTO tournament_matches(id,tournament_id,round_number,match_number,status,forfeit_reason,started_at,completed_at)
          VALUES($1,$2,1,1,'forfeit','tournament_cancelled',now()-interval '1 minute',now())`, [match, id]);
      });
      let p = await preview(c, 'tournament', id);
      assert.equal(p.allowed, false); assert.ok(p.blockers.some(s => /no confirmed cancellation result/.test(s)));
      // A completed earlier game in the same series is insufficient proof.
      await c.query(`INSERT INTO accepted_match_results(match_id,input,completed,accepted_at) VALUES($1,$2,true,now()-interval '2 minutes')`,
        [randomUUID(), { state: { tournamentId: id, tournamentMatchId: match } }]);
      p = await preview(c, 'tournament', id); assert.equal(p.allowed, false);
      const runtime = randomUUID();
      await c.query('INSERT INTO accepted_match_results(match_id,input) VALUES($1,$2)', [runtime, { state: { tournamentId: id, tournamentMatchId: match }, request: { endReason: 'tournament_cancelled' } }]);
      p = await preview(c, 'tournament', id); assert.equal(p.allowed, false);
      await c.query('UPDATE accepted_match_results SET completed=true WHERE match_id=$1', [runtime]);
      p = await preview(c, 'tournament', id); assert.equal(p.allowed, true, JSON.stringify(p.blockers));
      await remove(c, p);
      assert.equal((await c.query('SELECT completed FROM accepted_match_results WHERE match_id=$1', [runtime])).rows[0].completed, true);
      const unused = await tournament(c, { status: 'cancelled' });
      await c.query(`INSERT INTO tournament_matches(tournament_id,round_number,match_number,status,forfeit_reason,completed_at)
        VALUES($1,1,1,'forfeit','tournament_cancelled',now())`, [unused]);
      p = await preview(c, 'tournament', unused); assert.equal(p.allowed, true, JSON.stringify(p.blockers));
      await remove(c, p);
    });
    await fixture('active game ownership fences late runtime settlement', async c => {
      const id = await tournament(c, { played: true });
      const user = (await c.query('SELECT user_id FROM tournament_participants WHERE tournament_id=$1 LIMIT 1', [id])).rows[0].user_id;
      await synthetic(c, () => c.query(`INSERT INTO storage(collection,key,user_id,value,version,read,write)
        VALUES('player_state','game_state',$1,$2,'fixture',0,0)`, [user, { phase: 'playing', matchId: randomUUID() }]));
      const p = await preview(c, 'tournament', id); assert.equal(p.allowed, false); assert.ok(p.blockers.some(s => /active game session/.test(s)));
    });
    await fixture('live writes cause a bounded safe refusal, then the same reviewed request can retry', async c => {
      const id = await tournament(c); const p = await preview(c, 'tournament', id);
      const writer = await pool.connect();
      try {
        await writer.query('BEGIN');
        await writer.query('INSERT INTO accepted_match_results(match_id,input) VALUES($1,$2)', [
          randomUUID(), { state: { tournamentId: id } },
        ]);
        const started = Date.now();
        await rejects(c, () => remove(c, p), /being updated|busy/i);
        assert.ok(Date.now() - started < 4500, 'lock refusal must be bounded');
        assert.equal((await c.query('SELECT count(*)::int n FROM competition_removal_receipts WHERE preview_id=$1', [p.previewId])).rows[0].n, 0);
        assert.equal((await c.query('SELECT count(*)::int n FROM tournaments WHERE id=$1', [id])).rows[0].n, 1);
      } finally { await writer.query('ROLLBACK'); writer.release(); }
      assert.equal((await remove(c, p)).success, true);
    });
    await fixture('stale, expired, wrong-actor and mistyped confirmations cannot delete', async c => {
      const id = await tournament(c); const p = await preview(c, 'tournament', id);
      await rejects(c, () => remove(c, p, randomUUID()), /preview expired/);
      await rejects(c, () => remove(c, { ...p, name: 'Incorrect name' }), /exact competition name/);
      await c.query("UPDATE tournaments SET description='Changed after review' WHERE id=$1", [id]);
      await rejects(c, () => remove(c, p), /Competition changed/);
      const next = await preview(c, 'tournament', id);
      await c.query("UPDATE competition_removal_previews SET expires_at=now()-interval '1 second' WHERE id=$1", [next.previewId]);
      await rejects(c, () => remove(c, next), /preview expired/);
    });
    await fixture('review refresh replaces old tokens and expired previews are pruned', async c => {
      const id = await tournament(c), first = await preview(c, 'tournament', id);
      const second = await preview(c, 'tournament', id);
      assert.notEqual(first.previewId, second.previewId);
      assert.equal((await c.query('SELECT count(*)::int n FROM competition_removal_previews WHERE entity_id=$1', [id])).rows[0].n, 1);
      await rejects(c, () => remove(c, first), /preview expired/);
      await c.query("UPDATE competition_removal_previews SET expires_at=now()-interval '1 second' WHERE id=$1", [second.previewId]);
      const third = await preview(c, 'tournament', id); assert.equal(third.allowed, true);
      assert.equal((await c.query('SELECT count(*)::int n FROM competition_removal_previews WHERE id=$1', [second.previewId])).rows[0].n, 0);
      assert.equal((await c.query('SELECT count(*)::int n FROM competition_removal_previews WHERE entity_id=$1', [id])).rows[0].n, 1);
    });
    await fixture('unpublished season draft is deleted while its immutable audit is retained', async c => {
      const id = await season(c); const p = await preview(c, 'season', id); assert.equal(p.allowed, true, JSON.stringify(p.blockers)); assert.equal(p.mode, 'delete');
      await remove(c, p);
      assert.equal((await c.query('SELECT count(*)::int n FROM seasons WHERE id=$1', [id])).rows[0].n, 0);
      assert.equal((await c.query('SELECT count(*)::int n FROM season_rule_revisions WHERE season_id=$1', [id])).rows[0].n, 0);
      assert.equal((await c.query('SELECT count(*)::int n FROM season_audit WHERE season_id=$1', [id])).rows[0].n, 1);
    });
    await fixture('played season is removed from app with its linked ledger preserved and direct reads fenced', async c => {
      const id = await season(c, { played: true });
      const before = (await c.query('SELECT to_jsonb(l) data FROM season_rating_ledger l WHERE season_id=$1', [id])).rows[0].data;
      const p = await preview(c, 'season', id); assert.equal(p.allowed, true, JSON.stringify(p.blockers)); assert.equal(p.mode, 'remove_from_app');
      await remove(c, p);
      assert.ok((await c.query('SELECT removed_from_app_at FROM seasons WHERE id=$1', [id])).rows[0].removed_from_app_at);
      assert.deepEqual((await c.query('SELECT to_jsonb(l) data FROM season_rating_ledger l WHERE season_id=$1', [id])).rows[0].data, before);
      await rejects(c, () => c.query('SELECT season_board($1,$2)', [id, actor]), /Season not found/);
      await rejects(c, () => c.query('SELECT season_championship_overview($1,$2,false)', [id, actor]), /Season not found/);
      await rejects(c, () => c.query('SELECT season_admin_detail($1)', [id]), /Season not found/);
      await rejects(c, () => c.query("UPDATE seasons SET lifecycle='active' WHERE id=$1", [id]), /already removed|removed from the app/);
      await rejects(c, () => c.query('DELETE FROM season_rating_ledger WHERE season_id=$1', [id]), /APPEND_ONLY/);
      await rejects(c, () => c.query("SELECT season_open_case($1,$2,$3,1,NULL,NULL,'Removed season case','[]','fixture')", [actor, randomUUID(), id]), /Season not found/);
      await rejects(c, () => c.query("SELECT season_correction_preview($1,1,'Removed season correction')", [id]), /Season not found/);
      await rejects(c, () => c.query("INSERT INTO season_cases(season_id,reason) VALUES($1,'Forbidden post-removal case')", [id]), /already removed|removed from the app/);
      await rejects(c, () => c.query("INSERT INTO season_jobs(season_id,kind) VALUES($1,'late_recovery')", [id]), /already removed|removed from the app/);
      assert.equal((await c.query('SELECT count(*)::int n FROM season_cases WHERE season_id=$1', [id])).rows[0].n, 0);
    });
    await fixture('played seasons with reward ownership or unsettled work cannot be hidden', async c => {
      const id = await season(c, { played: true });
      await c.query("INSERT INTO season_jobs(season_id,kind,state) VALUES($1,'fixture','pending')", [id]);
      assert.ok((await preview(c, 'season', id)).blockers.some(s => /pending jobs/.test(s)));
      await c.query("UPDATE season_jobs SET state='complete' WHERE season_id=$1", [id]);
      await c.query("INSERT INTO season_reward_entitlements(season_id,user_id,instance_id,definition,reward_rule,outcome_revision) VALUES($1,$2,'fixture','{}','{}',1)", [id, randomUUID()]);
      const p = await preview(c, 'season', id); assert.equal(p.allowed, false); assert.ok(p.blockers.some(s => /entitlements/.test(s)));
      await rejects(c, () => remove(c, p), /Removal blocked/);
    });
    await t.test('simultaneous retries commit exactly one removal and one global audit entry', async () => {
      const a = await pool.connect(), b = await pool.connect();
      let id;
      try {
        await a.query('BEGIN'); id = await tournament(a); await a.query('COMMIT');
        const p = await preview(a, 'tournament', id);
        const [first, second] = await Promise.all([remove(a, p), remove(b, p)]);
        assert.deepEqual(first, second);
        assert.equal((await a.query('SELECT count(*)::int n FROM competition_removal_receipts WHERE entity_id=$1', [id])).rows[0].n, 1);
        assert.equal((await a.query('SELECT count(*)::int n FROM admin_audit_log WHERE target_id=$1', [id])).rows[0].n, 1);
      } finally { await a.query('ROLLBACK'); await b.query('ROLLBACK'); a.release(); b.release(); }
    });
  } finally { await pool.end(); }
});
