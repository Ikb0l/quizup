const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createSeasonFixture } = require('../seasons/fixture.cjs');
const { setup, admit } = require('../seasons/scenario.cjs');

test('ranked preplay cancellation atomically releases one season reservation without rating or formal cases',
  { skip: !process.env.SEASON_TEST_DATABASE_URL }, async () => {
    const fx = await createSeasonFixture();
    try {
      const p = fx.pool;
      await p.query(fs.readFileSync(path.join(__dirname, '../../migrations/168_ranked_eligibility.sql'), 'utf8'));
      await p.query(fs.readFileSync(path.join(__dirname, '../../migrations/170_ranked_preplay_cancellation.sql'), 'utf8'));
      const f = await setup(p, { pairDailyCap: 1 });
      const a = await admit(p, f);
      assert.equal(a.context.rated, true);
      await p.query('INSERT INTO user_bans VALUES($1,true,true,NULL)', [f.users[1]]);
      const blocked = (await p.query('SELECT * FROM ranked_account_eligibility($1::uuid[])', [f.users.slice(0, 2)])).rows;
      assert.equal(blocked.find(row => row.user_id === f.users[1]).eligible, false);
      const facts = { schemaVersion: 1, seasonId: f.sid, admissionId: a.context.admissionId, rulesHash: a.context.rulesHash,
        matchId: a.match, category: f.key, winnerId: null, reason: 'cancelled', completedAtMs: Date.now(), playedQuestions: 0,
        naturalCompletion: false, ordinaryReceiptRequired: false, ratingSuppressed: true,
        players: f.users.slice(0, 2).map(userId => ({ userId, validAnswers: 0 })) };
      const input = { state: { matchId: a.match, seasonContext: a.context, questionsAsked: 0, conductSuppressed: true },
        request: { endReason: 'cancelled', forcedWinnerId: null } };
      await p.query('SELECT accept_season_match_completion($1,$2,$3)', [a.match, input, facts]);
      await p.query('SELECT accept_season_match_completion($1,$2,$3)', [a.match, input, facts]);
      const admission = (await p.query('SELECT status,started_at FROM season_match_admissions WHERE id=$1', [a.context.admissionId])).rows[0];
      assert.equal(admission.status, 'excluded');
      assert.equal(admission.started_at, null);
      assert.equal((await p.query('SELECT reserved FROM season_pair_days WHERE season_id=$1', [f.sid])).rows[0].reserved, 0);
      assert.equal((await p.query("SELECT count(*)::int n FROM season_result_sources WHERE admission_id=$1 AND status='ineligible'", [a.context.admissionId])).rows[0].n, 1);
      assert.equal((await p.query('SELECT count(*)::int n FROM accepted_match_results WHERE match_id=$1', [a.match])).rows[0].n, 1);
      for (const table of ['season_cases', 'season_rating_ledger']) {
        assert.equal((await p.query('SELECT count(*)::int n FROM ' + table)).rows[0].n, 0);
      }
      assert.equal((await p.query("SELECT count(*)::int n FROM storage WHERE collection='effect_receipts'")).rows[0].n, 0);
      assert.equal((await p.query('SELECT bool_and(rated_games=0 AND qualifying_games=0 AND rating=seed_rating) ok FROM season_entries')).rows[0].ok, true);

      await p.query('DELETE FROM user_bans');
      const next = await admit(p, f);
      assert.equal(next.context.rated, true, 'a cancelled unstarted game must not consume the season pair slot');
      await p.query(`CREATE FUNCTION reject_accepted_intent() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'injected intent failure'; END $$;
        CREATE TRIGGER reject_accepted_intent BEFORE INSERT ON accepted_match_results
        FOR EACH ROW EXECUTE FUNCTION reject_accepted_intent()`);
      const failedFacts = { ...facts, matchId: next.match, admissionId: next.context.admissionId, completedAtMs: Date.now() };
      await assert.rejects(p.query('SELECT accept_season_match_completion($1,$2,$3)',
        [next.match, { state: { matchId: next.match }, request: {} }, failedFacts]), /injected intent failure/);
      assert.equal((await p.query('SELECT reserved FROM season_pair_days WHERE season_id=$1', [f.sid])).rows[0].reserved, 1);
      assert.equal((await p.query('SELECT status FROM season_match_admissions WHERE id=$1', [next.context.admissionId])).rows[0].status, 'reserved');
      assert.equal((await p.query('SELECT count(*)::int n FROM season_result_sources WHERE admission_id=$1', [next.context.admissionId])).rows[0].n, 0);
    } finally {
      await fx.close();
    }
  });

test('ranked preplay policy distinguishes a lost start acknowledgement from actual play and other policies',
  { skip: !process.env.SEASON_TEST_DATABASE_URL }, async t => {
    let fx, p;
    t.beforeEach(async () => {
      fx = await createSeasonFixture();
      p = fx.pool;
      await p.query(fs.readFileSync(path.join(__dirname, '../../migrations/170_ranked_preplay_cancellation.sql'), 'utf8'));
    });
    t.afterEach(async () => { await fx.close(); });
    async function startedCancellation({ played = 0, requestPlayed = played, reason = 'cancelled', statePatch = {}, tagged = true } = {}) {
      const f = await setup(p, { pairDailyCap: 1 }), a = await admit(p, f);
      await p.query('SELECT season_start_admission($1)', [a.context.admissionId]);
      const facts = { schemaVersion: 1, seasonId: f.sid, admissionId: a.context.admissionId, rulesHash: a.context.rulesHash,
        matchId: a.match, category: f.key, winnerId: null, reason, completedAtMs: Date.now(), playedQuestions: played,
        naturalCompletion: false, ordinaryReceiptRequired: false, ratingSuppressed: true,
        players: f.users.slice(0, 2).map(userId => ({ userId, validAnswers: 0 })) };
      const input = { state: { matchId: a.match, seasonContext: a.context, questionsAsked: requestPlayed,
        ...(tagged ? { rankedAdmissionError: { retryable: false } } : {}), ...statePatch }, request: { endReason: reason, forcedWinnerId: null } };
      await p.query('SELECT accept_season_match_completion($1,$2,$3)', [a.match, input, facts]);
      const admission = (await p.query('SELECT status,started_at FROM season_match_admissions WHERE id=$1', [a.context.admissionId])).rows[0];
      const reserved = (await p.query('SELECT reserved FROM season_pair_days WHERE season_id=$1', [f.sid])).rows[0].reserved;
      return { f, a, facts, input, admission, reserved };
    }
    await t.test('committed start with zero published questions releases exactly once and creates no ledger or case', async () => {
      const result = await startedCancellation();
      assert.ok(result.admission.started_at, 'the durable start remains immutable evidence');
      assert.equal(result.admission.status, 'excluded');
      assert.equal(result.reserved, 0);
      await p.query('SELECT accept_season_match_completion($1,$2,$3)', [result.a.match, result.input, result.facts]);
      assert.equal((await p.query('SELECT reserved FROM season_pair_days WHERE season_id=$1', [result.f.sid])).rows[0].reserved, 0);
      const source = (await p.query('SELECT id,status FROM season_result_sources WHERE admission_id=$1', [result.a.context.admissionId])).rows[0];
      assert.equal(source.status, 'ineligible');
      assert.equal((await p.query('SELECT season_apply_source($1) ok', [source.id])).rows[0].ok, false);
      for (const table of ['season_cases', 'season_rating_ledger']) assert.equal((await p.query('SELECT count(*)::int n FROM ' + table)).rows[0].n, 0);
      assert.equal((await p.query('SELECT bool_and(games_played=0 AND rating=seed_rating) ok FROM season_entries')).rows[0].ok, true);
      assert.equal((await admit(p, result.f)).context.rated, true);
    });
    await t.test('failed accepted-intent insertion rolls back lost-start cancellation and its slot release', async () => {
      await p.query(`CREATE FUNCTION reject_accepted_intent() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'injected intent failure'; END $$;
        CREATE TRIGGER reject_accepted_intent BEFORE INSERT ON accepted_match_results
        FOR EACH ROW EXECUTE FUNCTION reject_accepted_intent()`);
      await assert.rejects(startedCancellation(), /injected intent failure/);
      assert.equal((await p.query('SELECT reserved FROM season_pair_days')).rows[0].reserved, 1);
      assert.equal((await p.query('SELECT status FROM season_match_admissions')).rows[0].status, 'started');
      assert.equal((await p.query('SELECT count(*)::int n FROM season_result_sources')).rows[0].n, 0);
      assert.equal((await p.query('SELECT count(*)::int n FROM accepted_match_results')).rows[0].n, 0);
    });
    for (const scenario of [
      { title: 'played questions', options: { played: 1 } },
      { title: 'inconsistent trusted question count', options: { requestPlayed: 1 } },
      { title: 'an ordinary forfeit', options: { played: 1, reason: 'forfeit', tagged: false } },
      { title: 'an untagged cancellation after durable start', options: { tagged: false } },
      { title: 'a malformed cancellation marker', options: { statePatch: { rankedAdmissionError: true } } },
      { title: 'a cancellation marker without retryability', options: { statePatch: { rankedAdmissionError: {} } } },
      { title: 'a cancellation marker with nonboolean retryability', options: { statePatch: { rankedAdmissionError: { retryable: 'true' } } } },
      ...['isTournament', 'practiceMode', 'botMatch', 'isChallenge', 'isRematch'].map(flag => ({ title: flag + ' policy', options: { statePatch: { [flag]: true } } })),
    ]) {
      await t.test(scenario.title + ' retains the previously started admission policy', async () => {
        const result = await startedCancellation(scenario.options);
        assert.equal(result.admission.status, 'captured');
        assert.ok(result.admission.started_at);
        assert.equal(result.reserved, 1);
        assert.equal((await admit(p, result.f)).context.rated, false);
      });
    }
  });
