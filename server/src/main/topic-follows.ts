// Each follow is its own private object: following two topics concurrently cannot
// overwrite another device's selection, and retries remain idempotent.
const TOPIC_FOLLOWS_COLLECTION = 'topic_follows';

export function rpcGetTopicFollows(
  ctx: nkruntime.Context,
  _logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  _payload: string
): string {
  if (!ctx.userId) throw new Error('Authentication required');
  var topicIds: string[] = [];
  var cursor: string | undefined;
  do {
    var page = nk.storageList(ctx.userId, TOPIC_FOLLOWS_COLLECTION, 100, cursor);
    var objects = page.objects || [];
    for (var i = 0; i < objects.length; i++) {
      topicIds.push(objects[i].key);
    }
    cursor = page.cursor;
  } while (cursor);
  var visible = nk.sqlQuery('SELECT category_key FROM categories WHERE category_key=ANY($1::text[]) AND public_category_available(category_key)', [topicIds]);
  return JSON.stringify({ topicIds: (Array.isArray(visible) ? visible : []).map(function(row: any) { return row.category_key; }) });
}

export function rpcSetTopicFollow(
  ctx: nkruntime.Context,
  _logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  if (!ctx.userId) throw new Error('Authentication required');
  var request = JSON.parse(payload || '{}');
  if (!request || typeof request.topicId !== 'string' || !request.topicId.trim() ||
      request.topicId.length > 128 || typeof request.following !== 'boolean') {
    throw new Error('A valid topicId and boolean following are required');
  }
  var topicId = request.topicId;
  if (request.following) {
    var rows = nk.sqlQuery(
      'SELECT category_key FROM categories WHERE category_key = $1 AND is_active = true AND public_category_available(category_key)',
      [topicId]
    );
    if (!Array.isArray(rows) || rows.length === 0) throw new Error('Topic is unavailable');
    nk.storageWrite([{
      collection: TOPIC_FOLLOWS_COLLECTION,
      key: topicId,
      userId: ctx.userId,
      value: { topicId: topicId },
      permissionRead: 1,
      permissionWrite: 0,
    }]);
  } else {
    // A player can remove a follow even after an admin retires the category.
    nk.storageDelete([{ collection: TOPIC_FOLLOWS_COLLECTION, key: topicId, userId: ctx.userId }]);
  }
  return JSON.stringify({ topicId: topicId, following: request.following });
}
