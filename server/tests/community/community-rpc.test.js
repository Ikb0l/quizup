const test = require('node:test');
const assert = require('node:assert/strict');
const { communityRequest, rpcCommunityWrite, rpcCronCommunityDispatch } = require('../../build/main/community');
const user = 'a1111111-1111-4111-8111-111111111111';
const logger = { error() {}, warn() {}, info() {}, debug() {} };

test('community requests reject unauthenticated sessions, unknown fields and oversized/corrupt inputs', () => {
  const allowed = ['view', 'postId', 'cursor', 'limit'];
  assert.throws(() => communityRequest({}, '{}', allowed), /Authentication required/);
  for (const request of [{}, [], { view: 'post', bypass: true }, { view: 'post', postId: 'wrong' }, { view: 'feed', limit: 0 }, { view: 'feed', cursor: 'x'.repeat(1601) }]) {
    assert.throws(() => communityRequest({ userId: user }, JSON.stringify(request), allowed), /COMMUNITY_INVALID/);
  }
  assert.throws(() => communityRequest({ userId: user }, '{broken', allowed), /COMMUNITY_INVALID/);
});

test('a websocket delivery failure cannot turn a committed post into a failed write', () => {
  let notifications = 0, updates = 0;
  const nk = { sqlQuery(sql) {
    if (sql.includes('community_write(')) return [{ result: JSON.stringify({ success: true, id: user, revision: 1, status: 'published' }) }];
    if (sql.includes('community_dispatch(')) return [{ result: '{"sent":1,"skipped":0}' }];
    if (sql.includes('community_claim_signals(')) return [{ result: JSON.stringify([{ id: user, userId: user }]) }];
    throw Error('Unexpected SQL');
  }, sqlExec() { updates++; }, notificationSend() { notifications++;throw Error('Temporary socket outage'); } };
  const result = JSON.parse(rpcCommunityWrite({ userId: user }, logger, nk, JSON.stringify({ operation: 'post_create', requestId: user, topicId: user, body: 'Preserve successful post' })));
  assert.equal(result.success, true);assert.equal(notifications, 1);assert.equal(updates, 0, 'Failed signal retains its retry lease');
});

test('community cron rejects ordinary player sessions and non-RPC execution', () => {
  assert.throws(() => rpcCronCommunityDispatch({ userId: user, executionMode: 'rpc' }, logger, {}, ''), /Service authentication required/);
  assert.throws(() => rpcCronCommunityDispatch({ executionMode: 'match' }, logger, {}, ''), /Service authentication required/);
});

test('interaction writes return fresh viewer-filtered counts without returning content or private fields', () => {
  let snapshots = 0;
  const nk = { sqlQuery(sql, params) {
    if (sql.includes('community_write(')) return [{ result: '{"success":true}' }];
    if (sql.includes('community_content_json(')) {
      snapshots++; assert.equal(params[0], user); assert.equal(params[1], user);
      return [{ result: JSON.stringify({ myReaction: 'like', reactionCounts: { like: 7, helpful: 1, celebrate: 0 }, bookmarked: true, body: 'Do not return', authorId: user }) }];
    }
    if (sql.includes('community_dispatch(')) return [{ result: '{}' }];
    if (sql.includes('community_claim_signals(')) return [{ result: '[]' }];
    throw new Error('Unexpected SQL');
  } };
  for (const operation of ['reaction', 'bookmark']) {
    const response = JSON.parse(rpcCommunityWrite({ userId: user }, logger, nk, JSON.stringify({ operation, requestId: user, targetId: user, targetType: 'post', reaction: 'like', value: true })));
    assert.equal(response.interaction.reactionCounts.like, 7);
    assert.equal(response.interaction.body, undefined);
    assert.equal(response.interaction.authorId, undefined);
    assert.equal(response.interaction.bookmarked, operation === 'bookmark' ? true : undefined);
  }
  assert.equal(snapshots, 2);
});
test('a failed optional interaction snapshot still acknowledges the committed reaction', () => {
  const nk = { sqlQuery(sql) {
    if (sql.includes('community_write(')) return [{ result: '{"success":true}' }];
    throw new Error('Temporary read outage');
  } };
  const response = JSON.parse(rpcCommunityWrite({ userId: user }, logger, nk, JSON.stringify({ operation: 'reaction', requestId: user, targetId: user, targetType: 'post', reaction: 'like' })));
  assert.equal(response.success, true); assert.equal(response.interaction, undefined);
});

test('discussion visibility does not grant follow access to private event categories', () => {
  const { rpcCommunityRead } = require('../../build/main/community');
  const nk = {
    storageRead: () => [], storageWrite: () => [], storageList: () => ({ objects: [] }),
    sqlQuery(sql) {
      if (sql.includes('community_read(')) return [{ result: JSON.stringify({
        topics: ['public', 'private'].map(id => ({ id, active: true, communityEnabled: true })),
      }) }];
      if (sql.includes('category_type FROM categories') && sql.includes('public_category_available')) {
        return [{ id: 'public', parent_id: 'family', category_type: 'vocabulary' }];
      }
      if (sql.includes('community_receipts') && sql.includes('public_category_available')) return [{ allowed: false }];
      throw new Error('Unexpected write or query');
    },
  };
  const config = JSON.parse(rpcCommunityRead({ userId: user }, logger, nk, '{"view":"config"}'));
  assert.equal(config.topics[0].followable, true);
  assert.equal(config.topics[0].categoryType, 'vocabulary');
  assert.equal(config.topics[0].parentId, 'family');
  assert.equal(config.topics[1].followable, false);
  for (const field of ['publicTopicIds','followTopicIds']) {
    assert.throws(() => rpcCommunityWrite({ userId: user }, logger, nk, JSON.stringify({
      operation: 'preferences', requestId: user, [field]: ['private'],
    })), /COMMUNITY_UNAVAILABLE/);
  }
});
