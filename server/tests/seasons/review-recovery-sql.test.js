const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { createSeasonFixture } = require('./fixture.cjs');
const { setup, admit, capture, receipts, apply, entries, end } = require('./scenario.cjs');

async function revision(p, sid) {
 return (await p.query('SELECT revision FROM seasons WHERE id=$1', [sid])).rows[0].revision;
}
async function operation(p, f, action, body = {}) {
 return p.query('SELECT season_operation($1,$2,$3,$4,$5,$6,$7)',
  [f.users[0], randomUUID(), f.sid, await revision(p, f.sid), action, { reason: 'Verified recovery fixture', ...body }, randomUUID()]);
}
async function openCase(p, f, match, user = null) {
 const op = randomUUID();
 await p.query('SELECT season_open_case($1,$2,$3,$4,$5,$6,$7,$8,$9)',
  [f.users[0], op, f.sid, await revision(p, f.sid), user, match, 'Fixture integrity evidence', [], randomUUID()]);
 return (await p.query("SELECT result->>'caseId' id FROM season_mutations WHERE operation_id=$1", [op])).rows[0].id;
}
async function review(p, f, id, decision = 'release') {
 return p.query('SELECT season_review_case($1,$2,$3,$4,$5,$6,$7,$8)',
  [f.users[0], randomUUID(), f.sid, await revision(p, f.sid), id, decision, 'Verified fixture review decision', randomUUID()]);
}
async function publish(p, f, patch = {}) {
 const startsAtMs = Date.now() + 86400000;
 const rules = { ...f.rules, startsAtMs, endsAtMs: startsAtMs + 7 * 86400000, ...patch };
 const sid = (await p.query('SELECT season_save_draft($1,$2,NULL,0,$3,$4) id', [f.users[0], randomUUID(), rules, randomUUID()])).rows[0].id;
 const v = (await p.query('SELECT season_validation($1,$2) v', [rules, sid])).rows[0].v;
 assert.equal(v.valid, true, JSON.stringify(v));
 const preview = randomUUID();
 await p.query('INSERT INTO season_previews(id,season_id,revision,rules_hash,dependency_hash,document) VALUES($1,$2,1,$3,$4,$5)', [preview, sid, v.rulesHash, v.dependencyHash, {}]);
 await p.query('SELECT season_publish($1,$2,$3,1,$4,$5)', [f.users[0], randomUUID(), sid, preview, randomUUID()]);
 return { ...f, sid, rules };
}
async function dueJob(p, sid) {
 await p.query("UPDATE season_jobs SET next_attempt_at=now()-interval '1 second' WHERE season_id=$1", [sid]);
}

test('season review recovery preserves accounting, scheduling and cancellation', { skip: !process.env.SEASON_TEST_DATABASE_URL }, async t => {
 let fx, p;
 t.beforeEach(async () => { fx = await createSeasonFixture(); p = fx.pool; });
 t.afterEach(async () => { await fx.close(); });

 await t.test('unrelated topic shortages do not cancel a valid ranked admission', async () => {
  let f = await setup(p);
  await operation(p, f, 'cancel');
  const topic = randomUUID(), key = 'extra_' + randomUUID();
  await p.query('INSERT INTO categories(id,category_key,name) VALUES($1,$2,$2)', [topic, key]);
  await p.query('INSERT INTO questions(category) SELECT $1 FROM generate_series(1,3)', [key]);
  f = await publish(p, f, { topics: [...f.rules.topics, { id: topic, key, label: { en: 'Extra', uz: 'Qo‘shimcha' }, revision: 1 }] });
  await p.query("UPDATE seasons SET start_date=now()-interval '1 second' WHERE id=$1", [f.sid]);
  await p.query('SELECT season_activate($1)', [f.sid]);
  await p.query('UPDATE questions SET is_active=false WHERE category=$1', [key]);
  assert.equal((await admit(p, f)).context.rated, true);
  const short = await admit(p, { ...f, topic, key }, 2, 3);
  assert.equal(short.context, null);
  assert.equal(short.exclusionReason, 'content_unready', 'content exclusion lets ordinary ranked continue');
 });

 for (const decision of ['release', 'disqualify']) await t.test(decision + ' of an applied match preserves terminal accounting and settlement', async () => {
  const f = await setup(p), a = await admit(p, f), cap = await capture(p, f, a);
  await receipts(p, f, cap); await apply(p, cap.source);
  const before = await entries(p, f.sid);
  await review(p, f, await openCase(p, f, a.match, decision === 'disqualify' ? f.users[0] : null), decision);
  assert.equal((await p.query('SELECT status FROM season_match_admissions WHERE id=$1', [a.context.admissionId])).rows[0].status, 'applied');
  assert.deepEqual((await entries(p, f.sid)).map(e => e.rating), before.map(e => e.rating));
  const next = await admit(p, f, decision === 'release' ? 0 : 1, 2), nextCap = await capture(p, f, next, { winner: f.users[2] });
  await receipts(p, f, nextCap); assert.equal(await apply(p, nextCap.source), true);
  assert.equal((await end(p, f.sid)).finalized, true);
  assert.equal((await p.query('SELECT count(*)::int n FROM season_rating_ledger WHERE source_id=$1', [cap.source])).rows[0].n, 2);
 });

 await t.test('all match cases must resolve before accounting resumes', async () => {
  const f = await setup(p), a = await admit(p, f), cap = await capture(p, f, a);
  await receipts(p, f, cap);
  const first = await openCase(p, f, a.match), second = await openCase(p, f, a.match);
  await review(p, f, first);
  assert.equal(await apply(p, cap.source), false);
  assert.equal((await p.query('SELECT status FROM season_match_admissions WHERE id=$1', [a.context.admissionId])).rows[0].status, 'review');
  assert.ok((await entries(p, f.sid)).every(e => e.rated_games === 0 && e.qualifying_games === 0));
  await review(p, f, second);
  assert.equal(await apply(p, cap.source), true);
  assert.equal((await end(p, f.sid)).finalized, true);
 });

 await t.test('a case opened before capture still holds the completed source', async () => {
  const f = await setup(p), a = await admit(p, f);
  await p.query('SELECT season_start_admission($1)', [a.context.admissionId]);
  const id = await openCase(p, f, a.match), cap = await capture(p, f, a);
  await receipts(p, f, cap);
  assert.equal(await apply(p, cap.source), false);
  assert.equal((await p.query('SELECT status FROM season_result_sources WHERE id=$1', [cap.source])).rows[0].status, 'review');
  await review(p, f, id);
  assert.equal(await apply(p, cap.source), true);
 });

 await t.test('a live exclusion preserves ordinary acceptance and suppresses only seasonal credit', async () => {
  const f = await setup(p), a = await admit(p, f);
  await p.query('SELECT season_start_admission($1)', [a.context.admissionId]);
  await review(p, f, await openCase(p, f, a.match), 'exclude');
  const cap = await capture(p, f, a);
  await receipts(p, f, cap);
  await p.query('SELECT accept_season_match_completion($1,$2,$3)', [a.match, cap.input, cap.facts]);
  await assert.rejects(p.query('SELECT accept_season_match_completion($1,$2,$3)',
   [a.match, cap.input, { ...cap.facts, winnerId: f.users[1] }]), /SEASON_SOURCE_CONFLICT/);
  assert.equal(await apply(p, cap.source), false);
  const row = (await p.query(`SELECT a.status,a.terminal_reason,x.status AS source_status,
    (SELECT count(*)::int FROM accepted_match_results WHERE match_id=a.match_id) AS accepted
    FROM season_match_admissions a JOIN season_result_sources x ON x.admission_id=a.id WHERE a.match_id=$1`, [a.match])).rows[0];
  assert.deepEqual(row, { status: 'excluded', terminal_reason: 'Verified fixture review decision', source_status: 'ineligible', accepted: 1 });
  assert.equal((await end(p, f.sid)).finalized, true);
  assert.equal((await p.query('SELECT count(*)::int n FROM season_rating_ledger')).rows[0].n, 0);
 });

 await t.test('late ordinary completion after a reviewed exclusion cannot rewrite the seal', async () => {
  const f = await setup(p), a = await admit(p, f);
  await p.query('SELECT season_start_admission($1)', [a.context.admissionId]);
  await review(p, f, await openCase(p, f, a.match), 'exclude');
  const seal = await end(p, f.sid);
  const facts = { seasonId:f.sid, admissionId:a.context.admissionId, rulesHash:a.context.rulesHash,
    completedAtMs:Date.now(), reason:'completed', players:f.users.slice(0,2).map(userId=>({userId})) };
  const input = {state:{matchId:a.match,seasonContext:a.context}};
  for(let i=0;i<2;i++) await p.query('SELECT accept_season_match_completion($1,$2,$3)',[a.match,input,facts]);
  assert.equal((await p.query('SELECT input FROM accepted_match_results WHERE match_id=$1',[a.match])).rows.length,1);
  assert.equal((await p.query('SELECT count(*)::int n FROM season_result_sources')).rows[0].n,0);
  assert.equal((await p.query('SELECT evidence_hash FROM season_finalizations WHERE season_id=$1',[f.sid])).rows[0].evidence_hash,seal.evidenceHash);
 });

 for (const overlapping of [false, true]) await t.test('excluding a combined case clears only its own player hold, overlapping=' + overlapping, async () => {
  const f = await setup(p), a = await admit(p, f), cap = await capture(p, f, a);
  await receipts(p, f, cap); assert.equal(await apply(p, cap.source), true);
  const combined = await openCase(p, f, a.match, f.users[0]);
  const other = overlapping ? await openCase(p, f, null, f.users[0]) : null;
  await review(p, f, combined, 'exclude');
  if (other) {
   assert.equal((await admit(p, f)).exclusionReason, 'integrity_hold');
   await review(p, f, other);
  }
  assert.ok((await entries(p, f.sid)).every(e => e.eligibility === 'eligible' && e.rated_games === 0));
  const next = await admit(p, f);
  assert.ok(next.context);
  await p.query("SELECT season_cancel_admission($1,'fixture finished')", [next.context.admissionId]);
  assert.equal((await end(p, f.sid)).finalized, true);
 });

 await t.test('an expired empty admission keeps its case until evidence arrives', async () => {
  const f = await setup(p), a = await admit(p, f);
  await p.query('SELECT season_start_admission($1)', [a.context.admissionId]);
  // Move only this private schema's clock boundaries past the deadline.
  await p.query(`ALTER TABLE season_match_admissions DISABLE TRIGGER season_admission_facts_immutable;
   UPDATE season_match_admissions SET admitted_at=now()-interval '1 hour',completion_deadline=now()-interval '1 second';
   ALTER TABLE season_match_admissions ENABLE TRIGGER season_admission_facts_immutable`);
  await p.query("SELECT season_maintenance('expiry',15)");
  const open = async () => (await p.query("SELECT id FROM season_cases WHERE state='open'")).rows;
  const [held] = await open();
  await assert.rejects(review(p, f, held.id), /SEASON_EXPIRED_ADMISSION_WITHOUT_EVIDENCE/);
  assert.deepEqual(await open(), [held]);
  const cap = await capture(p, f, a);
  assert.deepEqual(await open(), [held], 'late capture must not duplicate the existing case');
  await receipts(p, f, cap); await review(p, f, held.id);
  assert.equal(await apply(p, cap.source), true);
  assert.equal((await end(p, f.sid)).finalized, true);
 });

 await t.test('completion compares integral millisecond bounds and flags genuine clock skew', async () => {
  const f = await setup(p);
  for (const offset of [0, -1]) {
   const a = await admit(p, f);
   const cap = await capture(p, f, a, { completedAtMs: a.context.admittedAtMs + offset });
   const cases = (await p.query("SELECT id,reason FROM season_cases WHERE state='open' AND match_id=$1", [a.match])).rows;
   await receipts(p, f, cap);
   if (offset < 0) {
    assert.deepEqual(cases.map(c => c.reason), ['completion_before_admission']);
    assert.equal(await apply(p, cap.source), false);
    await review(p, f, cases[0].id, 'exclude');
   } else {
    assert.deepEqual(cases, []);
    assert.equal(await apply(p, cap.source), true);
   }
  }
  assert.equal((await end(p, f.sid)).finalized, true);
 });

 await t.test('missing ordinary receipts escalate once and late receipts re-enter ordered verification', async () => {
  const f = await setup(p), a = await admit(p, f), cap = await capture(p, f, a);
  const pass = async () => {
   await p.query("UPDATE season_jobs SET next_attempt_at=now() WHERE kind='apply'");
   await p.query("UPDATE season_result_sources SET retry_at=now() WHERE status='pending'");
   await p.query("SELECT season_maintenance('receipt-worker',15)");
  };
  for (let i = 0; i < 10; i++) await pass();
  const state = async () => (await p.query('SELECT status,attempts,last_error FROM season_result_sources WHERE id=$1', [cap.source])).rows[0];
  assert.deepEqual(await state(), { status: 'review', attempts: 8, last_error: 'ordinary_receipt_missing' });
  const cases = async () => (await p.query('SELECT reason,state FROM season_cases ORDER BY created_at')).rows;
  assert.deepEqual(await cases(), [{ reason: 'ordinary_receipt_missing', state: 'open' }]);
  const other = await openCase(p, f, a.match);
  await receipts(p, f, cap); await pass();
  assert.equal((await state()).status, 'review', 'keep independent operator hold');
  assert.equal((await cases())[0].state, 'released');
  await review(p, f, other);
  await pass(); await pass();
  assert.equal((await state()).status, 'applied');
  assert.equal((await p.query('SELECT count(*)::int n FROM season_rating_ledger')).rows[0].n, 2);
  assert.equal((await end(p, f.sid)).finalized, true);
 });

 for (const conflict of [false, true]) await t.test('late receipt verification never assumes a match outcome, conflict=' + conflict, async () => {
  const f = await setup(p), a = await admit(p, f), cap = await capture(p, f, a);
  for(let i=0;i<8;i++) assert.equal(await apply(p,cap.source),false);
  await receipts(p, f, cap);
  if(conflict) await p.query(`UPDATE storage SET value=jsonb_set(value,'{result}','"draw"')
   WHERE collection='effect_receipts' AND user_id=$1`, [f.users[0]]);
  await p.query("SELECT season_maintenance('recheck',15)");
  const row=(await p.query('SELECT status,last_error FROM season_result_sources WHERE id=$1',[cap.source])).rows[0];
  const reviews=(await p.query("SELECT reason FROM season_cases WHERE state='open'")).rows;
  if(conflict) {
   assert.deepEqual(row,{status:'review',last_error:'ordinary_receipt_conflict'});
   assert.deepEqual(reviews,[{reason:'ordinary_receipt_conflict'}]);
   assert.ok((await entries(p,f.sid)).every(e=>e.rated_games===0));
  } else {
   assert.deepEqual(row,{status:'applied',last_error:null});
   assert.deepEqual(reviews,[]);
   await p.query("SELECT season_maintenance('recheck',15)");
   assert.ok((await entries(p,f.sid)).every(e=>e.rated_games===1));
  }
 });

 await t.test('an earlier reschedule starts through the worker at the new time', async () => {
  let f = await setup(p); await operation(p, f, 'cancel'); f = await publish(p, f);
  await p.query("UPDATE season_jobs SET state='complete' WHERE season_id<>$1", [f.sid]);
  const startsAtMs = Date.now() + 1000;
  await operation(p, f, 'reschedule', { startsAtMs, endsAtMs: startsAtMs + 7 * 86400000 });
  const job = (await p.query('SELECT next_attempt_at FROM season_jobs WHERE season_id=$1', [f.sid])).rows[0];
  assert.equal(job.next_attempt_at.getTime(), startsAtMs);
  await new Promise(resolve => setTimeout(resolve, 1100));
  await p.query("SELECT season_maintenance('recovery-fixture',15)");
  assert.equal((await p.query('SELECT lifecycle FROM seasons WHERE id=$1', [f.sid])).rows[0].lifecycle, 'active');
 });

 await t.test('rescheduling invalidates an old activation lease', async () => {
  let f = await setup(p); await operation(p, f, 'cancel'); f = await publish(p, f);
  await p.query("UPDATE season_jobs SET state='complete' WHERE season_id<>$1", [f.sid]);
  await dueJob(p, f.sid);
  const old = (await p.query("SELECT season_claim_job('old-worker','lifecycle') j")).rows[0].j;
  const startsAtMs = Date.now() + 60000;
  await operation(p, f, 'reschedule', { startsAtMs, endsAtMs: startsAtMs + 7 * 86400000 });
  await assert.rejects(p.query('SELECT season_run_job($1,$2,$3,15)', [old.id, 'old-worker', old.generation]), /SEASON_STALE_LEASE/);
 });

 for (const polls of [7, 31]) await t.test(polls + ' successful polls leave the full error retry budget available', async () => {
  let f = await setup(p); await operation(p, f, 'cancel'); f = await publish(p, f);
  await p.query("UPDATE season_jobs SET state='complete' WHERE season_id<>$1", [f.sid]);
  await p.query("UPDATE seasons SET start_date=now()-interval '1 second' WHERE id=$1", [f.sid]);
  await p.query('UPDATE season_control SET admissions_enabled=false');
  for (let i = 0; i < polls; i++) {
   await dueJob(p, f.sid);
   const j = (await p.query("SELECT season_claim_job('fixture-worker','lifecycle') j")).rows[0].j;
   const run = (await p.query('SELECT season_run_job($1,$2,$3,15) r', [j.id, 'fixture-worker', j.generation])).rows[0].r;
   assert.equal(run.result.reason, 'worker_unready');
  }
  await p.query('UPDATE season_control SET admissions_enabled=true');
  await p.query("UPDATE storage SET value=jsonb_build_object('mmr','malformed') WHERE user_id=$1 AND key='global_mmr'", [f.users[0]]);
  await dueJob(p, f.sid);
  await p.query("SELECT season_maintenance('fixture-worker',15)");
  let job = (await p.query('SELECT * FROM season_jobs WHERE season_id=$1', [f.sid])).rows[0];
  assert.equal(job.state, 'retry'); assert.match(job.error, /SEASON_MALFORMED_SEED/);
  for (let failures = 2; failures <= 8; failures++) {
   await dueJob(p, f.sid); await p.query("SELECT season_maintenance('fixture-worker',15)");
   job = (await p.query('SELECT * FROM season_jobs WHERE season_id=$1', [f.sid])).rows[0];
   assert.equal(job.state, failures === 8 ? 'review' : 'retry');
  }
  await p.query("UPDATE storage SET value=jsonb_build_object('mmr',1000) WHERE user_id=$1 AND key='global_mmr'", [f.users[0]]);
  await operation(p, f, 'reconcile');
  for (let i = 0; i < 3; i++) await p.query("SELECT season_maintenance('fixture-worker',15)");
  assert.equal((await p.query('SELECT lifecycle FROM seasons WHERE id=$1', [f.sid])).rows[0].lifecycle, 'active');
  assert.equal((await p.query("SELECT consecutive_failures FROM season_jobs WHERE season_id=$1 AND kind='lifecycle'", [f.sid])).rows[0].consecutive_failures, 0);
 });

 await t.test('archiving a cancelled competition preserves a nonfinal board and forbids outcomes', async () => {
  const f = await setup(p), a = await admit(p, f), cap = await capture(p, f, a);
  await receipts(p, f, cap); await apply(p, cap.source);
  await operation(p, f, 'cancel'); await operation(p, f, 'archive');
  const board = (await p.query('SELECT season_board($1,$2) b', [f.sid, f.users[0]])).rows[0].b;
  assert.equal(board.final, false); assert.ok(board.snapshotId); assert.ok(board.createdAtMs > 0);
  await assert.rejects(p.query('SELECT season_finalize($1)', [f.sid]), /SEASON_CANCELLED/);
  await assert.rejects(p.query('SELECT season_correction_preview($1,$2,$3)', [f.sid, await revision(p, f.sid), 'Cancelled seasons have no competitive result']), /SEASON_FINAL_REVISION_REQUIRED/);
  assert.equal((await p.query('SELECT count(*)::int n FROM season_finalizations WHERE season_id=$1', [f.sid])).rows[0].n, 0);
  assert.equal((await p.query('SELECT count(*)::int n FROM season_reward_entitlements WHERE season_id=$1', [f.sid])).rows[0].n, 0);
 });
});

test('recovery migration repairs old queue damage without changing sealed evidence or ownership', { skip: !process.env.SEASON_TEST_DATABASE_URL }, async () => {
 const fx = await createSeasonFixture(undefined, { through: 124 }), p = fx.pool;
 try {
  const reward = { id: 'recovery_title', version: 1, kind: 'title', name: { en: 'Scholar', uz: 'Bilimdon' }, description: { en: 'Permanent title', uz: 'Doimiy unvon' }, asset: null };
  const sealed = await setup(p, { rewards: [reward], rewardRules: [{ id: 'participation', family: 'participation', basis: 'participation', rewardId: reward.id, minimumGames: 1, minimumOpponents: 1 }] });
  const applied = await admit(p, sealed), accepted = await capture(p, sealed, applied);
  await receipts(p, sealed, accepted); await apply(p, accepted.source); await end(p, sealed.sid);
  await p.query('SELECT season_grant_entitlement(id) FROM season_reward_entitlements WHERE season_id=$1', [sealed.sid]);
  await review(p, sealed, await openCase(p, sealed, applied.match));
  assert.equal((await p.query('SELECT status FROM season_match_admissions WHERE id=$1', [applied.context.admissionId])).rows[0].status, 'captured');
  const active = await setup(p), waiting = await admit(p, active), pending = await capture(p, active, waiting);
  await receipts(p, active, pending);
  const released = await openCase(p, active, waiting.match), held = await openCase(p, active, waiting.match);
  await review(p, active, released);
  assert.equal((await p.query('SELECT status FROM season_result_sources WHERE id=$1', [pending.source])).rows[0].status, 'pending');
  const oldStart = Date.now() + 15 * 86400000;
  const scheduled = await publish(p, active, { startsAtMs: oldStart, endsAtMs: oldStart + 7 * 86400000 });
  const newStart = Date.now() + 8 * 86400000;
  await operation(p, scheduled, 'reschedule', { startsAtMs: newStart, endsAtMs: newStart + 7 * 86400000 });
  assert.equal((await p.query('SELECT next_attempt_at FROM season_jobs WHERE season_id=$1', [scheduled.sid])).rows[0].next_attempt_at.getTime(), oldStart);
  async function evidence() {
   const result = {};
   for (const table of ['season_rating_ledger', 'season_finalizations', 'season_outcomes', 'season_reward_entitlements', 'season_cosmetic_grants'])
    result[table] = (await p.query('SELECT to_jsonb(t) data FROM ' + table + ' t ORDER BY to_jsonb(t)::text')).rows;
   result.sources = (await p.query('SELECT id,facts,facts_hash FROM season_result_sources ORDER BY id')).rows;
   return result;
  }
  const before = await evidence();
  assert.equal(before.season_cosmetic_grants.length, 2);
  await p.query(fs.readFileSync(path.join(__dirname, '../../migrations/127_season_review_recovery.sql'), 'utf8'));
  assert.deepEqual(await evidence(), before);
  assert.equal((await p.query('SELECT status FROM season_match_admissions WHERE id=$1', [applied.context.admissionId])).rows[0].status, 'applied');
  assert.equal((await p.query('SELECT status FROM season_result_sources WHERE id=$1', [pending.source])).rows[0].status, 'review');
  assert.equal((await p.query('SELECT next_attempt_at FROM season_jobs WHERE season_id=$1', [scheduled.sid])).rows[0].next_attempt_at.getTime(), newStart);
  assert.equal(await apply(p, pending.source), false);
  await review(p, active, held); assert.equal(await apply(p, pending.source), true);
  assert.equal((await end(p, active.sid)).finalized, true);
  assert.equal((await p.query('SELECT extract(epoch FROM season_retry_delay(2147483647))::integer seconds')).rows[0].seconds, 3600);
 } finally { await fx.close(); }
});
