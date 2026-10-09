import { requireServiceRpcAuth } from '../service-rpc-auth';
import { seasonRequest, seasonSql } from './db';
import { maintainSeasonAutomation } from './workflow';
import { maintainOnlineChampionships } from './online-championship';
export function maintainSeasons(nk:nkruntime.Nakama,logger:nkruntime.Logger,deadlineMs:number=Date.now()+2000):any {
  var championships=maintainOnlineChampionships(nk,logger);
  var total=0,iterations=0,last:any=null;var owner=nk.uuidv4();
  while(iterations<3&&Date.now()<deadlineMs){last=seasonSql(nk,'SELECT season_maintenance($1,$2)::text AS result',[owner,15]);total+=last.processed||0;iterations++;if(!last.job)break;}
  // Durable inbox delivery is independently switched and bounded; optional push is never sent here.
  var delivery=Date.now()<deadlineMs?seasonSql(nk,'SELECT jsonb_build_object(\'delivered\',season_deliver_outbox(15))::text AS result'):{delivered:0};
  var automation=Date.now()<deadlineMs?maintainSeasonAutomation(nk,logger):{processed:0,reminders:0};
  return {automation:automation,processed:total,iterations:iterations,delivered:delivery.delivered,championships:championships,serverNowMs:Date.now()};
}
export function rpcSeasonMaintenanceV2(ctx:nkruntime.Context,logger:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
  requireServiceRpcAuth(ctx);seasonRequest(payload,[]);return JSON.stringify(maintainSeasons(nk,logger));
}
