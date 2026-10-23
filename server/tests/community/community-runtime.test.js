const test = require('node:test');
const assert = require('node:assert/strict');
const { createHmac, randomUUID } = require('node:crypto');
const fs = require('node:fs');
const { Pool } = require('pg');

test('community RPCs on real Nakama with independent player/admin sessions', {
  skip: !process.env.COMMUNITY_LIVE_URL || !process.env.COMMUNITY_TEST_DATABASE_URL,
}, async t => {
  const base = process.env.COMMUNITY_LIVE_URL, uri = new URL(process.env.COMMUNITY_TEST_DATABASE_URL);
  assert.ok(['localhost', '127.0.0.1'].includes(new URL(base).hostname) && ['localhost', '127.0.0.1'].includes(uri.hostname) && /community/.test(uri.pathname));
  const db = new Pool({ connectionString: uri.href });
  const botToken = process.env.COMMUNITY_LIVE_BOT_TOKEN;
  assert.ok(botToken, 'An explicit synthetic Telegram bot token is required');
  const accounts = {}, topicKey = 'community_live_' + randomUUID().slice(0, 8);
  let topic, post, comment;
  async function http(path, body, token) {
    const response = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json',
      Authorization: token ? 'Bearer ' + token : 'Basic ' + Buffer.from((process.env.COMMUNITY_LIVE_KEY || 'community-local-key') + ':').toString('base64') }, body: JSON.stringify(body) });
    const result = await response.json();if (!response.ok) throw new Error(JSON.stringify(result));return result;
  }
  async function rpc(account, name, request = {}) {
    const result = await http('/v2/rpc/' + name, JSON.stringify(request), account.token);return JSON.parse(result.payload);
  }
  async function write(account, request) { return rpc(account, 'community_write', { requestId: randomUUID(), ...request }); }
  async function adminWrite(request) { return rpc(accounts.admin, 'admin_community_write', { requestId: randomUUID(), reason: 'Local runtime integration verification', ...request }); }
  try {
    topic = (await db.query("INSERT INTO categories(category_key,name) VALUES($1,'Science conversations') RETURNING id", [topicKey])).rows[0].id;
    await db.query('UPDATE community_policy SET enabled=true,write_enabled=true');
    for (const [name, id] of Object.entries({ owner: 99123002, reader: 99123003, admin: 99123001, moderator: 99123004 })) {
      // Exercise real verified sign-in: profile metadata alone cannot authorize
      // an administrator after migration 175.
      const params = new URLSearchParams({ auth_date: String(Math.floor(Date.now() / 1000)),
        user: JSON.stringify({ id, first_name: name, username: 'community_' + name }) });
      const secret = createHmac('sha256', 'WebAppData').update(botToken).digest();
      params.set('hash', createHmac('sha256', secret).update([...params].sort(([a], [b]) => a.localeCompare(b))
        .map(([key, value]) => key + '=' + value).join('\n')).digest('hex'));
      const session = await http('/v2/account/authenticate/custom?create=true', {
        id: 'telegram_' + id, vars: { initData: params.toString() },
      });
      const userId = JSON.parse(Buffer.from(session.token.split('.')[1], 'base64url')).uid;
      const verified = (await db.query('SELECT provider,telegram_id FROM verified_auth_identities WHERE user_id=$1', [userId])).rows[0];
      assert.equal(verified?.provider, 'telegram');
      assert.equal(String(verified.telegram_id), String(id));
      accounts[name] = { ...session, userId, telegramId: id };
      const entries = {
        telegram: { telegramId: id, firstName: name, username: name },
        global_mmr: { telegramId: id, mmr: 1000, peakMmr: 1000, gamesPlayed: 0, wins: 0, losses: 0, draws: 0, rd: 350, volatility: 0.06 },
        category_mmr: {}, stats: {}, recent_questions: {},
        profile_overrides: { displayName: name === 'owner' ? 'Malika — Curiosity 🌿' : name, avatarUrl: '/art/avatars/owl.svg', avatarMode: 'custom' },
      };
      for (const [key, value] of Object.entries(entries)) await db.query(`INSERT INTO storage(collection,key,user_id,value,version,read,write)
        VALUES('player_data',$1,$2,$3::jsonb,md5($3::text),1,0) ON CONFLICT(collection,key,user_id) DO UPDATE SET value=EXCLUDED.value`, [key, userId, JSON.stringify(value)]);
      if (name !== 'reader') await db.query('INSERT INTO community_accounts(user_id,trust_override) VALUES($1,true)', [userId]);
    }
    await db.query("INSERT INTO admin_users(telegram_id,admin_level,is_active) VALUES(99123004,'admin',true) ON CONFLICT(telegram_id) DO UPDATE SET is_active=true,admin_level='admin'");
    await t.test('public config and custom profile identities cross the Goja/SQL boundary correctly', async () => {
      const config = await rpc(accounts.owner, 'community_read', { view: 'config' });assert.equal(config.enabled, true);assert.equal(config.actor.trusted, true);
      const request = { operation: 'post_create', topicId: topicKey, title: 'What made you curious today?', body: 'O‘zbekiston — Привет 日本語 🌿\nShare something you learned.', language: 'en', requestId: randomUUID() };
      const values = await Promise.all([write(accounts.owner, request), write(accounts.owner, request)]);assert.deepEqual(values[0], values[1]);post = values[0];
      const detail = await rpc(accounts.reader, 'community_read', { view: 'post', postId: post.id });
      assert.equal(detail.post.body, request.body);assert.equal(detail.post.author.displayName, 'Malika — Curiosity 🌿');assert.equal(detail.post.author.avatarUrl, '/art/avatars/owl.svg');
      await assert.rejects(write(accounts.reader, { operation: 'post_edit', targetId: post.id, expectedRevision: 1, body: 'Forbidden edit' }), /COMMUNITY_UNAVAILABLE/);
    });
    await t.test('real moderation capabilities, pending comments, inbox and report contracts work together', async () => {
      await assert.rejects(rpc(accounts.reader, 'admin_community_read', { view: 'queue' }), /Admin access required/);
      await assert.rejects(rpc(accounts.moderator, 'admin_community_read', { view: 'restrictions' }), /permission|capability|denied|Permission/i);
      const policy = await rpc(accounts.admin, 'admin_community_read', { view: 'policy' });
      await assert.rejects(rpc(accounts.moderator, 'admin_community_write', { operation: 'policy', expectedRevision: policy.revision, enabled: false, requestId: randomUUID(), reason: 'Cannot change global settings' }), /permission|capability|denied|Permission/i);
      comment = await write(accounts.reader, { operation: 'comment_create', postId: post.id, body: 'I learned why leaves change colour.' });assert.equal(comment.status, 'pending');
      assert.equal((await rpc(accounts.owner, 'community_read', { view: 'comments', postId: post.id })).items.length, 0);
      const queue = await rpc(accounts.moderator, 'admin_community_read', { view: 'queue', status: 'pending' });assert.ok(queue.items.some(c => c.id === comment.id));
      await adminWrite({ operation: 'moderate', targetId: comment.id, targetType: 'comment', expectedRevision: 1, decision: 'approve' });
      assert.equal((await rpc(accounts.owner, 'community_read', { view: 'comments', postId: post.id })).items[0].body, 'I learned why leaves change colour.');
      const inbox = await rpc(accounts.owner, 'get_notifications');assert.ok(inbox.notifications.some(n => n.type === 'community' && n.data.commentId === comment.id));
      assert.equal(inbox.unreadCount, 1);
      const reasons = await rpc(accounts.reader, 'get_report_reasons', { kind: 'community_post' });assert.ok(reasons.reasons.some(r => r.code === 'other'));
      const report = await write(accounts.reader, { operation: 'report', targetId: post.id, targetType: 'post', reasonCode: 'other', note: 'Runtime evidence check' });
      assert.equal(report.report.id, report.reportId);assert.equal(report.report.kind, 'community_post');assert.equal(report.report.subject, 'What made you curious today?');assert.equal(report.report.internalNote, undefined);
      const evidence = await rpc(accounts.admin, 'admin_get_report', { id: report.reportId });assert.equal(evidence.context.community.postId, post.id);assert.equal(typeof evidence.context.reporter.username, 'string');
      const personalReports = await rpc(accounts.reader, 'get_my_reports', { kind: 'community_post' });assert.equal(personalReports.reports[0].id, report.reportId);
    });
    await t.test('reactions and saves return current counts, including receipt replay and comment targets', async () => {
      const request = { operation: 'reaction', targetType: 'post', targetId: post.id, reaction: 'like', requestId: randomUUID() };
      const first = await write(accounts.reader, request);
      assert.deepEqual(first.interaction, { myReaction: 'like', reactionCounts: { like: 1, helpful: 0, celebrate: 0 } });
      await write(accounts.owner, { ...request, requestId: randomUUID() });
      const replay = await write(accounts.reader, request);
      assert.equal(replay.interaction.reactionCounts.like, 2, 'replaying a receipt reads current totals');
      const changed = await write(accounts.reader, { ...request, reaction: 'helpful', requestId: randomUUID() });
      assert.deepEqual(changed.interaction.reactionCounts, { like: 1, helpful: 1, celebrate: 0 });
      const reply = await write(accounts.owner, { operation: 'reaction', targetType: 'comment', targetId: comment.id, reaction: 'celebrate' });
      assert.equal(reply.interaction.myReaction, 'celebrate'); assert.equal(reply.interaction.reactionCounts.celebrate, 1);
      for (const value of [true, false]) {
        const saved = await write(accounts.reader, { operation: 'bookmark', targetId: post.id, value });
        assert.equal(saved.interaction.bookmarked, value);
        assert.equal(saved.interaction.body, undefined); assert.equal(saved.interaction.authorId, undefined);
      }
    });
    await t.test('archive navigation, preferences and banned-session enforcement remain authoritative', async () => {
      await write(accounts.reader, { operation: 'preferences', expectedRevision: 0, followTopicIds: [topic], publicTopicIds: [topic], discoverable: true, onboardingComplete: true });
      const following = await rpc(accounts.reader, 'get_topic_follows');assert.ok(following.topicIds.includes(topicKey));
      const feed = await rpc(accounts.reader, 'community_read', { view: 'feed', scope: 'following' });assert.ok(feed.items.some(p => p.id === post.id));
      await assert.rejects(rpc(accounts.reader, '_cron_community_dispatch'), /Service authentication required/);
      await db.query("UPDATE users SET disable_time=now() WHERE id=$1", [accounts.reader.userId]);
      await assert.rejects(rpc(accounts.reader, 'community_read', { view: 'post', postId: post.id }), /COMMUNITY_UNAVAILABLE/);
      await db.query("UPDATE users SET disable_time='1970-01-01 UTC' WHERE id=$1", [accounts.reader.userId]);
    });
    await t.test('committed inbox changes reach a live socket as a private invalidation', async () => {
      const ws = new WebSocket(base.replace(/^http/, 'ws') + '/ws?lang=en&status=true&token=' + encodeURIComponent(accounts.owner.token));
      const packets = [];
      ws.addEventListener('message', event => packets.push(JSON.parse(event.data)));
      try {
        await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true });ws.addEventListener('error', reject, { once: true }); });
        const comment = await write(accounts.admin, { operation: 'comment_create', postId: post.id, body: 'A committed realtime contribution' });
        const deadline = Date.now() + 4000;
        while (!packets.some(p => p.notifications?.notifications?.some(n => n.code === 140)) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 25));
        const notification = packets.flatMap(p => p.notifications?.notifications || []).find(n => n.code === 140);
        assert.ok(notification, 'A connected recipient receives code140');
        assert.deepEqual(JSON.parse(notification.content), { type: 'community', inbox: true });
        const inbox = await rpc(accounts.owner, 'get_notifications');
        assert.ok(inbox.notifications.some(n => n.data?.commentId === comment.id));
      } finally { ws.close(); }
    });
    await t.test('photos cross the authenticated HTTP transport with immutable review and ownership checks', async () => {
      const jpeg = require('./media-fixture.cjs');
      const uploadRequest = { operation: 'upload', requestId: randomUUID(), dataUrl: jpeg };
      const image = (await rpc(accounts.owner, 'community_media', uploadRequest)).image;
      assert.deepEqual((await rpc(accounts.owner, 'community_media', uploadRequest)).image, image);
      await assert.rejects(rpc(accounts.reader, 'community_media', { operation: 'read', imageId: image.id }), /COMMUNITY_IMAGE_UNAVAILABLE/);
      await assert.rejects(rpc(accounts.owner, 'community_media', { ...uploadRequest, requestId: randomUUID(), dataUrl: 'data:image/svg+xml;base64,AAAA' }), /COMMUNITY_IMAGE_INVALID/);
      const photo = await write(accounts.owner, { operation: 'post_create', topicId: topic, body: '', images: [{ id: image.id, alt: 'A test photo' }] });
      const detail = await rpc(accounts.reader, 'community_read', { view: 'post', postId: photo.id });
      assert.equal(detail.post.images[0].id, image.id);assert.equal(detail.post.body, '');
      assert.equal((await rpc(accounts.reader, 'community_media', { operation: 'read', imageId: image.id })).dataUrl, jpeg);
      await assert.rejects(rpc(accounts.reader, 'admin_community_media', { operation: 'read', imageId: image.id }), /Admin access required/);
      assert.equal((await rpc(accounts.moderator, 'admin_community_media', { operation: 'read', imageId: image.id })).dataUrl, jpeg);
      await adminWrite({ operation: 'moderate', targetId: photo.id, targetType: 'post', expectedRevision: 1, decision: 'remove' });
      await assert.rejects(rpc(accounts.reader, 'community_media', { operation: 'read', imageId: image.id }), /COMMUNITY_IMAGE_UNAVAILABLE/);
      assert.equal((await rpc(accounts.moderator, 'admin_community_media', { operation: 'read', imageId: image.id })).dataUrl, jpeg);
    });
    if (process.env.COMMUNITY_KEEP_FIXTURES === '1') {
      const target = process.env.COMMUNITY_FIXTURE_FILE || '/tmp/bk-community-20260919/browser-fixtures.json';
      fs.writeFileSync(target, JSON.stringify({ accounts, topic, topicKey, post, comment }, null, 2), { mode: 0o600 });
    }
  } finally {
    if (process.env.COMMUNITY_KEEP_FIXTURES !== '1') {
      const ids = Object.values(accounts).map(a => a.userId);
      await db.query('DELETE FROM notifications WHERE user_id=ANY($1::uuid[])', [ids]);
      await db.query('DELETE FROM moderation_reports WHERE reporter_id=ANY($1::uuid[])', [ids]);
      await db.query('DELETE FROM community_content WHERE topic_id=$1', [topic]);
      await db.query('DELETE FROM community_interests WHERE topic_id=$1', [topic]);
      await db.query('DELETE FROM categories WHERE id=$1', [topic]);
      await db.query('DELETE FROM community_topics WHERE id=$1', [topic]);
      await db.query('DELETE FROM users WHERE id=ANY($1::uuid[])', [ids]);
      await db.query('DELETE FROM admin_users WHERE telegram_id=99123004');
    }
    await db.end();
  }
});
