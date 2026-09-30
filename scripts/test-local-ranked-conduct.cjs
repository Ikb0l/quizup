// Exercises the real local Nakama runtime with two new disposable player accounts.
// Uses existing ui_preview_english topics; never accepts a remote target.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { Client } = require('../client/node_modules/@heroiclabs/nakama-js');
globalThis.window = globalThis;
const root = path.resolve(__dirname, '..');
const env = Object.fromEntries(fs.readFileSync(path.join(root, '.env.wsl'), 'utf8').split(/\r?\n/)
  .filter(line => /^[A-Z][A-Z0-9_]*=/.test(line)).map(line => {
    const at = line.indexOf('='); return [line.slice(0, at), line.slice(at + 1).replace(/^['"]|['"]$/g, '')];
  }));
const api = new Client(env.NAKAMA_SERVER_KEY, '127.0.0.1', '7350', false, 10000, false);
const actors = [], passed = [];
const report = name => { passed.push(name); console.log('PASS ' + name); };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const rpc = async (session, name, payload = {}) => {
  let result;
  try { result = await api.rpc(session, name, payload); }
  catch (error) { if (error instanceof Response) throw new Error(await error.text()); throw error; }
  return typeof result.payload === 'string' ? JSON.parse(result.payload) : result.payload;
};
async function until(check, message, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (check()) return; await sleep(100); }
  throw new Error(message);
}
async function main() {
  const adminId = env.ADMIN_TELEGRAM_IDS.split(',')[0].trim();
  const admin = await api.authenticateCustom('admin_token_' + adminId, false, undefined,
    { adminToken: env.ADMIN_LOGIN_TOKEN, adminTelegramId: adminId });
  for (let i = 0; i < 2; i++) {
    const session = await api.authenticateCustom('quizzy_conduct_test_' + crypto.randomUUID(), true);
    const socket = api.createSocket(false, false);
    const actor = { session, socket, packets: [], matched: null };
    actors.push(actor);
    socket.onmatchmakermatched = data => { actor.matched = data; };
    socket.onmatchdata = data => actor.packets.push({ code: data.op_code, data: JSON.parse(new TextDecoder().decode(data.data)) });
    await socket.connect(session, true);
    const search = await rpc(session, 'begin_matchmaking', { searchId: 'conduct_' + crypto.randomUUID(),
      category: 'ui_preview_english', subcategories: ['ui_preview_english_beginner'], allInCategory: false });
    await socket.addMatchmaker('*', 2, 2, { search_id: search.searchId, search_protocol: '2' }, { search_generation: 1 });
  }
  await until(() => actors.every(actor => actor.matched), 'Pair allocation timed out');
  const matchId = actors[0].matched.match_id;
  assert.equal(matchId, actors[1].matched.match_id);
  for (const actor of actors) {
    await rpc(actor.session, 'match_control', { matchId, action: 'ack' });
    await actor.socket.joinMatch(matchId, undefined, { questionSequenceVersion: '2' });
  }
  await until(() => actors.every(actor => actor.packets.some(packet => packet.code === 20)), 'First question was not published');
  assert.ok(actors[0].packets.some(packet => packet.code === 26 && packet.data.rated));
  report('paired players receive frozen conduct state and gameplay');
  const leaver = actors[0].session, winner = actors[1].session;
  await rpc(leaver, 'match_control', { matchId, action: 'leave' });
  await rpc(leaver, 'match_control', { matchId, action: 'leave' });
  const status = await rpc(leaver, 'get_ranked_conduct');
  assert.equal(status.incidents, 1); assert.equal(status.reason, 'surrender');
  assert.ok(status.cooldownUntil > status.serverTimeMs + 290000);
  const result = await rpc(leaver, 'get_match_result', { matchId });
  assert.equal(result.result.mmrChanges[leaver.user_id].change, -30);
  assert.equal(result.result.mmrChanges[winner.user_id].change, 30);
  report('repeated leave applies one five-minute restriction and one normal rating loss');
  await assert.rejects(rpc(leaver, 'begin_matchmaking', { searchId: 'conduct_' + crypto.randomUUID(),
    category: 'ui_preview_english', subcategories: ['ui_preview_english_beginner'], allInCategory: false }), /RANKED_COOLDOWN/);
  const practice = await rpc(leaver, 'start_practice_match', { parentCategory: 'ui_preview_english',
    subcategories: ['ui_preview_english_beginner'], allInCategory: false, startupOperationId: crypto.randomUUID() });
  assert.ok(practice.matchId);
  await rpc(leaver, 'match_control', { matchId: practice.matchId, action: 'leave' });
  assert.equal((await rpc(leaver, 'get_ranked_conduct')).incidents, 1);
  report('ranked admission is blocked while practice remains available');
  await assert.rejects(rpc(leaver, 'admin_get_ranked_conduct', { userId: leaver.user_id }));
  const review = await rpc(admin, 'admin_get_ranked_conduct', { userId: leaver.user_id });
  assert.equal(review.history.length, 1);
  const request = { userId: leaver.user_id, expectedRevision: review.revision,
    operationId: crypto.randomUUID(), reason: 'Local automated conduct verification' };
  await rpc(admin, 'admin_lift_ranked_restriction', request);
  await rpc(admin, 'admin_lift_ranked_restriction', request);
  const lifted = await rpc(admin, 'admin_get_ranked_conduct', { userId: leaver.user_id });
  assert.equal(lifted.cooldownUntil, 0); assert.equal(lifted.lifts.length, 1); assert.equal(lifted.history.length, 1);
  assert.equal(lifted.lifts[0].actorId, admin.user_id);
  const search = await rpc(leaver, 'begin_matchmaking', { searchId: 'conduct_' + crypto.randomUUID(),
    category: 'ui_preview_english', subcategories: ['ui_preview_english_beginner'], allInCategory: false });
  await rpc(leaver, 'cancel_matchmaking', { searchId: search.searchId });
  report('admin-only lift is audited, idempotent and restores ranked admission');

  for (const actor of actors) {
    actor.matched = null; actor.packets = [];
    const waiting = await rpc(actor.session, 'begin_matchmaking', { searchId: 'conduct_' + crypto.randomUUID(),
      category: 'ui_preview_english', subcategories: ['ui_preview_english_beginner'], allInCategory: false });
    await actor.socket.addMatchmaker('*', 2, 2, { search_id: waiting.searchId, search_protocol: '2' }, { search_generation: 1 });
  }
  await until(() => actors.every(actor => actor.matched), 'Second pair allocation timed out');
  const delayedId = actors[0].matched.match_id;
  for (const actor of actors) await rpc(actor.session, 'match_control', { matchId: delayedId, action: 'ack' });
  // The old Nakama setting destroyed this runtime at 30 seconds, before
  // the application's advertised no-show/reconnect allowance had elapsed.
  await sleep(35000);
  for (const actor of actors) await actor.socket.joinMatch(delayedId, undefined, { questionSequenceVersion: '2' });
  await until(() => actors.every(actor => actor.packets.some(packet => packet.code === 26)), 'Retained match did not publish conduct');
  report('empty runtime survives 35 seconds and still admits its assigned players');
  for (const actor of actors) {
    const state = await rpc(actor.session, 'match_control', { matchId: delayedId, action: 'status' });
    assert.equal(state.connected, true);
  }
  // Finish the fixture normally with valid answers, leaving no test runtime behind.
  for (const actor of actors) actor.socket.onmatchdata = data => {
    const packet = JSON.parse(new TextDecoder().decode(data.data));
    actor.packets.push({ code: data.op_code, data: packet });
    if (data.op_code === 20 && packet.answersAvailable) void actor.socket.sendMatchState(delayedId, 10,
      JSON.stringify({ answerIndex: actor === actors[0] ? 0 : 1, questionNumber: packet.questionNumber, questionId: packet.question.id })).catch(() => {});
  };
  await until(() => actors.every(actor => actor.packets.some(packet => packet.code === 30)), 'Fixture match did not finish', 60000);
  assert.equal((await rpc(leaver, 'get_ranked_conduct')).incidents, 1);
  assert.equal((await rpc(winner, 'get_ranked_conduct')).incidents, 0);
  report('normal completion adds no abandonment incidents');
  fs.writeFileSync(path.join(root, 'logs/ranked-conduct-runtime-proof.json'), JSON.stringify({ passed,
    recordedAt: new Date().toISOString(), matchId, players: actors.map(actor => actor.session.user_id) }, null, 2));
}
main().catch(async error => {
  const detail = error instanceof Response ? await error.text() : error.message || String(error);
  console.error(detail); process.exitCode = 1;
}).finally(() => { for (const actor of actors) actor.socket.disconnect(false); });
