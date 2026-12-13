import { reportJson, reportUuid } from './reports';
import { shouldSendRealtimeNotification } from '../features/notifications';

export function chatRequest(ctx: nkruntime.Context, nk: nkruntime.Nakama, payload: string): any {
  if (!ctx.userId) throw new Error('Authentication required');
  if (payload.length > 16000) throw new Error('Invalid chat request');
  var request = JSON.parse(payload || '{}');
  if (!request || typeof request !== 'object' || Array.isArray(request)) throw new Error('Invalid chat request');
  if (request.userId && request.userId !== ctx.userId) throw new Error('Forbidden');
  var owner: any = nk.sqlQuery(`SELECT id FROM users WHERE id=$1 AND
    (disable_time IS NULL OR disable_time<='1970-01-02 00:00:00 UTC')`, [ctx.userId]);
  if (!owner.length) throw new Error('Authentication required');
  return request;
}

export function peerId(request: any, owner: string): string {
  if (!reportUuid(request.peerId) || request.peerId.toLowerCase() === owner) throw new Error('Invalid chat target');
  return request.peerId.toLowerCase();
}

function pageLimit(value: any): number {
  return Number.isFinite(value) ? Math.min(50, Math.max(1, Math.floor(value))) : 30;
}

// No raw native-channel transport is used: every write and read passes these authorized RPCs.
export function beforeNativeChat(): never {
  throw new Error('Use the private messages service');
}

function unreadCount(nk: nkruntime.Nakama, owner: string): number {
  var rows: any = nk.sqlQuery(`SELECT COUNT(*)::int AS count FROM direct_conversations c
    JOIN direct_messages m ON m.conversation_id=c.id
    LEFT JOIN direct_chat_reads r ON r.conversation_id=c.id AND r.user_id=$1
    WHERE (c.user_low=$1 OR c.user_high=$1) AND m.sender_id<>$1 AND m.deleted_at IS NULL
      AND m.sequence>COALESCE(r.read_sequence,0) AND direct_message_visible(m,$1)`, [owner]);
  return rows[0].count;
}

export function rpcListDirectChats(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var request = chatRequest(ctx, nk, payload), owner = ctx.userId!;
  if (request.query != null && (typeof request.query !== 'string' || request.query.length > 80)) throw new Error('Invalid chat search');
  var statePeers = request.statePeers || [];
  if (!Array.isArray(statePeers) || statePeers.length > 100 || statePeers.some(function(id: any) { return !reportUuid(id); })) throw new Error('Invalid chat state targets');
  var view = request.view || 'all';
  if (['all', 'unread', 'archived'].indexOf(view) < 0) throw new Error('Invalid chat view');
  var query = (request.query || '').trim().replace(/^@/, '').toLowerCase();
  var cursor: any = null;
  if (request.cursor != null) {
    try {
      if (typeof request.cursor !== 'string' || request.cursor.length > 500) throw new Error();
      cursor = JSON.parse(request.cursor);
      if (!reportUuid(cursor.id) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(cursor.updatedAt)
        || cursor.owner !== owner || (cursor.query || '') !== query || cursor.view !== view
        || typeof cursor.generation !== 'string' || !/^\d{1,40}$/.test(cursor.generation)
        || typeof cursor.pinnedAt !== 'string' || (cursor.pinnedAt && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(cursor.pinnedAt))) throw new Error();
    } catch (_) { throw new Error('Invalid chat cursor'); }
  }
  var limit = pageLimit(request.limit);
  var rows: any = nk.sqlQuery(`WITH summaries AS MATERIALIZED (
    SELECT direct_chat_summary(c,$1) AS item FROM direct_conversations c WHERE c.user_low=$1 OR c.user_high=$1
  ), selected AS (
    SELECT item FROM summaries WHERE NOT (item->>'inboxHidden')::boolean
      AND COALESCE((item->>'archived')::boolean,false)=($7='archived')
      AND ($7<>'unread' OR (item->>'unreadCount')::int>0 OR COALESCE((item->>'unreadReminder')::boolean,false))
      AND ($2::text IS NULL OR (COALESCE(item->>'pinnedAt',''),item->>'updatedAt',item->>'id')<($8::text,$2,$3::text))
      AND ($5='' OR strpos(lower(item->'peer'->>'displayName'),$5)>0 OR strpos(lower(item->'peer'->>'username'),$5)>0)
    ORDER BY COALESCE(item->>'pinnedAt','') DESC,item->>'updatedAt' DESC,item->>'id' DESC LIMIT $4
  ) SELECT COALESCE((SELECT jsonb_agg(item ORDER BY COALESCE(item->>'pinnedAt','') DESC,item->>'updatedAt' DESC,item->>'id' DESC) FROM selected),'[]'::jsonb)::text AS conversations,
    COALESCE((SELECT SUM((item->>'unreadCount')::int) FROM summaries),0)::int AS unread,
    (SELECT COUNT(*)::int FROM summaries WHERE (item->>'archived')::boolean AND NOT (item->>'inboxHidden')::boolean) AS archived,
    (SELECT COUNT(*)::int FROM summaries WHERE (item->>'archived')::boolean AND NOT (item->>'inboxHidden')::boolean
      AND ((item->>'unreadCount')::int>0 OR (item->>'unreadReminder')::boolean)) AS "archivedAttention",
    (SELECT COALESCE(SUM((item->>'stateVersion')::numeric+(item->>'lastSequence')::numeric
      +(item->>'lastRevision')::numeric+(item->>'readSequence')::numeric),0)::text FROM summaries) AS generation,
    COALESCE((SELECT jsonb_agg(jsonb_build_object('peerId',item->>'peerId','stateVersion',item->'stateVersion',
      'clearedThrough',item->'clearedThrough','draftEpoch',item->'draftEpoch','inboxHidden',item->'inboxHidden',
      'archived',item->'archived','pinnedAt',item->'pinnedAt','muted',item->'muted','mutedUntil',item->'mutedUntil','unreadReminder',item->'unreadReminder'))
      FROM summaries WHERE item->>'peerId' IN(SELECT jsonb_array_elements_text($6::jsonb))),'[]'::jsonb)::text AS states`,
  [owner, cursor ? cursor.updatedAt : null, cursor ? cursor.id : null, limit + 1, query, JSON.stringify(statePeers), view, cursor ? cursor.pinnedAt : '']);
  if (cursor && cursor.generation !== rows[0].generation) throw new Error('Chat list changed');
  var conversations = reportJson(rows[0].conversations), hasMore = conversations.length > limit;
  conversations = conversations.slice(0, limit);
  var last = conversations[conversations.length - 1];
  return JSON.stringify({ conversations: conversations, states: reportJson(rows[0].states), unreadCount: rows[0].unread,
    archivedCount: rows[0].archived, archivedAttention: rows[0].archivedAttention, serverTime: new Date().toISOString(),
    nextCursor: hasMore && last ? JSON.stringify({ id: last.id, pinnedAt: last.pinnedAt || '', updatedAt: last.updatedAt, owner: owner, query: query, view: view, generation: rows[0].generation }) : null });
}

export function rpcGetDirectChat(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var request = chatRequest(ctx, nk, payload), owner = ctx.userId!, peer = peerId(request, owner);
  if (['before', 'after', 'changesAfter'].filter(function(key: string) { return request[key] != null; }).length > 1) throw new Error('Invalid message cursor');
  for (var key of ['before', 'after', 'changesAfter']) {
    if (request[key] != null && (!Number.isSafeInteger(request[key]) || request[key] < 0)) throw new Error('Invalid message cursor');
  }
  var limit = pageLimit(request.limit), changes = request.changesAfter != null, forward = request.after != null || changes;
  // State, quoted originals and the page share one database snapshot. Personal hide events
  // take part in revision pagination but return only the removed ID, never the hidden body.
  var result: any = nk.sqlQuery(`WITH conversation AS MATERIALIZED (
    SELECT c.* FROM direct_conversations c WHERE user_low=LEAST($1::uuid,$2::uuid) AND user_high=GREATEST($1::uuid,$2::uuid)
  ), entries AS (
    SELECT m.id,m.sequence,GREATEST(m.change_revision,COALESCE(h.change_revision,0)) AS revision,direct_message_json(m,$1) AS message
    FROM direct_messages m JOIN conversation c ON c.id=m.conversation_id
    LEFT JOIN direct_chat_hidden_messages h ON h.message_id=m.id AND h.user_id=$1
    LEFT JOIN direct_chat_members s ON s.conversation_id=c.id AND s.user_id=$1
    WHERE m.sequence>COALESCE(s.cleared_through,0) AND m.sequence<=c.last_sequence
      AND ($3::bigint IS NULL OR m.sequence<$3) AND ($4::bigint IS NULL OR m.sequence>$4)
      AND (($5::bigint IS NOT NULL AND GREATEST(m.change_revision,COALESCE(h.change_revision,0))>$5)
        OR ($5::bigint IS NULL AND h.message_id IS NULL))
    ORDER BY ` + (changes ? 'revision ASC' : 'm.sequence ' + (forward ? 'ASC' : 'DESC')) + ` LIMIT $6
  ) SELECT direct_chat_summary(c::direct_conversations,$1)::text AS conversation,
    COALESCE((SELECT jsonb_agg(to_jsonb(e)) FROM entries e),'[]'::jsonb)::text AS entries FROM conversation c`,
  [owner, peer, request.before ?? null, request.after ?? null, request.changesAfter ?? null, limit + 1]);
  if (!result.length) {
    var rows: any = nk.sqlQuery(`SELECT direct_chat_permission($1,$2) AS permission,
      (SELECT jsonb_build_object('userId',id,'username',username,'displayName',COALESCE(NULLIF(display_name,''),username),
        'avatarUrl',COALESCE(avatar_url,''))::text FROM users WHERE id=$2) AS peer`, [owner, peer]);
    if (rows[0].permission === 'unavailable') throw new Error('Chat unavailable');
    if (rows[0].permission !== 'allowed') throw new Error('Mutual friends required');
    return JSON.stringify({ conversation: { id: null, peerId: peer, peer: reportJson(rows[0].peer), permission: 'allowed',
      lastSequence: 0, lastRevision: 0, readSequence: 0, unreadCount: 0, lastMessage: null, updatedAt: null,
      stateVersion: 0, clearedThrough: 0, draftEpoch: 0, inboxHidden: false }, messages: [], removedIds: [],
      serverTime: new Date().toISOString(), nextBefore: null, nextAfter: null, nextChange: null });
  }
  var entries = reportJson(result[0].entries), hasMore = entries.length > limit;
  entries = entries.slice(0, limit);
  var messages = entries.filter(function(entry: any) { return entry.message != null; }).map(function(entry: any) { return entry.message; });
  if (!forward) messages.reverse();
  return JSON.stringify({ conversation: reportJson(result[0].conversation), messages: messages, serverTime: new Date().toISOString(),
    removedIds: entries.filter(function(entry: any) { return entry.message == null; }).map(function(entry: any) { return entry.id; }),
    nextBefore: !forward && hasMore ? messages[0].sequence : null,
    nextAfter: forward && !changes && hasMore ? messages[messages.length - 1].sequence : null,
    nextChange: changes && hasMore ? Number(entries[entries.length - 1].revision) : null });
}

export function chatChanged(nk: nkruntime.Nakama, logger: nkruntime.Logger, userId: string, peer: string, messageId?: string, alert = false): void {
  try {
    nk.notificationSend(userId, 'chat_changed', { type: 'chat_changed', inbox: false, peerId: peer,
      messageId: messageId || null, alert: alert }, 120, undefined, false);
  } catch (_) {
    // The committed message/read receipt remains authoritative; reconnect and periodic catch-up repair a missed signal.
    logger.warn('Direct chat refresh signal could not be delivered');
  }
}

export function rpcSendDirectMessage(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var request = chatRequest(ctx, nk, payload), owner = ctx.userId!, peer = peerId(request, owner);
  var kind = request.kind == null ? 'text' : request.kind;
  if (!reportUuid(request.requestId) || typeof request.body !== 'string' || ['text', 'sticker'].indexOf(kind) < 0
    || request.body.length > 2000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(request.body)
    || (kind === 'text' && (!request.body.trim() || request.stickerId != null || request.stickerVersion != null))
    || (kind === 'sticker' && (request.body !== '' || typeof request.stickerId !== 'string' || !/^[a-z0-9-]{1,64}$/.test(request.stickerId)
      || !Number.isSafeInteger(request.stickerVersion) || request.stickerVersion < 1))) throw new Error('Invalid message');
  if (request.replyToId != null && !reportUuid(request.replyToId)) throw new Error('Invalid reply');
  var rows: any = nk.sqlQuery('SELECT send_direct_message($1,$2,$3,$4,$5,$6,$7,$8)::text AS result',
    [owner, peer, request.requestId, request.body.trim(), request.replyToId || null, kind, request.stickerId || null, request.stickerVersion || null]);
  var result = reportJson(rows[0].result);
  if (!result.duplicate) {
    chatChanged(nk, logger, owner, peer, result.messageId);
    var alert = false;
    try { alert = directChatAlertAllowed(nk, peer, owner, result.messageId); }
    catch (_) { logger.warn('Direct chat alert preference could not be checked'); }
    chatChanged(nk, logger, peer, owner, result.messageId, alert);
  }
  return JSON.stringify(result);
}

export function rpcMutateDirectMessage(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var request = chatRequest(ctx, nk, payload), owner = ctx.userId!, peer = peerId(request, owner);
  if (!reportUuid(request.messageId) || !reportUuid(request.requestId) || !Number.isSafeInteger(request.version) || request.version < 1
    || ['edit', 'delete'].indexOf(request.action) < 0 || typeof request.body !== 'string'
    || request.body.length > 2000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(request.body)
    || (request.action === 'edit' && !request.body.trim()) || (request.action === 'delete' && request.body !== '')) throw new Error('Invalid message action');
  var rows: any = nk.sqlQuery('SELECT mutate_direct_message($1,$2,$3,$4,$5,$6,$7)::text AS result',
    [owner, peer, request.messageId, request.requestId, request.version, request.action, request.body.trim()]);
  var result = reportJson(rows[0].result);
  if (!result.duplicate) {
    chatChanged(nk, logger, owner, peer, result.messageId);
    chatChanged(nk, logger, peer, owner, result.messageId);
  }
  return JSON.stringify(result);
}

export function rpcManageDirectChat(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var request = chatRequest(ctx, nk, payload), owner = ctx.userId!, peer = peerId(request, owner);
  var preference = ['archive', 'pin', 'mute', 'reminder', 'read'].indexOf(request.action) >= 0;
  if (!reportUuid(request.requestId) || !Number.isSafeInteger(request.version) || request.version < 0
    || (!preference && ['hide_message', 'clear', 'delete', 'restore'].indexOf(request.action) < 0)
    || (request.through != null && (!Number.isSafeInteger(request.through) || request.through < 0))
    || (request.messageId != null && (!reportUuid(request.messageId) || preference))
    || (request.value != null && (!preference || (typeof request.value !== 'boolean' && typeof request.value !== 'string')))) throw new Error('Invalid chat action');
  var rows: any = preference ? nk.sqlQuery('SELECT set_direct_chat_preference($1,$2,$3,$4,$5,$6,$7)::text AS result',
    [owner, peer, request.requestId, request.version, request.action, request.value == null ? null : String(request.value), request.through ?? null])
    : nk.sqlQuery('SELECT manage_direct_chat($1,$2,$3,$4,$5,$6,$7)::text AS result',
    [owner, peer, request.requestId, request.version, request.action, request.through ?? null, request.messageId ?? null]);
  var result = reportJson(rows[0].result);
  if (!result.duplicate) chatChanged(nk, logger, owner, peer);
  return JSON.stringify(result);
}

function directChatAlertAllowed(nk: nkruntime.Nakama, owner: string, peer: string, messageId: string): boolean {
  if (!shouldSendRealtimeNotification(nk, owner, 'direct_message')) return false;
  var rows: any = nk.sqlQuery(`SELECT EXISTS(SELECT 1 FROM direct_messages m
    JOIN direct_conversations c ON c.id=m.conversation_id
    LEFT JOIN direct_chat_members s ON s.conversation_id=c.id AND s.user_id=$1
    LEFT JOIN direct_chat_reads r ON r.conversation_id=c.id AND r.user_id=$1
    WHERE m.id=$3 AND m.sender_id=$2 AND direct_message_visible(m,$1) AND m.deleted_at IS NULL
      AND m.sequence>COALESCE(r.read_sequence,0) AND m.created_at>statement_timestamp()-interval '1 minute'
      AND (s.muted_until IS NULL OR s.muted_until<=statement_timestamp()) AND direct_chat_permission($1,$2)='allowed') AS allowed`, [owner, peer, messageId]);
  return rows[0].allowed === true;
}

export function rpcDirectChatAlert(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var request = chatRequest(ctx, nk, payload), owner = ctx.userId!, peer = peerId(request, owner);
  if (!reportUuid(request.messageId)) throw new Error('Invalid message');
  return JSON.stringify({ allowed: directChatAlertAllowed(nk, owner, peer, request.messageId) });
}

export function rpcReadDirectChat(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var request = chatRequest(ctx, nk, payload), owner = ctx.userId!, peer = peerId(request, owner);
  if (!Number.isSafeInteger(request.sequence) || request.sequence < 0) throw new Error('Invalid read sequence');
  var rows: any = nk.sqlQuery(`WITH conversation AS MATERIALIZED (
    SELECT id FROM direct_conversations WHERE user_low=LEAST($1::uuid,$2::uuid) AND user_high=GREATEST($1::uuid,$2::uuid)
      AND last_sequence>=$3 FOR UPDATE
    ) INSERT INTO direct_chat_reads(conversation_id,user_id,read_sequence) SELECT id,$1,$3 FROM conversation
      ON CONFLICT(conversation_id,user_id) DO UPDATE SET read_sequence=GREATEST(direct_chat_reads.read_sequence,EXCLUDED.read_sequence)
      RETURNING read_sequence AS sequence`, [owner, peer, request.sequence]);
  if (!rows.length) throw new Error('Invalid read sequence');
  chatChanged(nk, logger, owner, peer);
  return JSON.stringify({ sequence: Number(rows[0].sequence), unreadCount: unreadCount(nk, owner) });
}
