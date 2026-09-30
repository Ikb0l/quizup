import { requireAdminCapability } from './admin';
import { conductStatusFromValue, getConductPolicy } from './ranked-conduct';
import { applyStorageEffects } from './storage-effects';

function userId(payload: any): string {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(payload.userId || '')) throw new Error('Invalid player identity');
  return payload.userId;
}
export function rpcAdminGetRankedConduct(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  requireAdminCapability(ctx,nk,logger,'users.view');
  var id = userId(JSON.parse(payload || '{}'));
  var rows = nk.storageRead(['ranked_conduct','ranked_conduct_review'].map(function(key) { return {collection:'player_data',key:key,userId:id}; }));
  var conduct = rows.find(function(row) { return row.key === 'ranked_conduct'; })?.value || {};
  var review = rows.find(function(row) { return row.key === 'ranked_conduct_review'; })?.value || {};
  var now = Date.now();
  var recent = (review.events || []).filter(function(event: any) { return event.at >= now-7*86400000; });
  var opponents: {[id: string]: number} = {}, shared = 0;
  recent.forEach(function(event: any) { if (event.kind === 'forfeit_win') opponents[event.opponentId] = (opponents[event.opponentId] || 0) + 1; else shared++; });
  var repeated = Object.keys(opponents).filter(function(id) { return opponents[id] >= 3; });
  // Status, revision and evidence must describe the same storage snapshot.
  var status = conductStatusFromValue(conduct,getConductPolicy(nk,logger),now);
  return JSON.stringify({ ...status, revision:Number(conduct.revision) || 0,
    history:(conduct.incidents || []).filter(function(event: any) { return event && typeof event === 'object'; }),
    lifts:conduct.lifts || [], reviewEvents:recent, reviewRequired:repeated.length > 0 || shared >= 3 || status.reviewRequired });
}
export function liftRankedRestriction(nk: nkruntime.Nakama, actorId: string, request: any): void {
  var id = userId(request), reason = typeof request.reason === 'string' ? request.reason.trim() : '';
  if (reason.length < 5 || reason.length > 1000 || !Number.isSafeInteger(request.expectedRevision)
    || !/^[0-9a-f-]{36}$/i.test(request.operationId || '')) throw new Error('A reason, current revision and operation identity are required');
  applyStorageEffects(nk,[{userId:id,key:'conduct-lift:'+request.operationId,reads:['ranked_conduct'],apply:function(values) {
    var old = values.ranked_conduct || {};
    if ((Number(old.revision) || 0) !== request.expectedRevision) throw new Error('Conduct changed. Reload before lifting the restriction.');
    var audit = {actorId:actorId,reason:reason,at:Date.now(),previousCooldownUntil:Number(old.cooldownUntil)||0};
    return {values:{ranked_conduct:{...old,revision:request.expectedRevision+1,cooldownUntil:0,lifts:(old.lifts || []).concat([audit]).slice(-50)}},
      permissions:{ranked_conduct:0},receipt:audit};
  }}]);
}
export function rpcAdminLiftRankedRestriction(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  requireAdminCapability(ctx,nk,logger,'users.unban');
  liftRankedRestriction(nk,ctx.userId || '',JSON.parse(payload || '{}'));
  return JSON.stringify({success:true});
}
