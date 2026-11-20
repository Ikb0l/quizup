import { requireServiceRpcAuth } from '../service-rpc-auth';
import { seasonRequest, seasonSql } from './db';

const stages = ['settlement', 'championships', 'delivery', 'recurrence', 'reminders'];

function runStage(nk: nkruntime.Nakama, stage: string, owner: string): any {
  const reply = seasonSql(nk, 'SELECT season_run_worker_stage($1,$2)::text AS result', [stage,owner]);
  if (reply.busy) throw new Error(stage + ' is still running');
  if (reply.error) throw new Error(stage + ': ' + reply.error);
  return reply.result || {};
}

export function rpcSeasonMaintenanceV2(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  requireServiceRpcAuth(ctx);
  const request = seasonRequest(payload, ['stage']);
  const owner = nk.uuidv4();
  if (request.stage !== undefined) {
    if (stages.indexOf(request.stage) < 0) throw new Error('Unknown season worker stage');
    const until = Date.now() + 2000;
    let result = runStage(nk,request.stage,owner);
    if (request.stage === 'settlement') {
      let processed = result.processed || 0;
      let iterations = 1;
      while (result.job && iterations < 3 && Date.now() < until) {
        result = runStage(nk,request.stage,owner);
        processed += result.processed || 0;
        iterations++;
      }
      return JSON.stringify({ processed, iterations });
    }
    return JSON.stringify(result);
  }

  // Older workers invoke one RPC. Always attempt each independent task, and
  // report failure only after the other tasks have had an opportunity to run.
  const results: {[stage: string]: any} = {};
  const errors: string[] = [];
  for (const stage of stages) {
    try { results[stage] = runStage(nk, stage, owner); }
    catch (error) { errors.push(String(error)); logger.warn('Season worker: ' + error); }
  }
  if (errors.length) throw new Error(errors.join('; '));
  return JSON.stringify({
    processed: results.settlement.processed || 0, iterations: 1, championships: results.championships.processed || 0,
    delivered: results.delivery.delivered || 0, automation: {processed: results.recurrence.processed || 0, reminders: results.reminders.count || 0},
    serverNowMs: Date.now(),
  });
}
