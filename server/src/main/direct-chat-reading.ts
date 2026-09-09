import { chatRequest, peerId as parsePeerId, rpcGetDirectChat } from './direct-chat';
import { reportJson, reportUuid } from './reports';

export function rpcSearchDirectMessages(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var request = chatRequest(ctx, nk, payload), owner = ctx.userId!, peer = parsePeerId(request, owner);
  if (typeof request.query !== 'string' || !request.query.trim() || request.query.length > 80) throw new Error('Invalid message search');
  var query = request.query.trim().toLowerCase(), cursor: any = null;
  if (request.cursor != null) {
    try {
      if (typeof request.cursor !== 'string' || request.cursor.length > 800) throw new Error();
      cursor = JSON.parse(request.cursor);
      if (cursor.owner !== owner || cursor.peer !== peer || cursor.query !== query || !Number.isSafeInteger(cursor.before)
        || cursor.before < 1 || !Number.isSafeInteger(cursor.version) || cursor.version < 0) throw new Error();
    } catch (_) { throw new Error('Invalid search cursor'); }
  }
  var limit = Number.isFinite(request.limit) ? Math.max(1, Math.min(25, Math.floor(request.limit))) : 25;
  var rows: any = nk.sqlQuery(`WITH conversation AS MATERIALIZED (
    SELECT c.id,direct_chat_summary(c,$1) AS summary FROM direct_conversations c
      WHERE user_low=LEAST($1::uuid,$2::uuid) AND user_high=GREATEST($1::uuid,$2::uuid)
  ), matches AS (
    SELECT m.sequence,direct_message_json(m,$1) AS message FROM direct_messages m JOIN conversation c ON c.id=m.conversation_id
    WHERE direct_message_visible(m,$1) AND m.deleted_at IS NULL AND ($4::bigint IS NULL OR m.sequence<$4)
      AND (strpos(lower(m.body),$3)>0 OR (m.kind='sticker' AND EXISTS(SELECT 1 FROM direct_chat_stickers s
        WHERE s.id=m.sticker_id AND s.version=m.sticker_version AND strpos(lower(s.description_en||' '||s.description_uz||' '||s.keywords),$3)>0)))
      ORDER BY m.sequence DESC LIMIT $5
  ) SELECT summary::text AS conversation,COALESCE((SELECT jsonb_agg(message ORDER BY sequence DESC) FROM matches),'[]'::jsonb)::text AS messages
    FROM conversation`, [owner, peer, query, cursor ? cursor.before : null, limit + 1]);
  if (!rows.length) throw new Error('Chat unavailable');
  var conversation = reportJson(rows[0].conversation), messages = reportJson(rows[0].messages), hasMore = messages.length > limit;
  if (cursor && cursor.version !== conversation.stateVersion) throw new Error('Chat changed');
  messages = messages.slice(0, limit);
  return JSON.stringify({ conversation: conversation, messages: messages,
    nextCursor: hasMore ? JSON.stringify({ owner: owner, peer: peer, query: query, before: messages[messages.length - 1].sequence, version: conversation.stateVersion }) : null });
}

export function rpcDirectChatContext(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var request = chatRequest(ctx, nk, payload), owner = ctx.userId!, peer = parsePeerId(request, owner);
  if ((request.messageId != null && !reportUuid(request.messageId)) || (request.anchorId != null && !reportUuid(request.anchorId))
    || (request.entry != null && request.entry !== true) || (request.latest != null && request.latest !== true)
    || [!!request.messageId, !!request.entry, !!request.latest].filter(Boolean).length !== 1 || (request.anchorId && !request.entry)) throw new Error('Invalid message context');
  // Every returned interval is contiguous in the viewer's permitted history. A distant
  // lookup does not grant read coverage over the gap before that interval.
  var rows: any = nk.sqlQuery(`WITH conversation AS MATERIALIZED (
    SELECT c.id,c.last_sequence,direct_chat_summary(c,$1) AS summary FROM direct_conversations c
      WHERE user_low=LEAST($1::uuid,$2::uuid) AND user_high=GREATEST($1::uuid,$2::uuid)
  ), visible AS NOT MATERIALIZED (
    SELECT m.* FROM direct_messages m JOIN conversation c ON c.id=m.conversation_id WHERE direct_message_visible(m,$1)
  ), first_unread AS (
    SELECT m.id,m.sequence FROM visible m JOIN conversation c ON c.id=m.conversation_id
      WHERE m.sender_id<>$1 AND m.deleted_at IS NULL AND m.sequence>(c.summary->>'readSequence')::bigint ORDER BY m.sequence LIMIT 1
  ), chosen AS MATERIALIZED (
    SELECT m.id,m.sequence FROM visible m WHERE
      ($3::uuid IS NOT NULL AND m.id=$3 AND m.deleted_at IS NULL)
      OR ($3::uuid IS NULL AND m.sequence=COALESCE(
        (SELECT sequence FROM first_unread WHERE $4::boolean),
        (SELECT sequence FROM visible WHERE id=$5::uuid AND deleted_at IS NULL AND $4::boolean),
        (SELECT sequence FROM visible ORDER BY sequence DESC LIMIT 1)))
  ), earlier AS (
    SELECT m.* FROM visible m,chosen t WHERE m.sequence<t.sequence ORDER BY m.sequence DESC LIMIT 15
  ), later AS (
    SELECT m.* FROM visible m,chosen t WHERE m.sequence>=t.sequence ORDER BY m.sequence LIMIT 30
  ), entries AS MATERIALIZED (SELECT * FROM earlier UNION ALL SELECT * FROM later), boundaries AS (
    SELECT MIN(sequence) AS first,MAX(sequence) AS last FROM entries
  ), paging AS (
    SELECT EXISTS(SELECT 1 FROM visible m,boundaries b WHERE m.sequence<b.first) AS before,
      EXISTS(SELECT 1 FROM visible m,boundaries b WHERE m.sequence>b.last) AS after
  ) SELECT c.summary::text AS conversation,
    COALESCE((SELECT jsonb_agg(direct_message_json(e::direct_messages,$1) ORDER BY sequence) FROM entries e),'[]'::jsonb)::text AS messages,
    (SELECT id::text FROM chosen) AS target,(SELECT sequence FROM first_unread) AS unread,
    b.first,b.last,p.before,p.after FROM conversation c,boundaries b,paging p`,
  [owner, peer, request.messageId || null, !!request.entry, request.anchorId || null]);
  if (!rows.length) {
    if (!request.entry) throw new Error('Chat unavailable');
    var empty = JSON.parse(rpcGetDirectChat(ctx, logger, nk, JSON.stringify({ peerId: peer })));
    return JSON.stringify({ ...empty, available: true, targetId: null, firstUnreadSequence: null, readBase: 0, range: { start: 1, end: 0 } });
  }
  var row = rows[0], conversation = reportJson(row.conversation), read = conversation.readSequence;
  if (request.messageId && !row.target) return JSON.stringify({ available: false, conversation: conversation });
  return JSON.stringify({ available: true, conversation: conversation, messages: reportJson(row.messages),
    targetId: row.target, firstUnreadSequence: row.unread == null ? null : Number(row.unread),
    readBase: request.entry ? row.unread == null ? conversation.lastSequence : Math.max(read, Number(row.unread) - 1) : read,
    range: { start: row.before ? Number(row.first) : conversation.clearedThrough + 1, end: row.after ? Number(row.last) : conversation.lastSequence },
    nextBefore: row.before ? Number(row.first) : null, nextAfter: row.after ? Number(row.last) : null,
    serverTime: new Date().toISOString() });
}
