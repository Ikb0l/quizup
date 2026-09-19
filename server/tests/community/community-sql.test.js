const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');

// Run against a fully migrated, disposable local database, never a live server.
test('community transactions on real PostgreSQL', { skip: !process.env.COMMUNITY_TEST_DATABASE_URL }, async t => {
  const uri = new URL(process.env.COMMUNITY_TEST_DATABASE_URL);
  assert.ok(['localhost', '127.0.0.1'].includes(uri.hostname) && /community/.test(uri.pathname), 'Use a dedicated local community test database');
  const db = new Pool({ connectionString: uri.href, max: 8 });
  const users = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  const [owner, reader, novice, admin] = users;
  const key = 'community_qa_' + randomUUID().slice(0, 8);
  let topic, post, root, reply, rejected;
  const prior = (await db.query('SELECT * FROM community_policy')).rows[0];
  const query = async (sql, values = []) => (await db.query(sql, values)).rows;
  const read = async (user, request) => (await query('SELECT community_read($1,$2) AS value', [user, request]))[0].value;
  const write = async (user, request) => (await query('SELECT community_write($1,$2) AS value', [user, { requestId: randomUUID(), ...request }]))[0].value;
  const moderate = async request => (await query('SELECT community_admin_write($1,123,$2) AS value', [admin, { requestId: randomUUID(), reason: 'Community regression verification', ...request }]))[0].value;
  const adminRead = async request => (await query('SELECT community_admin_read($1,$2) AS value', [admin, request]))[0].value;
  const create = body => write(owner, { operation: 'post_create', topicId: key, body, title: 'A useful discussion', language: 'en' });
  try {
    for (let i = 0; i < users.length; i++) await query("INSERT INTO users(id,username,display_name,create_time) VALUES($1,$2,$2,now()-interval '2 days')", [users[i], key + i]);
    topic = (await query("INSERT INTO categories(category_key,name) VALUES($1,'Community QA') RETURNING id", [key]))[0].id;
    await query("INSERT INTO community_accounts(user_id,trust_override) VALUES($1,true),($2,true),($3,true)", [owner, reader, admin]);
    await query(`UPDATE community_policy SET enabled=true,write_enabled=true,limits=limits||'{"postsPerTenMinutes":100,"postsPerDay":100,"commentsPerMinute":100,"untrustedPostsPerDay":2}'`);
    await t.test('canonical topics, preferences and public discovery are private by default', async () => {
      const config = await read(novice, { view: 'config' });
      assert.equal(config.actor.trusted, false);
      assert.ok(config.topics.some(t => t.id === topic && t.key === key && t.canPost));
      assert.equal((await read(reader, { view: 'preferences' })).discoverable, false);
      const first = await write(owner, { operation: 'preferences', expectedRevision: 0, discoverable: true, publicTopicIds: [topic], followTopicIds: [key], onboardingComplete: true });
      assert.equal(first.revision, 1);
      await assert.rejects(write(owner, { operation: 'preferences', expectedRevision: 0, discoverable: false }), /COMMUNITY_STALE/);
      assert.deepEqual((await read(owner, { view: 'preferences' })).followedTopicIds, [topic]);
      await write(reader, { operation: 'preferences', expectedRevision: 0, followTopicIds: [key] });
      const discovery = await read(reader, { view: 'discover' });
      assert.ok(discovery.players.some(p => p.author.userId === owner));
      assert.ok(!discovery.players.some(p => p.author.userId === novice));
    });
    await t.test('simultaneous retry creates exactly one post and rejects changed reuse', async () => {
      const request = { operation: 'post_create', topicId: key, title: 'Original title', body: 'Original searchable evergreen body', requestId: randomUUID(), language: 'en' };
      const values = await Promise.all(Array.from({ length: 5 }, () => write(owner, request)));
      assert.equal(new Set(values.map(v => v.id)).size, 1);post = values[0];
      assert.equal((await query('SELECT count(*)::int n FROM community_content WHERE id=$1', [post.id]))[0].n, 1);
      await assert.rejects(write(owner, { ...request, body: 'Altered' }), /COMMUNITY_REQUEST_CONFLICT/);
      assert.equal((await read(reader, { view: 'post', postId: post.id })).post.body, request.body);
      await assert.rejects(write(reader, { operation: 'post_edit', targetId: post.id, expectedRevision: 1, body: 'Hijack' }), /COMMUNITY_UNAVAILABLE/);
    });
    await t.test('new accounts are pending, invisible to others, and cannot race daily limits', async () => {
      const values = await Promise.allSettled(Array.from({ length: 5 }, (_, i) => write(novice, { operation: 'post_create', topicId: topic, body: 'Pending draft ' + i })));
      assert.equal(values.filter(v => v.status === 'fulfilled').length, 2);
      assert.ok(values.filter(v => v.status === 'rejected').every(v => /COMMUNITY_RATE_LIMIT/.test(v.reason.message)));
      rejected = values.find(v => v.status === 'fulfilled').value;
      assert.equal(rejected.status, 'pending');
      await assert.rejects(read(reader, { view: 'post', postId: rejected.id }), /COMMUNITY_UNAVAILABLE/);
      assert.equal((await read(novice, { view: 'feed', scope: 'mine' })).items.length, 2);
      const result = await moderate({ operation: 'moderate', targetId: rejected.id, targetType: 'post', expectedRevision: 1, decision: 'reject' });
      assert.equal(result.revision, 2);
      const mine = (await read(novice, { view: 'feed', scope: 'mine' })).items.find(p => p.id === rejected.id);
      assert.ok(mine && mine.body.startsWith('Pending draft'));
      assert.equal((await adminRead({ view: 'detail', targetId: rejected.id, targetType: 'post' })).item.language, 'und');
    });
    await t.test('pending edits preserve the published revision until an audited CAS decision', async () => {
      await query('UPDATE community_topics SET approval_required=true WHERE id=$1', [topic]);
      const edit = await write(owner, { operation: 'post_edit', targetId: post.id, expectedRevision: 1, title: 'Edited title', body: 'A reviewed replacement', language: 'uz' });
      assert.equal(edit.revision, 2);
      assert.equal((await read(reader, { view: 'post', postId: post.id })).post.body, 'Original searchable evergreen body');
      assert.equal((await read(owner, { view: 'post', postId: post.id })).post.pendingRevision.body, 'A reviewed replacement');
      assert.equal((await adminRead({ view: 'queue', status: 'pending' })).items.find(p => p.id === post.id).publishedBody, 'Original searchable evergreen body');
      const request = { operation: 'moderate', targetId: post.id, targetType: 'post', expectedRevision: 2, decision: 'approve', requestId: randomUUID() };
      const decision = await moderate(request);assert.equal(decision.revision, 3);
      assert.deepEqual(await moderate(request), decision);
      await assert.rejects(moderate({ ...request, requestId: randomUUID() }), /COMMUNITY_STALE/);
      const published = (await read(reader, { view: 'post', postId: post.id })).post;
      assert.equal(published.body, 'A reviewed replacement');assert.equal(published.pendingRevision, null);
      assert.equal((await adminRead({ view: 'detail', targetId: post.id, targetType: 'post' })).audit.length, 1);
      await query('UPDATE community_topics SET approval_required=false WHERE id=$1', [topic]);
      post.revision = 3;
    });
    await t.test('comments, one-level replies, desired reactions and deleted-parent tombstones', async () => {
      root = await write(reader, { operation: 'comment_create', postId: post.id, body: 'A thoughtful comment' });
      reply = await write(owner, { operation: 'comment_create', postId: post.id, replyToId: root.id, body: 'Thanks for the insight' });
      const next = await write(reader, { operation: 'comment_create', postId: post.id, replyToId: reply.id, body: 'Continue in the same thread' });
      const rows = (await read(owner, { view: 'comments', postId: post.id, rootId: root.id })).items;
      assert.equal(rows.length, 2);assert.ok(rows.every(c => c.rootId === root.id));
      await Promise.all(Array.from({ length: 5 }, () => write(owner, { operation: 'reaction', targetType: 'comment', targetId: root.id, reaction: 'helpful' })));
      assert.equal((await read(owner, { view: 'comments', postId: post.id })).items[0].reactionCounts.helpful, 1);
      await write(owner, { operation: 'reaction', targetType: 'comment', targetId: root.id, reaction: 'celebrate' });
      assert.equal((await read(owner, { view: 'comments', postId: post.id })).items[0].reactionCounts.helpful, 0);
      await write(reader, { operation: 'comment_delete', targetId: root.id, expectedRevision: 1 });
      const tombstone = (await read(owner, { view: 'comments', postId: post.id })).items[0];
      assert.equal(tombstone.tombstone, true);assert.equal(tombstone.author, null);assert.equal(tombstone.body, '');assert.equal(tombstone.replyCount, 2);
      assert.equal((await read(owner, { view: 'post', postId: post.id, anchorId: next.id })).anchor.rootId, root.id);
    });
    await t.test('reports retain exact published evidence through edits and removal', async () => {
      const request = { operation: 'report', targetType: 'post', targetId: post.id, reasonCode: 'other', note: 'Please review this wording', requestId: randomUUID() };
      const report = await write(reader, request);
      assert.equal(report.duplicate, false);assert.equal(report.report.context.community.body, 'A reviewed replacement');
      assert.equal(typeof report.report.context.reporter.username, 'string');
      assert.equal((await write(reader, { ...request, requestId: randomUUID() })).reportId, report.reportId);
      const edited = await write(owner, { operation: 'post_edit', targetId: post.id, expectedRevision: 3, body: 'A different public body' });post.revision = edited.revision;
      const saved = (await query('SELECT context FROM moderation_reports WHERE id=$1', [report.reportId]))[0];
      assert.equal(saved.context.community.body, 'A reviewed replacement');
      await assert.rejects(query('UPDATE community_revisions SET body=$1 WHERE content_id=$2', ['Tamper', post.id]), /COMMUNITY_IMMUTABLE_REVISION/);
    });
    await t.test('following, bookmarks, hidden pinned posts, mutes and snapshots share visibility', async () => {
      assert.ok((await read(reader, { view: 'feed', scope: 'following' })).items.some(p => p.id === post.id));
      await write(reader, { operation: 'bookmark', targetId: post.id, value: true });
      assert.ok((await read(reader, { view: 'feed', scope: 'saved' })).items.some(p => p.id === post.id));
      const pin = await moderate({ operation: 'pin', targetId: post.id, targetType: 'post', expectedRevision: post.revision, value: true });post.revision = pin.revision;
      await write(reader, { operation: 'hide', targetId: post.id, value: true });
      assert.ok(!(await read(reader, { view: 'feed', scope: 'topic', topicId: key })).pinned.some(p => p.id === post.id));
      await write(reader, { operation: 'hide', targetId: post.id, value: false });
      await write(reader, { operation: 'mute_author', targetId: owner, value: true });
      assert.ok(!(await read(reader, { view: 'feed', scope: 'discover' })).items.some(p => p.id === post.id));
      await write(reader, { operation: 'mute_author', targetId: owner, value: false });
      await Promise.all([create('Snapshot A'), create('Snapshot B'), create('Snapshot C')]);
      const first = await read(reader, { view: 'feed', scope: 'discover', limit: 1 });assert.ok(first.nextCursor);
      const added = await create('Arrived after the snapshot');
      const second = await read(reader, { view: 'feed', scope: 'discover', limit: 10, cursor: first.nextCursor });
      assert.ok(!second.items.some(p => p.id === first.items[0].id || p.id === added.id));
      await assert.rejects(read(novice, { view: 'feed', scope: 'discover', limit: 10, cursor: first.nextCursor }), /COMMUNITY_INVALID/);
      await assert.rejects(read(reader, { view: 'feed', scope: 'mine', limit: 10, cursor: first.nextCursor }), /COMMUNITY_INVALID/);
    });
    await t.test('a concurrent fourth pin is rejected and stale settings cannot overwrite', async () => {
      const candidates = await Promise.all([create('Pin candidate A'), create('Pin candidate B'), create('Pin candidate C')]);
      const pinned = await Promise.allSettled(candidates.map(p => moderate({ operation: 'pin', targetId: p.id, targetType: 'post', expectedRevision: 1, value: true })));
      assert.equal(pinned.filter(p => p.status === 'fulfilled').length, 2);
      assert.ok(pinned.some(p => p.status === 'rejected' && /COMMUNITY_PIN_LIMIT/.test(p.reason.message)));
      const policy = await adminRead({ view: 'policy' });
      const changed = await moderate({ operation: 'policy', expectedRevision: policy.revision, writeEnabled: false });
      await assert.rejects(create('Read only'), /COMMUNITY_READ_ONLY/);
      await assert.rejects(moderate({ operation: 'policy', expectedRevision: policy.revision, writeEnabled: true }), /COMMUNITY_STALE/);
      await moderate({ operation: 'policy', expectedRevision: changed.revision, writeEnabled: true });
    });
    await t.test('inbox delivery is durable/deduplicated and disappears immediately after a block', async () => {
      const note = await write(reader, { operation: 'comment_create', postId: post.id, body: 'Notify the discussion owner' });
      await Promise.all([query('SELECT community_dispatch(100)'), query('SELECT community_dispatch(100)')]);
      const notifications = await query("SELECT data FROM notifications WHERE user_id=$1 AND type='community' AND data->>'commentId'=$2", [owner, note.id]);
      assert.equal(notifications.length, 1);
      assert.equal((await query('SELECT community_notification_visible($1,$2) visible', [owner, notifications[0].data]))[0].visible, true);
      await query('SELECT record_user_block($1,$2,$3)', [reader, owner, 'Regression block']);
      await assert.rejects(read(reader, { view: 'post', postId: post.id }), /COMMUNITY_UNAVAILABLE/);
      await assert.rejects(write(reader, { operation: 'comment_create', postId: post.id, body: 'Cannot bypass direct ID' }), /COMMUNITY_UNAVAILABLE/);
      assert.equal((await read(reader, { view: 'feed', scope: 'saved' })).items.length, 0);
      assert.equal((await query('SELECT community_notification_visible($1,$2) visible', [owner, notifications[0].data]))[0].visible, false);
      await query('DELETE FROM blocked_users WHERE user_id=$1 AND blocked_user_id=$2', [reader, owner]);
      assert.equal((await query('SELECT community_notification_visible($1,$2) visible', [owner, notifications[0].data]))[0].visible, false, 'Unblocking must not resurrect a suppressed event');
    });
    await t.test('restrictions are community-only, CAS protected, expiring and audited', async () => {
      const before = (await adminRead({ view: 'restrictions', userId: novice })).items[0];assert.equal(before.revision, 0);
      await moderate({ operation: 'restriction', userId: novice, expectedRevision: 0, value: true });
      await assert.rejects(write(novice, { operation: 'comment_create', postId: post.id, body: 'Restricted' }), /COMMUNITY_RESTRICTED/);
      assert.equal((await query('SELECT count(*)::int n FROM user_bans WHERE user_id=$1', [novice]))[0].n, 0);
      await assert.rejects(moderate({ operation: 'trust', userId: novice, expectedRevision: 0, trustOverride: true }), /COMMUNITY_STALE/);
      await query("UPDATE community_accounts SET restricted_until=now()-interval '1 second' WHERE user_id=$1", [novice]);
      assert.equal((await read(novice, { view: 'config' })).actor.restriction, null);
      const result = await moderate({ operation: 'trust', userId: novice, expectedRevision: 1, trustOverride: true });assert.equal(result.revision, 2);
      assert.equal((await read(novice, { view: 'config' })).actor.trusted, true);
    });
    await t.test('a post interaction waiting behind a block cannot commit with stale visibility', async () => {
      const blocker = await db.connect();let settled = false;
      try {
        await blocker.query('BEGIN');
        await blocker.query('SELECT record_user_block($1,$2,$3)', [reader, owner, 'Concurrent block']);
        const interaction = write(reader, { operation: 'comment_create', postId: post.id, body: 'Racing a canonical block' })
          .then(value => { settled = true; return { value }; }, error => { settled = true; return { error }; });
        await new Promise(resolve => setTimeout(resolve, 40));assert.equal(settled, false, 'Content admission must wait for the canonical relationship lock');
        await blocker.query('COMMIT');
        const result = await interaction;assert.match(result.error?.message || '', /COMMUNITY_UNAVAILABLE/);
      } finally { await blocker.query('ROLLBACK');blocker.release(); }
      await query('DELETE FROM blocked_users WHERE user_id=$1 AND blocked_user_id=$2', [reader, owner]);
    });
    await t.test('completed practice archives establish trust; rating and fake legacy summaries do not', async () => {
      await query('UPDATE community_accounts SET trust_override=NULL WHERE user_id=$1', [novice]);
      assert.equal((await read(novice, { view: 'config' })).actor.trusted, false);
      await query(`INSERT INTO player_match_archive(user_id,match_id,completed_at_ms,category,mode,result,summary,review)
        SELECT $1,'community-qa-match-'||i,1,$2,'practice','completed','{"reason":"completed"}'::jsonb,'{"schemaVersion":1,"questions":[]}'::jsonb FROM generate_series(1,3)i`, [novice, key]);
      assert.equal((await read(novice, { view: 'config' })).actor.trusted, true);
      await query(`UPDATE player_match_archive SET summary='{"reason":"surrender"}' WHERE user_id=$1`, [novice]);
      assert.equal((await read(novice, { view: 'config' })).actor.trusted, false);
      await query('DELETE FROM player_match_archive WHERE user_id=$1', [novice]);
    });
    await t.test('socket invalidation claims do not duplicate and crashed leases are recoverable', async () => {
      await write(reader, { operation: 'comment_create', postId: post.id, body: 'Durable socket signal' });
      await query('SELECT community_dispatch(100)');
      const claims = (await Promise.all([query('SELECT community_claim_signals(50) items'), query('SELECT community_claim_signals(50) items')])).flatMap(rows => rows[0].items);
      assert.ok(claims.length);assert.equal(new Set(claims.map(c => c.id)).size, claims.length);
      await query("UPDATE community_outbox SET signal_lease_until=now()-interval '1 second' WHERE id=$1", [claims[0].id]);
      const retried = (await query('SELECT community_claim_signals(50) items'))[0].items;
      assert.ok(retried.some(c => c.id === claims[0].id));
    });
    await t.test('archive/rename keeps discussion identity and disables new contributions', async () => {
      await query('UPDATE categories SET category_key=$2,is_active=false WHERE id=$1', [topic, key + '_renamed']);
      assert.equal((await read(owner, { view: 'post', postId: post.id })).post.topicId, topic);
      await assert.rejects(write(owner, { operation: 'post_create', topicId: topic, body: 'Archived topic' }), /COMMUNITY_UNAVAILABLE/);
      const archived = (await read(owner, { view: 'config' })).topics.find(t => t.id === topic);assert.equal(archived.canPost, false);
    });
  } finally {
    await query('DELETE FROM notifications WHERE user_id=ANY($1::uuid[])', [users]);
    await query('DELETE FROM moderation_reports WHERE reporter_id=ANY($1::uuid[])', [users]);
    await query('DELETE FROM community_content WHERE topic_id=$1', [topic]);
    await query('DELETE FROM community_interests WHERE topic_id=$1', [topic]);
    await query('DELETE FROM community_topic_mutes WHERE topic_id=$1', [topic]);
    await query('DELETE FROM categories WHERE id=$1', [topic]);
    await query('DELETE FROM community_topics WHERE id=$1', [topic]);
    await query('DELETE FROM users WHERE id=ANY($1::uuid[])', [users]);
    await query('UPDATE community_policy SET enabled=$1,write_enabled=$2,revision=$3,limits=$4', [prior.enabled, prior.write_enabled, prior.revision, prior.limits]);
    await db.end();
  }
});
