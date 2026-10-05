// Nakama validates the runtime HTTP key before invoking an RPC without a user
// session. A player session must never be able to invoke maintenance jobs.
export function requireServiceRpcAuth(ctx: nkruntime.Context): void {
  if (ctx.userId || ctx.executionMode !== 'rpc') throw new Error('Service authentication required');
}
