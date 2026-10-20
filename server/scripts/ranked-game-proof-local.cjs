#!/usr/bin/env node
// Actual SDK/socket games and service RPC recovery in the disposable opponent
// lab. Only fixed localhost ports/database with the explicit lab guard are used.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { Pool } = require('../node_modules/pg');
const { Client } = require('../../client/node_modules/@heroiclabs/nakama-js');
globalThis.window = globalThis;
const root = path.resolve(__dirname, '../..');
const db = new Pool({ connectionString: 'postgresql://postgres@127.0.0.1:55451/opponent_preference_test' });
const api = new Client('isolated-opponent-preference', '127.0.0.1', '57550', false, 10000, false);
const fixtureFile = path.join(root, 'logs/ranked-game-proof-fixture.json');
const sockets = [], results = [];
let fixture, adminSession, offline = false, trigger = false;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function rpc(session, name, payload = {}) {
  const result = await api.rpc(session, name, payload);
  return typeof result.payload === 'string' ? JSON.parse(result.payload) : result.payload;
}
async function wait(predicate, timeout = 10000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline && !await predicate()) await sleep(40);
  assert.equal(await predicate(), true, 'Timed out awaiting live server behavior');
}
function record(name, detail = {}) {
  results.push({ case: name, passed: true, ...detail });
  console.log(JSON.stringify({ ...results.at(-1), measuredChecksCompleted: results.length }));
}
async function seed() {
  const category = 'rgame_' + crypto.randomBytes(5).toString('hex');
  const parent = await db.query(`INSERT INTO categories(category_key,name,is_active,min_questions_required,questions_per_match,rating_policy)
    VALUES($1,$1,true,3,3,'global') RETURNING id`, [category]);
  const leaf = category + '_leaf';
  const child = await db.query(`INSERT INTO categories(category_key,name,parent_id,is_active,min_questions_required,questions_per_match,rating_policy)
    VALUES($1,$1,$2,true,3,3,'inherit') RETURNING id`, [leaf, parent.rows[0].id]);
  await db.query(`INSERT INTO questions(category,category_id,difficulty,question_text,options,correct_index,is_active)
    SELECT $1,$2,'easy','Live ranked proof question '||i,'["Correct","Wrong","Other"]'::jsonb,0,true FROM generate_series(1,22)i`, [leaf, child.rows[0].id]);
  fs.mkdirSync(path.dirname(fixtureFile), { recursive: true });
  fs.writeFileSync(fixtureFile, JSON.stringify({ category, leaf }, null, 2));
  console.log(JSON.stringify({ fixture: fixtureFile, restartLocalRuntime: true }));
}
async function actor() {
  const session = await api.authenticateCustom('quizzy_rgame_' + crypto.randomUUID(), true);
  await db.query(`UPDATE storage SET value=jsonb_set(value,'{mmr}','1000'::jsonb),version=md5(random()::text)
    WHERE collection='player_data' AND key='global_mmr' AND user_id=$1`, [session.user_id]);
  await db.query(`INSERT INTO storage(collection,key,user_id,value,version,read,write)
    VALUES('player_data','category_mmr',$1,$2::jsonb,md5(random()::text),2,0)
    ON CONFLICT(collection,key,user_id) DO UPDATE SET value=EXCLUDED.value,version=EXCLUDED.version`,
  [session.user_id, JSON.stringify({ [fixture.leaf]: { mmr: 1000, gamesPlayed: 10 } })]);
  const socket = api.createSocket(false, false); sockets.push(socket); await socket.connect(session, true);
  const value = { session, socket, packets: [], matched: null, searchId: null, matchId: null };
  socket.onmatchmakermatched = data => { value.matched = data; value.matchId = data.match_id; };
  socket.onmatchdata = data => {
    try { value.packets.push({ op: data.op_code, payload: JSON.parse(new TextDecoder().decode(data.data)), at: Date.now() }); }
    catch (error) { value.packetError = error; }
  };
  return value;
}
async function begin(actor) {
  const result = await rpc(actor.session, 'begin_matchmaking', { searchId: 'rgame_' + crypto.randomUUID(),
    category: fixture.category, subcategories: [fixture.leaf], allInCategory: false,
    ...(actor.searchId ? { replacesSearchId: actor.searchId } : {}) });
  actor.searchId = result.searchId; actor.matched = null; actor.matchId = null; actor.packets = [];
  return result;
}
async function ticket(actor, generation = 1) {
  return actor.socket.addMatchmaker('*', 2, 2, { search_id: actor.searchId, search_protocol: '2',
    account_id: '00000000-0000-4000-8000-000000000000', opponent_band: 'client forged' }, { search_generation: generation, mmr: 0, range: 200 });
}
async function allocate(actors) {
  for (const actor of actors) await begin(actor);
  const started = Date.now();
  const tickets = [];
  for (const actor of actors) tickets.push(await ticket(actor));
  const ratings = await Promise.all(actors.map(async actor => (await data(actor, 'global_mmr')).value.mmr));
  const gap = Math.abs(ratings[0] - ratings[1]);
  assert.ok(gap <= 200, 'Fixture remains within unchanged hard maximum');
  if (gap > 100) {
    const waitMs = gap > 150 ? 61000 : 31000;
    console.log(JSON.stringify({ case: 'existing_rating_window_timer', ratingGap: gap, waitMs,
      note: 'Real search age; renew native tickets after the existing window expands.' }));
    await sleep(waitMs);
    for (const [index, actor] of actors.entries()) {
      await actor.socket.removeMatchmaker(tickets[index].ticket);
      await ticket(actor, 2);
    }
  }
  await wait(() => actors.every(actor => actor.matched), 6000);
  assert.ok(actors[0].matchId); assert.equal(actors[0].matchId, actors[1].matchId);
  return { matchId: actors[0].matchId, queueMs: Date.now() - started };
}
async function join(actors) { await Promise.all(actors.map(actor => actor.socket.joinMatch(actor.matchId))); }
async function data(actor, key, collection = 'player_data') {
  const rows = await db.query('SELECT value,version,read,write FROM storage WHERE user_id=$1 AND collection=$2 AND key=$3', [actor.session.user_id, collection, key]);
  return rows.rows[0];
}
async function accepted(matchId) { return (await db.query('SELECT completed,input,result FROM accepted_match_results WHERE match_id=$1', [matchId])).rows[0]; }
async function ban(actor, active = true, expires = null) {
  if (!active) return db.query('UPDATE user_bans SET is_active=false WHERE user_id=$1', [actor.session.user_id]);
  return db.query(`INSERT INTO user_bans(user_id,banned_by,reason,is_permanent,expires_at,is_active)
    VALUES($1,$1,'Private local proof note', $2,$3,true)`, [actor.session.user_id, !expires, expires]);
}
async function setOffline(value) {
  if (value === offline) return;
  await db.query(value ? 'ALTER FUNCTION ranked_account_eligibility(uuid[]) RENAME TO ranked_account_eligibility_proof_offline'
    : 'ALTER FUNCTION ranked_account_eligibility_proof_offline(uuid[]) RENAME TO ranked_account_eligibility');
  offline = value;
}
async function rejected(action, token) {
  try { await action(); assert.fail('Ineligible ranked action unexpectedly succeeded'); }
  catch (error) {
    const detail = typeof error.json === 'function' ? await error.json() : error;
    const message = JSON.stringify(detail) + ' ' + (error.message || '');
    assert.ok(message.includes(token), 'Safe typed admission error expected: ' + message);
    assert.equal(message.includes('Private local proof note'), false);
    return message;
  }
}
async function reset(actor) {
  await db.query("UPDATE users SET metadata=metadata-'isBot'-'is_bot'-'isTestAccount'-'is_test_account'-'isQA',disable_time=to_timestamp(0) WHERE id=$1", [actor.session.user_id]);
  await ban(actor, false);
}
async function clean(actors) {
  for (const actor of actors) {
    if (actor.searchId) { try { await rpc(actor.session, 'cancel_matchmaking', { searchId: actor.searchId }); } catch (_) {} }
    actor.socket.disconnect(false);
  }
}
async function admission() {
  for (const flag of ['isBot', 'is_bot', 'isTestAccount', 'is_test_account', 'isQA', 'disabled', 'ban']) {
    const player = await actor();
    try {
      await begin(player);
      if (flag === 'disabled') await db.query('UPDATE users SET disable_time=now() WHERE id=$1', [player.session.user_id]);
      else if (flag === 'ban') await ban(player);
      else await db.query('UPDATE users SET metadata=jsonb_set(metadata,$2::text[],\'true\'::jsonb) WHERE id=$1', [player.session.user_id, [flag]]);
      await rejected(() => begin(player), 'RANKED_ACCOUNT_INELIGIBLE');
      await rejected(() => ticket(player), 'RANKED_ACCOUNT_INELIGIBLE');
      record('admission_' + flag, { beginDenied: true, rawTicketDenied: true });
    } finally { await reset(player); await clean([player]); }
  }
  const player = await actor();
  try {
    await begin(player); await setOffline(true);
    await rejected(() => begin(player), 'RANKED_ELIGIBILITY_UNAVAILABLE');
    await rejected(() => ticket(player), 'RANKED_ELIGIBILITY_UNAVAILABLE');
    record('eligibility_source_retryable', { beginDenied: true, rawTicketDenied: true });
  } finally { await setOffline(false); await clean([player]); }
  const expired = await actor();
  try {
    await ban(expired, true, new Date(Date.now() - 60000));
    await db.query("UPDATE users SET metadata=jsonb_set(metadata,'{seasonOptOut}','true'::jsonb) WHERE id=$1", [expired.session.user_id]);
    await begin(expired); await ticket(expired);
    record('expired_ban_and_season_optout_admitted');
  } finally { await clean([expired]); }
}
async function preplay(sourceFailure) {
  const actors = [await actor(), await actor()];
  try {
    const allocated = await allocate(actors);
    if (sourceFailure) await setOffline(true); else await ban(actors[1]);
    await join(actors);
    await wait(() => actors.every(actor => actor.packets.some(packet => packet.op === 30)), 12000);
    for (const player of actors) {
      assert.equal(player.packets.some(packet => packet.op === 20), false, 'No first question may publish');
      const result = player.packets.find(packet => packet.op === 30).payload;
      assert.equal(result.reason, 'cancelled');
      assert.equal(result.rankedAdmissionError?.retryable, sourceFailure);
      for (const change of Object.values(result.mmrChanges)) assert.equal(change.change, 0);
      assert.equal((await data(player, 'global_mmr')).value.mmr, 1000);
      assert.equal(await data(player, 'ranked:' + allocated.matchId, 'effect_receipts'), undefined);
      assert.equal(await data(player, 'recent_ranked_opponents'), undefined);
      assert.equal(await data(player, 'ranked_conduct'), undefined);
      assert.equal((await data(player, 'game_state', 'player_state'))?.value.matchId || null, null);
      assert.equal(JSON.stringify(result).includes('Private local proof note'), false);
    }
    assert.equal((await accepted(allocated.matchId)).completed, true);
    record(sourceFailure ? 'preplay_source_failure_cancels' : 'ban_after_allocation_cancels', { zeroRating: true, zeroConduct: true, ownershipReleased: true });
  } finally {
    if (sourceFailure) await setOffline(false); else await ban(actors[1], false);
    await clean(actors);
  }
}
async function answer(player, question, correct) {
  const answerIndex = question.question.options.findIndex(option => option === (correct ? 'Correct' : 'Wrong'));
  assert.ok(answerIndex >= 0, 'Fixture answer retained after option shuffling');
  await player.socket.sendMatchState(player.matchId, 10, new TextEncoder().encode(JSON.stringify({
    answerIndex, questionNumber: question.questionNumber, questionId: question.question.id })));
}
function question(player, number) {
  return player.packets.find(packet => packet.op === 20 && packet.payload.answersAvailable === true
    && Array.isArray(packet.payload.question?.options) && packet.payload.question.options.length > 0
    && (number === undefined || packet.payload.questionNumber === number))?.payload;
}
async function checkRatings(actors, matchId, before, historyCount = 1) {
  const durable = await accepted(matchId); assert.equal(durable.completed, true);
  for (const [index, player] of actors.entries()) {
    const row = await data(player, 'ranked:' + matchId, 'effect_receipts'), delta = index ? -30 : 30;
    assert.equal(row.read, 0); assert.equal(row.write, 0);
    assert.equal(row.value.globalChange, delta); assert.equal(row.value.change, delta);
    assert.equal(row.value.completedAt, durable.input.state.completedAtMs);
    assert.equal(row.value.ordinaryRanked, true);
    assert.equal((await data(player, 'global_mmr')).value.mmr, before[index] + delta);
    const history = await data(player, 'recent_ranked_opponents');
    assert.equal(history.read, 0); assert.equal(history.write, 0);
    assert.equal(history.value.opponents.length, historyCount);
    assert.deepEqual(history.value.opponents[0], { userId: actors[1 - index].session.user_id, completedAt: durable.input.state.completedAtMs });
  }
  // Nakama's public storage API cannot read the private opponent histories.
  const publicRead = await api.readStorageObjects(actors[0].session, { object_ids: actors.map(player => ({
    collection: 'player_data', key: 'recent_ranked_opponents', user_id: player.session.user_id })) });
  assert.equal(publicRead.objects.length, 0);
}
async function reconciliation() {
  const response = await fetch('http://127.0.0.1:57550/v2/rpc/_cron_progression_reconcile?http_key=isolated-opponent-preference-http', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify('{}') });
  const body = await response.json(); assert.equal(response.ok, true, JSON.stringify(body));
  return typeof body.payload === 'string' ? JSON.parse(body.payload) : body.payload;
}
async function snapshot(actors) {
  const value = [];
  for (const player of actors) for (const key of ['global_mmr', 'category_mmr', 'recent_ranked_opponents']) value.push(await data(player, key));
  return value;
}
async function admin() {
  if (!adminSession) {
    adminSession = await api.authenticateCustom('admin_token_999000199', true, undefined,
      { adminToken: 'opponent-local-admin', adminTelegramId: '999000199' });
    // Local testing session only; keep tokens out of reports and console output.
    const file = '/tmp/opponent-preference-admin-session.json';
    fs.writeFileSync(file, JSON.stringify({ token: adminSession.token, refreshToken: adminSession.refresh_token,
      userId: adminSession.user_id, telegramId: 999000199, endpoint: 'http://127.0.0.1:57550', serverKey: 'isolated-opponent-preference' }), { mode: 0o600 });
    fs.chmodSync(file, 0o600);
  }
  return adminSession;
}
async function lift(player) {
  const session = await admin(), status = await rpc(session, 'admin_get_ranked_conduct', { userId: player.session.user_id });
  assert.ok(status.cooldownUntil > Date.now(), 'Existing ordinary forfeit conduct cooldown is respected');
  const result = await rpc(session, 'admin_lift_ranked_restriction', { userId: player.session.user_id,
    expectedRevision: status.revision, operationId: crypto.randomUUID(),
    reason: 'Disposable real-game fair-play proof: lift only this local test account between controlled games.' });
  assert.equal(result.success, true);
}
async function blockHistory(player) {
  assert.match(player.session.user_id, /^[0-9a-f-]{36}$/);
  await db.query(`CREATE OR REPLACE FUNCTION local_proof_history_failure() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF NEW.collection='player_data' AND NEW.key='recent_ranked_opponents' AND NEW.user_id::text=TG_ARGV[0]
      THEN RAISE EXCEPTION 'Local history-write failure fixture'; END IF; RETURN NEW; END $$`);
  await db.query("CREATE TRIGGER local_proof_history_failure BEFORE INSERT OR UPDATE ON storage FOR EACH ROW EXECUTE FUNCTION local_proof_history_failure('" + player.session.user_id + "')");
  trigger = true;
}
async function unblockHistory() {
  if (!trigger) return;
  await db.query('DROP TRIGGER local_proof_history_failure ON storage'); trigger = false;
  await db.query('DROP FUNCTION local_proof_history_failure()');
}
async function liveGames() {
  const actors = [await actor(), await actor()];
  try {
    const normal = await allocate(actors); await join(actors);
    for (let number = 1; number <= 3; number++) {
      await wait(() => actors.every(actor => question(actor, number)), 15000);
      if (number === 1) await ban(actors[1]);
      await sleep(800);
      for (const [index, player] of actors.entries()) await answer(player, question(player, number), index === 0);
    }
    await wait(() => actors.every(actor => actor.packets.some(packet => packet.op === 30)), 15000);
    await checkRatings(actors, normal.matchId, [1000, 1000]);
    assert.equal(actors[0].packets.find(packet => packet.op === 30).payload.reason, 'completed');
    record('started_game_completes_after_ban', { playedQuestions: 3, committedGlobalAndTopicDeltas: [30, -30], privateHistory: true });
    await ban(actors[1], false);
    for (const player of actors) await player.socket.leaveMatch(player.matchId);
    const repeat = await allocate(actors);
    assert.ok(repeat.queueMs < 2500, 'Recent pair has no extra waiting period');
    record('next_recent_pair_allowed', { queueMs: repeat.queueMs });
    await join(actors);
    await wait(() => actors.every(actor => question(actor)), 15000);
    await sleep(800);
    for (const [index, player] of actors.entries()) await answer(player, question(player), index === 0);
    await blockHistory(actors[1]);
    await rpc(actors[1].session, 'match_control', { matchId: repeat.matchId, action: 'leave' });
    const pending = await accepted(repeat.matchId);
    assert.equal(pending.completed, false);
    for (const player of actors) {
      assert.equal(await data(player, 'ranked:' + repeat.matchId, 'effect_receipts'), undefined, 'Both rating receipts roll back together');
      assert.equal((await data(player, 'global_mmr')).value.mmr, player === actors[0] ? 1030 : 970);
      assert.equal((await data(player, 'recent_ranked_opponents')).value.opponents[0].completedAt,
        (await accepted(normal.matchId)).input.state.completedAtMs, 'Both histories remain at the prior completed game');
    }
    record('history_failure_preserves_paired_rating_atomicity');
    await db.query("UPDATE accepted_match_results SET retry_at=now()-interval '1 second' WHERE match_id=$1", [repeat.matchId]);
    await unblockHistory();
    const recovery = await reconciliation();
    await wait(async () => (await accepted(repeat.matchId))?.completed, 10000);
    await checkRatings(actors, repeat.matchId, [1030, 970]);
    assert.equal((await data(actors[1], 'ranked:' + repeat.matchId, 'effect_receipts')).value.qualifying, false);
    assert.equal((await data(actors[1], 'ranked_conduct')).value.incidents.length, 1);
    record('played_forfeit_completion_recovers', { recoveredMatches: recovery.recoveredMatches, committedGlobalAndTopicDeltas: [30, -30], originalCompletionTime: true });
    const before = await snapshot(actors);
    await db.query("UPDATE accepted_match_results SET completed=false,retry_at=now()-interval '1 second' WHERE match_id=$1", [repeat.matchId]);
    const replay = await reconciliation();
    assert.ok(replay.recoveredMatches >= 1, 'Real service RPC replayed the accepted durable result');
    assert.equal((await accepted(repeat.matchId)).completed, true);
    assert.deepEqual(await snapshot(actors), before, 'Receipt replay preserves rating/history values and storage versions');
    assert.equal((await data(actors[1], 'ranked_conduct')).value.incidents.length, 1);
    record('durable_completion_replay_idempotent', { recoveredMatches: replay.recoveredMatches, unchangedRatingAndHistoryVersions: true });
    for (let index = 2; index <= 3; index++) {
      await lift(actors[1]);
      for (const player of actors) await player.socket.leaveMatch(player.matchId);
      const next = await allocate(actors); await join(actors);
      await wait(() => actors.every(actor => question(actor)), 15000);
      await sleep(800);
      for (const [position, player] of actors.entries()) await answer(player, question(player), position === 0);
      await rpc(actors[1].session, 'match_control', { matchId: next.matchId, action: 'leave' });
      await wait(async () => (await accepted(next.matchId))?.completed, 10000);
      await checkRatings(actors, next.matchId, [1030 + index * 30 - 30, 970 - index * 30 + 30]);
      record('additional_actual_forfeit_' + index, { matchId: next.matchId, auditedConductLift: true, committedGlobalAndTopicDeltas: [30, -30] });
    }
    const games = await db.query(`SELECT match_id,result->>'reason' AS reason FROM accepted_match_results
      WHERE completed AND input->'state'->'players' ? $1 AND input->'state'->'players' ? $2
      AND result->>'reason' IN ('forfeit','surrender','afk') ORDER BY accepted_at`, actors.map(player => player.session.user_id));
    assert.equal(games.rowCount, 3, 'Three genuine played forfeit gains available to the detector');
    record('three_real_forfeit_detector_sources', { subjectId: actors[0].session.user_id,
      opponentId: actors[1].session.user_id, sourceMatchIds: games.rows.map(row => row.match_id),
      adminSessionFile: '/tmp/opponent-preference-admin-session.json' });
  } finally { await unblockHistory(); await ban(actors[1], false); await clean(actors); }
}
async function run() {
  fixture = JSON.parse(fs.readFileSync(fixtureFile));
  await admission(); await preplay(false); await preplay(true); await liveGames();
  const report = { nakama: '3.21.1+cd82b6c5', recordedAt: new Date().toISOString(), transport: 'Actual Nakama JS SDK sockets and HTTP service RPC',
    fixtures: { category: fixture.category, database: 'opponent_preference_test', socketPort: 57550 }, cases: results, passed: results.length };
  fs.writeFileSync(path.join(root, 'logs/ranked-game-runtime-proof.json'), JSON.stringify(report, null, 2));
}
(async () => {
  assert.ok(process.argv.includes('--seed') || process.argv.includes('--run'), 'Use --seed then --run in the dedicated local lab');
  const guard = await db.query("SELECT stack_id FROM local_opponent_preference_guard WHERE stack_id='isolated-opponent-preference-20261012'");
  assert.equal(guard.rowCount, 1, 'Disposable lab guard missing');
  if (process.argv.includes('--seed')) await seed(); else await run();
})().catch(error => { console.error(error.stack || error); process.exitCode = 1; }).finally(async () => {
  try { await unblockHistory(); await setOffline(false); } catch (error) { console.error(error.message); }
  for (const socket of sockets) { try { socket.disconnect(false); } catch (_) {} }
  await db.end(); process.exit(process.exitCode || 0);
});
