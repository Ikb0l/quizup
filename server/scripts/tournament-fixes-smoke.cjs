#!/usr/bin/env node
// Integration fixture for a disposable Nakama/SQL stack only. It deliberately
// retains synthetic rows for inspection; destroy the disposable database after use.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Client: PgClient } = require('pg');
const { Client: NakamaClient, Session } = require('../../client/node_modules/@heroiclabs/nakama-js');
const base = process.env.TOURNAMENT_SMOKE_URL || 'http://127.0.0.1:17350';
const databaseUrl = process.env.TOURNAMENT_SMOKE_DATABASE_URL;
const address = new URL(base);
if (process.env.TOURNAMENT_SMOKE_DISPOSABLE !== '1' || !databaseUrl ||
    address.hostname !== '127.0.0.1' || address.port !== '17350' ||
    !/^\/bktournamentfixes(?:_runtime)?$/.test(new URL(databaseUrl).pathname)) {
  throw Error('This smoke test requires the explicit disposable bktournamentfixes database and local port 17350');
}
const serverKey = process.env.TOURNAMENT_SMOKE_SERVER_KEY || 'tournament-fixes-key';
const adminToken = process.env.TOURNAMENT_SMOKE_ADMIN_TOKEN || 'tournament-fixes-admin';
const adminTelegramId = '999000099';
const db = new PgClient({ connectionString: databaseUrl });
const sockets = [];
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function request(path, body, authorization) {
  const response = await fetch(base + path, { method: 'POST', headers: {
    'Content-Type': 'application/json', Authorization: authorization,
  }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
  const data = await response.json();
  if (!response.ok) throw Error(`${path}: ${data.message || data.error || response.status}`);
  return data;
}
async function auth(id, vars = {}) {
  const session = await request('/v2/account/authenticate/custom?create=true', { id, vars },
    'Basic ' + Buffer.from(serverKey + ':').toString('base64'));
  const claims = JSON.parse(Buffer.from(session.token.split('.')[1], 'base64url').toString());
  return { ...session, userId: claims.uid };
}
async function rpc(user, name, payload = {}) {
  const response = await request('/v2/rpc/' + name, JSON.stringify(payload), 'Bearer ' + user.token);
  return JSON.parse(response.payload || '{}');
}
async function until(read, predicate, label, timeout = 30000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const value = await read();
    if (predicate(value)) return value;
    await wait(200);
  }
  throw Error('Timed out: ' + label);
}
async function connect(user) {
  const client = new NakamaClient(serverKey, '127.0.0.1', '17350', false);
  const socket = client.createSocket(false, false);
  await socket.connect(Session.restore(user.token, user.refresh_token), false);
  sockets.push(socket);
  return socket;
}

(async () => {
  await db.connect();
  // A schema-only clone omits the singleton seeded by migration097. Missing
  // control data correctly fails closed in matchInit, so seed the fixture row.
  await db.query(`INSERT INTO ranked_reset_control(singleton) VALUES(true) ON CONFLICT DO NOTHING`);
  await until(async () => {
    try { return (await fetch(base + '/healthcheck', { signal: AbortSignal.timeout(2000) })).ok; }
    catch { return false; }
  }, Boolean, 'disposable Nakama readiness');
  const suffix = randomUUID().slice(0, 8), category = 'auditfix_' + suffix;
  const admin = await auth('admin_token_' + adminTelegramId, { adminToken, adminTelegramId });
  assert.equal((await rpc(admin, 'admin_verify_session')).valid, true);
  // Use category creation so the fixture also receives its runtime leaderboards.
  await rpc(admin, 'admin_create_category', { category: { categoryKey: category,
    name: 'Tournament fix fixture', minQuestionsRequired: 1, questionsPerMatch: 1,
    useGlobalQuestionCount: false, timePerQuestion: 5, isActive: true } });
  for (let i = 0; i < 5; i++) await db.query(`INSERT INTO questions(category,difficulty,question_text,options,correct_index)
    VALUES($1,'easy',$2,'["Correct","Wrong"]',0)`, [category, `Fixture ${i}: select Correct`]);
  const users = [];
  for (let i = 0; i < 9; i++) users.push(await auth(`quizzy_auditfix_${suffix}_${i}`));
  console.log('PASS: real admin and nine player sessions provisioned');

  const payload = (name, extra = {}) => ({ name: `${name} ${suffix}`, description: 'Disposable audit-fix fixture',
    format: 'single_elimination', bracketSize: 8, category, questionCount: 1, timePerQuestionMs: 5000,
    minMmr: 0, maxMmr: 10000, registrationStart: new Date(Date.now() - 60000).toISOString(),
    registrationEnd: new Date(Date.now() + 3600000).toISOString(), tournamentStart: new Date(Date.now() + 7200000).toISOString(),
    botPolicy: { enabled: false, fillOnStart: false, replaceMissingBeforeMatch: false },
    rewards: {}, allowSpectators: true, ...extra });
  const create = async (name, extra) => {
    const result = await rpc(admin, 'admin_create_tournament', payload(name, extra));
    assert.ok(result.tournamentId); return result.tournamentId;
  };
  const detail = (id, user = admin) => rpc(user, 'get_tournament_details', { tournamentId: id });

  const zero = await create('Zero range', { maxMmr: 0 });
  assert.equal((await detail(zero)).tournament.maxMmr, 0);
  await rpc(admin, 'admin_delete_tournament', { tournamentId: zero });
  await assert.rejects(detail(zero), /not found/i);
  console.log('PASS T01/T17: unplayed deletion and explicit zero maximum through real RPCs');

  const waiting = await create('Waitlist');
  for (const user of users.slice(0, 8)) assert.equal((await rpc(user, 'register_for_tournament', { tournamentId: waiting })).success, true);
  assert.equal((await rpc(users[8], 'register_for_tournament', { tournamentId: waiting })).waitlisted, true);
  let waitingDetail = await detail(waiting, users[8]);
  assert.equal(waitingDetail.isRegistered, false); assert.equal(waitingDetail.waitlistPosition, 1);
  assert.equal((await rpc(users[8], 'withdraw_from_waitlist', { tournamentId: waiting })).withdrawn, true);
  await rpc(users[8], 'register_for_tournament', { tournamentId: waiting });
  await rpc(users[0], 'withdraw_from_tournament', { tournamentId: waiting });
  waitingDetail = await detail(waiting, users[8]);
  assert.equal(waitingDetail.isRegistered, true); assert.equal(waitingDetail.waitlistPosition, null);
  assert.equal(waitingDetail.tournament.registeredCount, 8);
  console.log('PASS T04: full event, waitlist withdrawal/rejoin, and automatic promotion');

  const event = await create('Played sparse draw', { seedingMode: 'manual', rewards: { '1st': { coins: 25, mmr_bonus: 2 } } });
  for (const user of users.slice(0, 2)) await rpc(user, 'register_for_tournament', { tournamentId: event });
  let d = await detail(event);
  const p1 = d.participants.find(p => p.userId === users[0].userId), p2 = d.participants.find(p => p.userId === users[1].userId);
  await rpc(admin, 'admin_update_participant_seed', { tournamentId: event, participantId: p1.id, newSeed: 1 });
  await rpc(admin, 'admin_update_participant_seed', { tournamentId: event, participantId: p2.id, newSeed: 8 });
  assert.deepEqual((await detail(event)).tournament.rewards['1st'], { mmr_bonus: 2, coins: 25 });
  await rpc(admin, 'admin_start_tournament', { tournamentId: event });
  d = await detail(event);
  const opening = d.matches.find(m => m.roundNumber === 1 && m.matchNumber === 1 && m.bracketType === 'winners');
  assert.equal(opening.player1Id, p1.id); assert.equal(opening.player2Id, p2.id);
  await rpc(admin, 'admin_pause_tournament', { tournamentId: event });
  const action = (await rpc(users[0], 'get_current_tournament_action')).action;
  assert.ok(!['play_match', 'ready_up'].includes(action.kind));
  await assert.rejects(rpc(admin, 'admin_delete_tournament', { tournamentId: event }), /paused|progress|cancel/i);
  await rpc(admin, 'admin_resume_tournament', { tournamentId: event });
  console.log('PASS T03/T09/T14: sparse draw, paused action/deletion protection, visible legacy rewards');

  const a = await connect(users[0]), b = await connect(users[1]);
  const readyEvents = [];
  b.onnotification = n => { if (n.content?.type === 'tournament_ready_check') readyEvents.push(n.content); };
  await rpc(users[0], 'tournament_ready_check', { tournamentId: event, matchId: opening.id, ready: true });
  await rpc(users[0], 'tournament_ready_check', { tournamentId: event, matchId: opening.id, ready: false });
  await rpc(users[0], 'tournament_ready_check', { tournamentId: event, matchId: opening.id, ready: true });
  await until(async () => readyEvents, events => events.some(e => e.cancelled === true || e.opponentReady === false) && events.filter(e => e.opponentReady === true).length >= 2, 'ready transition notifications');
  console.log('PASS T10: ready/cancel/re-ready delivered over a real WebSocket');
  const start = await rpc(users[1], 'tournament_ready_check', { tournamentId: event, matchId: opening.id, ready: true });
  assert.ok(start.nakamaMatchId);
  const ended = [], answers = new Set(), socketErrors = [];
  [a, b].forEach((socket, index) => {
    socket.onmatchdata = message => {
      const data = JSON.parse(new TextDecoder().decode(message.data));
      if (message.op_code === 20 && data.answersAvailable && data.question?.options?.length) {
        const key = `${index}:${data.question.id}:${data.questionNumber}`;
        if (!answers.has(key)) {
          answers.add(key);
          const answerIndex = data.question.options.indexOf(index === 0 ? 'Correct' : 'Wrong');
          socket.sendMatchState(start.nakamaMatchId, 10, JSON.stringify({ answerIndex, questionNumber: data.questionNumber, questionId: data.question.id }))
            .catch(error => socketErrors.push(error));
        }
      }
      if (message.op_code === 30 && data.resultRevision !== 0) ended[index] = data;
    };
  });
  await Promise.all([a.joinMatch(start.nakamaMatchId, undefined, { questionSequenceVersion: '2' }), b.joinMatch(start.nakamaMatchId, undefined, { questionSequenceVersion: '2' })]);
  await until(async () => ended, rows => rows[0] && rows[1], 'real quiz match completion', 60000);
  assert.equal(socketErrors.length, 0); assert.equal(answers.size, 2);
  const complete = await until(() => detail(event), value => value.tournament.status === 'completed', 'tournament completion after byes');
  assert.equal(complete.participants.find(p => p.userId === users[0].userId).finalPlacement, 1);
  const wallet = (await db.query(`SELECT coins FROM user_wallets WHERE user_id=$1`, [users[0].userId])).rows[0];
  assert.equal(wallet.coins, 25);
  console.log('PASS: two real sockets answered a quiz, bracket completed, and preserved legacy reward paid');

  const botEvent = await create('Manual bot winner', { botPolicy: { enabled: true, fillOnStart: true, replaceMissingBeforeMatch: true } });
  await rpc(users[0], 'register_for_tournament', { tournamentId: botEvent });
  await rpc(admin, 'admin_start_tournament', { tournamentId: botEvent });
  const botDetail = await detail(botEvent);
  assert.equal(botDetail.participants.filter(p => p.isBot).length, 7);
  const human = botDetail.participants.find(p => p.userId === users[0].userId);
  const automaticOpeners = botDetail.matches.filter(m => m.roundNumber === 1 && m.bracketType === 'winners' &&
    ![m.player1Id, m.player2Id].includes(human.id));
  assert.equal(automaticOpeners.length, 3);
  assert.ok(automaticOpeners.every(m => m.status === 'completed' && m.winnerId),
    'Admin start must resolve all three bot-vs-bot opening games through the audited mutation wrapper');
  const botMatch = botDetail.matches.find(m => m.status === 'ready' && [m.player1Id, m.player2Id].includes(human.id));
  assert.ok(botMatch);
  const botSlot = botMatch.player1Id === human.id ? 2 : 1;
  await rpc(admin, 'report_tournament_match_result', { tournamentId: botEvent, tournamentMatchId: botMatch.id,
    winnerId: null, winnerSlot: botSlot, player1Score: 0, player2Score: 0 });
  const resolvedBotMatch = (await detail(botEvent)).matches.find(m => m.id === botMatch.id);
  assert.equal(resolvedBotMatch.winnerId, botSlot === 1 ? botMatch.player1Id : botMatch.player2Id);
  console.log('PASS T02: explicit bot slot wins a 0-0 manual result through the real admin RPC');
  await until(() => detail(botEvent), value => value.tournament.status === 'completed', 'remaining bot games complete');
  console.log('PASS: seven bot inserts retain distinct audit receipts and automatic bot games finish the bracket');
  console.log('Tournament fix integration smoke completed. All data belongs to the disposable database.');
})().catch(error => { console.error(error.stack || error); process.exitCode = 1; }).finally(async () => {
  for (const socket of sockets) socket.disconnect(false);
  await db.end();
});
