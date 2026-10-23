const test = require('node:test');
const assert = require('node:assert/strict');
const { createHmac, randomUUID } = require('node:crypto');
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Client } = require('pg');
const { createDefaultSeasonRules } = require('../../build/shared/seasons');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// Full release migrations and real verified identities. All mutations, including
// removal, affect a unique database created and owned by this test alone.
test('real Nakama joins invitation, announcement and reviewed-removal workflows', {
  skip: process.env.COMPETITION_EDITORIAL_LIVE_TESTS !== '1', timeout: 180000,
}, async t => {
  const source = new URL(process.env.DATABASE_URL);
  assert.ok(['127.0.0.1', 'localhost'].includes(source.hostname));
  const database = 'editorial_ci_' + randomUUID().replaceAll('-', '');
  const isolated = new URL(source); isolated.pathname = '/' + database;
  const admin = new Client({ connectionString: source.href });
  const db = new Client({ connectionString: isolated.href });
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'editorial-runtime-'));
  const binary = process.env.LIVE_NAKAMA_BINARY || '/tmp/nakama';
  const port = Number(process.env.EDITORIAL_LIVE_PORT || 17580);
  const base = 'http://127.0.0.1:' + port;
  const botToken = '99134000:' + randomUUID().replaceAll('-', '');
  const address = `${decodeURIComponent(isolated.username)}:${decodeURIComponent(isolated.password)}@${isolated.hostname}:${isolated.port || 5432}/${database}`;
  let proc, created = false, connected = false, output = '';
  const accounts = {};
  async function http(endpoint, body, token) {
    const response = await fetch(base + endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json',
      Authorization: token ? 'Bearer ' + token : 'Basic ' + Buffer.from('editorial-local-key:').toString('base64') }, body: JSON.stringify(body) });
    const result = await response.json();
    if (!response.ok) throw new Error(endpoint + ': ' + JSON.stringify(result));
    return result;
  }
  async function rpc(account, name, body = {}) { return JSON.parse((await http('/v2/rpc/' + name, JSON.stringify(body), account.token)).payload); }
  async function signIn(name, id) {
    const params = new URLSearchParams({ auth_date: String(Math.floor(Date.now() / 1000)),
      user: JSON.stringify({ id, first_name: name + ' — O‘zbekiston 🌿', username: 'editorial_' + name }) });
    const secret = createHmac('sha256', 'WebAppData').update(botToken).digest();
    params.set('hash', createHmac('sha256', secret).update([...params].sort(([a], [b]) => a.localeCompare(b))
      .map(([key, value]) => key + '=' + value).join('\n')).digest('hex'));
    const session = await http('/v2/account/authenticate/custom?create=true', { id: 'telegram_' + id, vars: { initData: params.toString() } });
    const userId = JSON.parse(Buffer.from(session.token.split('.')[1], 'base64url')).uid;
    assert.equal((await db.query('SELECT provider FROM verified_auth_identities WHERE user_id=$1', [userId])).rows[0].provider, 'telegram');
    return { ...session, userId };
  }
  try {
    await admin.connect();
    await admin.query('CREATE DATABASE ' + database + " WITH TEMPLATE template0 ENCODING 'UTF8' LC_COLLATE 'C' LC_CTYPE 'C'"); created = true;
    execFileSync(binary, ['migrate', 'up', '--database.address', address], { stdio: 'pipe' });
    const env = { ...process.env, DATABASE_URL: isolated.href };
    for (const args of [[], [], ['--check']]) execFileSync(process.execPath, [path.resolve(__dirname, '../../scripts/migrate.cjs'), ...args], { env, stdio: 'pipe' });
    await db.connect(); connected = true;
    fs.copyFileSync(path.resolve(__dirname, '../../build/index.js'), path.join(directory, 'index.js'));
    proc = spawn(binary, ['--name', 'editorial-ci', '--database.address', address,
      '--runtime.path', directory, '--runtime.js_entrypoint', 'index.js', '--socket.address', '127.0.0.1', '--socket.port', String(port),
      '--console.address', '127.0.0.1', '--console.port', String(port + 1), '--socket.server_key', 'editorial-local-key',
      '--runtime.http_key', 'editorial-local-http', '--socket.max_request_size_bytes', '524288',
      '--runtime.env', 'ADMIN_TELEGRAM_IDS=99134001', '--runtime.env', 'TELEGRAM_BOT_TOKEN=' + botToken,
      '--session.encryption_key', 'editorial-fixture-session', '--session.refresh_encryption_key', 'editorial-fixture-refresh',
      '--logger.level', 'INFO'], { cwd: directory, stdio: ['ignore', 'pipe', 'pipe'] });
    proc.stdout.on('data', data => { output += data; }); proc.stderr.on('data', data => { output += data; });
    let ready = false;
    for (let n = 0; n < 150; n++) {
      if (proc.exitCode !== null) throw new Error('Runtime exited: ' + output.slice(-5000));
      try { if ((await fetch(base + '/healthcheck')).ok) { ready = true; break; } } catch { /* Await startup. */ }
      await sleep(100);
    }
    assert.ok(ready, 'Runtime must start with the exact migrated schema');
    for (const [name, id] of Object.entries({ admin: 99134001, invited: 99134002, outsider: 99134003 })) accounts[name] = await signIn(name, id);
    await t.test('malformed and previous-node match identities are definitively absent', async () => {
      for (const matchId of ['old-game', randomUUID() + '.prior-release-node']) {
        assert.deepEqual(await rpc(accounts.outsider, 'get_match_result', { matchId }),
          { accepted: false, pending: false, active: false, result: null });
      }
    });
    const topic = 'editorial_' + randomUUID().slice(0, 8);
    const topicId = (await db.query("INSERT INTO categories(category_key,name,min_questions_required,questions_per_match,tournament_only) VALUES($1,'Native editorial topic',1,3,true) RETURNING id", [topic])).rows[0].id;
    await db.query(`INSERT INTO questions(category,category_id,difficulty,question_text,options,correct_index)
      SELECT $1,$2,'easy','Native fixture question '||n,'["A","B","C","D"]',0 FROM generate_series(1,30)n`, [topic, topicId]);
    let tournamentId, announcementId;
    await t.test('verified Admin sends invitations; legacy registration cannot bypass membership', async () => {
      const now = Date.now();
      const createdEvent = await rpc(accounts.admin, 'admin_create_tournament', {
        name: 'Native selected tournament', bracketSize: 8, category: topic, questionCount: 3,
        registrationStart: new Date(now - 60000).toISOString(), registrationEnd: new Date(now + 3600000).toISOString(),
        tournamentStart: new Date(now + 7200000).toISOString(), ratingSource: 'global', eligibilityMode: 'selected',
        qualificationRules: { reservedSlots: 8, acceptBy: new Date(now + 1200000).toISOString(), checkInDeadline: new Date(now + 2400000).toISOString() },
        rewards: {}, botPolicy: { enabled: false }, operationId: randomUUID(), reason: 'Synthetic integration event',
      });
      tournamentId = createdEvent.tournamentId; assert.ok(tournamentId);
      await assert.rejects(rpc(accounts.outsider, 'admin_tournament_invitations', { tournamentId, action: 'list' }), /Admin|permission|Unauthorized/i);
      const request = { tournamentId, action: 'invite', userIds: [accounts.invited.userId], operationId: randomUUID(), reason: 'Synthetic selected player' };
      assert.equal((await rpc(accounts.admin, 'admin_tournament_invitations', request)).changed, 1);
      await rpc(accounts.admin, 'admin_tournament_invitations', request);
      const roster = await rpc(accounts.admin, 'admin_tournament_invitations', { tournamentId, action: 'list' });
      assert.ok(roster.invitations.some(item => item.userId === accounts.invited.userId));
      assert.equal(roster.total, 1);
      const candidates = await rpc(accounts.admin, 'admin_tournament_invitations', {
        tournamentId, action: 'candidates', search: accounts.invited.userId,
      });
      assert.ok(candidates.candidates.some(item => item.userId === accounts.invited.userId));
      await assert.rejects(rpc(accounts.outsider, 'register_for_tournament', { tournamentId }), /invitation|eligible/i);
      await assert.rejects(rpc(accounts.invited, 'register_for_tournament', { tournamentId }), /invitation|accept/i);
      assert.equal((await rpc(accounts.invited, 'respond_tournament_invitation', { tournamentId, action: 'accept' })).status, 'accepted');
      const first = await rpc(accounts.invited, 'respond_tournament_invitation', { tournamentId, action: 'check_in' });
      const repeat = await rpc(accounts.invited, 'respond_tournament_invitation', { tournamentId, action: 'check_in' });
      assert.ok(first.participantId); assert.equal(repeat.participantId, first.participantId);
      const inbox = await rpc(accounts.invited, 'get_notifications');
      assert.ok(inbox.notifications.some(item => item.data?.tournamentId === tournamentId));
    });
    await t.test('an expired mixed invitation uses public eligibility, admission and withdrawal through the real RPCs', async () => {
      const now = Date.now();
      const event = await rpc(accounts.admin, 'admin_create_tournament', {
        name: 'Native mixed expiry', bracketSize: 8, category: topic, questionCount: 3,
        registrationStart: new Date(now - 600000).toISOString(), registrationEnd: new Date(now + 3600000).toISOString(),
        tournamentStart: new Date(now + 7200000).toISOString(), ratingSource: 'global', eligibilityMode: 'mixed', minMmr: 1000, maxMmr: 2000,
        qualificationRules: { reservedSlots: 4, acceptBy: new Date(now + 1200000).toISOString(), checkInDeadline: new Date(now + 2400000).toISOString() },
        rewards: {}, botPolicy: { enabled: false }, operationId: randomUUID(), reason: 'Synthetic expired invitation flow',
      });
      const id = event.tournamentId;
      await rpc(accounts.admin, 'admin_tournament_invitations', { tournamentId: id, action: 'invite',
        userIds: [accounts.outsider.userId], operationId: randomUUID(), reason: 'Synthetic mixed invitation' });
      await db.query(`INSERT INTO storage(collection,key,user_id,value,version) VALUES('player_data','global_mmr',$1,'{"mmr":1500}','native-review')
        ON CONFLICT(collection,key,user_id) DO UPDATE SET value=EXCLUDED.value,version=EXCLUDED.version`, [accounts.outsider.userId]);
      // Move only this owned fixture's schedule past acceptance, without waiting
      // in real time or weakening the published-rule guard in application code.
      await db.query('BEGIN');
      try {
        await db.query('SET LOCAL session_replication_role=replica');
        await db.query(`UPDATE tournaments SET qualification_rules=qualification_rules||jsonb_build_object(
          'acceptBy',now()-interval '2 minutes','checkInDeadline',now()-interval '1 minute') WHERE id=$1`, [id]);
        await db.query('COMMIT');
      } catch (error) { await db.query('ROLLBACK'); throw error; }
      const before = await rpc(accounts.outsider, 'get_tournament_details', { tournamentId: id });
      assert.equal(before.tournament.invitation.status, 'expired');
      assert.equal(before.tournament.isEligible, true);
      assert.equal(before.tournament.invitation.canAccept, false);
      const joined = await rpc(accounts.outsider, 'register_for_tournament', { tournamentId: id });
      assert.ok(joined.participantId);
      assert.equal((await db.query('SELECT admission_source FROM tournament_participants WHERE id=$1', [joined.participantId])).rows[0].admission_source, 'public');
      const registered = await rpc(accounts.outsider, 'get_tournament_details', { tournamentId: id });
      assert.equal(registered.isRegistered, true);
      assert.equal(registered.tournament.entryCapacity.reservedCount, 0);
      assert.equal(registered.tournament.entryCapacity.publicCount, 1);
      await rpc(accounts.outsider, 'withdraw_from_tournament', { tournamentId: id });
      assert.equal((await rpc(accounts.outsider, 'get_tournament_details', { tournamentId: id })).isRegistered, false);
    });
    await t.test('published media and popup receipts remain private and survive concurrent requests', async () => {
      const dataUrl = 'data:image/jpeg;base64,' + fs.readFileSync(path.resolve(__dirname, '../profile/fixtures/cover-960x320.jpg')).toString('base64');
      await assert.rejects(rpc(accounts.outsider, 'announcement_media', { operation: 'upload', dataUrl }), /Admin|permission|Unauthorized/i);
      const media = await rpc(accounts.admin, 'announcement_media', { operation: 'upload', dataUrl });
      announcementId = randomUUID();
      const document = { purpose: 'tournament', title: { en: 'Your invitation — 🌿', uz: 'Sizning taklifingiz' },
        body: { en: '**Read** the tournament rules.\n\n- Check in before the deadline.', uz: 'Turnir qoidalarini o‘qing.' },
        images: [{ id: media.image.id, alt: { en: 'Tournament cover', uz: 'Turnir rasmi' } }],
        actions: [{ kind: 'tournament', target: tournamentId, label: { en: 'Open tournament', uz: 'Turnirni ochish' } }],
        audience: { kind: 'users', userIds: [accounts.invited.userId] }, startsAt: null, endsAt: null, popup: true };
      const request = { id: announcementId, operation: 'publish', expectedRevision: 0, requestId: randomUUID(), document };
      const published = await rpc(accounts.admin, 'admin_announcements_write', request);
      assert.deepEqual(await rpc(accounts.admin, 'admin_announcements_write', request), published);
      const home = await rpc(accounts.invited, 'announcements_read', { view: 'home' });
      assert.equal(home.items[0].document.title.en, document.title.en); assert.equal(home.items[0].document.audience, undefined);
      assert.equal((await rpc(accounts.outsider, 'announcements_read', { view: 'home' })).items.length, 0);
      await assert.rejects(rpc(accounts.outsider, 'announcements_read', { view: 'detail', id: announcementId }), /UNAVAILABLE/);
      await assert.rejects(rpc(accounts.outsider, 'announcement_media', { operation: 'read', id: media.image.id }), /UNAVAILABLE/);
      assert.equal((await rpc(accounts.invited, 'announcement_media', { operation: 'read', id: media.image.id })).dataUrl, dataUrl);
      const claims = await Promise.all([1, 2].map(() => rpc(accounts.invited, 'announcements_interact', { id: announcementId, operation: 'popup' })));
      assert.equal(claims.filter(result => result.claimed).length, 1);
      await rpc(accounts.invited, 'announcements_interact', { id: announcementId, operation: 'dismiss' });
      assert.equal((await rpc(accounts.invited, 'announcements_read', { view: 'home' })).items.length, 0);
      assert.equal((await rpc(accounts.invited, 'announcements_read', { view: 'activity' })).items.length, 1);
    });
    await t.test('removal rechecks changed data, preserves receipts, and invalidates announcement destinations', async () => {
      await rpc(accounts.invited, 'withdraw_from_tournament', { tournamentId });
      await assert.rejects(rpc(accounts.outsider, 'admin_preview_competition_removal', { kind: 'tournament', entityId: tournamentId }), /Admin|Super|permission/i);
      const old = await rpc(accounts.admin, 'admin_preview_competition_removal', { kind: 'tournament', entityId: tournamentId });
      assert.equal(old.allowed, true, JSON.stringify(old.blockers));
      await db.query("UPDATE tournaments SET description='A new edit' WHERE id=$1", [tournamentId]);
      await assert.rejects(rpc(accounts.admin, 'admin_remove_competition', { previewId: old.previewId, confirmName: old.name, reason: 'Remove this synthetic fixture' }), /changed/i);
      const preview = await rpc(accounts.admin, 'admin_preview_competition_removal', { kind: 'tournament', entityId: tournamentId });
      const request = { previewId: preview.previewId, confirmName: preview.name, reason: 'Remove this synthetic fixture' };
      await assert.rejects(rpc(accounts.admin, 'admin_remove_competition', { ...request, confirmName: 'Wrong name' }), /exact|name/i);
      const result = await rpc(accounts.admin, 'admin_remove_competition', request);
      assert.equal(result.success, true); assert.deepEqual(await rpc(accounts.admin, 'admin_remove_competition', request), result);
      const receipt = await rpc(accounts.admin, 'admin_get_competition_removal_receipt', { receiptId: result.receiptId });
      assert.equal(receipt.entityId, tournamentId); assert.equal(receipt.snapshot.entity.id, tournamentId);
      await assert.rejects(rpc(accounts.invited, 'announcements_interact', { id: announcementId, operation: 'click', actionIndex: 0 }), /ACTION_UNAVAILABLE/);
      await rpc(accounts.admin, 'admin_announcements_write', { id: announcementId, requestId: randomUUID(), expectedRevision: 1, operation: 'withdraw' });
      assert.equal((await rpc(accounts.invited, 'announcements_read', { view: 'activity' })).items.length, 0);
    });
    await t.test('unused season drafts can be removed without losing administrative evidence', async () => {
      const rules = createDefaultSeasonRules(); rules.name = { en: 'Native draft season', uz: 'Sinov mavsumi' };
      const publicKey = topic + '_ranked';
      const publicId = (await db.query("INSERT INTO categories(category_key,name,min_questions_required) VALUES($1,'Native ranked topic',1) RETURNING id", [publicKey])).rows[0].id;
      rules.topics = [{ id: publicId, key: publicKey, label: { en: 'Native ranked topic', uz: 'Sinov mavzusi' }, revision: 1 }];
      const saved = await rpc(accounts.admin, 'admin_save_season_v2', { operationId: randomUUID(), expectedRevision: 0, rules });
      const id = saved.season.id;
      const preview = await rpc(accounts.admin, 'admin_preview_competition_removal', { kind: 'season', entityId: id });
      assert.equal(preview.allowed, true, JSON.stringify(preview.blockers));
      await rpc(accounts.admin, 'admin_remove_competition', { previewId: preview.previewId, confirmName: preview.name, reason: 'Remove unused synthetic draft' });
      assert.equal((await db.query('SELECT count(*)::int count FROM seasons WHERE id=$1', [id])).rows[0].count, 0);
      assert.ok((await db.query('SELECT count(*)::int count FROM season_audit WHERE season_id=$1', [id])).rows[0].count > 0);
    });
    await t.test('bounded archive refresh returns every requested accessible row and rechecks availability', async () => {
      const ids = Array.from({ length: 60 }, () => randomUUID());
      const document = { purpose: 'update', title: { en: 'Archive fixture', uz: 'Sinov e’loni' },
        body: { en: 'Native batch refresh', uz: 'Mahalliy tekshiruv' }, images: [], actions: [],
        audience: { kind: 'users', userIds: [accounts.invited.userId] }, startsAt: null, endsAt: null, popup: false };
      await db.query(`INSERT INTO announcements(id,draft,published,published_revision,created_by,updated_by,published_at)
        SELECT value::uuid,$2::jsonb,$2::jsonb,1,$3,$3,now() FROM jsonb_array_elements_text($1::jsonb)`,
      [JSON.stringify(ids), JSON.stringify(document), accounts.admin.userId]);
      const read = account => rpc(account, 'announcements_read', { view: 'activity_refresh', ids });
      const first = await read(accounts.invited);
      assert.equal(first.items.length, 60, 'a batch must not inherit the 30-row page limit');
      assert.deepEqual(new Set(first.items.map(item => item.id)), new Set(ids));
      assert.ok(first.items.every(item => item.document.audience === undefined));
      assert.equal((await read(accounts.outsider)).items.length, 0, 'targeted rows remain private');
      await assert.rejects(rpc(accounts.invited, 'announcements_read', { view: 'activity_refresh', ids: [...ids, randomUUID()] }), /ANNOUNCEMENT_INVALID/);
      await db.query('UPDATE announcements SET withdrawn=true WHERE id=$1', [ids[0]]);
      await db.query("UPDATE announcements SET published=jsonb_set(published,'{startsAt}',to_jsonb(now()+interval '1 day')) WHERE id=$1", [ids[1]]);
      await db.query("UPDATE announcements SET published=jsonb_set(published,'{endsAt}',to_jsonb(now()-interval '1 day')) WHERE id=$1", [ids[2]]);
      const refreshed = await read(accounts.invited);
      assert.equal(refreshed.items.length, 58);
      assert.ok(!refreshed.items.some(item => item.id === ids[0] || item.id === ids[1]));
      assert.equal(refreshed.items.find(item => item.id === ids[2]).expired, true, 'expired Activity history is retained');
      assert.equal((await rpc(accounts.invited, 'announcements_read', { view: 'activity_refresh', ids: [randomUUID()] })).items.length, 0);
    });
  } finally {
    if (proc && proc.exitCode === null) {
      const stopped = new Promise(resolve => proc.once('exit', resolve)); proc.kill('SIGTERM');
      await Promise.race([stopped, sleep(3000)]); if (proc.exitCode === null) { proc.kill('SIGKILL'); await stopped; }
    }
    fs.mkdirSync(path.resolve(__dirname, '../../../logs'), { recursive: true });
    fs.writeFileSync(path.resolve(__dirname, '../../../logs/competition-editorial-live.log'), output);
    if (connected) await db.end();
    if (created) await admin.query('DROP DATABASE ' + database + ' WITH (FORCE)');
    await admin.end(); fs.rmSync(directory, { recursive: true, force: true });
  }
});
