#!/usr/bin/env node
// Full client + real Nakama/WebSocket + real PostgreSQL proof. The fixed local
// endpoint and database guard prevent this synthetic game from touching live users.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { Pool } = require('../node_modules/pg');
const { Client } = require('../../client/node_modules/@heroiclabs/nakama-js');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
globalThis.window = globalThis;
const root = path.resolve(__dirname, '../..'), out = path.join(root, 'logs/interaction-fixes-20261013');
const db = new Pool({ connectionString: 'postgresql://postgres@127.0.0.1:55451/opponent_preference_test' });
const api = new Client('isolated-opponent-preference', '127.0.0.1', '57550', false, 10000, false);
const base = 'http://127.0.0.1:5275';
let browser;
async function main() {
  assert.equal((await db.query("SELECT stack_id FROM local_opponent_preference_guard WHERE stack_id='isolated-opponent-preference-20261012'")).rowCount, 1);
  const fixture = JSON.parse(fs.readFileSync(path.join(root, 'logs/opponent-preference-proof-fixture.json'))).find(item => item.name === 'topic_13_repeat_history_1');
  assert.ok(fixture);
  const topics = Array.from({ length: 13 }, (_, index) => fixture.category + '_' + (index === 0 ? 'a' : index === 1 ? 'b' : 't' + index));
  browser = await chromium.launch();
  const actors = [], errors = [], report = { realBackend: true, realWebSockets: true, selectedTopics: 13, games: [] };
  for (let index = 0; index < 2; index++) {
    const session = await api.authenticateCustom('quizzy_interaction_' + crypto.randomUUID(), true);
    const ratings = Object.fromEntries(topics.map(topic => [topic, { mmr: 1000, gamesPlayed: 10 }]));
    await db.query(`INSERT INTO storage(collection,key,user_id,value,version,read,write) VALUES('player_data','category_mmr',$1,$2::jsonb,md5(random()::text),2,0)
      ON CONFLICT(collection,key,user_id) DO UPDATE SET value=EXCLUDED.value,version=EXCLUDED.version`, [session.user_id, JSON.stringify(ratings)]);
    const context = await browser.newContext({ viewport: { width: index ? 1280 : 390, height: 844 }, reducedMotion: 'no-preference' });
    await context.addInitScript(session => {
      localStorage.setItem('auth_provider', 'telegram'); localStorage.setItem('telegram_session_token', session.token);
      localStorage.setItem('telegram_session_refresh', session.refresh_token); localStorage.setItem('telegram_login_id', '0');
      localStorage.setItem('beneficial-knowledge-settings', JSON.stringify({ state: { settings: { language: 'en', musicEnabled: false, soundEffectsEnabled: false } }, version: 0 }));
    }, session);
    const page = await context.newPage(); page.on('pageerror', error => errors.push(error.message));
    await page.goto(base); await expect(page.locator('#home-screen')).toBeVisible({ timeout: 30000 });
    await page.evaluate(async () => {
      window.realGame = (await import('/src/stores/gameStore.ts')).useGameStore;
      window.realNakama = (await import('/src/shared/lib/nakama.ts')).default;
      window.realPhases = [];
      window.realGame.subscribe(state => window.realPhases.push(state.phase));
    });
    actors.push({ session, page });
  }
  async function search() {
    const started = Date.now();
    for (const actor of actors) await actor.page.evaluate(({ category, topics }) => {
      window.realGame.getState().selectCategory(category, topics, false, 'topic');
      return window.realGame.getState().startSearching();
    }, { category: fixture.category, topics });
    await Promise.all(actors.map(actor => expect.poll(() => actor.page.evaluate(() => window.realGame.getState().matchId), { timeout: 10000 }).toBeTruthy()));
    const ids = await Promise.all(actors.map(actor => actor.page.evaluate(() => window.realGame.getState().matchId)));
    assert.equal(ids[0], ids[1]);
    const game = { matchId: ids[0], queueMs: Date.now() - started }; report.games.push(game); console.log(JSON.stringify({ allocated: game }));
    return game;
  }
  const first = await search();
  // Complete a real match so the server itself writes recent-opponent history.
  for (let round = 1; round <= 7; round++) {
    for (const [index, actor] of actors.entries()) {
      await actor.page.waitForFunction(round => {
        const state = window.realGame.getState(); return state.phase === 'question' && state.currentQuestion?.questionNumber === round && state.currentQuestion?.answersAvailable;
      }, round, { timeout: 20000 });
      const answer = actor.page.locator('.duel-answer').filter({ hasText: index ? 'Wrong' : 'Correct' });
      await expect(answer).toBeEnabled(); await answer.click();
    }
    console.log(JSON.stringify({ completedAnswersForRound: round }));
  }
  await Promise.all(actors.map(actor => expect(actor.page.locator('.duel--results')).toBeVisible({ timeout: 20000 })));
  const histories = await db.query("SELECT user_id,value FROM storage WHERE collection='player_data' AND key='recent_ranked_opponents' AND user_id=ANY($1::uuid[])", [actors.map(actor => actor.session.user_id)]);
  assert.equal(histories.rowCount, 2);
  for (const row of histories.rows) assert.equal(row.value.opponents[0].userId, actors.find(actor => actor.session.user_id !== row.user_id).session.user_id);
  first.historyWrittenByRealCompletion = true;
  await actors[0].page.screenshot({ path: path.join(out, 'real-first-match-results.png') });
  for (const actor of actors) await actor.page.evaluate(() => window.realGame.getState().returnToHome());
  const second = await search();
  assert.ok(second.queueMs < 10000, 'Same two players match again with all 13 topics and real history');
  for (const actor of actors) await expect(actor.page.locator('.duel-answer').first()).toBeVisible({ timeout: 20000 });
  const leaving = actors[0].page;
  await leaving.locator('.duel-answer').filter({ hasText: 'Correct' }).click();
  let delayedHttp = false;
  await leaving.route('**/v2/rpc/match_control*', async route => {
    if (!route.request().postData()?.includes('leave')) return route.continue();
    const response = await route.fetch(); delayedHttp = true;
    await new Promise(resolve => setTimeout(resolve, 1800)); await route.fulfill({ response });
  });
  await leaving.evaluate(() => {
    window.realPhases = []; window.resultsMountedDuringLeave = false;
    new MutationObserver(records => { for (const record of records) for (const node of record.addedNodes) if (node.nodeType === 1 && (node.matches('.duel--results') || node.querySelector('.duel--results'))) window.resultsMountedDuringLeave = true; }).observe(document.body, { childList: true, subtree: true });
  });
  await leaving.locator('.duel-header .duel-icon-button').click();
  await leaving.getByRole('button', { name: 'Surrender', exact: true }).click();
  await expect(leaving.locator('#home-screen')).toBeVisible({ timeout: 10000 });
  await expect(actors[1].page.locator('.duel--results')).toBeVisible({ timeout: 10000 });
  await leaving.waitForTimeout(2200);
  assert.equal(delayedHttp, true);
  const transition = await leaving.evaluate(() => ({ phase: window.realGame.getState().phase, phases: [...new Set(window.realPhases)], resultsMounted: window.resultsMountedDuringLeave, recoverableMatch: localStorage.getItem('iqb:active_match') }));
  assert.equal(transition.phase, 'idle'); assert.equal(transition.phases.includes('ended'), false); assert.equal(transition.resultsMounted, false); assert.equal(transition.recoverableMatch, null);
  const committed = await db.query('SELECT completed FROM accepted_match_results WHERE match_id=$1', [second.matchId]);
  assert.equal(committed.rows[0].completed, true);
  second.surrender = { ...transition, delayedHttpMs: 1800, opponentSawResults: true, serverSettlementCommitted: true };
  await leaving.screenshot({ path: path.join(out, 'real-surrender-home.png') });
  assert.deepEqual(errors, []); report.errors = errors; report.passed = true;
  fs.writeFileSync(path.join(out, 'real-browser-games.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report));
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => { await browser?.close(); await db.end(); });
