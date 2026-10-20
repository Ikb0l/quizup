#!/usr/bin/env node
// Disposable local lab only. Seed, restart Nakama 3.21.1 with the current
// runtime bundle on 57550, then run. No arbitrary remote URL is accepted.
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
const fixture = path.join(root, 'logs/opponent-preference-proof-fixture.json');
const sockets = [];
const cases = [
  { name: 'global_fresh_competitor', mode: 'global', kind: 'competing', expected: 'fresh' },
  { name: 'topic_fresh_competitor', mode: 'topic', kind: 'competing', global: [1000, 3000, 7000], expected: 'fresh' },
  { name: 'recent_better_band', mode: 'global', kind: 'competing', global: [1000, 1000, 1040], expected: 'recent' },
  { name: 'topic_recent_better_band', mode: 'topic', kind: 'competing', topic: [1000, 1000, 1040], expected: 'recent' },
  { name: 'fresh_outside_hard_limit', mode: 'global', kind: 'competing', global: [1000, 1000, 1300], expected: 'recent' },
  { name: 'client_spoof_replaced', mode: 'global', kind: 'competing', spoof: true, expected: 'fresh' },
  { name: 'malformed_history_fallback', mode: 'global', kind: 'competing', malformed: true, expected: 'recent' },
  { name: 'repeat_alone', mode: 'global', kind: 'pair', expected: true, history: true },
  ...[1, 3].flatMap(historyCount => [13, 64].map(topicCount => ({ name: `topic_${topicCount}_repeat_history_${historyCount}`,
    mode: 'topic', kind: 'pair', topicCount, historyCount, history: true, topic: [970, 1030], expected: true }))),
  { name: 'topic_13_fresh_competitor', mode: 'topic', kind: 'competing', topicCount: 13, expected: 'fresh' },
  { name: 'global_100_boundary', mode: 'global', kind: 'pair', global: [1000, 1100], expected: true },
  { name: 'global_100_outside', mode: 'global', kind: 'pair', global: [1000, 1101], expected: false },
  { name: 'global_150_boundary', mode: 'global', kind: 'pair', global: [1000, 1150], age: [31000, 31000], expected: true },
  { name: 'global_200_boundary', mode: 'global', kind: 'pair', global: [1000, 1200], age: [61000, 61000], expected: true },
  { name: 'global_200_outside', mode: 'global', kind: 'pair', global: [1000, 1201], age: [61000, 61000], expected: false },
  { name: 'global_mutual_window', mode: 'global', kind: 'pair', global: [1000, 1150], age: [31000, 0], expected: false },
  { name: 'topic_mutual_window', mode: 'topic', kind: 'pair', global: [1000, 5000], topic: [1000, 1150], age: [31000, 0], expected: false },
  { name: 'topic_200_boundary', mode: 'topic', kind: 'pair', global: [1000, 7000], topic: [1000, 1200], age: [61000, 61000], expected: true },
  { name: 'global_established_topic_guard', mode: 'global', kind: 'pair', topic: [1000, 1300], expected: false },
];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const leaves = item => Array.from({ length: item.topicCount || 2 }, (_, index) => index === 0 ? 'a' : index === 1 ? 'b' : 't' + index);
async function rpc(session, name, payload = {}) {
  const result = await api.rpc(session, name, payload);
  return typeof result.payload === 'string' ? JSON.parse(result.payload) : result.payload;
}
async function guard() {
  const result = await db.query("SELECT stack_id FROM local_opponent_preference_guard WHERE stack_id = 'isolated-opponent-preference-20261012'");
  assert.equal(result.rowCount, 1, 'Isolated local lab guard missing');
}
async function seed() {
  const prefix = 'oppref_' + crypto.randomBytes(5).toString('hex');
  for (const item of cases) {
    item.category = prefix + '_' + item.name;
    const parent = await db.query(`INSERT INTO categories(category_key,name,is_active,min_questions_required,questions_per_match,rating_policy)
      VALUES($1,$1,true,3,7,$2) RETURNING id`, [item.category, item.mode]);
    for (const leaf of leaves(item)) {
      const category = item.category + '_' + leaf;
      const child = await db.query(`INSERT INTO categories(category_key,name,parent_id,is_active,min_questions_required,questions_per_match,rating_policy)
        VALUES($1,$1,$2,true,3,7,'inherit') RETURNING id`, [category, parent.rows[0].id]);
      await db.query(`INSERT INTO questions(category,category_id,difficulty,question_text,options,correct_index,is_active)
        SELECT $1,$2,'easy','Opponent preference fixture '||i,'["Correct","Wrong","Other"]'::jsonb,0,true FROM generate_series(1,22)i`, [category, child.rows[0].id]);
    }
  }
  fs.mkdirSync(path.dirname(fixture), { recursive: true });
  fs.writeFileSync(fixture, JSON.stringify(cases, null, 2));
  console.log(JSON.stringify({ seeded: cases.length, fixture, restartLocalRuntimeToRefreshCatalog: true }));
}
async function actor(item, index, selection) {
  const session = await api.authenticateCustom('quizzy_oppref_' + crypto.randomUUID(), true);
  await db.query(`UPDATE storage SET value=jsonb_set(value,'{mmr}',$2::jsonb),version=md5(random()::text)
    WHERE collection='player_data' AND key='global_mmr' AND user_id=$1`, [session.user_id, JSON.stringify((item.global || [1000, 1000, 1000])[index])]);
  const rating = (item.topic || [1000, 1000, 1000])[index], topics = {};
  for (const leaf of leaves(item)) topics[item.category + '_' + leaf] = { mmr: rating, gamesPlayed: 10 };
  await db.query(`INSERT INTO storage(collection,key,user_id,value,version,read,write)
    VALUES('player_data','category_mmr',$1,$2::jsonb,md5(random()::text),2,0)
    ON CONFLICT(collection,key,user_id) DO UPDATE SET value=EXCLUDED.value,version=EXCLUDED.version`, [session.user_id, JSON.stringify(topics)]);
  const begin = await rpc(session, 'begin_matchmaking', { searchId: 'oppref_' + crypto.randomUUID(), category: item.category,
    allInCategory: false, subcategories: selection.map(leaf => item.category + '_' + leaf) });
  if (item.age?.[index]) await db.query(`UPDATE storage SET value=jsonb_set(value,'{search,startedAt}',to_jsonb($2::bigint)),version=md5(random()::text)
    WHERE collection='player_state' AND key='game_state' AND user_id=$1`, [session.user_id, Date.now() - item.age[index]]);
  const socket = api.createSocket(false, false);
  sockets.push(socket);
  await socket.connect(session, true);
  const result = { session, socket, searchId: begin.searchId, matched: null, addedAt: 0 };
  socket.onmatchmakermatched = data => { result.matched = data; };
  return result;
}
async function history(subject, recent, malformed, count = 3) {
  const value = malformed ? { version: 1, opponents: [{ userId: 'not-a-uuid', completedAt: Date.now() - 10 }] }
    : { version: 1, opponents: [{ userId: recent.session.user_id, completedAt: Date.now() - 1000 },
      { userId: crypto.randomUUID(), completedAt: Date.now() - 2000 },
      { userId: crypto.randomUUID(), completedAt: Date.now() - 3000 }].slice(0, count) };
  await db.query(`INSERT INTO storage(collection,key,user_id,value,version,read,write)
    VALUES('player_data','recent_ranked_opponents',$1,$2::jsonb,md5(random()::text),0,0)
    ON CONFLICT(collection,key,user_id) DO UPDATE SET value=EXCLUDED.value,version=EXCLUDED.version,read=0,write=0`,
  [subject.session.user_id, JSON.stringify(value)]);
}
async function add(actor, spoof) {
  actor.addedAt = Date.now();
  await actor.socket.addMatchmaker('*', 2, 2, { search_id: actor.searchId, search_protocol: '2',
    ...(spoof || {}) }, { search_generation: 1, ...(spoof ? { mmr: 1000, range: 200 } : {}) });
}
async function waitUntil(predicate, timeout) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline && !predicate()) await sleep(25);
  return predicate();
}
function opponentId(actor) {
  return actor.matched?.users?.map(entry => entry.presence?.user_id || entry.presence?.userId).find(id => id !== actor.session.user_id);
}
async function clean(actors) {
  for (const actor of actors) {
    try { await rpc(actor.session, 'cancel_matchmaking', { searchId: actor.searchId }); } catch (_) {}
    actor.socket.disconnect(false);
  }
}
async function competing(item) {
  const actors = [], subject = await actor(item, 0, leaves(item)); actors.push(subject);
  const recent = await actor(item, 1, ['a']); actors.push(recent);
  const fresh = await actor(item, 2, ['b']); actors.push(fresh);
  try {
    await history(subject, recent, item.malformed);
    // These two candidates cannot match each other. With min=max=2, after
    // one poll they stay indexed but no longer initiate new searches. This
    // tests the default native candidate scorer with both tickets present.
    await add(recent, item.spoof ? { account_id: fresh.session.user_id, opponent_band: 'r1000u' + fresh.session.user_id } : null);
    await sleep(40);
    await add(fresh);
    await sleep(1800);
    assert.equal(recent.matched, null, 'Disjoint competitors must remain queued');
    assert.equal(fresh.matched, null, 'Disjoint competitors must remain queued');
    await add(subject, item.spoof ? { opponent_band: 'r0u' + recent.session.user_id } : null);
    assert.equal(await waitUntil(() => !!subject.matched, 6000), true, item.name + ' pairs');
    const selected = opponentId(subject), expectedActor = item.expected === 'fresh' ? fresh : recent;
    assert.equal(selected, expectedActor.session.user_id, item.name + ' native candidate score');
    for (const entry of subject.matched.users) {
      const id = entry.presence?.user_id || entry.presence?.userId;
      const properties = entry.string_properties || entry.stringProperties || {};
      assert.equal(properties.account_id, id, 'Authoritative identity replaces client properties');
      assert.ok(properties.opponent_band?.includes('u' + id), 'Preference property is own authoritative identity');
      assert.equal(properties.recent_ranked_opponents, undefined, 'Private history is absent from matched properties');
    }
    return { case: item.name, expected: item.expected, passed: true, queueMs: Date.now() - subject.addedAt,
    simultaneousNativeCandidates: 2, soleInitiatingTicket: true, recentHistorySize: item.malformed ? 0 : 3 };
  } finally { await clean(actors); }
}
async function pair(item) {
  const selection = item.topicCount ? leaves(item) : ['a'];
  const actors = [await actor(item, 0, selection), await actor(item, 1, selection)];
  try {
    if (item.history) { await history(actors[0], actors[1], false, item.historyCount); await history(actors[1], actors[0], false, item.historyCount); }
    await add(actors[0]); await add(actors[1]);
    const matched = await waitUntil(() => actors.every(actor => !!actor.matched), item.expected ? 6000 : 2300);
    assert.equal(matched, item.expected, item.name + ' hard/mutual candidate validity');
    const queueMs = item.expected ? Date.now() - actors[1].addedAt : null;
    if (item.expected) {
      assert.ok(actors[0].matched.match_id, 'Authoritative match allocated');
      assert.equal(actors[0].matched.match_id, actors[1].matched.match_id);
      if (item.history) assert.ok(queueMs < 2500, 'Only recent candidate pairs within normal native polling, without extra variety wait');
    }
    return { case: item.name, expected: item.expected, passed: true, queueMs, selectedTopics: selection.length, recentHistorySize: item.history ? item.historyCount || 3 : 0 };
  } finally { await clean(actors); }
}
async function run() {
  const fixtures = JSON.parse(fs.readFileSync(fixture)), results = [];
  for (const item of fixtures) {
    const result = await (item.kind === 'competing' ? competing(item) : pair(item));
    results.push(result); console.log(JSON.stringify(result));
  }
    const report = { nakama: '3.21.1+cd82b6c5', intervalSeconds: 1, maximumRecentHistoryTested: 3, recordedAt: new Date().toISOString(),
    nativeSemantics: 'SHOULD orders candidates for an initiating ticket. The default native loop can also initiate from another valid ticket; freshness is a preference, not a universal pair guarantee.',
    cases: results, passed: results.length };
  fs.writeFileSync(path.join(root, 'logs/opponent-preference-runtime-proof.json'), JSON.stringify(report, null, 2));
}
(async () => {
  assert.ok(process.argv.includes('--seed') || process.argv.includes('--run'), 'Use --seed then --run on the isolated local lab');
  await guard();
  if (process.argv.includes('--seed')) await seed(); else await run();
})().catch(error => { console.error(error.message || error); process.exitCode = 1; }).finally(async () => {
  for (const socket of sockets) { try { socket.disconnect(false); } catch (_) {} }
  await db.end(); process.exit(process.exitCode || 0);
});
