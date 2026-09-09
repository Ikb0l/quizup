import { chatChanged, chatRequest, peerId } from './direct-chat';
import { reportJson, reportUuid } from './reports';

export function rpcDirectChatStickers(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  chatRequest(ctx, nk, payload);
  var rows: any = nk.sqlQuery(`SELECT COALESCE(jsonb_agg(direct_sticker_json(id,version)||jsonb_build_object('keywords',keywords)
    ORDER BY pack,id),'[]'::jsonb)::text AS stickers FROM direct_chat_stickers WHERE active`);
  return JSON.stringify({ stickers: reportJson(rows[0].stickers) });
}

export function rpcSetDirectMessageReaction(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var request = chatRequest(ctx, nk, payload), owner = ctx.userId!, peer = peerId(request, owner);
  if (!reportUuid(request.messageId) || !reportUuid(request.requestId) || !Number.isSafeInteger(request.version) || request.version < 0
    || (request.emoji !== null && (typeof request.emoji !== 'string' || request.emoji.length < 1 || request.emoji.length > 64))) throw new Error('Invalid reaction');
  var rows: any = nk.sqlQuery('SELECT set_direct_message_reaction($1,$2,$3,$4,$5,$6)::text AS result',
    [owner, peer, request.messageId, request.requestId, request.version, request.emoji]);
  var result = reportJson(rows[0].result);
  if (!result.duplicate) {
    chatChanged(nk, logger, owner, peer, result.messageId);
    chatChanged(nk, logger, peer, owner, result.messageId);
  }
  return JSON.stringify(result);
}
