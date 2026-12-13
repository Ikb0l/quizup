const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Client } = require('pg');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// Real server, real transactions, disposable database only; no Telegram token.
test('saved challenges survive restart and bank edits, keep answers private, and settle once', {
  skip: process.env.LIVE_SAVED_CHALLENGE_TESTS !== '1', timeout: 150000,
}, async t => {
  const url = new URL(process.env.SAVED_CHALLENGE_SQL_TEST_DATABASE_URL || process.env.MIGRATION_TEST_DATABASE_URL);
  assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname));
  assert.match(url.pathname, /^\/(saved_challenges|runtime_ci|capacity_[a-z_]*test)$/);
  const db = new Client({ connectionString: url.toString() }); await db.connect();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bk-saved-runtime-'));
  fs.copyFileSync(path.resolve(__dirname, '../../build/index.js'), path.join(dir, 'index.js'));
  const port = Number(process.env.SAVED_CHALLENGE_NAKAMA_PORT || 17460), host = 'http://127.0.0.1:' + port;
  const prefix = 'async_' + randomUUID().slice(0, 8), userIds = [];
  let processHandle, output = '';
  async function stop() {
    if (!processHandle || processHandle.exitCode !== null) return;
    const exited = new Promise(resolve => processHandle.once('exit', resolve));
    processHandle.kill('SIGTERM');
    await Promise.race([exited, sleep(3000)]);
    if (processHandle.exitCode === null) { processHandle.kill('SIGKILL'); await exited; }
  }
  t.after(async () => {
    await stop();
    fs.mkdirSync(path.resolve(__dirname, '../../../logs'), { recursive: true });
    fs.writeFileSync(path.resolve(__dirname, '../../../logs/saved-challenge-live.log'), output);
    // Cascades cancel/remove test-only social state; preserve unrelated fixtures.
    await db.query('DELETE FROM moderation_reports WHERE reporter_id=ANY($1::uuid[])', [userIds]);
    await db.query('DELETE FROM match_history WHERE player1_id=ANY($1::uuid[]) OR player2_id=ANY($1::uuid[])', [userIds]);
    await db.query(`DELETE FROM match_history_receipts r USING saved_challenges c
      WHERE r.match_id='saved-challenge:'||c.id::text AND c.creator_id=ANY($1::uuid[])`, [userIds]);
    await db.query('DELETE FROM saved_challenges WHERE creator_id=ANY($1::uuid[])', [userIds]);
    await db.query('DELETE FROM users WHERE id=ANY($1::uuid[])', [userIds]);
    await db.query('DELETE FROM questions WHERE category=$1', [prefix]);
    await db.query('DELETE FROM categories WHERE category_key=$1', [prefix]);
    await db.query('DELETE FROM question_bank_revisions WHERE category=$1', [prefix]);
    await db.end(); fs.rmSync(dir, { recursive: true, force: true });
  });
  async function boot() {
    processHandle = spawn(process.env.LIVE_NAKAMA_BINARY || '/tmp/nakama', ['--name', 'saved-fixture',
      '--database.address', `${decodeURIComponent(url.username)}:${decodeURIComponent(url.password)}@${url.hostname}:${url.port}${url.pathname}`,
      '--runtime.path', dir, '--runtime.js_entrypoint', 'index.js', '--socket.address', '127.0.0.1', '--socket.port', String(port),
      '--console.address', '127.0.0.1', '--console.port', String(port + 1), '--socket.server_key', 'saved-fixture-key',
      '--runtime.http_key', 'saved-fixture-http', '--session.encryption_key', 'saved-fixture-session-key',
      '--session.refresh_encryption_key', 'saved-fixture-refresh-key', '--logger.level', 'INFO'], { stdio: ['ignore', 'pipe', 'pipe'] });
    processHandle.stdout.on('data', chunk => output += chunk); processHandle.stderr.on('data', chunk => output += chunk);
    for (let i = 0; i < 100; i++) {
      if (processHandle.exitCode !== null) throw new Error(output.slice(-5000));
      try { if ((await fetch(host + '/healthcheck')).ok) return; } catch {}
      await sleep(100);
    }
    throw new Error('Nakama startup timed out: ' + output.slice(-3000));
  }
  async function request(endpoint, body, token) {
    const response = await fetch(host + endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : endpoint.includes('http_key=') ? {} : { Authorization: 'Basic ' + Buffer.from('saved-fixture-key:').toString('base64') }) }, body: JSON.stringify(body) });
    const result = await response.json(); if (!response.ok) throw new Error(endpoint + ': ' + JSON.stringify(result)); return result;
  }
  async function rpc(token, name, data = {}) { return JSON.parse((await request('/v2/rpc/' + name, JSON.stringify(data), token)).payload); }
  const saved = (session, operation, args = {}) => rpc(session.token, 'saved_challenges', { operation, ...args });
  async function account() {
    const session = await request('/v2/account/authenticate/device?create=true', { id: randomUUID() });
    const id = JSON.parse(Buffer.from(session.token.split('.')[1], 'base64url')).uid; userIds.push(id);
    await db.query(`INSERT INTO storage(collection,key,user_id,value,version,read,write) VALUES
      ('player_data','global_mmr',$1,'{"mmr":1000,"gamesPlayed":0}'::jsonb,'fixture',2,0),
      ('player_data','provisioning',$1,'{"status":"complete","schemaVersion":1}'::jsonb,'fixture',0,0),
      ('settings','preferences',$1,'{"language":"uz","pushNotifications":false}'::jsonb,'fixture',1,0)
      ON CONFLICT(collection,key,user_id) DO NOTHING`, [id]);
    return { token: session.token, id };
  }
  try {
    const category = (await db.query(`INSERT INTO categories(category_key,name,min_questions_required,questions_per_match,time_per_question)
      VALUES($1,'Do‘stlar sinovi',1,3,10) RETURNING id`, [prefix])).rows[0].id;
    await db.query(`INSERT INTO questions(category,category_id,difficulty,question_text,options,correct_index,option_order)
      SELECT $1,$2,'easy','Original frozen question '||n,'["Correct","Wrong","Other"]'::jsonb,0,'fixed' FROM generate_series(1,8)n`, [prefix, category]);
    await boot();
    const [creator, recipient, stranger] = await Promise.all([account(), account(), account()]);
    // Exercise the same native friendsAdd calls used by players before a challenge.
    assert.equal((await rpc(creator.token, 'send_friend_request', { userId: recipient.id })).success, true);
    assert.equal((await rpc(recipient.token, 'accept_friend_request', { userId: creator.id })).success, true);
    const creation = { friendId: recipient.id, categoryId: prefix, requestId: randomUUID() };
    let detail = await saved(creator, 'create', creation); assert.equal(detail.success, true, JSON.stringify(detail));
    const id = detail.challenge.id;
    assert.equal((await saved(creator, 'create', creation)).challenge.id, id, 'lost creation response replays same challenge');
    assert.equal((await saved(recipient, 'get', { challengeId: id })).success, false, 'unpublished draft private');
    assert.equal((await saved(stranger, 'get', { challengeId: id })).success, false);
    const original = [];
    async function play(session, compare) {
      const startupOperationId = randomUUID();
      const startLive = () => rpc(session.token, 'start_practice_match', { parentCategory: prefix, allInCategory: true, startupOperationId });
      let live = compare ? await startLive() : null;
      let state = await saved(session, 'start', { challengeId: id });
      assert.equal(state.success, true, JSON.stringify(state));
      const deadline = state.challenge.myAttempt.completionDeadlineAt;
      assert.equal((await saved(session, 'start', { challengeId: id })).challenge.myAttempt.completionDeadlineAt, deadline);
      if (!live) live = await startLive();
      assert.ok(live.matchId, 'practice can start while a saved attempt is active');
      assert.equal((await rpc(session.token, 'get_matchmaking_status')).matchId, live.matchId);
      assert.equal((await saved(session, 'get', { challengeId: id })).challenge.myAttempt.completionDeadlineAt, deadline);
      assert.equal((await rpc(session.token, 'abandon_match_startup', { startupOperationId, matchId: live.matchId })).abandoned, true);
      const afterLive = (await saved(session, 'get', { challengeId: id })).challenge.myAttempt;
      assert.equal(afterLive.status, 'in_progress', 'ending a live game preserves the saved attempt');
      assert.equal(afterLive.completionDeadlineAt, deadline, 'switching modes never resets the saved timer');
      const end = Date.now() + 45000;
      while (state.challenge.myAttempt.status === 'in_progress' && Date.now() < end) {
        const attempt = state.challenge.myAttempt;
        if (attempt.phase === 'reading') {
          assert.equal(attempt.question.options.length, 0);
          assert.equal(attempt.question.correctIndex, undefined);
        }
        if (attempt.phase === 'answering') {
          const question = attempt.question, frozen = { id: question.id, text: question.text, options: question.options };
          assert.equal(question.correctIndex, undefined);
          if (compare) assert.deepEqual(frozen, original[question.questionNumber - 1]); else original.push(frozen);
          const answers = await Promise.all([0, 1].map(() => saved(session, 'answer', { challengeId: id, questionNumber: question.questionNumber, answerIndex: 0 })));
          assert.ok(answers.every(answer => answer.success), JSON.stringify(answers));
          state = answers[1]; continue;
        }
        if (attempt.phase === 'reveal' && Date.now() >= attempt.reveal.nextAvailableAtMs + 20) {
          state = await saved(session, 'next', { challengeId: id, questionNumber: attempt.questionNumber }); continue;
        }
        await sleep(180); state = await saved(session, 'get', { challengeId: id });
      }
      assert.equal(state.challenge.myAttempt.status, 'completed', JSON.stringify(state));
      assert.equal(state.challenge.myAttempt.correct, 3);
      return state;
    }
    detail = await play(creator, false);
    assert.equal(detail.challenge.status, 'pending');
    const reasons = await rpc(creator.token, 'get_report_reasons', { kind: 'question' });
    assert.ok(reasons.reasons.length);
    const report = { kind: 'question', requestId: randomUUID(), reasonCode: reasons.reasons[0].code,
      matchId: 'saved-challenge:' + id, questionId: original[0].id, questionNumber: 1, note: 'Isolated saved challenge report fixture' };
    const reported = await rpc(creator.token, 'submit_report', report);
    assert.ok(reported.report.id, 'own completed question can be reported before the comparison exists');
    assert.equal((await rpc(creator.token, 'submit_report', report)).report.id, reported.report.id);
    await assert.rejects(rpc(stranger.token, 'submit_report', { ...report, requestId: randomUUID() }), /context unavailable/);
    const invitation = await saved(recipient, 'get', { challengeId: id });
    assert.equal(invitation.challenge.opponentAttempt.score, undefined, 'opponent score hidden before own completion');
    assert.equal(invitation.challenge.opponentAttempt.review, undefined);
    await db.query(`UPDATE questions SET question_text='New bank version '||id,correct_index=1,options='["Changed A","Changed B","Changed C"]' WHERE category=$1`, [prefix]);
    await stop(); await boot();
    detail = await play(recipient, true);
    assert.equal(detail.challenge.status, 'completed'); assert.ok(detail.challenge.result);
    assert.equal(detail.challenge.opponentAttempt.review.length, 3);
    assert.equal((await saved(creator, 'get', { challengeId: id })).challenge.status, 'completed');
    await assert.rejects(rpc(creator.token, '_cron_saved_challenges'), /Service authentication/);
    for (let i = 0; i < 2; i++) await request('/v2/rpc/_cron_saved_challenges?http_key=saved-fixture-http', '{}');
    const archive = await db.query(`SELECT user_id,review,summary FROM player_match_archive WHERE match_id=$1`, ['saved-challenge:' + id]);
    assert.equal(archive.rows.length, 2, 'both participants have one durable comparison');
    archive.rows.forEach(row => { assert.equal(row.review.questions.length, 3); assert.equal(row.summary.mmrChange, 0); });
    assert.equal((await db.query('SELECT count(*)::int AS count FROM saved_challenge_attempts WHERE challenge_id=$1', [id])).rows[0].count, 2);
    assert.equal((await db.query('SELECT count(*)::int AS count FROM saved_challenge_delivery_outbox WHERE challenge_id=$1 AND kind=\'completed\'', [id])).rows[0].count, 2);
  } catch (error) { error.message += '\nRuntime log: ' + output.slice(-3500); throw error; }
});
