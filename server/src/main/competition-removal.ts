import { requireSuperAdmin } from './admin';
import { seasonId, seasonReason, seasonRequest, seasonSql } from './seasons/db';

export function rpcAdminPreviewCompetitionRemoval(ctx:nkruntime.Context,logger:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
  requireSuperAdmin(ctx,nk,logger);
  var request=seasonRequest(payload,['kind','entityId']);
  if(request.kind!=='season'&&request.kind!=='tournament')throw new Error('Unknown competition kind');
  if(!ctx.userId)throw new Error('Authentication required');
  // Client clocks may be wrong. The reviewed token still expires against the
  // database clock; expose that same clock for its local countdown.
  return JSON.stringify(seasonSql(nk,"SELECT (competition_removal_preview($1::uuid,$2,$3::uuid) || jsonb_build_object('serverNowMs',season_ms(clock_timestamp())))::text AS result",
    [ctx.userId,request.kind,seasonId(request.entityId)]));
}

export function rpcAdminRemoveCompetition(ctx:nkruntime.Context,logger:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
  requireSuperAdmin(ctx,nk,logger);
  var request=seasonRequest(payload,['previewId','confirmName','reason']);
  if(!ctx.userId)throw new Error('Authentication required');
  if(typeof request.confirmName!=='string'||request.confirmName.length>200)throw new Error('Type the exact competition name');
  return JSON.stringify(seasonSql(nk,'SELECT competition_remove($1::uuid,$2::uuid,$3,$4)::text AS result',
    [ctx.userId,seasonId(request.previewId),request.confirmName,seasonReason(request.reason)]));
}

export function rpcAdminGetCompetitionRemovalReceipt(ctx:nkruntime.Context,logger:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
  requireSuperAdmin(ctx,nk,logger);
  var request=seasonRequest(payload,['receiptId']);
  return JSON.stringify(seasonSql(nk,`SELECT jsonb_build_object('receiptId',preview_id,'actorId',actor_id,'kind',kind,'entityId',entity_id,
    'name',entity_name,'reason',reason,'createdAtMs',season_ms(created_at),'response',response,'snapshot',snapshot)::text AS result
    FROM competition_removal_receipts WHERE preview_id=$1::uuid`,[seasonId(request.receiptId)]));
}
